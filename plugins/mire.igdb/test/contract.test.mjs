// Contrat attendu par Mire : identifiants, contributions, réglages, hôtes, textes ; adresses du client IGDB.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { IMAGE_HOSTS, imageUrl, quote } from '../src/igdb.mjs';
import createRom from '../src/metadata-rom.mjs';
import createPc from '../src/metadata-pc.mjs';
import { platformOf } from '../src/systems.mjs';
import { searchTerm } from '../src/text.mjs';
import { GENRE_IDS, TEXT_CATALOGS } from '../src/texts.mjs';
import { fakeContext } from './helpers.mjs';

const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const manifest = read('mire-plugin.json');

test('manifeste : niveau code, hôtes de Twitch et d’IGDB déclarés un par un, une contribution par nature de jeu', () => {
  assert.equal(manifest.id, 'mire.igdb');
  assert.equal(manifest.level, 'code');
  assert.deepEqual(manifest.permissions, { hosts: ['id.twitch.tv', 'api.igdb.com', ...IMAGE_HOSTS] });
  assert.deepEqual(manifest.contributes.metadata, [
    { id: 'rom', main: 'src/metadata-rom.mjs', kinds: ['rom'] },
    { id: 'pc', main: 'src/metadata-pc.mjs', kinds: ['pc'] },
  ]);
});

test('réglages : identifiant en texte, secret en `secret`, aucune valeur par défaut (aucun secret dans le dépôt)', () => {
  const byKey = Object.fromEntries(manifest.settings.map((s) => [s.key, s]));
  assert.deepEqual(Object.keys(byKey), ['clientId', 'clientSecret']);
  assert.equal(byKey.clientId.type, 'text');
  assert.equal(byKey.clientSecret.type, 'secret');
  assert.equal(byKey.clientId.default, undefined);
  assert.equal(byKey.clientSecret.default, undefined);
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

test('textes : ceux du code sont ceux des catalogues i18n (section igdb) ; réglages et description à jour', () => {
  for (const lang of ['fr', 'en']) {
    const catalog = read(`i18n/${lang}.json`);
    assert.equal(catalog.meta.code, lang);
    assert.deepEqual(catalog.messages.igdb, TEXT_CATALOGS[lang]);
    for (const s of manifest.settings) assert.equal(typeof catalog.messages.settings[s.key].label, 'string', s.key);
  }
  // Le Centre dit d'emblée qu'une application Twitch est nécessaire.
  assert.match(read('i18n/fr.json').messages.plugin.description, /application Twitch/);
  assert.match(read('i18n/en.json').messages.plugin.description, /Twitch application/);
  // Chaque genre connu a sa traduction dans les deux langues.
  for (const id of Object.values(GENRE_IDS)) for (const lang of ['fr', 'en']) assert.equal(typeof TEXT_CATALOGS[lang].genres[id], 'string', id);
});

test('images : https sur un hôte déclaré seulement, identifiant d’image contrôlé', () => {
  assert.equal(imageUrl('co1nsb', 'cover_big_2x'), 'https://images.igdb.com/igdb/image/upload/t_cover_big_2x/co1nsb.jpg');
  assert.equal(imageUrl('../x', '1080p'), null);
  assert.equal(imageUrl('a/b', '1080p'), null);
  assert.equal(imageUrl(undefined, '1080p'), null);
  assert.ok(manifest.permissions.hosts.includes(new URL(imageUrl('abc', 'thumb')).hostname));
});

test('requête Apicalypse : guillemets et barres obliques ne sortent jamais de la chaîne', () => {
  assert.equal(quote('Zelda'), '"Zelda"');
  assert.equal(quote('a" ; delete \\ b'), '"a ; delete b"');
  assert.equal(quote(undefined), '""');
});

test('système libretro → plateforme IGDB ; inconnu : aucune', () => {
  assert.equal(platformOf('Nintendo - Super Nintendo Entertainment System'), 19);
  assert.equal(platformOf('Sega - Dreamcast'), 23);
  assert.equal(platformOf('Inconnu'), null);
  assert.equal(platformOf('toString'), null);
});

test('titre cherché : sans extension, région ni crochets, article remis devant', () => {
  assert.equal(searchTerm('Legend of Zelda, The - A Link to the Past (USA).sfc'), 'The Legend of Zelda A Link to the Past');
  assert.equal(searchTerm('Tetris (World) [!].gb'), 'Tetris');
  assert.equal(searchTerm('Hades'), 'Hades');
  assert.equal(searchTerm('.hack'), '.hack');
});
