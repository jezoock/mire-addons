// Contrat attendu par Mire : identifiants, contribution, réglages, hôtes, textes ; adresses du client ScreenScraper.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import createMetadata from '../src/metadata.mjs';
import { systemOf } from '../src/systems.mjs';
import { searchTerm } from '../src/text.mjs';
import { TEXT_CATALOGS } from '../src/texts.mjs';
import { IMAGE_HOSTS, imageUrl, ssUrl } from '../src/screenscraper.mjs';
import { fakeContext } from './helpers.mjs';

const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const manifest = read('mire-plugin.json');

test('manifeste : niveau code, hôtes déclarés un par un, une contribution de jeux de console', () => {
  assert.equal(manifest.id, 'mire.screenscraper');
  assert.equal(manifest.level, 'code');
  assert.deepEqual(manifest.permissions, { hosts: ['api.screenscraper.fr', 'www.screenscraper.fr'] });
  for (const host of IMAGE_HOSTS) assert.ok(manifest.permissions.hosts.includes(host));
  assert.deepEqual(manifest.contributes.metadata, [{ id: 'screenscraper', main: 'src/metadata.mjs', kinds: ['rom'] }]);
});

test('réglages : mots de passe et identifiants développeur en secret, aucune valeur par défaut (rien dans le dépôt)', () => {
  assert.deepEqual(manifest.settings, [
    { key: 'login', type: 'text' },
    { key: 'password', type: 'secret' },
    { key: 'devId', type: 'secret' },
    { key: 'devPassword', type: 'secret' },
  ]);
});

test('la fabrique rend la contribution déclarée (id et nature attendus par l’hôte)', () => {
  const p = createMetadata(fakeContext().ctx);
  assert.deepEqual([p.id, p.kinds, p.group, p.concurrency], ['screenscraper', ['rom'], 'games', 1]);
  assert.equal(p.id, manifest.contributes.metadata[0].id);
});

test('textes : ceux du code sont ceux des catalogues i18n (section screenscraper) ; réglages et description à jour', () => {
  for (const lang of ['fr', 'en']) {
    const catalog = read(`i18n/${lang}.json`);
    assert.equal(catalog.meta.code, lang);
    assert.deepEqual(catalog.messages.screenscraper, TEXT_CATALOGS[lang]);
    for (const { key } of manifest.settings) {
      assert.equal(typeof catalog.messages.settings[key].label, 'string', key);
      assert.equal(typeof catalog.messages.settings[key].help, 'string', key);
    }
  }
  // Le Centre dit d'emblée qu'il faut des identifiants développeur, et recommande un compte.
  assert.match(read('i18n/fr.json').messages.plugin.description, /identifiants de développeur/);
  assert.match(read('i18n/fr.json').messages.plugin.description, /compte ScreenScraper gratuit/);
  assert.match(read('i18n/en.json').messages.plugin.description, /developer credentials/);
  assert.match(read('i18n/en.json').messages.plugin.description, /free ScreenScraper account/);
});

test('adresses : identifiants dans l’adresse, compte seulement s’il est complet, paramètres vides omis', () => {
  const full = new URL(ssUrl('jeuRecherche.php', { recherche: 'Zelda', systemeid: 4, x: '', y: null }, { devId: 'd', devPassword: 'p', login: 'l', password: 'm' }));
  assert.equal(full.origin + full.pathname, 'https://api.screenscraper.fr/api2/jeuRecherche.php');
  assert.deepEqual(Object.fromEntries(full.searchParams), { devid: 'd', devpassword: 'p', softname: 'Mire', output: 'json', ssid: 'l', sspassword: 'm', recherche: 'Zelda', systemeid: '4' });
  const half = new URL(ssUrl('jeuInfos.php', {}, { devId: 'd', devPassword: 'p', login: 'l', password: '' }));
  assert.equal(half.searchParams.has('ssid'), false);
  assert.equal(half.searchParams.has('sspassword'), false);
});

test('images : https sur un hôte déclaré seulement ; identifiants du service retirés, ceux des réglages seulement pour les médias de l’API', () => {
  const dev = { devId: 'D', devPassword: 'P' };
  assert.equal(imageUrl('https://www.screenscraper.fr/image.php?gameid=1&media=ss', dev), 'https://www.screenscraper.fr/image.php?gameid=1&media=ss');
  assert.equal(imageUrl('http://www.screenscraper.fr/a.png', dev), 'https://www.screenscraper.fr/a.png');
  assert.equal(imageUrl('https://www.screenscraper.fr/a.png?ssid=x&sspassword=y&DevPassword=z&devid=w&softname=s&media=ss', dev), 'https://www.screenscraper.fr/a.png?media=ss');
  assert.equal(
    imageUrl('https://api.screenscraper.fr/api2/mediaJeu.php?devid=xxx&devpassword=yyy&softname=zzz&ssid=u&sspassword=v&jeuid=1&media=ss', dev),
    'https://api.screenscraper.fr/api2/mediaJeu.php?jeuid=1&media=ss&devid=D&devpassword=P&softname=Mire',
  );
  // Sans identifiants développeur, un média de l'API (qui en exige) est écarté plutôt que rendu avec ceux du service.
  assert.equal(imageUrl('https://api.screenscraper.fr/api2/mediaJeu.php?devid=xxx&jeuid=1&media=ss', null), null);
  assert.equal(imageUrl('https://exemple.org/a.png', dev), null);
  assert.equal(imageUrl('https://api.screenscraper.fr.exemple.org/a.png', dev), null);
  assert.equal(imageUrl('https://u:p@www.screenscraper.fr/a.png', dev), null);
  assert.equal(imageUrl('ftp://www.screenscraper.fr/a.png', dev), null);
  assert.equal(imageUrl('/a.png', dev), null);
  assert.equal(imageUrl(undefined, dev), null);
});

test('système libretro → système ScreenScraper ; inconnu : aucun', () => {
  assert.equal(systemOf('Nintendo - Super Nintendo Entertainment System'), 4);
  assert.equal(systemOf('Sega - Dreamcast'), 23);
  assert.equal(systemOf('Inconnu'), null);
  assert.equal(systemOf('toString'), null);
});

test('titre cherché : sans extension, région ni crochets, article remis devant', () => {
  assert.equal(searchTerm('Legend of Zelda, The - A Link to the Past (USA).sfc'), 'The Legend of Zelda A Link to the Past');
  assert.equal(searchTerm('Tetris (World) [!].gb'), 'Tetris');
});
