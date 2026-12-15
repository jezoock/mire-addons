import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { readSystemData } from '../../../sdk/src/systems.ts';

const ID = 'mire.emulator.mednafen';
const dir = new URL('../', import.meta.url);
const lire = (rel) => JSON.parse(readFileSync(new URL(rel, dir), 'utf8'));
// Consoles du cœur de Mire (packages/shared/src/systems.ts) citées par ce plugin.
const CŒUR = [
  'Sega - Mega Drive - Genesis',
  'Sega - Master System - Mark III',
  'Sega - Game Gear',
  'Sega - Dreamcast',
];
const SIENNES = ["Atari - Lynx","Nintendo - Virtual Boy"];
const motifSimple = (m) => typeof m === 'string' && m.length > 0 && m.length <= 200 && !/[\\:<>"|]/.test(m.replace(/^https:/, ''));

describe(ID, () => {
  const manifeste = lire('mire-plugin.json');
  const emu = lire('apps/mednafen.json');
  const fr = lire('i18n/fr.json');
  const en = lire('i18n/en.json');

  it('est un plugin de données sans permission ni code, en 1.0.0', () => {
    assert.equal(manifeste.id, ID);
    assert.equal(manifeste.version, '1.0.0');
    assert.equal(manifeste.level, 'data');
    assert.equal(manifeste.permissions, undefined);
    assert.equal(manifeste.main, undefined);
    assert.deepEqual(manifeste.contributes.apps, [{ id: 'mednafen', file: 'apps/mednafen.json' }]);
    assert.equal(emu.kind, 'emulator');
  });

  it('se télécharge depuis une source officielle en https:', () => {
    assert.equal(new URL(emu.site).protocol, 'https:');
    if (emu.source.github) {
      assert.match(emu.source.github, /^[\w.-]+\/[\w.-]+$/);
      for (const m of Object.values(emu.source.files)) assert.ok(motifSimple(m), m);
    } else {
      const hote = new URL(emu.source.page).hostname;
      assert.equal(new URL(emu.source.page).protocol, 'https:');
      for (const m of Object.values(emu.source.links)) assert.ok(new URL(m.replaceAll('*', 'x')).hostname.endsWith(hote), m);
    }
    for (const m of Object.values(emu.program)) assert.ok(motifSimple(m), m);
  });

  it('lance le jeu avec {rom}, une seule fois, sans autre variable', () => {
    const listes = [emu.args, ...emu.consoles.map((c) => c.args).filter(Boolean)];
    for (const args of listes) {
      assert.equal(args.filter((a) => a.includes('{rom}')).length, 1);
      for (const a of args) assert.ok(!/[{}]/.test(a.replaceAll('{rom}', '')), a);
    }
  });

  it('déclare ses consoles (format du SDK) et ne remplace aucune console du cœur', () => {
    const lues = (manifeste.contributes.systems ?? []).map((s) => {
      const { system, issues } = readSystemData(lire(s.file));
      assert.deepEqual(issues, [], s.file);
      return system;
    });
    assert.deepEqual(lues.map((s) => s.libretro), SIENNES);
    for (const s of lues) assert.ok(!CŒUR.includes(s.libretro), s.libretro);
    for (const c of emu.consoles) {
      assert.ok([...CŒUR, ...SIENNES].includes(c.libretro), c.libretro);
      assert.ok(c.folder && !/[/\\]/.test(c.folder));
      assert.ok(c.extensions.length && c.extensions.every((e) => /^\.[a-z0-9]{1,8}$/.test(e)));
    }
    assert.equal(new Set(emu.consoles.map((c) => c.id)).size, emu.consoles.length);
  });

  it('ne contient que des fichiers de texte (aucun BIOS ni firmware)', () => {
    const tous = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tous(new URL(e.name + '/', d)) : [e.name]));
    for (const f of tous(dir)) assert.match(f, /\.(json|mjs)$/, f);
  });

  it('a un nom, une présentation et un rappel des BIOS en français et en anglais, sans HTML', () => {
    for (const c of [fr, en]) {
      const t = c.messages.apps.mednafen;
      for (const k of ['name', 'description', 'bios']) assert.ok(typeof t[k] === 'string' && t[k] && !/[<>]/.test(t[k]), k);
      assert.ok(c.messages.plugin.name && c.messages.plugin.description);
    }
  });
});
