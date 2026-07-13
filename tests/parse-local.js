/**
 * Test hors ligne du parseur (Approche C) — aucun accès réseau.
 *
 * S'appuie sur un fixture 100 % synthétique (tests/fixtures/liste-elementor.html)
 * qui reproduit la structure d'une page de liste WordPress / Elementor paginée.
 *
 * Vérifie :
 *   - l'extraction des 12 couples titre + URL ;
 *   - la détection du lien vers la page suivante ;
 *   - la résolution des liens relatifs en URLs absolues ;
 *   - le nettoyage des titres (entités HTML, balises, espaces) ;
 *   - l'échappement CSV d'un titre contenant un point-virgule.
 *
 * Lancer avec :  npm run test:local
 */

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { parseListPage } from '../src/parsers/list-page.js';
import { toCsv } from '../src/csv.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, 'fixtures', 'liste-elementor.html');

// URL supposée de la page : sert de base pour résoudre les liens relatifs.
const PAGE_URL = 'https://www.monsite.com/page/411/?s';
const EXPECTED_NEXT = 'https://www.monsite.com/page/412/?s';

const html = await readFile(FIXTURE, 'utf8');
const { items, nextUrl } = parseListPage(html, PAGE_URL);

console.log(`Fixture        : ${path.relative(process.cwd(), FIXTURE)}`);
console.log(`Liens extraits : ${items.length}`);
console.log(`Page suivante  : ${nextUrl ?? '(aucune)'}\n`);

console.log('Aperçu :');
for (const item of items.slice(0, 5)) {
  console.log(`  - ${item.title}  ->  ${item.url}`);
}

console.log('\nAperçu CSV :');
console.log(
  toCsv(items.slice(0, 3))
    .trimEnd()
    .split('\r\n')
    .map((line) => `  ${line}`)
    .join('\n'),
);

// --- Assertions ---
const failures = [];
let assertions = 0;
const check = (condition, message) => {
  assertions += 1;
  if (!condition) failures.push(message);
};

const titles = items.map((item) => item.title);
const csv = toCsv(items);

check(items.length === 12, `12 entrées attendues, ${items.length} trouvée(s)`);
check(nextUrl === EXPECTED_NEXT, `page suivante attendue ${EXPECTED_NEXT}, obtenu ${nextUrl}`);
check(
  items.every((item) => item.title),
  'un titre est vide',
);
check(
  items.every((item) => item.url.startsWith('https://')),
  'une URL n\'est pas absolue (lien relatif mal résolu ?)',
);

// Le lien relatif "/cgu/" doit avoir été résolu grâce à PAGE_URL.
check(
  items.some((item) => item.url === 'https://www.monsite.com/cgu/'),
  'le lien relatif /cgu/ n\'a pas été résolu en URL absolue',
);

// Nettoyage : plus aucune entité HTML ne doit subsister.
check(
  !titles.some((title) => /&[a-z]+;|&#\d+;/i.test(title)),
  'une entité HTML subsiste dans un titre',
);
check(titles.includes('Les bases d’un moteur de jeu'), 'l\'entité &#8217; n\'a pas été décodée');
check(titles.includes('Pixel art & tilemaps'), 'l\'entité &amp; n\'a pas été décodée');
check(titles.includes('Shaders pour débutants'), 'l\'entité &eacute; n\'a pas été décodée');

// Nettoyage : balise <em> retirée et espaces multiples réduits.
check(
  titles.includes('Détection de collisions en 2D'),
  'balise résiduelle ou espaces multiples mal nettoyés',
);

// Échappement CSV : le titre contenant un ";" doit être entre guillemets.
check(
  csv.includes('"Atelier complet ; les bases de la programmation";'),
  'le point-virgule dans un titre n\'est pas échappé',
);

// L'en-tête doit être exactement "Titre;Lien".
check(csv.startsWith('Titre;Lien\r\n'), 'en-tête CSV incorrect');

console.log('');
if (failures.length > 0) {
  console.error('✖ ÉCHEC :');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log(`✔ Tous les contrôles sont passés (${assertions} assertions).`);
