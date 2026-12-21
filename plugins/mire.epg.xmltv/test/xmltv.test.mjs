// Lecture du XMLTV : forme habituelle d'un guide, découpage en morceaux, refus des DTD internes et des entités,
// documents abîmés, bornes.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { createXmltvReader, GuideRefused, XMLTV_LIMITS } from '../src/xmltv.mjs';
import { DOWNLOAD_LIMITS, readGuide } from '../src/download.mjs';
import { at, guideBytes, NOW } from './helpers.mjs';

const WINDOW = { from: NOW, until: NOW + 48 * 3600 * 1000, language: 'fr' };
const text = new TextDecoder().decode(guideBytes());

function parse(xml, { size = xml.length || 1, ...options } = {}) {
  const reader = createXmltvReader({ ...WINDOW, ...options });
  for (let i = 0; i < xml.length; i += size) reader.write(xml.slice(i, i + size));
  return reader.end();
}

const refused = (reason) => (err) => err instanceof GuideRefused && err.reason === reason;
const failed = (reason) => (err) => err.reason === reason;

const EXPECTED = [
  {
    id: 'France2.fr',
    names: ['France 2', 'France 2 HD'],
    programmes: [
      [at(20), at(21, 30), 'Le journal & la météo', 'Actualités <du jour> & prévisions.'],
      [at(21, 30), at(23), 'Film du soir été', ''],
    ],
  },
  { id: 'Arte.fr', names: ['Arte'], programmes: [[at(20, 30), at(22), 'Documentaire', '']] },
  { id: 'Locale.fr', names: [], programmes: [[at(20), at(24), 'Antenne libre', '']] },
];

describe('guide XMLTV', () => {
  it('garde les émissions à venir de la fenêtre, déduit les fins manquantes, choisit la langue', () => {
    const { channels, partial } = parse(text);
    assert.deepEqual(channels, EXPECTED);
    assert.equal(partial, false);
    assert.equal(parse(text, { language: 'en' }).channels[0].programmes[0][2], 'News');
  });

  it('donne le même résultat quel que soit le découpage en morceaux', () => {
    for (const size of [1, 2, 3, 7, 9, 10, 31, 64, 257, 1000]) assert.deepEqual(parse(text, { size }).channels, EXPECTED, `morceaux de ${size}`);
  });

  it('accepte un DOCTYPE sans partie interne, y compris avec « [ » ou « > » dans une adresse entre guillemets', () => {
    for (const doctype of ['<!DOCTYPE tv>', '<!DOCTYPE tv PUBLIC "-//x" "http://x/[1]>.dtd">', "<!DOCTYPE tv SYSTEM 'xmltv.dtd' >"])
      assert.deepEqual(parse(`${doctype}<tv></tv>`, { size: 1 }).channels, []);
  });

  it('refuse toute partie interne, toute entité et toute autre déclaration', () => {
    const lol = '<!DOCTYPE tv [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;">]><tv></tv>';
    for (const xml of [
      lol,
      '<!DOCTYPE tv SYSTEM "xmltv.dtd" []><tv></tv>',
      '<!DOCTYPE tv [ ]><tv></tv>',
      '<!ENTITY a SYSTEM "file:///etc/passwd"><tv></tv>',
      '<tv><!ENTITY a "b"></tv>',
      '<tv><!DOCTYPE tv></tv>',
      '<!DOCTYPE tv><!DOCTYPE tv><tv></tv>',
      '<!ELEMENT tv EMPTY><tv></tv>',
      '<!doctype tv><tv></tv>',
      '<!DOCTYPE tv SYSTEM "sans fin><tv></tv>',
    ]) {
      assert.throws(() => parse(xml), refused('declaration'), xml);
      assert.throws(() => parse(xml, { size: 1 }), refused('declaration'), xml);
    }
    // Dans un commentaire ou un bloc CDATA, ce n'est que du texte.
    assert.deepEqual(parse('<tv><!-- <!ENTITY a "b"> --><![CDATA[<!ENTITY]]></tv>').channels, []);
  });

  it('une entité non déclarée reste écrite telle quelle', () => {
    const { channels } = parse('<tv><programme channel="a" start="20261221200000 +0100" stop="20261221220000 +0100"><title>A &xxe; &amp;lt; B</title></programme></tv>');
    assert.equal(channels[0].programmes[0][2], 'A &xxe; &lt; B');
  });

  it('refuse une page Web, un autre document ou un guide coupé', () => {
    for (const xml of ['<!DOCTYPE html><html><body></body></html>', '<rss></rss>', '', 'rien', text.slice(0, -20), '<tv><programme', '<tv><!-- sans fin', '<tv></tv></tv>', '<tv></tv><tv></tv>'])
      assert.throws(() => parse(xml), refused('invalid'), xml.slice(0, 40));
  });

  it('bornes : balise, commentaire et textes démesurés, nombre d’émissions', () => {
    assert.throws(() => parse(`<tv><a b="${'x'.repeat(XMLTV_LIMITS.tag)}"></a></tv>`), refused('invalid'));
    assert.throws(() => parse(`<tv><!--${'x'.repeat(XMLTV_LIMITS.block + 10)}`, { size: 100000 }), refused('invalid'));
    const long = parse(`<tv><programme channel="a" start="20261221200000 +0100" stop="20261221220000 +0100"><title>${'t'.repeat(100000)}</title></programme></tv>`, { size: 4096 });
    assert.equal(long.channels[0].programmes[0][2].length, 120);
    const some = parse(text, { limits: { ...XMLTV_LIMITS, programmes: 1 } });
    assert.equal(some.partial, true);
    assert.equal(some.channels.length, 1);
  });

  it('une balise et des attributs hostiles sont lus sans retour en arrière coûteux', { timeout: 5000 }, () => {
    const hostile = `<tv><programme ${'a'.repeat(16000)}></programme></tv>`;
    assert.deepEqual(parse(hostile).channels, []);
    assert.throws(() => parse(`<tv><a ${'b '.repeat(8000)}"`), refused('invalid'));
  });
});

