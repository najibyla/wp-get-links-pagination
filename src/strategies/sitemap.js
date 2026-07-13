/**
 * APPROCHE B — Sitemap XML (alternative rapide si l'API REST est désactivée).
 *
 * Teste les emplacements habituels, gère les "index de sitemaps" (un sitemap
 * qui référence d'autres sitemaps) et la pagination interne de WordPress
 * (wp-sitemap-posts-post-1.xml, -2.xml, ...) qui est suivie automatiquement
 * puisque l'index les liste toutes.
 *
 * NOTE IMPORTANTE : un sitemap XML ne contient QUE des URLs, jamais de titres.
 * Par défaut, le titre est donc déduit du slug de l'URL (lisible et instantané).
 * Avec l'option --fetch-titles, on va chercher le vrai <title> de chaque page
 * (plus lent : une requête HTTP par URL).
 */

import * as cheerio from 'cheerio';
import { getWithRetry, getOrigin, sleep } from '../http.js';
import { cleanTitle, titleFromSlug, stripSiteSuffix } from '../text.js';

// Réexport : `titleFromSlug` vivait ici auparavant, il est désormais partagé
// avec la stratégie API REST (types sans support "titre").
export { titleFromSlug };

/**
 * Emplacements habituels, testés si le robots.txt ne dit rien :
 *   - /wp-sitemap.xml    : sitemap natif de WordPress (5.5+)
 *   - /sitemap_index.xml : Yoast SEO, Rank Math
 *   - /sitemap.xml       : Google XML Sitemaps, All in One SEO
 */
const SITEMAP_CANDIDATES = [
  '/wp-sitemap.xml',
  '/sitemap_index.xml',
  '/sitemap.xml',
  '/sitemap-index.xml',
  '/sitemap.xml.gz',
  '/post-sitemap.xml',
];
const MAX_SITEMAP_DEPTH = 3; // sécurité anti-boucle sur les index imbriqués
const TITLE_CONCURRENCY = 5; // requêtes parallèles pour --fetch-titles

/**
 * Lit le robots.txt et en extrait les directives `Sitemap:`.
 *
 * C'est la méthode la plus fiable et la plus universelle : elle fonctionne quel
 * que soit le plugin SEO installé, et même si le sitemap est à un emplacement
 * exotique. On ne devine les chemins qu'en dernier recours.
 *
 * @param {string} origin
 * @param {Function} log
 * @returns {Promise<string[]>}
 */
async function sitemapsFromRobotsTxt(origin, log) {
  const response = await getWithRetry(`${origin}/robots.txt`).catch(() => null);
  if (!response || response.status !== 200 || typeof response.data !== 'string') return [];

  const found = [...response.data.matchAll(/^\s*sitemap\s*:\s*(\S+)/gim)].map((match) => match[1].trim());

  if (found.length > 0) {
    log(`  [Sitemap] ${found.length} sitemap(s) déclaré(s) dans robots.txt`);
  }
  return found;
}

/**
 * @param {string} baseUrl
 * @param {{fetchTitles?: boolean, delay?: number, log?: Function}} options
 * @returns {Promise<Array<{title: string, url: string}>>}
 */
