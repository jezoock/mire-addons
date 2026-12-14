// Contrat attendu par Mire : identifiant, niveau, contribution, hôtes, réglages, textes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import createSubtitles from '../src/subtitles.mjs';
import { fakeContext } from './helpers.mjs';

const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const manifest = read('mire-plugin.json');

test('manifeste : niveau code, contribution subtitles, seuls les hôtes OpenSubtitles, aucune autre permission', () => {
  assert.equal(manifest.id, 'mire.opensubtitles');
  assert.equal(manifest.level, 'code');
  assert.deepEqual(manifest.contributes, { subtitles: [{ id: 'opensubtitles', main: 'src/subtitles.mjs' }] });
  // `folders` serait inutile : le plugin ne lit pas la vidéo, il cherche d’après son nom.
  assert.deepEqual(manifest.permissions, { hosts: ['api.opensubtitles.com', 'vip-api.opensubtitles.com', 'www.opensubtitles.com'] });
});

test('réglages : clé et mot de passe sont des secrets, aucune valeur par défaut pour un secret ni pour le compte', () => {
  const byKey = Object.fromEntries(manifest.settings.map((s) => [s.key, s]));
  assert.deepEqual(Object.keys(byKey), ['apiKey', 'username', 'password', 'languages', 'count']);
  assert.equal(byKey.apiKey.type, 'secret');
  assert.equal(byKey.password.type, 'secret');
  for (const k of ['apiKey', 'username', 'password']) assert.equal(byKey[k].default, undefined, k);
  assert.equal(byKey.languages.default, 'auto');
  assert.equal(byKey.count.type, 'choice');
  assert.ok(byKey.count.options.includes(byKey.count.default));
});

test('la fabrique rend la contribution déclarée', () => {
  assert.equal(createSubtitles(fakeContext().ctx).id, manifest.contributes.subtitles[0].id);
});

test('textes : français et anglais, un libellé par réglage, la clé et le compte dits dans la description', () => {
  for (const lang of ['fr', 'en']) {
    const catalog = read(`i18n/${lang}.json`);
    assert.equal(catalog.meta.code, lang);
    const { plugin, settings } = catalog.messages;
    assert.equal(plugin.name, 'OpenSubtitles');
    assert.match(plugin.description, lang === 'fr' ? /clé d’API et un compte/ : /API key and account/);
    for (const s of manifest.settings) assert.equal(typeof settings[s.key]?.label, 'string', `${lang} ${s.key}`);
    for (const o of manifest.settings.find((s) => s.key === 'count').options) assert.equal(typeof settings.count.options[o], 'string');
  }
});

test('le dépôt ne contient aucune vraie clé : les valeurs de test sont fictives', () => {
  const sources = ['src/subtitles.mjs', 'src/opensubtitles.mjs', 'src/names.mjs', 'test/fixtures/opensubtitles.json'].map((f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));
  // Une clé OpenSubtitles est une chaîne de 32 caractères alphanumériques.
  for (const src of sources) assert.equal(/\b[A-Za-z0-9]{32}\b/.test(src.replace(/subfile/g, '')), false);
});
