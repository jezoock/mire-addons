// Contrat attendu par Mire : niveau, aucune permission (l'adresse saisie est accordée par le réglage `url`), réglage,
// textes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TEXT_CATALOGS } from '../src/texts.mjs';

const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const manifest = read('mire-plugin.json');

test('manifeste : niveau code, aucune permission, un fournisseur de programme, l’adresse en réglage url sans défaut', () => {
  assert.equal(manifest.id, 'mire.epg.xmltv');
  assert.equal(manifest.level, 'code');
  assert.equal(manifest.permissions, undefined);
  assert.deepEqual(manifest.contributes, { metadata: [{ id: 'xmltv', main: 'dist/guide.mjs', kinds: ['tv'] }] });
  assert.deepEqual(manifest.settings, [{ key: 'guide', type: 'url' }]);
});

test('textes : ceux du code sont ceux des catalogues i18n (section guide) ; le réglage est décrit', () => {
  for (const lang of ['fr', 'en']) {
    const catalog = read(`i18n/${lang}.json`);
    assert.equal(catalog.meta.code, lang);
    assert.deepEqual(catalog.messages.guide, TEXT_CATALOGS[lang]);
    for (const part of ['label', 'help', 'placeholder']) assert.equal(typeof catalog.messages.settings.guide[part], 'string');
    assert.match(catalog.messages.plugin.description, /XMLTV/);
  }
  assert.deepEqual(Object.keys(TEXT_CATALOGS.fr), Object.keys(TEXT_CATALOGS.en));
});
