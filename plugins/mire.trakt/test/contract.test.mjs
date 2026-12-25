// Contrat attendu par Mire : identifiant, contribution, réglages, hôtes, textes ; adresses et langues du client Trakt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import createMetadata from '../src/metadata.mjs';
import { TEXT_CATALOGS } from '../src/texts.mjs';
import { metadataLanguage, traktUrl } from '../src/trakt.mjs';
import { fakeContext } from './helpers.mjs';

const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const manifest = read('mire-plugin.json');

test('manifeste : niveau code, un seul hôte (api.trakt.tv), application en réglages secrets, synchronisation éteinte par défaut', () => {
  assert.equal(manifest.id, 'mire.trakt');
  assert.equal(manifest.level, 'code');
  assert.deepEqual(manifest.permissions, { hosts: ['api.trakt.tv'], playback: true });
  assert.deepEqual(manifest.contributes, { metadata: [{ id: 'trakt', main: 'src/metadata.mjs', kinds: ['video'] }] });
  const byKey = Object.fromEntries(manifest.settings.map((s) => [s.key, s]));
  assert.deepEqual(Object.keys(byKey), ['sync', 'clientId', 'clientSecret', 'connection', 'language']);
  assert.equal(byKey.sync.type, 'toggle');
  assert.equal(byKey.sync.default, false);
  assert.equal(byKey.clientId.type, 'secret');
  assert.equal(byKey.clientSecret.type, 'secret');
  assert.equal(byKey.language.default, 'auto');
  // Aucune clé dans le dépôt : aucun réglage secret n'a de valeur par défaut.
  assert.equal(byKey.clientId.default, undefined);
  assert.equal(byKey.clientSecret.default, undefined);
});

test('la fabrique rend la contribution déclarée', () => {
  const p = createMetadata(fakeContext().ctx);
  assert.equal(p.id, manifest.contributes.metadata[0].id);
  assert.deepEqual(p.kinds, ['video']);
  assert.equal(p.group, 'videos');
});

test('textes : ceux du code sont ceux des catalogues i18n (section trakt) ; réglages et description à jour', () => {
  for (const lang of ['fr', 'en']) {
    const catalog = read(`i18n/${lang}.json`);
    assert.equal(catalog.meta.code, lang);
    assert.deepEqual(catalog.messages.trakt, TEXT_CATALOGS[lang]);
    for (const s of manifest.settings) assert.equal(typeof catalog.messages.settings[s.key].label, 'string', s.key);
  }
  // Le Centre dit d'emblée qu'un compte et une application sont nécessaires, et que rien n'est envoyé sans l'accord.
  assert.match(read('i18n/fr.json').messages.plugin.description, /compte Trakt et une application Trakt/);
  assert.match(read('i18n/fr.json').messages.plugin.description, /Rien n’est envoyé à Trakt tant que vous n’activez pas/);
  assert.match(read('i18n/en.json').messages.plugin.description, /Trakt account and a Trakt app/);
  assert.match(read('i18n/en.json').messages.plugin.description, /Nothing is sent to Trakt until you turn synchronisation on/);
});

test('adresses : api.trakt.tv en https, paramètres vides omis', () => {
  assert.equal(traktUrl('/search/movie', { query: 'Le Destin', years: '', limit: 10, x: null }), 'https://api.trakt.tv/search/movie?query=Le+Destin&limit=10');
  assert.equal(new URL(traktUrl('/sync/watched/movies')).hostname, manifest.permissions.hosts[0]);
});

test('langue des traductions (deux lettres) : réglage fixé, sinon langue de l’interface ; inconnue → anglais', () => {
  assert.equal(metadataLanguage('auto', 'fr'), 'fr');
  assert.equal(metadataLanguage(undefined, 'fr-BE'), 'fr');
  assert.equal(metadataLanguage('', 'en-US'), 'en');
  assert.equal(metadataLanguage(' fra ', 'en'), 'fr');
  assert.equal(metadataLanguage('pt-BR', 'fr'), 'pt');
  assert.equal(metadataLanguage('auto', '!!'), 'en');
  assert.equal(metadataLanguage('xyz', 'fr'), 'en');
});
