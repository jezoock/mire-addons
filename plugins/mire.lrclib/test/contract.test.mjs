// Contrat attendu par Mire (P6-18a) : contribution de nature `track`, un seul hôte, textes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import createMetadata from '../src/metadata.mjs';
import { TEXT_CATALOGS } from '../src/texts.mjs';
import { BASE } from '../src/client.mjs';
import { fakeContext } from './helpers.mjs';

const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const manifest = read('mire-plugin.json');

test('manifeste : niveau code, seul l’hôte de LRCLIB, contribution track seule, ni réglage ni clé', () => {
  assert.equal(manifest.id, 'mire.lrclib');
  assert.equal(manifest.version, '1.0.0');
  assert.equal(manifest.level, 'code');
  assert.deepEqual(manifest.permissions, { hosts: ['lrclib.net'] });
  assert.deepEqual(manifest.contributes, { metadata: [{ id: 'lrclib', main: 'src/metadata.mjs', kinds: ['track'] }] });
  assert.equal(manifest.settings, undefined);
  assert.equal(new URL(BASE).host, 'lrclib.net');
});

test('la fabrique rend un fournisseur de morceaux, sans récupération groupée ni choix de fiches', async () => {
  const provider = createMetadata(fakeContext().ctx);
  assert.equal(provider.id, manifest.contributes.metadata[0].id);
  assert.deepEqual(provider.kinds, ['track']);
  assert.equal(provider.group, 'music');
  assert.equal(provider.requires, undefined);
  assert.deepEqual(provider.collect(), []);
  assert.deepEqual(await provider.candidates(), []);
  assert.equal(await provider.byId(), undefined);
});

test('textes : ceux du code sont ceux des catalogues i18n ; la description dit ce qui est envoyé', () => {
  for (const [lang, words] of [['fr', ['titre', 'artiste', 'album', 'durée']], ['en', ['title', 'artist', 'album', 'length']]]) {
    const catalog = read(`i18n/${lang}.json`);
    assert.equal(catalog.meta.code, lang);
    assert.deepEqual(catalog.messages.lrclib, TEXT_CATALOGS[lang]);
    for (const word of words) assert.ok(catalog.messages.plugin.description.includes(word), `${lang} ${word}`);
  }
});
