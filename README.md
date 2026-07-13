# wp-get-links

Extrait **tout le contenu** d'un site WordPress — articles, pages et types personnalisés (CPT) — et exporte les **titres + URLs** dans un fichier **CSV séparé par des points-virgules (`;`)**.

## Installation

```bash
npm install
```

Node.js 18+ requis (testé sur Node 22). Dépendances : `axios` + `cheerio`.

## Démarrage rapide

Pour une extraction complète avec de vrais titres, c'est la seule commande à retenir :

```bash
node src/index.js https://www.monsite.com/ -s merge -o complet.csv
```

Comptez ~6 min pour ~5400 entrées. Le pourquoi de ce mode est expliqué plus bas — en résumé, ni l'API ni le scraping ne suffisent seuls.

## Utilisation

```bash
# 1. Mode automatique : essaie API REST -> Sitemap -> Scraping HTML.
#    Le plus rapide (~45 s), idéal pour un site simple ou pour un aperçu.
node src/index.js https://www.monsite.com/

# 2. Mode hybride (RECOMMANDÉ) : couverture de l'API + vrais titres du scraping.
node src/index.js https://www.monsite.com/ -s merge -o complet.csv

# 3. Scraping seul de la pagination des résultats de recherche.
node src/index.js "https://www.monsite.com/?s=" -s html -o monsite.csv

# 4. Sitemap avec les vrais titres (1 requête par URL, donc lent).
node src/index.js https://www.monsite.com/ -s sitemap --fetch-titles

# 5. Tester rapidement un site inconnu : on se limite aux 3 premières pages.
node src/index.js https://www.monsite.com/ --max-pages 3

# 6. Site fragile / hébergement lent : on espace les requêtes à 1 s.
node src/index.js https://www.monsite.com/ -s merge --delay 1000

# 7. Mode hybride quand la page de liste n'est pas "/?s=" (ex: le blog).
node src/index.js https://www.monsite.com/ -s merge --scrape-url https://www.monsite.com/blog/
```

### Options

| Option | Description | Défaut |
|---|---|---|
| `-o, --output <fichier>` | Fichier CSV de sortie | `wordpress-links.csv` |
| `-s, --strategy <nom>` | `auto` \| `api` \| `sitemap` \| `html` \| `merge` | `auto` |
| `--scrape-url <url>` | Mode `merge` : page de liste à scraper | `<url>/?s=` |
| `--max-pages <n>` | Limite les pages parcourues. API : `n` pages **par type de contenu** (100 entrées/page). Scraping : `n` pages **au total** | illimité |
| `--delay <ms>` | Pause entre deux requêtes | `300` |
| `--fetch-titles` | Sitemap : récupère les vrais `<title>` | désactivé |
| `-h, --help` | Aide | |

### Quelle stratégie choisir ?

| Ton besoin | La commande |
|---|---|
| Un export complet et fiable | `-s merge` |
| Juste les URLs, le plus vite possible | `-s api` |
| L'API REST est désactivée sur le site | `auto` (bascule seule sur le sitemap, puis le scraping) |
| Vérifier que le script marche sur un site | `--max-pages 3` |

## Les stratégies

| | Approche | Fonctionnement | Pagination |
|---|---|---|---|
| **A** | **API REST** | Détecte la forme de l'API (`/wp-json/` ou `?rest_route=` si les permaliens sont désactivés), découvre **tous** les types de contenu via `/wp/v2/types`, puis pagine chacun | `?page=N`, arrêt sur l'en-tête `x-wp-totalpages` |
| **B** | **Sitemap XML** | Lit d'abord la directive `Sitemap:` du **`robots.txt`** (méthode universelle, quel que soit le plugin SEO) ; à défaut, teste les chemins habituels. Les index de sitemaps sont dépliés récursivement | Toutes les sous-cartes sont listées dans l'index |
| **C** | **Scraping HTML** | Axios + Cheerio sur les pages de liste | Suit `a.page-numbers.next` / `rel="next"` / la pagination des thèmes blocs, avec repli sur `/page/N/` |
| **merge** | **Hybride A+C** *(recommandé)* | L'API pour la couverture, le scraping pour réparer les titres manquants | Cumule les deux |

En mode `auto`, on enchaîne A → B → C et on s'arrête à la première qui réussit. `merge` doit être demandé explicitement (`-s merge`) : c'est le plus complet mais le plus lent.

### Compatibilité

Le script vise **n'importe quel site WordPress**, sans configuration :

- **Types de contenu** — aucun type n'est codé en dur. Ils sont découverts via l'API, ce qui couvre les CPT de n'importe quel plugin (WooCommerce, Elementor, Jetpack, CPT maison…). Sur un site testé, 14 types ont été détectés automatiquement (`glossaire`, `formationwp`, `video`…).
- **Thèmes** — le parseur HTML reconnaît les thèmes classiques (`.entry-title`), les thèmes blocs / Gutenberg (`.wp-block-post-title`), Elementor (`.elementor-post__title`), et retombe sur `a[rel="bookmark"]` puis sur les titres d'`<article>`.
- **Plugins SEO** — le sitemap est découvert via le `robots.txt`, donc Yoast, Rank Math, All in One SEO et le sitemap natif de WordPress fonctionnent tous.
- **Permaliens désactivés** — l'API bascule automatiquement sur `?rest_route=`.
- **Sites sans pagination réelle** — si `/page/2/` renvoie la même page que `/page/1/`, le scraper le détecte (aucun lien nouveau) et s'arrête au lieu de boucler.

