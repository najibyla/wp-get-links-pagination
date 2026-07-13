/**
 * Parseur d'une page de liste WordPress (résultats de recherche, blog, archive).
 *
 * Fonction PURE : elle prend du HTML et renvoie les entrées + l'URL de la page
 * suivante. Aucun accès réseau ici, ce qui la rend testable hors ligne sur le
 * fichier d'exemple du dossier /source.
 */

import * as cheerio from 'cheerio';
import { cleanTitle } from '../text.js';

/**
 * Sélecteurs de titres, par ordre de priorité. Le premier qui renvoie des
 * résultats est retenu. La liste couvre les principales familles de thèmes
 * WordPress afin que le scraping fonctionne sur n'importe quel site :
 *
 *  - .entry-title a           : convention WordPress historique (la plus répandue)
 *  - .wp-block-post-title a   : thèmes blocs / Gutenberg (Twenty Twenty-Two et suivants)
 *  - .elementor-post__title a : boucles Elementor
 *  - .post-title / .post-card : Astra, GeneratePress, OceanWP, Divi, Kadence...
 *  - article h2/h3 a          : repli générique, tout thème confondu
 *
 * `a[rel="bookmark"]` est un excellent repli : WordPress l'ajoute au lien
 * permanent d'un article dans la plupart des thèmes classiques.
 */
const TITLE_SELECTORS = [
  'article .entry-title a',
  '.entry-title a',
  'article .wp-block-post-title a',
  '.wp-block-post-title a',
  'article .elementor-post__title a',
  '.elementor-post__title a',
  '.post-title a',
  '.post-card__title a',
  'h2.blog-entry-title a',
  'article h2 a[rel="bookmark"]',
  'a[rel="bookmark"]',
  'article h2 a',
  'article h3 a',
  '.post h2 a',
];

/**
 * Sélecteurs du lien "page suivante", par ordre de priorité.
 * Couvre la pagination numérotée (page-numbers), la pagination "Articles plus
 * anciens" (nav-previous), les thèmes blocs, et le standard `rel="next"`.
 */
const NEXT_SELECTORS = [
  'a.page-numbers.next',
  '.page-numbers a.next',
  'a.next.page-numbers',
  '.wp-block-query-pagination-next', // thèmes blocs / Gutenberg
  '.nav-previous a', // WordPress inverse la sémantique sur les archives : "précédent" = plus ancien
  '.pagination .next a',
  '.nav-links a.next',
  'a.next',
  'a[rel="next"]',
  'link[rel="next"]',
];

/**
 * Extrait les couples {titre, url} et l'URL de la page suivante.
 *
 * @param {string} html   contenu HTML de la page de liste
 * @param {string} pageUrl URL de la page (sert de base pour résoudre les liens relatifs)
 * @returns {{items: Array<{title: string, url: string}>, nextUrl: string|null}}
 */
export function parseListPage(html, pageUrl) {
  const $ = cheerio.load(html);

  const items = [];
  const seenOnPage = new Set();

  for (const selector of TITLE_SELECTORS) {
    const anchors = $(selector);
    if (anchors.length === 0) continue;

    anchors.each((_, element) => {
      const anchor = $(element);
      const href = anchor.attr('href');
      const title = cleanTitle(anchor.text());

      if (!href || !title) return;

      const absoluteUrl = toAbsoluteUrl(href, pageUrl);
      if (!absoluteUrl || seenOnPage.has(absoluteUrl)) return;

      seenOnPage.add(absoluteUrl);
      items.push({ title, url: absoluteUrl });
    });

    // Un sélecteur a produit des résultats : inutile de tester les repli suivants.
    if (items.length > 0) break;
  }

  return { items, nextUrl: findNextUrl($, pageUrl) };
}

/**
 * Recherche le lien vers la page suivante.
 * @param {import('cheerio').CheerioAPI} $
 * @param {string} pageUrl
 * @returns {string|null}
 */
function findNextUrl($, pageUrl) {
  for (const selector of NEXT_SELECTORS) {
    const href = $(selector).first().attr('href');
    if (!href) continue;

    const absoluteUrl = toAbsoluteUrl(href, pageUrl);
    // On ignore un lien "suivant" qui pointerait sur la page courante.
    if (absoluteUrl && absoluteUrl !== pageUrl) return absoluteUrl;
  }
  return null;
}

/**
 * Résout un href éventuellement relatif en URL absolue.
 * @param {string} href
 * @param {string} baseUrl
 * @returns {string|null}
 */
function toAbsoluteUrl(href, baseUrl) {
  try {
    const url = new URL(href, baseUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.toString();
  } catch {
    return null;
  }
}
