import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ID = 'mire.emulator.shadps4';
const dir = new URL('../', import.meta.url);
const lire = (rel) => JSON.parse(readFileSync(new URL(rel, dir), 'utf8'));
// Motif simple de Mire : `*` et `?` seulement, sans séparateur de dossier.
const motifSimple = (m) => typeof m === 'string' && m.length > 0 && m.length <= 100 && !/[/\\:<>"|]/.test(m);
const segmentSur = (s) => typeof s === 'string' && s.length > 0 && s.length <= 64 && s !== '.' && s !== '..' && !/[<>:"/\\|?*]/.test(s);
const BASES = ['emulators', 'install', 'documents', 'appData', 'xdgConfig', 'xdgData'];

describe(ID, () => {
  const manifeste = lire('mire-plugin.json');
  const emu = lire('apps/shadps4.json');
  const ps4 = lire('systems/ps4.json');
  const fr = lire('i18n/fr.json');
  const en = lire('i18n/en.json');

  it('est un plugin de données sans permission, en 1.1.0, avec un émulateur et une console', () => {
    assert.equal(manifeste.id, ID);
    assert.equal(manifeste.version, '1.1.0');
    assert.equal(manifeste.level, 'data');
    assert.equal(manifeste.permissions, undefined);
    assert.equal(manifeste.main, undefined);
    assert.deepEqual(manifeste.contributes.apps, [{ id: 'shadps4', file: 'apps/shadps4.json' }]);
    assert.deepEqual(manifeste.contributes.systems, [{ id: 'ps4', file: 'systems/ps4.json' }]);
    assert.equal(emu.kind, 'emulator');
  });

  it('se télécharge depuis la dernière version GitHub officielle, en https:', () => {
    assert.equal(new URL(emu.site).protocol, 'https:');
    assert.equal(emu.source.github, 'shadps4-emu/shadPS4');
    assert.deepEqual(Object.keys(emu.source.files).sort(), ['linux', 'windows']);
    assert.deepEqual(Object.keys(emu.program).sort(), ['linux', 'windows']);
    for (const m of [...Object.values(emu.source.files), ...Object.values(emu.program)]) assert.ok(motifSimple(m), m);
  });

  it('lance le jeu avec {rom}, une seule fois, sans autre variable', () => {
    assert.deepEqual(emu.args, ['-f', 'true', '-g', '{rom}']);
    assert.equal(emu.args.filter((a) => a.includes('{rom}')).length, 1);
    for (const a of emu.args) assert.ok(!/[{}]/.test(a.replaceAll('{rom}', '')), a);
  });

  it('gère la PlayStation 4, ajoutée par ce plugin, rangée dans son dossier', () => {
    assert.equal(emu.consoles.length, 1);
    const [c] = emu.consoles;
    assert.equal(c.libretro, ps4.libretro);
    assert.equal(c.libretro, 'Sony - PlayStation 4');
    assert.ok(c.folder && !/[/\\]/.test(c.folder));
    assert.ok(c.extensions.every((e) => /^\.[a-z0-9]{1,8}$/.test(e)));
  });

  it('décrit le dossier des modules système et ne cite que des noms de fichiers', () => {
    for (const sys of ['windows', 'linux']) {
      const [base, ...rest] = emu.bios[sys];
      assert.ok(BASES.includes(base), base);
      assert.ok(rest.every(segmentSur), sys);
    }
    assert.ok(emu.bios.portable.markers.every(segmentSur) && emu.bios.portable.dir.every(segmentSur));
    assert.ok(ps4.bios.length > 0 && ps4.bios.every((f) => segmentSur(f) && f.endsWith('.sprx')));
  });

  it('a ses textes en français et en anglais, sans HTML ni lien', () => {
    for (const c of [fr, en]) {
      const t = c.messages.apps.shadps4;
      for (const k of ['name', 'description', 'bios']) assert.ok(typeof t[k] === 'string' && t[k] && !/[<>]|https?:/.test(t[k]), k);
      assert.ok(c.messages.systems.ps4.bios && !/[<>]|https?:/.test(c.messages.systems.ps4.bios));
      assert.ok(c.messages.plugin.name && c.messages.plugin.description);
    }
  });

  it('jeux rangés en dossier (P7-10 de Mire) : repères de la console, l’émulateur reçoit le fichier repère', () => {
    assert.deepEqual(ps4.folderGame, { markers: ['eboot.bin'], launch: 'file' });
  });
});