describe('octets reçus', () => {
  it('lit un guide compressé (.xml.gz) comme un guide non compressé, même en petits morceaux', async () => {
    assert.deepEqual((await readGuide(guideBytes(), WINDOW, { ...DOWNLOAD_LIMITS, slice: 5 })).channels, EXPECTED);
    assert.deepEqual((await readGuide(new Uint8Array(gzipSync(guideBytes())), WINDOW)).channels, EXPECTED);
  });

  it('suit l’encodage annoncé (ISO-8859-1, UTF-16) et la marque d’ordre UTF-8', async () => {
    const xml = (declaration) => `${declaration}<tv><channel id="a"><display-name>Télé</display-name></channel><programme channel="a" start="20261221200000 +0100" stop="20261221220000 +0100"><title>Été</title></programme></tv>`;
    const bytes = [
      Buffer.from(xml('<?xml version="1.0" encoding="ISO-8859-1"?>'), 'latin1'),
      Buffer.from(`﻿${xml('<?xml version="1.0" encoding="UTF-8"?>')}`, 'utf8'),
      Buffer.from(`﻿${xml('<?xml version="1.0" encoding="UTF-16"?>')}`, 'utf16le'),
      Buffer.from(xml('<?xml version="1.0" encoding="inconnu"?>'), 'utf8'),
    ];
    for (const b of bytes) {
      const [c] = (await readGuide(new Uint8Array(b), WINDOW)).channels;
      assert.deepEqual([c.names[0], c.programmes[0][2]], ['Télé', 'Été']);
    }
  });

  it('borne la taille décompressée et refuse un gzip abîmé', async () => {
    const bomb = new Uint8Array(gzipSync(Buffer.from(`<tv>${' '.repeat(4 * 1024 * 1024)}</tv>`)));
    assert.ok(bomb.length < 20000);
    await assert.rejects(readGuide(bomb, WINDOW, { ...DOWNLOAD_LIMITS, unpacked: 1024 * 1024 }), failed('tooBig'));
    const packed = new Uint8Array(gzipSync(guideBytes()));
    await assert.rejects(readGuide(packed.subarray(0, packed.length - 30), WINDOW), failed('invalid'));
    await assert.rejects(readGuide(new Uint8Array([0x1f, 0x8b, 1, 2, 3]), WINDOW), failed('invalid'));
    await assert.rejects(readGuide(new Uint8Array(), WINDOW), failed('invalid'));
  });
});
