// Contrat attendu par Mire : identifiant, contribution, réglages, hôtes, textes ; adresses, langues et images des clients.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import createMetadata from '../src/metadata.mjs';
import { TEXT_CATALOGS } from '../src/texts.mjs';
import { IMAGE_HOSTS, fanartUrl, imageLanguage, imageUrl, wikidataUrl } from '../src/fanart.mjs';
import { fakeContext } from './helpers.mjs';

const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const manifest = read('mire-plugin.json');

test('manifeste : niveau code, fanart.tv, ses images et Wikidata (numéros des films), clé en réglage secret sans valeur par défaut', () => {
  assert.equal(manifest.id, 'mire.fanart');
  assert.equal(manifest.level, 'code');
  assert.deepEqual(manifest.permissions, { hosts: ['webservice.fanart.tv', ...IMAGE_HOSTS, 'www.wikidata.org'] });
  assert.deepEqual(manifest.contributes.metadata, [{ id: 'fanart', main: 'src/metadata.mjs', kinds: ['video'] }]);
  const byKey = Object.fromEntries(manifest.settings.map((s) => [s.key, s]));
  assert.deepEqual(Object.keys(byKey), ['key', 'language']);
  assert.equal(byKey.key.type, 'secret');
  assert.equal(byKey.language.default, 'auto');
  // Aucune clé dans le dépôt : aucun réglage secret n'a de valeur par défaut.
  assert.equal(byKey.key.default, undefined);
});

test('la fabrique rend la contribution déclarée', () => {
  const p = createMetadata(fakeContext().ctx);
  assert.equal(p.id, manifest.contributes.metadata[0].id);
  assert.deepEqual(p.kinds, ['video']);
});

test('textes : ceux du code sont ceux des catalogues i18n (section fanart) ; réglages et description à jour', () => {
  for (const lang of ['fr', 'en']) {
    const catalog = read(`i18n/${lang}.json`);
    assert.equal(catalog.meta.code, lang);
    assert.deepEqual(catalog.messages.fanart, TEXT_CATALOGS[lang]);
    for (const s of manifest.settings) assert.equal(typeof catalog.messages.settings[s.key].label, 'string', s.key);
  }
  // Le Centre dit d'emblée qu'une clé est nécessaire.
  assert.match(read('i18n/fr.json').messages.plugin.description, /clé d’API fanart\.tv/);
  assert.match(read('i18n/en.json').messages.plugin.description, /fanart\.tv API key/);
});

test('adresses : paramètres vides omis, clé en paramètre `api_key` ; Wikidata en JSON, jamais avec la clé', () => {
  assert.equal(fanartUrl('/movies/603', { api_key: 'k', x: '', y: null }), 'https://webservice.fanart.tv/v3/movies/603?api_key=k');
  assert.equal(fanartUrl('/tv/81189'), 'https://webservice.fanart.tv/v3/tv/81189');
  assert.equal(wikidataUrl({ action: 'wbsearchentities', search: 'Le Destin', limit: 10, x: '' }), 'https://www.wikidata.org/w/api.php?action=wbsearchentities&search=Le+Destin&limit=10&format=json');
});

test('images : en https sur un hôte déclaré seulement', () => {
  assert.equal(imageUrl('http://assets.fanart.tv/fanart/movies/603/movieposter/a.jpg'), 'https://assets.fanart.tv/fanart/movies/603/movieposter/a.jpg');
  assert.equal(imageUrl('https://exemple.org/a.jpg'), null);
  assert.equal(imageUrl('https://webservice.fanart.tv/a.jpg'), null);
  assert.equal(imageUrl('/fanart/a.jpg'), null);
  assert.equal(imageUrl(undefined), null);
});

test('langue des images : réglage fixé, sinon langue de l’interface ; illisible → anglais', () => {
  assert.equal(imageLanguage('auto', 'fr'), 'fr');
  assert.equal(imageLanguage(undefined, 'fr-BE'), 'fr');
  assert.equal(imageLanguage('', 'en-US'), 'en');
  assert.equal(imageLanguage(' DE ', 'fr'), 'de');
  assert.equal(imageLanguage('pt-BR', 'fr'), 'pt');
  assert.equal(imageLanguage('auto', '!!'), 'en');
});
