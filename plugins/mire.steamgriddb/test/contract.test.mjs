// Contrat attendu par Mire : identifiants, contributions, réglage, hôtes, textes ; adresses du client SteamGridDB.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import createRom from '../src/metadata-rom.mjs';
import createPc from '../src/metadata-pc.mjs';
import { IMAGE_HOSTS, imageUrl, sgdbUrl } from '../src/sgdb.mjs';
import { TEXT_CATALOGS } from '../src/texts.mjs';
import { fakeContext } from './helpers.mjs';

const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const manifest = read('mire-plugin.json');

test('manifeste : niveau code, hôtes de l’API et des images déclarés un par un, une contribution par nature de jeu', () => {
  assert.equal(manifest.id, 'mire.steamgriddb');
  assert.equal(manifest.level, 'code');
  assert.deepEqual(manifest.permissions, { hosts: ['www.steamgriddb.com', ...IMAGE_HOSTS] });
  assert.deepEqual(manifest.contributes.metadata, [
    { id: 'rom', main: 'src/metadata-rom.mjs', kinds: ['rom'] },
    { id: 'pc', main: 'src/metadata-pc.mjs', kinds: ['pc'] },
  ]);
});

test('réglage : la clé est un secret, sans valeur par défaut (aucune clé dans le dépôt)', () => {
  assert.deepEqual(manifest.settings, [{ key: 'apiKey', type: 'secret' }]);
});

test('les fabriques rendent les contributions déclarées (id et nature attendus par l’hôte)', () => {
  const rom = createRom(fakeContext().ctx);
  const pc = createPc(fakeContext().ctx);
  assert.deepEqual([rom.id, rom.kinds, rom.group], ['rom', ['rom'], 'games']);
  assert.deepEqual([pc.id, pc.kinds, pc.group], ['pc', ['pc'], 'games']);
  assert.deepEqual(
    manifest.contributes.metadata.map((c) => c.id),
    [rom.id, pc.id],
  );
});

test('textes : ceux du code sont ceux des catalogues i18n (section steamgriddb) ; réglage et description à jour', () => {
  for (const lang of ['fr', 'en']) {
    const catalog = read(`i18n/${lang}.json`);
    assert.equal(catalog.meta.code, lang);
    assert.deepEqual(catalog.messages.steamgriddb, TEXT_CATALOGS[lang]);
    assert.equal(typeof catalog.messages.settings.apiKey.label, 'string');
  }
  // Le Centre dit d'emblée qu'une clé est nécessaire.
  assert.match(read('i18n/fr.json').messages.plugin.description, /clé d’API/);
  assert.match(read('i18n/en.json').messages.plugin.description, /API key/);
});

test('images : https sur un hôte déclaré seulement', () => {
  assert.equal(imageUrl('https://cdn2.steamgriddb.com/grid/a.png'), 'https://cdn2.steamgriddb.com/grid/a.png');
  assert.equal(imageUrl('http://cdn2.steamgriddb.com/grid/a.png'), 'https://cdn2.steamgriddb.com/grid/a.png');
  assert.equal(imageUrl('https://exemple.org/a.png'), null);
  assert.equal(imageUrl('https://cdn2.steamgriddb.com.exemple.org/a.png'), null);
  assert.equal(imageUrl('https://utilisateur:mdp@cdn2.steamgriddb.com/a.png'), null);
  assert.equal(imageUrl('/grid/a.png'), null);
  assert.equal(imageUrl(undefined), null);
  for (const host of IMAGE_HOSTS) assert.ok(manifest.permissions.hosts.includes(host));
});

test('adresses : paramètres vides omis', () => {
  assert.equal(sgdbUrl('/grids/game/5', { types: 'static', nsfw: 'false', x: '', y: null }), 'https://www.steamgriddb.com/api/v2/grids/game/5?types=static&nsfw=false');
});
