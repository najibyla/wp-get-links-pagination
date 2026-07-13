/**
 * APPROCHE A — API REST native de WordPress (recommandée).
 *
 * 1. Découvre TOUS les types de contenu publics via /wp-json/wp/v2/types.
 *    C'est essentiel : beaucoup de sites WordPress définissent des types
 *    personnalisés (CPT). Sur monsite.com par exemple, se limiter à
 *    posts + pages ferait manquer ~2600 entrées (devlog, projet, cmvl_video...).
 * 2. Pagine chaque type via ?page=N&per_page=100, en s'arrêtant sur l'en-tête
 *    `x-wp-totalpages` (avec repli sur lot vide / HTTP 400).
 */

import { getWithRetry, getOrigin, sleep } from '../http.js';
import { cleanTitle, titleFromSlug } from '../text.js';

const PER_PAGE = 100; // maximum autorisé par l'API REST WordPress

/**
 * Types internes à WordPress : ce ne sont pas des contenus consultables
 * (menus, blocs réutilisables, templates, polices, médias...). On les exclut.
 */
const INTERNAL_TYPES = new Set([
  'attachment', // médias : ce sont des fichiers, pas des pages de contenu
  'nav_menu_item',
  'wp_block',
  'wp_template',
  'wp_template_part',
  'wp_global_styles',
  'wp_navigation',
  'wp_font_family',
  'wp_font_face',
  'elementor_library', // modèles Elementor : contenu technique, non public
]);

/**
 * Types de repli si /wp-json/wp/v2/types est inaccessible.
 */
const FALLBACK_TYPES = ['posts', 'pages'];

/**
 * Interroge la route /wp/v2/types et renvoie les `rest_base` exploitables.
 * @param {(route: string) => string} buildUrl
 * @param {Function} log
 * @returns {Promise<string[]>}
 */
async function discoverTypes(buildUrl, log) {
  const response = await getWithRetry(buildUrl('/wp/v2/types')).catch(() => null);

  if (!response || response.status !== 200 || typeof response.data !== 'object') {
    log('  [API REST] découverte des types impossible — repli sur posts + pages.');
    return FALLBACK_TYPES;
  }

  const bases = [];
  for (const [name, definition] of Object.entries(response.data)) {
    if (INTERNAL_TYPES.has(name)) continue;

    const restBase = definition?.rest_base;
    // On ignore les rest_base contenant un motif d'URL (ex: font-faces),
    // qui ne sont pas des collections interrogeables directement.
    if (!restBase || restBase.includes('(?P<')) continue;

    bases.push(restBase);
  }

  if (bases.length === 0) return FALLBACK_TYPES;

  log(`  [API REST] ${bases.length} type(s) de contenu détecté(s) : ${bases.join(', ')}`);
  return bases;
}

/**
 * Récupère toutes les entrées d'un type donné en suivant la pagination.
 *
 * ATTENTION : certains types personnalisés n'activent pas le support "titre"
 * dans WordPress (`supports` sans 'title'). L'API renvoie alors des objets
 * SANS champ `title` — c'est le cas des `devlog` et `projet` de monsite.com.
 * On ne les jette pas : on retombe sur un titre déduit du slug et on signale
 * le problème, car seul le scraping HTML peut récupérer leur vrai titre
 * (généré par le thème).
 *
 * @returns {Promise<{entries: Array<{title: string, url: string}>, missingTitles: number}>}
 */
