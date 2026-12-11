import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CATEGORY_ASSETS,
  formatKanjiIndex,
  PAPER_BACKGROUNDS,
  resolveCategoryAsset,
  resolvePaperBackground,
  SVG_ORNAMENTS,
} from '../dist/assets.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_DIR = path.dirname(HERE);
const DIST_DIR = path.join(PLUGIN_DIR, 'dist');
const ASSETS_DIR = path.join(DIST_DIR, 'assets');

const MAX_WEBP_BYTES = 350 * 1024;
const MAX_TOTAL_ASSETS_BYTES = 3 * 1024 * 1024;
const FORBIDDEN_SVG_PATTERNS = [/style\s*=/i, /<style\b/i, /<script\b/i, /\bdata:/i, /\bblob:/i];

function walkAssets(dir, base = '') {
  const results = [];
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const rel = base ? `${base}/${name}` : name;
    const st = statSync(full);
    if (st.isDirectory()) {
      results.push(...walkAssets(full, rel));
    } else {
      results.push({ rel, full, size: st.size });
    }
  }
  return results;
}

function resolveDistAsset(relFromDist) {
  assert.equal(typeof relFromDist, 'string');
  assert.ok(relFromDist.startsWith('./assets/'), `Chemin inattendu : ${relFromDist}`);
  return path.join(DIST_DIR, relFromDist.slice(2));
}

describe('assets visuels de mire.theme.sumi', () => {
  it('tous les chemins déclarés dans PAPER_BACKGROUNDS, SVG_ORNAMENTS et CATEGORY_ASSETS existent dans dist/', () => {
    const referenced = new Set();

    for (const [paper, relPath] of Object.entries(PAPER_BACKGROUNDS)) {
      const absPath = resolveDistAsset(relPath);
      assert.ok(statSync(absPath).isFile(), `Fond papier manquant (${paper}) : ${absPath}`);
      referenced.add(absPath);
    }

    for (const [name, relPath] of Object.entries(SVG_ORNAMENTS)) {
      const absPath = resolveDistAsset(relPath);
      assert.ok(statSync(absPath).isFile(), `Ornement SVG manquant (${name}) : ${absPath}`);
      referenced.add(absPath);
    }

    const expectedCategories = ['movies', 'series', 'music', 'games', 'tv', 'streaming', 'images', 'lists', 'default'];
    assert.deepEqual(Object.keys(CATEGORY_ASSETS), expectedCategories);

    for (const [cat, entry] of Object.entries(CATEGORY_ASSETS)) {
      assert.equal(entry.id, cat);
      for (const field of ['hero', 'crest', 'accent', 'accentSoft', 'accentDark', 'cyberGlow']) {
        assert.equal(typeof entry[field], 'string', `Champ ${field} invalide sur ${cat}`);
        assert.ok(entry[field].length > 0, `Champ ${field} vide sur ${cat}`);
      }
      const heroAbs = resolveDistAsset(entry.hero);
      const crestAbs = resolveDistAsset(entry.crest);
      assert.ok(statSync(heroAbs).isFile(), `Hero manquant (${cat}) : ${heroAbs}`);
      assert.ok(statSync(crestAbs).isFile(), `Emblème SVG manquant (${cat}) : ${crestAbs}`);
      referenced.add(heroAbs);
      referenced.add(crestAbs);
    }

    assert.equal(referenced.size, 3 + 5 + 8 + 9, '25 ressources distinctes attendues (3 bg + 8 hero + 14 svg)');
  });

  it('chaque .webp possède un en-tête RIFF/WEBP valide et respecte le plafond de 350 KiB', () => {
    const files = walkAssets(ASSETS_DIR);
    const webps = files.filter((f) => f.rel.endsWith('.webp'));
    assert.equal(webps.length, 11, '11 fichiers .webp attendus (3 bg + 8 hero)');

    for (const file of webps) {
      const bytes = readFileSync(file.full);
      assert.equal(bytes.subarray(0, 4).toString('ascii'), 'RIFF', `${file.rel} : signature RIFF absente`);
      assert.equal(bytes.subarray(8, 12).toString('ascii'), 'WEBP', `${file.rel} : signature WEBP absente`);
      assert.ok(file.size <= MAX_WEBP_BYTES, `${file.rel} dépasse 350 KiB (${file.size} o)`);
    }
  });

  it('le poids total de dist/assets/ reste sous 3 MiB et tous les chemins d’archive font moins de 100 octets UTF-8', () => {
    const files = walkAssets(ASSETS_DIR);
    let totalBytes = 0;

    for (const file of files) {
      totalBytes += file.size;
      const archivePath = `package/dist/assets/${file.rel}`;
      const byteLen = Buffer.byteLength(archivePath, 'utf8');
      assert.ok(byteLen < 100, `Chemin d’archive trop long (${byteLen} o) : ${archivePath}`);
    }

    assert.ok(totalBytes <= MAX_TOTAL_ASSETS_BYTES, `Poids total dist/assets/ excessif : ${totalBytes} o`);
  });

  it('tous les fichiers .svg sont valides et strictement conformes CSP', () => {
    const files = walkAssets(ASSETS_DIR);
    const svgs = files.filter((f) => f.rel.endsWith('.svg'));
    assert.equal(svgs.length, 14, '14 fichiers .svg attendus (5 ornements + 9 emblèmes)');

    for (const file of svgs) {
      const text = readFileSync(file.full, 'utf8');
      assert.ok(text.includes('<svg'), `${file.rel} : balise <svg absente`);
      assert.ok(text.includes('</svg>'), `${file.rel} : balise </svg> absente`);
      assert.ok(text.includes('viewBox='), `${file.rel} : viewBox absent`);
      for (const pattern of FORBIDDEN_SVG_PATTERNS) {
        assert.equal(pattern.test(text), false, `${file.rel} contient un motif CSP interdit (${pattern})`);
      }
    }
  });
});

