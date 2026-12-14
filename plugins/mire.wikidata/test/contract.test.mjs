// Contrat attendu par Mire : identifiant, contribution, réglage, hôtes (un par langue de Wikipédia, pas de joker),
// textes ; adresses, langues et images des clients.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import createMetadata from '../src/metadata.mjs';
import { TEXT_CATALOGS } from '../src/texts.mjs';
import { IMAGE_HOSTS, WIKI_LANGUAGES, apiUrl, imageUrl, summaryUrl, wikiLanguage } from '../src/wiki.mjs';
import { fakeContext } from './helpers.mjs';

const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const manifest = read('mire-plugin.json');

test('manifeste : niveau code, un hôte par langue de Wikipédia, Wikidata et les images, aucun joker, aucune clé', () => {
  assert.equal(manifest.id, 'mire.wikidata');
  assert.equal(manifest.level, 'code');
  assert.deepEqual(manifest.permissions.hosts, ['www.wikidata.org', ...WIKI_LANGUAGES.map((l) => `${l}.wikipedia.org`), ...IMAGE_HOSTS]);
  assert.ok(manifest.permissions.hosts.every((h) => !h.includes('*')));
  assert.deepEqual(manifest.contributes.metadata, [{ id: 'wikidata', main: 'src/metadata.mjs', kinds: ['video'] }]);
  assert.deepEqual(manifest.settings, [{ key: 'language', type: 'choice', default: 'auto', options: ['auto', ...WIKI_LANGUAGES] }]);
});

test('la fabrique rend la contribution déclarée ; aucune clé n’est demandée', () => {
  const p = createMetadata(fakeContext().ctx);
  assert.equal(p.id, manifest.contributes.metadata[0].id);
  assert.deepEqual(p.kinds, ['video']);
  assert.equal(p.requires, undefined);
});

test('textes : ceux du code sont ceux des catalogues i18n (section wikidata) ; réglage et description à jour', () => {
  for (const lang of ['fr', 'en']) {
    const catalog = read(`i18n/${lang}.json`);
    assert.equal(catalog.meta.code, lang);
    assert.deepEqual(catalog.messages.wikidata, TEXT_CATALOGS[lang]);
    assert.equal(typeof catalog.messages.settings.language.label, 'string');
    assert.deepEqual(Object.keys(catalog.messages.settings.language.options), manifest.settings[0].options);
  }
  // Le Centre dit d'emblée qu'aucune clé n'est nécessaire.
  assert.match(read('i18n/fr.json').messages.plugin.description, /Aucune clé/);
  assert.match(read('i18n/en.json').messages.plugin.description, /No key/);
});

test('adresses : paramètres vides omis, réponse en JSON ; résumé : titre encodé, espaces en tirets bas', () => {
  assert.equal(apiUrl({ action: 'wbsearchentities', search: 'Le Destin', language: 'fr', limit: 10, x: '', y: null }), 'https://www.wikidata.org/w/api.php?action=wbsearchentities&search=Le+Destin&language=fr&limit=10&format=json');
  assert.equal(summaryUrl('fr', 'Le Fabuleux Destin d’Amélie Poulain'), 'https://fr.wikipedia.org/api/rest_v1/page/summary/Le_Fabuleux_Destin_d%E2%80%99Am%C3%A9lie_Poulain');
  assert.equal(summaryUrl('en', 'AC/DC: Live'), 'https://en.wikipedia.org/api/rest_v1/page/summary/AC%2FDC%3A_Live');
});

test('images : en https, sur un hôte déclaré seulement', () => {
  assert.equal(imageUrl('http://upload.wikimedia.org/a/b.jpg'), 'https://upload.wikimedia.org/a/b.jpg');
  assert.equal(imageUrl('https://fr.wikipedia.org/a.jpg'), null);
  assert.equal(imageUrl('https://exemple.org/a.jpg'), null);
  assert.equal(imageUrl('//upload.wikimedia.org/a.jpg'), null);
  assert.equal(imageUrl(undefined), null);
});

test('langue : réglage fixé et connu, sinon langue de l’interface si Wikipédia y est déclarée, sinon anglais', () => {
  assert.equal(wikiLanguage('auto', 'fr'), 'fr');
  assert.equal(wikiLanguage(undefined, 'fr-BE'), 'fr');
  assert.equal(wikiLanguage('', 'de-AT'), 'de');
  assert.equal(wikiLanguage(' IT ', 'fr'), 'it');
  assert.equal(wikiLanguage('auto', 'ja'), 'en');
  assert.equal(wikiLanguage('pt', 'fr'), 'en');
  assert.equal(wikiLanguage('auto', '!!'), 'en');
});
