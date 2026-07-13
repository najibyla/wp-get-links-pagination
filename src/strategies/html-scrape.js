/**
 * APPROCHE C — Scraping HTML classique (repli).
 *
 * Suit la pagination WordPress de page en page (Axios + Cheerio) en partant
 * de l'URL fournie. C'est le cas du fichier d'exemple du dossier /source :
 * une page de résultats de recherche Elementor, dont la pagination est
 * "https://www.monsite.com/page/412/?s".
 *
 * Deux garde-fous :
 *  - on suit le lien "suivant" tant qu'il existe (a.page-numbers.next) ;
 *  - si ce lien est absent, on tente la construction /page/N/ (certains
 *    thèmes n'affichent pas de lien "suivant").
 */

import { getWithRetry, sleep } from '../http.js';
import { parseListPage } from '../parsers/list-page.js';
import { normalizeUrl } from '../text.js';

/**
 * @param {string} startUrl URL de la première page de liste
 * @param {{maxPages?: number, delay?: number, log?: Function}} options
 * @returns {Promise<Array<{title: string, url: string}>>}
 */
export async function fetchViaHtmlScraping(startUrl, options = {}) {
  const { maxPages = 1000, delay = 300, log = () => {} } = options;

  const results = [];
  const seenUrls = new Set(); // déduplication des articles
  const visitedPages = new Set(); // anti-boucle sur la pagination

  let currentUrl = startUrl;
  let pageCount = 0;

  while (currentUrl && pageCount < maxPages) {
    const pageKey = normalizeUrl(currentUrl);
    if (visitedPages.has(pageKey)) {
      log('  [HTML] boucle de pagination détectée, arrêt.');
      break;
    }
    visitedPages.add(pageKey);

    const response = await getWithRetry(currentUrl);
    if (response.status !== 200) {
      log(`  [HTML] HTTP ${response.status} sur ${currentUrl} — arrêt.`);
      break;
    }

    const { items, nextUrl } = parseListPage(String(response.data), currentUrl);
    pageCount += 1;

    let added = 0;
    for (const item of items) {
      const key = normalizeUrl(item.url);
      if (seenUrls.has(key)) continue;
      seenUrls.add(key);
      results.push(item);
      added += 1;
    }

    log(`  [HTML] page ${pageCount} — ${items.length} lien(s), +${added} nouveau(x), total ${results.length}`);

    // Une page sans aucun résultat signifie qu'on a dépassé la fin de la liste.
    if (items.length === 0) {
      log('  [HTML] page vide — fin de la pagination.');
      break;
    }

    // Page non vide mais 100 % de doublons : on n'avance plus. Cela arrive sur
    // les sites où /page/N/ renvoie la même page que /page/1/ (page d'accueil
    // personnalisée qui ignore la pagination). Sans ce garde-fou, on bouclerait
    // jusqu'à --max-pages en re-téléchargeant le même contenu.
    if (added === 0 && pageCount > 1) {
      log('  [HTML] aucun lien nouveau — la pagination ne progresse pas, arrêt.');
      break;
    }

    currentUrl = nextUrl ?? guessNextPageUrl(currentUrl, pageCount);
    if (delay) await sleep(delay);
  }

  if (results.length === 0) {
    throw new Error("Le scraping HTML n'a trouvé aucun lien exploitable.");
  }

  return results;
}

/**
 * Repli : construit l'URL de la page suivante au format WordPress /page/N/
 * quand aucun lien "suivant" n'est présent dans le HTML.
 * @param {string} currentUrl
 * @param {number} pageCount nombre de pages déjà parcourues
 * @returns {string|null}
 */
function guessNextPageUrl(currentUrl, pageCount) {
  try {
    const url = new URL(currentUrl);
    const match = url.pathname.match(/\/page\/(\d+)\/?$/);

    if (match) {
      const next = Number(match[1]) + 1;
      url.pathname = url.pathname.replace(/\/page\/\d+\/?$/, `/page/${next}/`);
      return url.toString();
    }

    // Première page : on passe explicitement à /page/2/
    if (pageCount === 1) {
      const base = url.pathname.endsWith('/') ? url.pathname : `${url.pathname}/`;
      url.pathname = `${base}page/2/`;
      return url.toString();
    }

    return null;
  } catch {
    return null;
  }
}