describe('résolveurs de fonds papier, catégories et index kanji', () => {
  it('resolvePaperBackground normalise et retombe sur sakura', () => {
    assert.equal(resolvePaperBackground('sakura'), PAPER_BACKGROUNDS.sakura);
    assert.equal(resolvePaperBackground('celadon'), PAPER_BACKGROUNDS.celadon);
    assert.equal(resolvePaperBackground('crepuscule'), PAPER_BACKGROUNDS.crepuscule);
    assert.equal(resolvePaperBackground(' CELADON '), PAPER_BACKGROUNDS.celadon);
    assert.equal(resolvePaperBackground('Crépuscule'), PAPER_BACKGROUNDS.crepuscule);
    assert.equal(resolvePaperBackground('inconnu'), PAPER_BACKGROUNDS.sakura);
    assert.equal(resolvePaperBackground(''), PAPER_BACKGROUNDS.sakura);
    assert.equal(resolvePaperBackground(null), PAPER_BACKGROUNDS.sakura);
    assert.equal(resolvePaperBackground(undefined), PAPER_BACKGROUNDS.sakura);
    assert.equal(resolvePaperBackground(42), PAPER_BACKGROUNDS.sakura);
  });

  it('resolveCategoryAsset couvre les 9 catégories, list:*, icônes, mots-clés FR/EN et replis sûrs', () => {
    assert.equal(resolveCategoryAsset(null), CATEGORY_ASSETS.default);
    assert.equal(resolveCategoryAsset(undefined), CATEGORY_ASSETS.default);
    assert.equal(resolveCategoryAsset({}), CATEGORY_ASSETS.default);
    assert.equal(resolveCategoryAsset({ id: 'unknown', name: 'Divers' }), CATEGORY_ASSETS.default);

    // Priorité absolue à list:*
    assert.equal(resolveCategoryAsset({ id: 'list:favorites', name: 'Mes Films', icon: 'movie' }), CATEGORY_ASSETS.lists);
    assert.equal(resolveCategoryAsset({ id: 'LIST:42', name: 'À voir' }), CATEGORY_ASSETS.lists);

    // Pages officielles Mire (dont series qui déclare icon: "tv")
    assert.equal(resolveCategoryAsset({ id: 'movies', name: 'Films', icon: 'movie' }), CATEGORY_ASSETS.movies);
    assert.equal(resolveCategoryAsset({ id: 'series', name: 'Séries', icon: 'tv' }), CATEGORY_ASSETS.series);
    assert.equal(resolveCategoryAsset({ id: 'music', name: 'Musique', icon: 'music' }), CATEGORY_ASSETS.music);
    assert.equal(resolveCategoryAsset({ id: 'games', name: 'Jeux', icon: 'game' }), CATEGORY_ASSETS.games);
    assert.equal(resolveCategoryAsset({ id: 'tv', name: 'Télévision', icon: 'antenna' }), CATEGORY_ASSETS.tv);
    assert.equal(resolveCategoryAsset({ id: 'streaming', name: 'Streaming', icon: 'stream' }), CATEGORY_ASSETS.streaming);
    assert.equal(resolveCategoryAsset({ id: 'images', name: 'Images', icon: 'image' }), CATEGORY_ASSETS.images);

    // Mots-clés bilingues FR / EN via icon ou name
    assert.equal(resolveCategoryAsset({ id: 'c1', name: 'Cinéma du soir' }), CATEGORY_ASSETS.movies);
    assert.equal(resolveCategoryAsset({ id: 'c2', name: 'Ma sélection', icon: 'film' }), CATEGORY_ASSETS.movies);
    assert.equal(resolveCategoryAsset({ id: 'c3', name: 'Anime & Séries TV', icon: 'tv' }), CATEGORY_ASSETS.series);
    assert.equal(resolveCategoryAsset({ id: 'c4', name: 'Shows', icon: 'tv-series' }), CATEGORY_ASSETS.series);
    assert.equal(resolveCategoryAsset({ id: 'c5', name: 'Albums & Chansons' }), CATEGORY_ASSETS.music);
    assert.equal(resolveCategoryAsset({ id: 'c6', name: 'Audio lossless', icon: 'audio' }), CATEGORY_ASSETS.music);
    assert.equal(resolveCategoryAsset({ id: 'c7', name: 'ROMs Console & Arcade' }), CATEGORY_ASSETS.games);
    assert.equal(resolveCategoryAsset({ id: 'c8', name: 'Jeux rétro' }), CATEGORY_ASSETS.games);
    assert.equal(resolveCategoryAsset({ id: 'c9', name: 'Chaînes Télé Live' }), CATEGORY_ASSETS.tv);
    assert.equal(resolveCategoryAsset({ id: 'c10', name: 'Replay & VOD Web' }), CATEGORY_ASSETS.streaming);
    assert.equal(resolveCategoryAsset({ id: 'c11', name: 'Galerie Photo' }), CATEGORY_ASSETS.images);
    assert.equal(resolveCategoryAsset({ id: 'c12', name: 'Pictures' }), CATEGORY_ASSETS.images);
    assert.equal(resolveCategoryAsset({ id: 'c13', name: 'Ma Watchlist Favoris' }), CATEGORY_ASSETS.lists);
    assert.equal(resolveCategoryAsset({ id: 'c14', name: 'Liste de lecture' }), CATEGORY_ASSETS.lists);

    // Pas de faux positif sur sous-chaînes courtes (rom dans Romance, show dans Slideshow)
    assert.equal(resolveCategoryAsset({ id: 'c15', name: 'Romance' }), CATEGORY_ASSETS.default);
    assert.equal(resolveCategoryAsset({ id: 'c16', name: 'Slideshow' }), CATEGORY_ASSETS.default);
  });

  it('formatKanjiIndex formate 1..99 et retombe sur 〇〇 hors bornes', () => {
    assert.equal(formatKanjiIndex(1), '〇一');
    assert.equal(formatKanjiIndex(2), '〇二');
    assert.equal(formatKanjiIndex(9), '〇九');
    assert.equal(formatKanjiIndex(10), '一〇');
    assert.equal(formatKanjiIndex(11), '一一');
    assert.equal(formatKanjiIndex(15), '一五');
    assert.equal(formatKanjiIndex(23), '二三');
    assert.equal(formatKanjiIndex(99), '九九');

    assert.equal(formatKanjiIndex(0), '〇〇');
    assert.equal(formatKanjiIndex(-3), '〇〇');
    assert.equal(formatKanjiIndex(100), '〇〇');
    assert.equal(formatKanjiIndex(1.5), '〇〇');
    assert.equal(formatKanjiIndex(Number.NaN), '〇〇');
    assert.equal(formatKanjiIndex(Number.POSITIVE_INFINITY), '〇〇');
    assert.equal(formatKanjiIndex('1'), '〇〇');
    assert.equal(formatKanjiIndex(null), '〇〇');
    assert.equal(formatKanjiIndex(undefined), '〇〇');
  });
});
