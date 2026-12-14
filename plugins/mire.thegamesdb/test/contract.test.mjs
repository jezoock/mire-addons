// Contrat attendu par Mire : identifiants, contributions, réglage, hôtes, textes ; adresses du client TheGamesDB.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import createRom from '../src/metadata-rom.mjs';
import createPc from '../src/metadata-pc.mjs';
import { platformOf } from '../src/systems.mjs';
import { searchTerm } from '../src/text.mjs';
import { GENRE_IDS, TEXT_CATALOGS } from '../src/texts.mjs';
import { IMAGE_HOSTS, imageUrl, tgdbUrl } from '../src/tgdb.mjs';
import { fakeContext } from './helpers.mjs';

const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const manifest = read('mire-plugin.json');

test('manifeste : niveau code, hôtes de l’API et des images déclarés un par un, une contribution par nature de jeu', () => {
  assert.equal(manifest.id, 'mire.thegamesdb');
  assert.equal(manifest.level, 'code');
  assert.deepEqual(manifest.permissions, { hosts: ['api.thegamesdb.net', ...IMAGE_HOSTS] });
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

test('textes : ceux du code sont ceux des catalogues i18n (section thegamesdb) ; réglage et description à jour', () => {
  for (const lang of ['fr', 'en']) {
    const catalog = read(`i18n/${lang}.json`);
    assert.equal(catalog.meta.code, lang);
    assert.deepEqual(catalog.messages.thegamesdb, TEXT_CATALOGS[lang]);
    assert.equal(typeof catalog.messages.settings.apiKey.label, 'string');
  }
  // Le Centre dit d'emblée qu'une clé est nécessaire.
  assert.match(read('i18n/fr.json').messages.plugin.description, /clé d’API/);
  assert.match(read('i18n/en.json').messages.plugin.description, /API key/);
  // Chaque genre connu a sa traduction dans les deux langues.
  for (const id of Object.values(GENRE_IDS)) for (const lang of ['fr', 'en']) assert.equal(typeof TEXT_CATALOGS[lang].genres[id], 'string', id);
});

test('images : https sur un hôte déclaré seulement', () => {
  assert.equal(imageUrl('https://cdn.thegamesdb.net/images/large/a.jpg'), 'https://cdn.thegamesdb.net/images/large/a.jpg');
  assert.equal(imageUrl('http://cdn.thegamesdb.net/images/large/a.jpg'), 'https://cdn.thegamesdb.net/images/large/a.jpg');
  assert.equal(imageUrl('https://exemple.org/a.jpg'), null);
  assert.equal(imageUrl('https://cdn.thegamesdb.net.exemple.org/a.jpg'), null);
  assert.equal(imageUrl('/images/a.jpg'), null);
  assert.equal(imageUrl(undefined), null);
  for (const host of IMAGE_HOSTS) assert.ok(manifest.permissions.hosts.includes(host));
});

test('adresses : paramètres vides omis, clé en dernier paramètre', () => {
  assert.equal(tgdbUrl('/Games/ByGameName', { name: 'Zelda', 'filter[platform]': 6, x: '', y: null }, 'k'), 'https://api.thegamesdb.net/v1/Games/ByGameName?name=Zelda&filter%5Bplatform%5D=6&apikey=k');
  assert.equal(tgdbUrl('/Genres', {}, ''), 'https://api.thegamesdb.net/v1/Genres');
});

test('système libretro → plateforme TheGamesDB ; inconnu : aucune', () => {
  assert.equal(platformOf('Nintendo - Super Nintendo Entertainment System'), 6);
  assert.equal(platformOf('Sega - Dreamcast'), 16);
  assert.equal(platformOf('Inconnu'), null);
  assert.equal(platformOf('toString'), null);
});

test('titre cherché : sans extension, région ni crochets, article remis devant', () => {
  assert.equal(searchTerm('Legend of Zelda, The - A Link to the Past (USA).sfc'), 'The Legend of Zelda A Link to the Past');
  assert.equal(searchTerm('Tetris (World) [!].gb'), 'Tetris');
});
