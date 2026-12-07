# Écrire un plugin, pas à pas

On part du plugin d'exemple, `plugins/mire.exemple.donnees/` : un plugin de **données seules** qui ajoute un pack
vide. Le contrat complet (manifeste, contributions, contexte) est dans `sdk/` (voir `sdk/README.md`).

## 1. Copier l'exemple

```sh
cp -r plugins/mire.exemple.donnees plugins/org.exemple.monplugin
```

Le dossier porte l'identifiant du plugin : notation inversée, en minuscules. Dans ce dépôt (officiel), on choisit un
identifiant `mire.<domaine>.<nom>` ; un dépôt tiers ne peut pas utiliser le préfixe `mire.`.

## 2. Le manifeste : `mire-plugin.json`

```json
{
  "$schema": "../../sdk/schema/mire-plugin.schema.json",
  "id": "mire.exemple.donnees",
  "version": "1.0.0",
  "engines": { "mire": "^1.0.0" },
  "level": "data",
  "contributes": { "packs": [{ "id": "exemple", "file": "packs/exemple.json" }] },
  "i18n": "i18n/"
}
```

- `id` : le nom du dossier.
- `version` : `1.0.0` pour une première publication, puis à augmenter à chaque changement publié.
- `engines.mire` : les versions de Mire compatibles.
- `level` : `data` tant que le plugin ne contient que des fichiers ; `code` ou `privileged` pour du JavaScript
  (voir le README, « Niveaux de confiance »).
- `contributes` : ce que le plugin ajoute. Une contribution de données a un `id` et un `file` ; une contribution de
  code a un `main`. La liste des natures est dans `sdk/src/manifest.ts`.
- `permissions`, `dependencies`, `settings` : facultatifs (un plugin `data` ne demande aucune permission).

Le champ `$schema` donne la complétion dans les éditeurs.

## 3. Les fichiers de données

Ici `packs/exemple.json`. Le cœur de Mire lit et valide ces fichiers : seulement des données, adresses `https:`
seulement, aucun HTML.

## 4. Les textes : `i18n/en.json` et `i18n/fr.json`

```json
{
  "meta": { "code": "fr", "name": "Français", "app": "1.0.0" },
  "messages": {
    "plugin": {
      "name": "Plugin d'exemple",
      "description": "Un plugin de données seules qui montre comment les plugins sont publiés."
    }
  }
}
```

L'anglais et le français sont obligatoires dans ce dépôt. Les tags, infos et réglages déclarés ont aussi leurs textes
(`tags.<id>`, `infos.<id>`, `settings.<clé>.label`) : le validateur dit lesquels manquent.

## 5. `package.json`

```json
{
  "name": "mire.exemple.donnees",
  "private": true,
  "files": ["mire-plugin.json", "i18n/", "packs/"],
  "scripts": { "validate": "mire-plugin validate . --official" },
  "devDependencies": { "@mire/plugin-sdk": "0.1.0" }
}
```

- `name` : l'identifiant ; `private: true` (un plugin ne va pas sur npm) ; pas de `version`.
- `files` : tout ce qui part dans le paquet. Le manifeste, les fichiers déclarés et les catalogues doivent y être.
- Pas d'autre dépendance que le SDK, sauf pour un plugin construit (voir « Plugin construit » plus bas).

## 6. Valider, tester, empaqueter

```sh
npm install                 # relie le nouvel espace de travail
npm run build               # seulement utile aux plugins construits (voir plus bas), mais toujours avant la suite
npm run validate            # tous les plugins
npm test
npm run pack                # dist/packages/<id>-<version>.tgz et SHA256SUMS
npm run index:test          # chaîne complète, signée par une clé de test
```

## Plugin construit, avec des dépendances npm

Un plugin de code peut s'appuyer sur un paquet npm quand cela évite de réécrire un code important et éprouvé (moteur
de filtres d'un bloqueur de publicités, client BitTorrent…). Jamais un plugin `data`. Le modèle complet est
`test/fixtures/org.exemple.construit/` : un tag automatique qui utilise `escape-string-regexp`, construit par esbuild.

