#!/usr/bin/env node
/**
 * wp-get-links — Extraction des titres + URLs d'un site WordPress vers un CSV (;).
 *
 * Stratégie en cascade (on s'arrête à la première qui réussit) :
 *   A. API REST WordPress   -> /wp-json/wp/v2/posts & /pages
 *   B. Sitemap XML          -> /wp-sitemap.xml, /sitemap_index.xml, /sitemap.xml
 *   C. Scraping HTML paginé -> Axios + Cheerio, suit la pagination
 *
 * Usage :
 *   node src/index.js <url> [options]
 */

import { fetchViaRestApi } from './strategies/rest-api.js';
import { fetchViaSitemap } from './strategies/sitemap.js';
import { fetchViaHtmlScraping } from './strategies/html-scrape.js';
import { fetchViaMerge } from './strategies/merge.js';
import { writeCsv } from './csv.js';
import { normalizeUrl } from './text.js';

/**
 * Analyse les arguments de la ligne de commande.
 * @param {string[]} argv
 */
function parseArgs(argv) {
  const options = {
    url: null,
    output: 'wordpress-links.csv',
    strategy: 'auto', // auto | api | sitemap | html | merge
    scrapeUrl: null, // mode merge : page de liste à scraper (défaut "/?s=")
    maxPages: Infinity,
    delay: 300,
    fetchTitles: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    switch (arg) {
      case '-h':
      case '--help':
        options.help = true;
        break;
      case '-o':
      case '--output':
        options.output = argv[++i];
        break;
      case '-s':
      case '--strategy':
        options.strategy = argv[++i];
        break;
      case '--scrape-url':
        options.scrapeUrl = argv[++i];
        break;
      case '--max-pages':
        options.maxPages = Number(argv[++i]);
        break;
      case '--delay':
        options.delay = Number(argv[++i]);
        break;
      case '--fetch-titles':
        options.fetchTitles = true;
        break;
      default:
        if (!arg.startsWith('-') && !options.url) options.url = arg;
    }
  }

  return options;
}

function printHelp() {
  console.log(`
wp-get-links — Titres + URLs d'un site WordPress vers un CSV séparé par ";"

USAGE
  node src/index.js <url> [options]

ARGUMENTS
  <url>                   URL de base du site WordPress.
                          Ex: https://www.monsite.com/
                          Ex: "https://www.monsite.com/?s="   (page de recherche)

OPTIONS
  -o, --output <fichier>  Fichier CSV de sortie      (défaut: wordpress-links.csv)
  -s, --strategy <nom>    auto | api | sitemap | html | merge  (défaut: auto)
      --scrape-url <url>  Mode merge : page de liste à scraper (défaut: <url>/?s=)
      --max-pages <n>     Limite le nombre de pages parcourues
      --delay <ms>        Pause entre 2 requêtes      (défaut: 300)
      --fetch-titles      Stratégie sitemap : va chercher les vrais <title>
                          (plus lent, 1 requête par URL)
  -h, --help              Affiche cette aide

STRATÉGIES
  auto     A -> B -> C, on s'arrête à la première qui réussit.
  api      API REST seule : la plus rapide, couverture maximale. Mais les types
           sans support "titre" (ex: devlogs) retombent sur le slug.
  sitemap  Sitemap XML. Ne contient QUE des URLs : titres déduits du slug,
           sauf avec --fetch-titles. Inclut aussi les archives (auteurs, tags).
  html     Scraping de la pagination. Vrais titres partout, mais plus lent et
           ne voit que ce qui est listé.
  merge    HYBRIDE (recommandé) : l'API pour la couverture + le scraping pour
           réparer les titres manquants. Le meilleur des deux, mais le plus lent.

EXEMPLES
  node src/index.js https://www.monsite.com/
  node src/index.js https://www.monsite.com/ -s merge -o complet.csv
  node src/index.js "https://www.monsite.com/?s=" -s html -o monsite.csv
  node src/index.js https://mon-site.fr/ -s sitemap --fetch-titles
`);
}

/**
 * Supprime les doublons d'URL en conservant l'ordre d'apparition.
 * @param {Array<{title: string, url: string}>} items
 */
function dedupe(items) {
  const seen = new Set();
  const unique = [];

  for (const item of items) {
    const key = normalizeUrl(item.url);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
  }

  return unique;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));

  if (options.help || !options.url) {
    printHelp();
    process.exit(options.url ? 0 : 1);
  }

  // Validation de l'URL
  try {
    new URL(options.url);
  } catch {
    console.error(`✖ URL invalide : ${options.url}`);
    process.exit(1);
  }

  const log = (message) => console.log(message);
  const common = { maxPages: options.maxPages, delay: options.delay, log };

  // Chaîne des stratégies, dans l'ordre de priorité.
  // `merge` n'est PAS dans la cascade automatique : c'est un mode explicite,
  // plus lent (API + scraping complet), à demander via -s merge.
  const chain = [
    { name: 'A — API REST WordPress', key: 'api', run: () => fetchViaRestApi(options.url, common) },
    {
      name: 'B — Sitemap XML',
      key: 'sitemap',
      run: () => fetchViaSitemap(options.url, { ...common, fetchTitles: options.fetchTitles }),
    },
    { name: 'C — Scraping HTML paginé', key: 'html', run: () => fetchViaHtmlScraping(options.url, common) },
  ];

  const mergeStrategy = {
    name: 'Hybride A+C — API REST + vrais titres du scraping',
    key: 'merge',
    run: () => fetchViaMerge(options.url, { ...common, scrapeUrl: options.scrapeUrl }),
  };

  // Si l'utilisateur force une stratégie, on ne garde que celle-là.
  let strategies;
  if (options.strategy === 'auto') {
    strategies = chain;
  } else if (options.strategy === 'merge') {
    strategies = [mergeStrategy];
  } else {
    strategies = chain.filter((strategy) => strategy.key === options.strategy);
  }

  if (strategies.length === 0) {
    console.error(`✖ Stratégie inconnue : ${options.strategy} (auto | api | sitemap | html | merge)`);
    process.exit(1);
  }

  console.log(`\n▶ Cible  : ${options.url}`);
  console.log(`▶ Sortie : ${options.output}\n`);

  let items = null;
  let usedStrategy = null;

  for (const strategy of strategies) {
    console.log(`→ Tentative — Approche ${strategy.name}`);
    try {
      items = await strategy.run();
      usedStrategy = strategy.name;
      console.log(`✔ Approche ${strategy.name} : ${items.length} entrée(s).\n`);
      break;
    } catch (error) {
      console.log(`✖ Échec : ${error.message}\n`);
    }
  }

  if (!items || items.length === 0) {
    console.error('✖ Aucune stratégie n\'a permis de récupérer des liens.');
    process.exit(1);
  }

  const unique = dedupe(items);
  await writeCsv(options.output, unique);

  console.log('─'.repeat(50));
  console.log(`Stratégie retenue : Approche ${usedStrategy}`);
  console.log(`Entrées extraites : ${items.length}`);
  console.log(`Après dédoublonnage : ${unique.length}`);
  console.log(`Fichier CSV écrit : ${options.output}`);
  console.log('─'.repeat(50));
}

main().catch((error) => {
  console.error(`\n✖ Erreur fatale : ${error.message}`);
  process.exit(1);
});