async function fetchType(endpoint, type, { maxPages, delay, log }) {
  const entries = [];
  let missingTitles = 0;
  let page = 1;
  let totalPages = null;

  while (page <= maxPages) {
    const response = await getWithRetry(endpoint, {
      params: {
        per_page: PER_PAGE,
        page,
        // On ne demande que les champs utiles : réponse beaucoup plus légère.
        _fields: 'title,link',
      },
    });

    // 400 => page au-delà de la dernière : fin normale de la pagination.
    // 401/403 => type protégé (non public) : on l'ignore silencieusement.
    // 404 => ce type n'expose pas de collection REST.
    if (response.status !== 200 || !Array.isArray(response.data)) break;

    const batch = response.data;
    if (batch.length === 0) break;

    for (const entry of batch) {
      const url = entry?.link ?? '';
      if (!url) continue;

      let title = cleanTitle(entry?.title?.rendered ?? '');
      let titleIsFallback = false;

      if (!title) {
        // Type sans support "titre" : repli sur le slug plutôt que de perdre l'URL.
        // Le drapeau permet à la stratégie hybride (merge) de savoir quels
        // titres méritent d'être remplacés par ceux du scraping HTML.
        title = titleFromSlug(url);
        titleIsFallback = true;
        missingTitles += 1;
      }

      entries.push({ title, url, titleIsFallback });
    }

    if (totalPages === null) {
      totalPages = Number(response.headers['x-wp-totalpages']) || null;
    }

    log(
      `  [API REST] ${type} — page ${page}${totalPages ? `/${totalPages}` : ''} ` +
        `(+${batch.length}, cumul ${entries.length})`,
    );

    if (totalPages !== null && page >= totalPages) break;
    if (batch.length < PER_PAGE) break; // dernier lot incomplet => terminé

    page += 1;
    if (delay) await sleep(delay);
  }

  return { entries, missingTitles };
}

/**
 * Détecte la forme d'URL de l'API REST du site.
 *
 * Deux formes existent selon la configuration des permaliens :
 *   - jolie          : https://site.fr/wp-json/wp/v2/posts        (le plus courant)
 *   - repli "simple" : https://site.fr/?rest_route=/wp/v2/posts   (permaliens désactivés)
 *
 * On renvoie une fonction qui construit l'URL d'une route donnée, ce qui rend
 * tout le reste de la stratégie indépendant de la configuration du site.
 *
 * @param {string} origin
 * @param {Function} log
 * @returns {Promise<(route: string) => string>}
 */
async function detectRestUrlBuilder(origin, log) {
  const candidates = [
    { label: '/wp-json/', build: (route) => `${origin}/wp-json${route}` },
    { label: '?rest_route=', build: (route) => `${origin}/?rest_route=${route}` },
  ];

  for (const candidate of candidates) {
    const response = await getWithRetry(candidate.build('/wp/v2/posts'), {
      params: { per_page: 1, _fields: 'link' },
    }).catch(() => null);

    if (response?.status === 200 && Array.isArray(response.data)) {
      log(`  [API REST] API détectée via ${candidate.label}`);
      return candidate.build;
    }
  }

  throw new Error("API REST indisponible (ni /wp-json/ ni ?rest_route= ne répondent).");
}

/**
 * @param {string} baseUrl URL de base du site
 * @param {{maxPages?: number, delay?: number, log?: Function}} options
 * @returns {Promise<Array<{title: string, url: string}>>}
 */
export async function fetchViaRestApi(baseUrl, options = {}) {
  const { maxPages = Infinity, delay = 0, log = () => {} } = options;
  const origin = getOrigin(baseUrl);

  // Si l'API REST est absente/désactivée, on échoue vite pour laisser la main
  // à l'approche B (sitemap).
  const buildUrl = await detectRestUrlBuilder(origin, log);

  const types = await discoverTypes(buildUrl, log);
  const results = [];
  const degradedTypes = []; // types dont les titres sont déduits du slug

  for (const type of types) {
    const { entries, missingTitles } = await fetchType(buildUrl(`/wp/v2/${type}`), type, {
      maxPages,
      delay,
      log,
    });

    if (entries.length > 0) {
      log(`  [API REST] ${type} : ${entries.length} entrée(s).`);
      results.push(...entries);

      if (missingTitles > 0) degradedTypes.push(`${type} (${missingTitles})`);
    }
    if (delay) await sleep(delay);
  }

  if (results.length === 0) {
    throw new Error("L'API REST n'a renvoyé aucun contenu.");
  }

  if (degradedTypes.length > 0) {
    log(
      `\n  ⚠ Types sans support "titre" dans l'API — titres déduits du slug : ${degradedTypes.join(', ')}.\n` +
        '    Pour obtenir leurs vrais titres, utilisez le scraping HTML (-s html).',
    );
  }

  return results;
}