Le paquet ne contient jamais `node_modules` : la construction **intègre** les dépendances au code livré (bundle), et
`files` liste la sortie, pas les sources.

```json
{
  "name": "mire.exemple.construit",
  "private": true,
  "files": ["mire-plugin.json", "i18n/", "dist/"],
  "scripts": { "build": "node build.mjs", "validate": "mire-plugin validate . --official" },
  "dependencies": { "escape-string-regexp": "5.0.0" },
  "devDependencies": { "@mire/plugin-sdk": "0.1.0", "esbuild": "0.28.2" }
}
```

- `dependencies` : ce que la construction intègre (le code livré) ; `devDependencies` : les outils, jamais livrés.
  Versions exactes. `npm install <paquet> --workspace plugins/<id>` les ajoute (exactes, grâce à `.npmrc`) et met à
  jour le verrou commun, `package-lock.json`, à joindre à la PR.
- `main` du manifeste : la sortie (`"main": "dist/tagger.mjs"`), un module ESM.
- `build.mjs` : esbuild avec `bundle: true`, `format: 'esm'`, et `platform: 'neutral'` pour un plugin `code` (aucun
  module de Node : la construction échoue si une dépendance en demande un) ou `platform: 'node'` pour un plugin
  `privileged` (modules de Node et `electron` laissés en `import`, via `external: ['electron']` ; si une dépendance
  est en CommonJS, la bannière `import { createRequire } from 'node:module'; const require =
  createRequire(import.meta.url);` lui rend `require`, sinon le validateur avertit). Pas de
  minification : la sortie reste lisible pour l'audit. Le modèle écrit aussi `dist/THIRD-PARTY-LICENSES.txt`, les
  licences des paquets intégrés.
- Ses tests portent sur la sortie (`import('../dist/…')`) : `npm run build` avant `npm test`.

Ce que vérifie `npm run validate`, en plus : versions exactes, script `build` présent, pas de `node_modules` dans le
paquet, imports du code (niveau `code` : fichiers relatifs du paquet seulement, pas de `require` ; `privileged` : en
plus `node:…` et `electron`), et le verrou (paquets du registre npm avec empreinte, scripts d'installation décidés
dans `install-scripts.json`). Aucun script d'installation ne tourne (`ignore-scripts`) : si un paquet en a un, le
citer dans `install-scripts.json` avec `"run": false` et la raison, ou `"run": true` s'il est indispensable (module
natif), à justifier dans la PR.

Une version publiée ne change jamais, même construite : mettre à jour une dépendance (ou esbuild) change la sortie,
donc demande une nouvelle version. La CI le vérifie dès la PR (`npm run check:published`).

## Pack de langue

Un pack de langue traduit l'interface de Mire : un plugin de niveau `data` avec une contribution `languages`, qui
désigne un catalogue au format de ceux de Mire. Format, identifiant de la contribution et outils
(`mire-plugin i18n init`, `mire-plugin i18n check`) : section « Pack de langue » de `sdk/README.md`.

Dans ce dépôt, `npm run validate` lance pour chaque pack `mire-plugin validate <dossier> --official` puis
`mire-plugin i18n check <dossier> --official`, contre le catalogue anglais de la version de Mire du SDK
(`sdk/reference/en.json`). Les deux doivent réussir : un texte que Mire écarterait (variables ou forme différentes
de l'anglais, texte refusé) bloque la PR ; une clé que Mire ne connaît pas est un simple avertissement. Exemple :
`plugins/mire.lang.fr/`.

## 7. Publier

Ouvrir une PR : la CI refait ces vérifications. À la fusion sur `main`, elle publie la version (Release
`<id>@<version>`) et met à jour l'index signé. Pour publier un changement plus tard : modifier, augmenter `version`,
nouvelle PR.
