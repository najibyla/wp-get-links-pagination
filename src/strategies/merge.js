/**
 * STRATÉGIE HYBRIDE (A + C) — couverture maximale ET vrais titres.
 *
 * Constat sur monsite.com :
 *  - l'API REST (A) voit TOUT le contenu (5319 entrées, y compris cmvl_video,
 *    cmvl_channel et parcours que le scraping ne trouve pas), mais certains
 *    types personnalisés (devlog, projet) n'ont pas le support "titre" :
 *    l'API ne renvoie aucun titre, on retombe alors sur le slug — et 1649
 *    devlogs ont un slug purement numérique ("78977"), donc inutilisable.
 *  - le scraping HTML (C) voit moins d'entrées, mais récupère les VRAIS
 *    titres affichés par le thème, y compris pour ces devlogs.
 *
 * On combine donc les deux :
 *  1. l'API REST fournit le squelette (toutes les URLs) ;
 *  2. le scraping HTML fournit un dictionnaire URL -> vrai titre ;
 *  3. on ne remplace QUE les titres marqués comme "repli sur le slug"
 *     (`titleIsFallback`), afin de ne jamais dégrader un bon titre de l'API ;
 *  4. les entrées vues uniquement par le scraping sont ajoutées à la fin.
 */

import { fetchViaRestApi } from './rest-api.js';
import { fetchViaHtmlScraping } from './html-scrape.js';
import { normalizeUrl } from '../text.js';

/**
 * @param {string} baseUrl URL de base du site
 * @param {{scrapeUrl?: string, maxPages?: number, delay?: number, log?: Function}} options
 *   scrapeUrl : URL de départ du scraping (par défaut la page de recherche "?s=",
 *   qui liste tous les types de contenu du site).
 * @returns {Promise<Array<{title: string, url: string}>>}
 */
export async function fetchViaMerge(baseUrl, options = {}) {
  const { log = () => {} } = options;
  const scrapeUrl = options.scrapeUrl ?? new URL('/?s=', baseUrl).toString();

  // --- Étape 1 : l'API REST pour la couverture ---
  log('  [Hybride] étape 1/2 — API REST (couverture complète)...');
  const apiItems = await fetchViaRestApi(baseUrl, options);
  log(`  [Hybride] API REST : ${apiItems.length} entrée(s).\n`);

  // --- Étape 2 : le scraping pour les vrais titres ---
  log(`  [Hybride] étape 2/2 — scraping HTML depuis ${scrapeUrl} (vrais titres)...`);

  let scrapedItems = [];
  try {
    scrapedItems = await fetchViaHtmlScraping(scrapeUrl, options);
    log(`  [Hybride] scraping : ${scrapedItems.length} entrée(s).\n`);
  } catch (error) {
    // Le scraping est un bonus : s'il échoue, on livre quand même le résultat
    // de l'API plutôt que de tout perdre.
    log(`  [Hybride] ⚠ scraping en échec (${error.message}) — on conserve les titres de l'API.\n`);
    return apiItems;
  }

  // --- Étape 3 : fusion ---
  const titlesByUrl = new Map();
  for (const item of scrapedItems) {
    titlesByUrl.set(normalizeUrl(item.url), item.title);
  }

  const merged = [];
  const seen = new Set();
  let repaired = 0;

  for (const item of apiItems) {
    const key = normalizeUrl(item.url);
    seen.add(key);

    const scrapedTitle = titlesByUrl.get(key);

    // On ne remplace que les titres déduits du slug par l'API.
    if (item.titleIsFallback && scrapedTitle) {
      merged.push({ title: scrapedTitle, url: item.url });
      repaired += 1;
    } else {
      merged.push({ title: item.title, url: item.url });
    }
  }

  // --- Étape 4 : les entrées vues uniquement par le scraping ---
  let scrapeOnly = 0;
  for (const item of scrapedItems) {
    if (seen.has(normalizeUrl(item.url))) continue;
    merged.push(item);
    scrapeOnly += 1;
  }

  const stillDegraded = apiItems.filter(
    (item) => item.titleIsFallback && !titlesByUrl.has(normalizeUrl(item.url)),
  ).length;

  log('  [Hybride] ── Bilan de la fusion ──');
  log(`  [Hybride] titres réparés par le scraping : ${repaired}`);
  log(`  [Hybride] entrées vues seulement par le scraping (ajoutées) : ${scrapeOnly}`);
  log(`  [Hybride] titres encore déduits du slug : ${stillDegraded}`);

  return merged;
}
