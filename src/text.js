/**
 * Nettoyage du texte des titres.
 * WordPress renvoie très souvent des entités HTML (&#8217;, &amp;, &nbsp;, ...)
 * aussi bien dans l'API REST que dans le HTML.
 */

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  hellip: '…',
  laquo: '«',
  raquo: '»',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  ndash: '–',
  mdash: '—',
  eacute: 'é',
  egrave: 'è',
  ecirc: 'ê',
  agrave: 'à',
  ccedil: 'ç',
  ugrave: 'ù',
  icirc: 'î',
  ocirc: 'ô',
  euro: '€',
  copy: '©',
  reg: '®',
  trade: '™',
  deg: '°',
};

/**
 * Décode les entités HTML numériques (&#8217; / &#x2019;) et nommées (&amp;).
 * @param {string} input
 * @returns {string}
 */
export function decodeHtmlEntities(input) {
  if (!input) return '';

  return String(input)
    // Entités numériques décimales : &#8217;
    .replace(/&#(\d+);/g, (_, code) => safeFromCodePoint(parseInt(code, 10)))
    // Entités numériques hexadécimales : &#x2019;
    .replace(/&#[xX]([0-9a-fA-F]+);/g, (_, code) => safeFromCodePoint(parseInt(code, 16)))
    // Entités nommées : &amp; &rsquo; ...
    .replace(/&([a-zA-Z][a-zA-Z0-9]{1,31});/g, (match, name) => {
      const key = name.toLowerCase();
      return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, key)
        ? NAMED_ENTITIES[key]
        : match; // entité inconnue : on la laisse telle quelle
    });
}

function safeFromCodePoint(code) {
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return '';
  try {
    return String.fromCodePoint(code);
  } catch {
    return '';
  }
}

/**
 * Nettoie un titre : décodage des entités (2 passes pour le double-encodage
 * type &amp;#8217;), suppression des balises résiduelles et des espaces
 * superflus (y compris les espaces insécables).
 * @param {string} raw
 * @returns {string}
 */
export function cleanTitle(raw) {
  if (!raw) return '';

  let text = String(raw);
  text = decodeHtmlEntities(decodeHtmlEntities(text)); // gère le double encodage
  text = text.replace(/<[^>]*>/g, ' '); // balises résiduelles (<em>, <span>...)
  text = text.replace(/[   ]/g, ' '); // espaces insécables
  text = text.replace(/\s+/g, ' ').trim(); // espaces/retours à la ligne multiples

  return text;
}

/**
 * Déduit un titre lisible depuis le slug de l'URL.
 * ex: https://site.fr/mon-super-article/ -> "Mon super article"
 *
 * Utilisé en dernier recours : par le sitemap (qui ne contient jamais de
 * titres) et par l'API REST pour les types de contenu qui n'ont pas le
 * support "titre" activé (ex: les devlogs de monsite.com).
 * @param {string} url
 * @returns {string}
 */
export function titleFromSlug(url) {
  try {
    const { pathname, hostname } = new URL(url);
    const segments = pathname.split('/').filter(Boolean);
    const slug = segments.at(-1);

    // Racine du site : le slug n'existe pas. On renvoie le nom de domaine
    // plutôt qu'une chaîne vide ou l'URL brute.
    if (!slug) return hostname.replace(/^www\./, '');

    const words = decodeURIComponent(slug)
      .replace(/\.(html?|php)$/i, '')
      .replace(/[-_]+/g, ' ')
      .trim();

    if (!words) return hostname.replace(/^www\./, '');

    return words.charAt(0).toUpperCase() + words.slice(1);
  } catch {
    return url;
  }
}

/**
 * Retire le nom du site ajouté par WordPress à la fin de la balise <title>.
 * ex: "Block Puzzle – Monsite – École de jeux vidéo" -> "Block Puzzle"
 *
 * On ne coupe que sur le PREMIER séparateur suivi du nom de site connu, afin
 * de ne pas amputer un titre qui contiendrait lui-même un tiret.
 * @param {string} title
 * @param {string} [siteName] nom du site, si on l'a détecté
 * @returns {string}
 */
export function stripSiteSuffix(title, siteName) {
  if (!title) return '';
  if (!siteName) return title;

  const separators = ['–', '-', '—', '|', '»', '·'];

  for (const separator of separators) {
    const suffix = ` ${separator} ${siteName}`;
    const index = title.indexOf(suffix);
    // On n'ampute que si un vrai titre subsiste devant.
    if (index > 0) return title.slice(0, index).trim();
  }

  return title;
}

/**
 * Normalise une URL pour la déduplication (supprime le fragment #... et
 * le slash final) tout en conservant l'URL d'origine pour l'export.
 * @param {string} url
 * @returns {string}
 */
export function normalizeUrl(url) {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.slice(0, -1);
    }
    return parsed.toString();
  } catch {
    return String(url || '').trim();
  }
}
