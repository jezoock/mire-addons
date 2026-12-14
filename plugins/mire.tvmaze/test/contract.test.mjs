// Contrat attendu par Mire : identifiant, contribution, hôtes, textes ; client TVmaze et nettoyage des résumés.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import createMetadata from '../src/metadata.mjs';
import { TEXT_CATALOGS } from '../src/texts.mjs';
import { IMAGE_HOSTS, imageUrl, tvmazeUrl } from '../src/tvmaze.mjs';
import { plainText } from '../src/text.mjs';
import { fakeContext } from './helpers.mjs';

const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const manifest = read('mire-plugin.json');

test('manifeste : niveau code, sans réglage ni clé, seuls les hôtes de TVmaze', () => {
  assert.equal(manifest.id, 'mire.tvmaze');
  assert.equal(manifest.level, 'code');
  assert.deepEqual(manifest.permissions, { hosts: ['api.tvmaze.com', ...IMAGE_HOSTS] });
  assert.equal(manifest.settings, undefined);
  assert.deepEqual(manifest.contributes.metadata, [{ id: 'tvmaze', main: 'src/metadata.mjs', kinds: ['video'] }]);
});

test('la fabrique rend la contribution déclarée', () => {
  const p = createMetadata(fakeContext().ctx);
  assert.equal(p.id, manifest.contributes.metadata[0].id);
  assert.deepEqual(p.kinds, ['video']);
  assert.equal(p.requires, undefined);
});

test('textes : ceux du code sont ceux des catalogues i18n (section tvmaze), en français et en anglais', () => {
  for (const lang of ['fr', 'en']) {
    const catalog = read(`i18n/${lang}.json`);
    assert.equal(catalog.meta.code, lang);
    assert.deepEqual(catalog.messages.tvmaze, TEXT_CATALOGS[lang]);
  }
  // Le Centre doit dire d'emblée qu'il n'y a rien à configurer.
  assert.match(read('i18n/fr.json').messages.plugin.description, /Aucune clé/);
  assert.match(read('i18n/en.json').messages.plugin.description, /No key/);
});

test('adresses : paramètres vides omis ; images en https sur un hôte déclaré seulement', () => {
  assert.equal(tvmazeUrl('/search/shows', { q: 'Le Destin', page: '', x: null }), 'https://api.tvmaze.com/search/shows?q=Le+Destin');
  assert.equal(imageUrl('http://static.tvmaze.com/a.jpg'), 'https://static.tvmaze.com/a.jpg');
  assert.equal(imageUrl('https://static.tvmaze.com/a.jpg'), 'https://static.tvmaze.com/a.jpg');
  assert.equal(imageUrl('https://exemple.org/a.jpg'), null);
  assert.equal(imageUrl('javascript:alert(1)'), null);
  assert.equal(imageUrl(null), null);
  assert.equal(imageUrl('pas une adresse'), null);
});

test('résumés : balises retirées (jamais interprétées), entités décodées', () => {
  assert.equal(plainText('<p>Un <b>gras</b> &amp; un &quot;mot&quot;.<br>Ligne&nbsp;2 &#233; &#x41;</p>'), 'Un gras & un "mot".\nLigne 2 é A');
  assert.equal(plainText('<script>alert(1)</script>Texte'), 'alert(1)Texte');
  assert.equal(plainText('Début ~!secret!~ fin'), 'Début fin');
  assert.equal(plainText(null), '');
  assert.equal(plainText('&inconnue; &#99999999;'), '&inconnue;');
});