### Deux pièges rencontrés en conditions réelles

**1. Ne jamais se limiter à `posts` + `pages`.** Beaucoup de sites définissent des types de contenu personnalisés (CPT). Sur monsite.com, s'en tenir à `posts`/`pages` donne 2331 entrées ; découvrir les types via `/wp-json/wp/v2/types` (`devlog`, `projet`, `cmvl_video`, `parcours`…) en donne **5319**.

**2. Certains CPT n'ont pas de titre dans l'API.** Si leur déclaration WordPress n'inclut pas le support `title`, l'API renvoie les objets **sans aucun champ `title`** — c'est le cas des `devlog` et `projet` de monsite.com. Le script ne les jette pas : il déduit un titre du slug et **le signale**. Mais 1649 devlogs ont un slug purement numérique (`/devlogs/78977/`), donc un titre inutilisable. Leur vrai titre (« 4/5 Ateliers du parcours de bases ») est généré par le thème et n'existe **que dans le HTML** : c'est précisément la raison d'être du mode `merge`.

> **À noter :** un sitemap XML ne contient **que des URLs, jamais de titres**. Par défaut, l'approche B déduit le titre du slug. Avec `--fetch-titles`, on va chercher le vrai `<title>` de chaque page (le nom du site en suffixe est automatiquement retiré). Attention : le sitemap inclut aussi les **archives** (auteurs, tags, catégories), soit ~545 URLs qui ne sont pas du contenu.

## Étude de cas

Chiffres relevés sur un site réel (~5400 contenus, appelé ici `monsite.com`). Ils illustrent pourquoi le mode `merge` existe :

| Stratégie | Entrées | Durée | Qualité des titres |
|---|---|---|---|
| `api` | 5319 | ~45 s | 1649 devlogs titrés par un numéro |
| `html` | 4915 | ~5 min | Vrais titres, mais ~400 entrées manquantes |
| `sitemap --fetch-titles` | 5930 | très long | Inclut ~545 archives (hors contenu) |
| **`merge`** | **5393** | ~6 min | **Vrais titres partout** (11 exceptions) |

Le mode `merge` répare 2471 titres grâce au scraping et récupère 74 entrées que l'API ne voyait pas.

## Format de sortie

Séparateur `;`, colonnes `Titre;Lien`, encodage UTF-8 avec BOM (Excel s'ouvre sans casser les accents).

```csv
Titre;Lien
Contact;https://www.monsite.com/contact/
Forum communautaire de Monsite;https://www.monsite.com/forum/
"Titre; contenant un point-virgule";https://www.monsite.com/exemple/
```

Les titres sont nettoyés : entités HTML décodées (`&#8217;` → `’`, `&amp;` → `&`), balises résiduelles supprimées, espaces normalisés. Un titre contenant `;`, `"` ou un retour à la ligne est entouré de guillemets (RFC 4180). Les URLs en double sont supprimées.

## Usage responsable

Cet outil interroge un site tiers. Avant de l'utiliser sur un site qui ne vous appartient pas :

- respectez le `robots.txt` et les conditions d'utilisation du site ;
- gardez un `--delay` raisonnable (300 ms par défaut) pour ne pas surcharger le serveur ;
- privilégiez l'API REST ou le sitemap au scraping : c'est plus léger pour la cible ;
- le contenu extrait reste la propriété de son éditeur — les exports CSV sont d'ailleurs exclus du dépôt par le `.gitignore`.

## Architecture

```
src/
  index.js              # CLI + orchestration (cascade A -> B -> C, ou mode merge)
  http.js               # client Axios partagé (retry, User-Agent, timeout)
  csv.js                # génération/échappement du CSV (;)
  text.js               # décodage des entités HTML, nettoyage, normalisation d'URL
  parsers/
    list-page.js        # HTML -> {items, nextUrl}  (fonction pure, testable hors ligne)
  strategies/
    rest-api.js         # Approche A (découverte dynamique des types)
    sitemap.js          # Approche B
    html-scrape.js      # Approche C
    merge.js            # Hybride A+C
tests/
  parse-local.js        # test du parseur, sans réseau
  fixtures/
    liste-elementor.html  # page de liste WordPress/Elementor (100 % synthétique)
```

## Test hors ligne

Valide le parseur sans aucun accès réseau, sur un fixture synthétique qui reproduit une page de liste WordPress / Elementor paginée :

```bash
npm run test:local
```

```
Liens extraits : 12
Page suivante  : https://www.monsite.com/page/412/?s
✔ Tous les contrôles sont passés (12 assertions).
```

Le fixture contient volontairement des pièges — entité `&#8217;`, `&amp;`, `&eacute;`, balise `<em>`, espaces multiples, lien relatif `/cgu/`, et un titre contenant un `;` — afin de valider le nettoyage des titres, la résolution des URLs et l'échappement CSV.

## Licence

[MIT](LICENSE) © najibyla

Les contributions sont bienvenues : ouvrez une [issue](https://github.com/najibyla/wp-get-links-pagination/issues) ou une pull request.
