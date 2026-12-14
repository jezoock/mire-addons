// Contrat attendu par Mire : identifiants, contribution, réglages, hôtes, textes ; adresses du client RetroAchievements.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import createMetadata from '../src/metadata.mjs';
import { IMAGE_HOSTS, imageUrl, raUrl } from '../src/ra.mjs';
import { RA_CONSOLES, consoleOf } from '../src/systems.mjs';
import { searchTerm } from '../src/text.mjs';
import { TEXT_CATALOGS } from '../src/texts.mjs';
import { fakeContext } from './helpers.mjs';

const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const manifest = read('mire-plugin.json');

test('manifeste : niveau code, hôtes de l’API et des images déclarés un par un, une contribution pour les jeux de console', () => {
  assert.equal(manifest.id, 'mire.retroachievements');
  assert.equal(manifest.level, 'code');
  assert.deepEqual(manifest.permissions, { hosts: ['retroachievements.org', ...IMAGE_HOSTS] });
  assert.deepEqual(manifest.contributes.metadata, [{ id: 'retroachievements', main: 'src/metadata.mjs', kinds: ['rom'] }]);
});

test('réglages : nom d’utilisateur en clair, clé en secret, sans valeur par défaut (aucune clé dans le dépôt)', () => {
  assert.deepEqual(manifest.settings, [
    { key: 'username', type: 'text' },
    { key: 'apiKey', type: 'secret' },
  ]);
});

test('la fabrique rend la contribution déclarée (id et nature attendus par l’hôte)', () => {
  const p = createMetadata(fakeContext().ctx);
  assert.deepEqual([p.id, p.kinds, p.group], ['retroachievements', ['rom'], 'games']);
  assert.deepEqual(manifest.contributes.metadata.map((c) => c.id), [p.id]);
});

test('textes : ceux du code sont ceux des catalogues i18n (section retroachievements) ; réglages et description à jour', () => {
  for (const lang of ['fr', 'en']) {
    const catalog = read(`i18n/${lang}.json`);
    assert.equal(catalog.meta.code, lang);
    assert.deepEqual(catalog.messages.retroachievements, TEXT_CATALOGS[lang]);
    for (const key of ['username', 'apiKey']) {
      assert.equal(typeof catalog.messages.settings[key].label, 'string');
      assert.equal(typeof catalog.messages.settings[key].help, 'string');
    }
  }
  // Le Centre dit d'emblée qu'un compte est nécessaire.
  assert.match(read('i18n/fr.json').messages.plugin.description, /compte RetroAchievements.*clé d’API/);
  assert.match(read('i18n/en.json').messages.plugin.description, /account.*API key/);
  // Mêmes clés, mêmes variables dans les deux langues.
  const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  assert.deepEqual(Object.keys(TEXT_CATALOGS.fr), Object.keys(TEXT_CATALOGS.en));
  for (const k of Object.keys(TEXT_CATALOGS.fr)) assert.deepEqual(vars(TEXT_CATALOGS.fr[k]), vars(TEXT_CATALOGS.en[k]), k);
});

test('images : https sur un hôte déclaré seulement ; un chemin de l’API est complété avec l’hôte des images', () => {
  assert.equal(imageUrl('/Images/085573.png'), 'https://media.retroachievements.org/Images/085573.png');
  assert.equal(imageUrl('https://media.retroachievements.org/Images/085573.png'), 'https://media.retroachievements.org/Images/085573.png');
  assert.equal(imageUrl('http://media.retroachievements.org/Images/085573.png'), 'https://media.retroachievements.org/Images/085573.png');
  assert.equal(imageUrl('https://exemple.org/a.png'), null);
  assert.equal(imageUrl('https://media.retroachievements.org.exemple.org/a.png'), null);
  assert.equal(imageUrl('https://utilisateur:mdp@media.retroachievements.org/a.png'), null);
  assert.equal(imageUrl('/Images/../secret'), null);
  assert.equal(imageUrl('/autre/chemin.png'), null);
  assert.equal(imageUrl(''), null);
  assert.equal(imageUrl(undefined), null);
  for (const host of IMAGE_HOSTS) assert.ok(manifest.permissions.hosts.includes(host));
});

test('adresses : paramètres vides omis, compte (z, y) en dernier ; sans compte, aucun identifiant dans l’adresse', () => {
  assert.equal(raUrl('API_GetGameList', { i: 3, f: 1, x: '', y2: null }, { username: 'moi', apiKey: 'k' }), 'https://retroachievements.org/API/API_GetGameList.php?i=3&f=1&z=moi&y=k');
  assert.equal(raUrl('API_GetGameList', { i: 3 }, { username: '', apiKey: '' }), 'https://retroachievements.org/API/API_GetGameList.php?i=3');
  assert.ok(new URL(raUrl('API_GetGameList', {}, { username: 'a b&c', apiKey: 'k' })).searchParams.get('z') === 'a b&c');
});

test('système libretro → console RetroAchievements ; inconnu : aucune', () => {
  assert.equal(consoleOf('Nintendo - Super Nintendo Entertainment System'), 3);
  assert.equal(consoleOf('Sega - Dreamcast'), 40);
  assert.equal(consoleOf('Nintendo - Nintendo 3DS'), null);
  assert.equal(consoleOf('toString'), null);
  assert.equal(new Set(Object.values(RA_CONSOLES)).size, Object.keys(RA_CONSOLES).length);
});

test('titre cherché : sans extension, région ni crochets, article remis devant', () => {
  assert.equal(searchTerm('Legend of Zelda, The - A Link to the Past (USA).sfc'), 'The Legend of Zelda A Link to the Past');
  assert.equal(searchTerm('Tetris (World) [!].gb'), 'Tetris');
});
