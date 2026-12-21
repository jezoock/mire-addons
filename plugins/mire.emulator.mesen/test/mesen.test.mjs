import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ID = 'mire.emulator.mesen';
const dir = new URL('../', import.meta.url);
const lire = (rel) => JSON.parse(readFileSync(new URL(rel, dir), 'utf8'));
// Motif simple de Mire : `*` et `?` seulement, sans séparateur de dossier.
const motifSimple = (m) => typeof m === 'string' && m.length > 0 && m.length <= 100 && !/[/\\:<>"|]/.test(m);
// Systèmes du référentiel du cœur de Mire (packages/shared/src/systems.ts) : seuls ceux-là sont lus.
const REFERENTIEL = [
  'Nintendo - Nintendo Entertainment System',
  'Nintendo - Super Nintendo Entertainment System',
  'Nintendo - Game Boy',
  'Nintendo - Game Boy Color',
  'Nintendo - Game Boy Advance',
  'Nintendo - Nintendo 64',
  'Sega - Master System - Mark III',
  'Sega - Game Gear',
  'NEC - PC Engine - TurboGrafx 16',
];

const SYSTEMES = ['wonderswan', 'wonderswan-color'].map((n) => JSON.parse(readFileSync(new URL(`systems/${n}.json`, dir), 'utf8')));

describe(ID, () => {
  const manifeste = lire('mire-plugin.json');
  const emu = lire('apps/mesen.json');
  const fr = lire('i18n/fr.json');
  const en = lire('i18n/en.json');

  it('est un plugin de données sans permission, en 1.1.0, avec un émulateur', () => {
    assert.equal(manifeste.id, ID);
    assert.equal(manifeste.version, '1.1.0');
    assert.equal(manifeste.level, 'data');
    assert.equal(manifeste.permissions, undefined);
    assert.equal(manifeste.main, undefined);
    assert.deepEqual(manifeste.contributes.systems, [
      { id: 'wonderswan', file: 'systems/wonderswan.json' },
      { id: 'wonderswan-color', file: 'systems/wonderswan-color.json' },
    ]);
    assert.deepEqual(manifeste.contributes.apps, [{ id: 'mesen', file: 'apps/mesen.json' }]);
    assert.equal(emu.kind, 'emulator');
  });

  it('se télécharge depuis la dernière version GitHub officielle, en https:', () => {
    assert.equal(new URL(emu.site).protocol, 'https:');
    assert.match(emu.source.github, /^[\w.-]+\/[\w.-]+$/);
    assert.deepEqual(Object.keys(emu.source.files), ['windows']);
    assert.deepEqual(Object.keys(emu.program), ['windows']);
    for (const m of [...Object.values(emu.source.files), ...Object.values(emu.program)]) assert.ok(motifSimple(m), m);
  });

  it('lance le jeu avec {rom}, une seule fois, sans autre variable', () => {
    assert.deepEqual(emu.args, ['--fullscreen', '{rom}']);
    assert.equal(emu.args.filter((a) => a.includes('{rom}')).length, 1);
    for (const a of emu.args) assert.ok(!/[{}]/.test(a.replaceAll('{rom}', '')), a);
  });

  it('ne gère que des consoles du cœur ou ajoutées par ce plugin', () => {
    assert.deepEqual(emu.consoles.map((c) => c.id), ['nes',  'snes',  'gb',  'gbc',  'gba',  'pce',  'sms',  'gg', 'ws', 'wsc']);
    const miennes = SYSTEMES.map((s) => s.libretro);
    for (const c of emu.consoles) {
      assert.ok(REFERENTIEL.includes(c.libretro) || miennes.includes(c.libretro), c.libretro);
      assert.ok(c.folder && !/[/\\]/.test(c.folder));
      assert.ok(c.extensions.length && c.extensions.every((e) => /^\.[a-z0-9]{1,8}$/.test(e)));
    }
  });

  it('a un nom, une présentation et un rappel des BIOS en français et en anglais, sans HTML', () => {
    for (const c of [fr, en]) {
      const t = c.messages.apps.mesen;
      for (const k of ['name', 'description', 'bios']) assert.ok(typeof t[k] === 'string' && t[k] && !/[<>]/.test(t[k]), k);
      assert.ok(c.messages.plugin.name && c.messages.plugin.description);
    }
  });

  it('ajoute la WonderSwan et la WonderSwan Color, absentes du cœur, sans en remplacer une', () => {
    for (const s of SYSTEMES) {
      assert.ok(!REFERENTIEL.includes(s.libretro), s.libretro);
      assert.ok(s.name && s.extensions.length && s.bios.length);
      for (const b of s.bios) assert.match(b, /^[\w.-]+$/);
      const c = emu.consoles.find((x) => x.libretro === s.libretro);
      assert.deepEqual(c.extensions, s.extensions);
    }
    assert.deepEqual(SYSTEMES.map((s) => s.extensions).flat(), ['.ws', '.wsc']);
  });

  it('a le rappel des BIOS de chaque console ajoutée en français et en anglais', () => {
    for (const c of [fr, en]) {
      for (const id of ['wonderswan', 'wonderswan-color']) {
        const t = c.messages.systems[id].bios;
        assert.ok(typeof t === 'string' && t && !/[<>]/.test(t), id);
      }
    }
  });
});