export async function fetchViaSitemap(baseUrl, options = {}) {
  const { fetchTitles = false, delay = 0, log = () => {} } = options;
  const origin = getOrigin(baseUrl);

  // 1. Trouver les sitemaps : on interroge d'abord le robots.txt (universel),
  //    puis, seulement s'il ne déclare rien, on teste les chemins habituels.
  const declared = await sitemapsFromRobotsTxt(origin, log);
  const candidates = declared.length > 0 ? declared : SITEMAP_CANDIDATES.map((path) => `${origin}${path}`);

  const roots = [];
  for (const candidate of candidates) {
    const response = await getWithRetry(candidate).catch(() => null);

    if (response?.status === 200 && looksLikeXml(response.data)) {
      roots.push(candidate);
      log(`  [Sitemap] trouvé : ${candidate}`);

      // Les chemins devinés se recoupent (un site n'a qu'un sitemap racine) :
      // le premier qui répond suffit. En revanche, un robots.txt peut en
      // déclarer plusieurs, et ils sont alors tous à explorer.
      if (declared.length === 0) break;
    }
  }

  if (roots.length === 0) {
    throw new Error('Aucun sitemap XML trouvé (ni via robots.txt, ni aux emplacements habituels).');
  }

  // 2. Collecter toutes les URLs (en dépliant les index de sitemaps)
  const visited = new Set();
  const urls = [];
  for (const root of roots) {
    urls.push(...(await collectUrls(root, 0, visited, { delay, log })));
  }

  // Un même contenu peut apparaître dans plusieurs sitemaps : on dédoublonne.
  const uniqueUrls = [...new Set(urls)];

  if (uniqueUrls.length === 0) {
    throw new Error('Le sitemap ne contient aucune URL exploitable.');
  }
  log(`  [Sitemap] ${uniqueUrls.length} URL(s) collectée(s).`);

  // 3. Produire les titres
  if (fetchTitles) {
    log(`  [Sitemap] récupération des vrais titres (${uniqueUrls.length} requêtes)...`);
    return await fetchRealTitles(uniqueUrls, { delay, log });
  }

  return uniqueUrls.map((url) => ({ title: titleFromSlug(url), url }));
}

/**
 * Parcourt récursivement un sitemap (ou un index de sitemaps).
 * @returns {Promise<string[]>}
 */
async function collectUrls(sitemapUrl, depth, visited, { delay, log }) {
  if (depth > MAX_SITEMAP_DEPTH || visited.has(sitemapUrl)) return [];
  visited.add(sitemapUrl);

  const response = await getWithRetry(sitemapUrl).catch(() => null);
  if (!response || response.status !== 200) return [];

  const $ = cheerio.load(String(response.data), { xmlMode: true });

  // Cas 1 : index de sitemaps -> on descend dans chaque sous-sitemap.
  const childSitemaps = $('sitemap > loc')
    .map((_, el) => $(el).text().trim())
    .get()
    .filter(Boolean);

  if (childSitemaps.length > 0) {
    log(`  [Sitemap] index : ${childSitemaps.length} sous-sitemap(s) dans ${sitemapUrl}`);

    const urls = [];
    for (const child of childSitemaps) {
      urls.push(...(await collectUrls(child, depth + 1, visited, { delay, log })));
      if (delay) await sleep(delay);
    }
    return urls;
  }

  // Cas 2 : sitemap de contenu -> on lit les <url><loc>.
  return $('url > loc')
    .map((_, el) => $(el).text().trim())
    .get()
    .filter(Boolean);
}

/**
 * Récupère le vrai <title> de chaque URL, par petits lots parallèles.
 *
 * La balise <title> contient presque toujours le nom du site en suffixe
 * ("Block Puzzle – Monsite – École de jeux vidéo"). On détecte ce nom une
 * seule fois (via og:site_name sur la première page) puis on l'ampute.
 *
 * @returns {Promise<Array<{title: string, url: string}>>}
 */
async function fetchRealTitles(urls, { delay, log }) {
  const results = [];
  let siteName = null;

  for (let i = 0; i < urls.length; i += TITLE_CONCURRENCY) {
    const chunk = urls.slice(i, i + TITLE_CONCURRENCY);

    const settled = await Promise.all(
      chunk.map(async (url) => {
        try {
          const response = await getWithRetry(url);
          if (response.status !== 200) return { title: titleFromSlug(url), url };

          const $ = cheerio.load(String(response.data));

          // Nom du site : détecté une fois, réutilisé pour toutes les URLs.
          if (siteName === null) {
            siteName = cleanTitle($('meta[property="og:site_name"]').attr('content') ?? '') || '';
          }

          // On privilégie le H1 de l'article, sinon la balise <title>.
          const heading = cleanTitle($('h1.entry-title').first().text());
          const raw = heading || stripSiteSuffix(cleanTitle($('title').first().text()), siteName);

          return { title: raw || titleFromSlug(url), url };
        } catch {
          return { title: titleFromSlug(url), url };
        }
      }),
    );

    results.push(...settled);
    log(`  [Sitemap] titres ${Math.min(i + TITLE_CONCURRENCY, urls.length)}/${urls.length}`);
    if (delay) await sleep(delay);
  }

  return results;
}

function looksLikeXml(data) {
  return typeof data === 'string' && data.trimStart().startsWith('<');
}
