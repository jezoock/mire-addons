// Contrat attendu par Mire : identifiant, contribution, réglage, hôtes, textes ; images et noms de fichiers d'animation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import createMetadata, { looksLikeEpisode } from '../src/metadata.mjs';
import { IMAGE_HOSTS, imageUrl, titleStyle } from '../src/anilist.mjs';
import { TEXT_CATALOGS } from '../src/texts.mjs';
import { fakeContext } from './helpers.mjs';

const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const manifest = read('mire-plugin.json');

test('manifeste : niveau code, sans clé, seuls les hôtes d’AniList, un réglage de titres', () => {
  assert.equal(manifest.id, 'mire.anilist');
  assert.equal(manifest.level, 'code');
  assert.deepEqual(manifest.permissions, { hosts: ['graphql.anilist.co', ...IMAGE_HOSTS] });
  assert.deepEqual(manifest.contributes.metadata, [{ id: 'anilist', main: 'src/metadata.mjs', kinds: ['video'] }]);
  assert.deepEqual(manifest.settings, [{ key: 'titles', type: 'choice', default: 'romaji', options: ['romaji', 'english', 'native'] }]);
});

test('la fabrique rend la contribution déclarée', () => {
  const p = createMetadata(fakeContext().ctx);
  assert.equal(p.id, manifest.contributes.metadata[0].id);
  assert.deepEqual(p.kinds, ['video']);
  assert.equal(p.requires, undefined);
});

test('textes : ceux du code sont ceux des catalogues i18n (section anilist) ; options du réglage traduites', () => {
  for (const lang of ['fr', 'en']) {
    const catalog = read(`i18n/${lang}.json`);
    assert.equal(catalog.meta.code, lang);
    assert.deepEqual(catalog.messages.anilist, TEXT_CATALOGS[lang]);
    assert.equal(typeof catalog.messages.settings.titles.label, 'string');
    for (const o of manifest.settings[0].options) assert.equal(typeof catalog.messages.settings.titles.options[o], 'string', o);
  }
  assert.match(read('i18n/fr.json').messages.plugin.description, /Aucune clé/);
  assert.match(read('i18n/en.json').messages.plugin.description, /No key/);
});

test('images : https sur un hôte déclaré seulement ; réglage des titres : valeur inconnue → romaji', () => {
  assert.equal(imageUrl('http://s4.anilist.co/a.jpg'), 'https://s4.anilist.co/a.jpg');
  assert.equal(imageUrl('https://s4.anilist.co/a.jpg'), 'https://s4.anilist.co/a.jpg');
  assert.equal(imageUrl('https://img.exemple.org/a.jpg'), null);
  assert.equal(imageUrl(null), null);
  assert.equal(titleStyle('english'), 'english');
  assert.equal(titleStyle('native'), 'native');
  assert.equal(titleStyle('autre'), 'romaji');
  assert.equal(titleStyle(undefined), 'romaji');
});

test('noms d’épisodes : S01E03, groupe entre crochets, « Titre - 05 » ; pas les films', () => {
  for (const name of ['Show.S02E10.mkv', '[Groupe] Titre 05 [1080p].mkv', 'Titre - 05.mkv', 'Titre - 05v2 [x264]', 'Titre - 12']) assert.equal(looksLikeEpisode(name), true, name);
  for (const name of ['Le.Fabuleux.Destin.2001.1080p.mkv', 'Blade Runner 2049', 'Film - Suite', '', undefined]) assert.equal(looksLikeEpisode(name), false, String(name));
});
