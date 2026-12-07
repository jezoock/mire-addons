# mire-addons — consignes pour les agents

Ce fichier est lu tel quel par plusieurs outils (Claude Code par `CLAUDE.md`, Gemini par `.gemini/settings.json`,
et ceux qui lisent `AGENTS.md`). Il se suffit à lui-même : tout ce qu'il faut pour travailler ici est dans ce dépôt.

## Ce dépôt

Le dépôt officiel des plugins de **Mire** (application Electron : lecteur multimédia, streaming, télévision, jeux ;
dépôt `jezoock/mire`). Il contient les sources des plugins, la copie du SDK qui définit leur contrat, et la chaîne qui
les valide, les empaquette et publie un index signé que Mire lit.

- `plugins/<id>/` : un plugin par dossier, nommé d'après son identifiant ; un espace de travail npm.
- `sdk/` : copie versionnée de `@mire/plugin-sdk` (contrat des plugins). **Ne pas la modifier à la main** : un test
  le refuse. On corrige le SDK dans Mire, puis `npm run update-sdk -- <sha du commit de Mire>`.
- `scripts/` : validation, empaquetage, index signé, publication, clés ; `scripts/lib/` : leur code commun.
- `test/` : tests (`node:test`) ; un plugin peut avoir les siens dans `plugins/<id>/test/`. `test/fixtures/` : plugins
  d'essai de la chaîne (espaces de travail, jamais publiés), dont `org.exemple.construit`, le modèle d'un plugin
  construit avec une dépendance npm.
- `docs/ecrire-un-plugin.md` : pas à pas ; `docs/index-format.md` : format de l'index, des paquets, signature,
  chaîne de publication.
- `repository.json` : nom du dépôt et mode officiel ; `keys/` : clés **publiques** de signature.
- `package-lock.json` : verrou unique de toutes les dépendances ; `install-scripts.json` : décision, paquet par paquet,
  sur les scripts d'installation ; `.npmrc` : aucun script d'installation, versions exactes.

## Où trouver le contrat des plugins

- Manifeste `mire-plugin.json` : types dans `sdk/src/manifest.ts`, schéma JSON dans
  `sdk/schema/mire-plugin.schema.json`, règles dans `sdk/src/validate.ts` et `sdk/src/validate-dir.ts`.
- Contributions de code (`ElementSource`, `Tagger`, `MetadataProvider`…) : `sdk/src/contributions.ts` ; contexte
  d'un plugin (`http`, `files`, `storage`, `settings`, `log`, `events`) : `sdk/src/context.ts` ; éléments :
  `sdk/src/element.ts` ; cibles : `sdk/src/targets.ts`.
- `sdk/README.md` résume le tout ; `sdk/source.json` donne le commit de Mire copié.

## Périmètre d'un plugin

- Une tâche = un plugin (ou une version d'un plugin) = une PR. On ne touche ni à `sdk/`, ni à `scripts/`, ni à la CI
  pour publier un plugin.
- Identifiant en notation inversée ; le préfixe `mire.` est réservé à ce dépôt (officiel).
- Niveaux (décision D-18 de Mire), vérifiés par le validateur :
  - `data` : seulement des fichiers de données (JSON, images, sons, polices, jetons de couleurs) ; aucun `main`,
    aucune permission ;
  - `code` : du JavaScript qui n'utilise que le contexte fourni par Mire ; il tourne dans un hôte isolé, sans Node
    ni réseau direct ; chaque hôte Internet est déclaré dans `permissions.hosts` ;
  - `privileged` : code dans le processus principal de Mire (réseau local, programmes, vues web, suppression de
    fichiers, extensions des vues web, téléchargements). Réservé aux cas où rien d'autre ne suffit ; à justifier
    dans la PR.
- Toujours le niveau le plus bas possible, et les permissions les plus étroites.
- Textes : `i18n/en.json` et `i18n/fr.json` obligatoires ici (format des catalogues de Mire : `meta`, `messages`) ;
  `plugin.name`, et `plugin.description` conseillé.
- Toute modification publiée change la `version` du manifeste (semver). Une version publiée ne change jamais : la CI
  refuse de republier une version dont le contenu diffère.
- `package.json` du plugin : `name` = identifiant, `private: true`, pas de `version` (elle est dans le manifeste),
  `files` = ce qui part dans le paquet, `devDependencies: { "@mire/plugin-sdk": "<version de sdk/>" }`.
- Le paquet ne contient que `files` (plus le manifeste), jamais `node_modules`. Pour un plugin construit, `files` liste
  la **sortie** (`dist/`…), pas les sources : validation, tests, paquet et publication portent sur elle.

## Dépendances npm d'un plugin

Par défaut, aucune : un plugin `data` n'en a jamais, et un plugin de code s'en passe tant qu'il le peut (D-03 de
Mire). Une dépendance est permise à un plugin `code` ou `privileged` quand elle évite de réécrire un code important
et éprouvé (le moteur de filtres du bloqueur, WebTorrent…). Règles (vérifiées par `npm run validate`) :

- `dependencies` : ce que la construction **intègre** au paquet (le code livré) ; `devDependencies` : les outils
  (esbuild, tests), jamais livrés. Pas de `optionalDependencies`, `peerDependencies` ni `bundleDependencies`.
- Versions **exactes** du registre npm (`"1.2.3"`, pas `^1.2.3`, ni git, ni fichier). Le verrou de la racine
  (`package-lock.json`) les fixe avec leurs dépendances et leur empreinte sha512 ; `npm install` dans le dépôt le met
  à jour, et la PR le contient.
