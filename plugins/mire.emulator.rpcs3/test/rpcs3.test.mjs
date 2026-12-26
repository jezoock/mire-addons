import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ID = 'mire.emulator.rpcs3';
const dir = new URL('../', import.meta.url);
const lire = (rel) => JSON.parse(readFileSync(new URL(rel, dir), 'utf8'));
// Motif simple de Mire : `*` et `?` seulement, sans séparateur de dossier.
const motifSimple = (m) => typeof m === 'string' && m.length > 0 && m.length <= 100 && !/[/\\:<>"|]/.test(m);

describe(ID, () => {
  const manifeste = lire('mire-plugin.json');
  const emu = lire('apps/rpcs3.json');
  const ps3 = lire('systems/ps3.json');
  const fr = lire('i18n/fr.json');
  const en = lire('i18n/en.json');

  it('est un plugin de données sans permission, en 1.1.0, avec un émulateur et une console', () => {
    assert.equal(manifeste.id, ID);
    assert.equal(manifeste.version, '1.1.0');
    assert.equal(manifeste.level, 'data');
    assert.equal(manifeste.permissions, undefined);
    assert.equal(manifeste.main, undefined);
    assert.deepEqual(manifeste.contributes.apps, [{ id: 'rpcs3', file: 'apps/rpcs3.json' }]);
    assert.deepEqual(manifeste.contributes.systems, [{ id: 'ps3', file: 'systems/ps3.json' }]);
    assert.equal(emu.kind, 'emulator');
  });

  it('se télécharge depuis un dépôt GitHub officiel, en https:', () => {
    assert.equal(new URL(emu.site).protocol, 'https:');
    assert.equal(emu.source.github, 'RPCS3/rpcs3-binaries-win');
    assert.deepEqual(Object.keys(emu.source.files), ['windows']);
    assert.deepEqual(Object.keys(emu.program), ['windows']);
    for (const m of [...Object.values(emu.source.files), ...Object.values(emu.program)]) assert.ok(motifSimple(m), m);
  });

  it('lance le jeu avec {rom}, une seule fois, sans autre variable', () => {
    assert.deepEqual(emu.args, ['--no-gui', '--fullscreen', '{rom}']);
    assert.equal(emu.args.filter((a) => a.includes('{rom}')).length, 1);
    for (const a of emu.args) assert.ok(!/[{}]/.test(a.replaceAll('{rom}', '')), a);
  });

  it('gère la PlayStation 3, ajoutée par ce plugin, rangée dans son dossier', () => {
    assert.equal(emu.consoles.length, 1);
    const [c] = emu.consoles;
    assert.equal(c.libretro, ps3.libretro);
    assert.equal(c.libretro, 'Sony - PlayStation 3');
    assert.ok(c.folder && !/[/\\]/.test(c.folder));
    assert.ok(c.extensions.every((e) => /^\.[a-z0-9]{1,8}$/.test(e)));
  });

  it('ne rappelle que des noms de fichiers de BIOS (rien de fourni)', () => {
    assert.deepEqual(ps3.bios, ['PS3UPDAT.PUP']);
    assert.equal(emu.bios, undefined);
  });

  it('a ses textes en français et en anglais, sans HTML ni lien', () => {
    for (const c of [fr, en]) {
      const t = c.messages.apps.rpcs3;
      for (const k of ['name', 'description', 'bios']) assert.ok(typeof t[k] === 'string' && t[k] && !/[<>]|https?:/.test(t[k]), k);
      assert.ok(c.messages.systems.ps3.bios && !/[<>]|https?:/.test(c.messages.systems.ps3.bios));
      assert.ok(c.messages.plugin.name && c.messages.plugin.description);
    }
  });

  it('jeux rangés en dossier (P7-10 de Mire) : repères de la console, l’émulateur reçoit le fichier repère', () => {
    assert.deepEqual(ps3.folderGame, { markers: ['PS3_GAME/USRDIR/EBOOT.BIN', 'USRDIR/EBOOT.BIN'], launch: 'file' });
  });
});