- Des `dependencies` imposent un script `build` qui les intègre en un module (esbuild : `bundle: true`,
  `format: 'esm'`) ; le validateur suit les imports depuis chaque `main` du paquet : niveau `code`, imports relatifs
  seulement (le Worker isolé de Mire n'a ni Node ni `node_modules`, `require` n'existe pas) ; niveau `privileged`,
  en plus les modules de Node et `electron`.
- Scripts d'installation : jamais lancés (`ignore-scripts=true`, `npm ci --ignore-scripts`). Un paquet du verrou qui
  en a un doit être cité dans `install-scripts.json` avec `"run": false` (inutile, et pourquoi) ou `"run": true`
  (indispensable, et pourquoi) ; seuls ces derniers tournent (`npm run install-scripts`), jamais dans le job qui signe.
- La construction intègre aussi les licences des dépendances (`dist/THIRD-PARTY-LICENSES.txt`, voir le plugin
  d'essai).

Justifier dans la PR : pourquoi la dépendance (ce qu'elle évite d'écrire), sa licence, son poids dans le paquet, ses
dépendances à elle (`npm ls --all --workspace <id>`), ses scripts d'installation. Auditer : `npm audit` (failles
connues), le diff de `package-lock.json` (nouveaux paquets, provenance `registry.npmjs.org`), la sortie construite
(`dist/`, lisible : pas de minification) et `npm run check:published`.

Reproductibilité : la même source donne le même paquet (archive sans date ni ordre variable, `SOURCE_DATE_EPOCH`
fixé par `npm run build`). Une mise à jour du verrou peut changer la sortie d'un plugin construit sans toucher à ses
sources : `npm run check:published` (dans la CI) la compare alors aux versions déjà publiées, et il faut augmenter la
version.

## Commandes

Node 22.18 ou plus (le SDK est en TypeScript, exécuté directement par Node). La chaîne elle-même (`scripts/`, `sdk/`)
n'a aucune dépendance externe ; seuls les plugins construits en ont (voir ci-dessus).

- `npm ci` (ou `npm install` pour changer une dépendance) : relie les espaces de travail et installe les dépendances
  des plugins construits, sans script d'installation ; rien n'est téléchargé pour les autres.
- `npm run install-scripts` : lance les seuls scripts d'installation permis (`install-scripts.json`).
- `npm run build` : construit les plugins (et plugins d'essai) qui ont un script `build`. **Avant** validation, tests,
  empaquetage.
- `npm run validate` : valide tous les plugins (SDK + règles du dépôt) ; `npm run validate -- plugins/<id>` pour un
  seul. Dans un dossier de plugin : `npm run validate` (outil `mire-plugin` du SDK).
- `npm test` : tous les tests.
- `npm run pack` : paquets `.tgz` et `SHA256SUMS` dans `dist/packages/`.
- `npm run index:test` : toute la chaîne de publication dans `dist/test-repo/`, signée par une clé de test jetable ;
  `npm run index:test -- --out <dossier> <dossier de plugin>…` pour certains plugins (le plugin construit d'essai).
- `npm run check:published` : compare chaque plugin (construit) aux versions déjà publiées (lecture publique).
- `node scripts/verify-index.mjs <index.json ou adresse> --key <clé publique> [--packages] [--official]` : vérifie
  un index comme le fera Mire.
- `npm run update-sdk -- <sha>` (ou `-- --from <clone de Mire>`) : met à jour `sdk/`.
- `npm run publish:packages -- <dossier des paquets>`, puis `npm run publish:index` : publication réelle (Releases,
  puis index signé) ; **réservées à la CI** sur `main`.

## Sécurité

- Jamais de clé privée, de jeton ou de secret dans le dépôt, dans un test, dans un journal ou dans une PR. La clé de
  signature est le secret `MIRE_ADDONS_SIGNING_KEY` de la CI ; les tests génèrent leurs propres clés à la volée.
  `npm run keygen` refuse d'écrire dans le dépôt.
- Ne pas affaiblir la chaîne : rien n'est signé sans avoir été relu depuis l'endroit où Mire le téléchargera
  (empreinte, manifeste) ; la publication ne tourne que sur `main` ; les actions de la CI sont épinglées par SHA de
  commit et chaque job a les permissions minimales (`contents: write` pour les seuls `publier` et `signer`).
- **Aucun job qui écrit ou a un secret n'exécute de code tiers** : construction, scripts d'installation et outils des
  plugins tournent dans `verifier` et `construire`, en lecture seule. `construire` passe les paquets en artefact de ce
  passage à `publier` (Releases, sans clé), qui les relit (empreintes, manifeste identique aux sources) ; `signer`
  (seul job avec la clé) refuse un paquet dont l'empreinte a changé depuis l'index précédent. Ne jamais ajouter de
  construction, de script d'installation ni d'outil tiers à `publier` ou `signer` (un test le refuse). Toujours
  `npm ci --ignore-scripts` en CI.
- Un plugin de données ne contient que des adresses `https:` et aucun HTML interprété. Un plugin de code n'appelle
  que les hôtes déclarés.
- Toute nouvelle dépendance (même de développement) se justifie dans la PR (décision D-03 de Mire : minimiser les
  dépendances), selon « Dépendances npm d'un plugin ». Un plugin qui a besoin d'une construction déclare la sienne
  (esbuild…) dans ses `devDependencies` ; la chaîne n'en ajoute aucune.

## Conventions

- Français pour la documentation, les commentaires et les messages des scripts ; textes destinés à l'utilisateur de
  Mire : simples, sans jargon, en français et en anglais.
- Style : 2 espaces, guillemets simples, points-virgules, fonctions courtes ; commentaires pour le « pourquoi ».
- Branche par tâche, PR vers `main`, titre qui commence par l'identifiant de la tâche du plan de Mire quand il y en
  a un (`P5-06 — …`). Ne pas fusionner soi-même.
