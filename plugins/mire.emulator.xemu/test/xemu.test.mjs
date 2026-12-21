import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const dir = new URL('../', import.meta.url);
const lire = (rel) => JSON.parse(readFileSync(new URL(rel, dir), 'utf8'));

describe('mire.emulator.xemu', () => {
  const manifeste = lire('mire-plugin.json');
  const emu = lire('apps/xemu.json');
  const xbox = lire('systems/xbox.json');
  const fr = lire('i18n/fr.json');
  const en = lire('i18n/en.json');

  it('est un plugin de données sans permission, avec un émulateur et la console Xbox', () => {
    assert.equal(manifeste.level, 'data');
    assert.equal(manifeste.permissions, undefined);
    assert.deepEqual(manifeste.contributes.apps, [{ id: 'xemu', file: 'apps/xemu.json' }]);
    assert.deepEqual(manifeste.contributes.systems, [{ id: 'xbox', file: 'systems/xbox.json' }]);
  });

  it('se télécharge depuis GitHub, en https:', () => {
    assert.equal(new URL(emu.site).protocol, 'https:');
    assert.equal(emu.source.github, 'xemu-project/xemu');
    assert.deepEqual(Object.keys(emu.source.files).sort(), ['linux', 'windows']);
  });

  it('lance le jeu avec {rom}, une seule fois', () => {
    assert.deepEqual(emu.args, ['-full-screen', '-dvd_path', '{rom}']);
  });

  it('la console de l’émulateur est celle que le plugin déclare', () => {
    assert.equal(emu.consoles[0].libretro, xbox.libretro);
    assert.ok(xbox.bios.every((n) => !/[\\/]/.test(n)));
  });

  it('a ses textes en français et en anglais, sans HTML', () => {
    for (const c of [fr, en]) {
      for (const t of [c.messages.apps.xemu.bios, c.messages.systems.xbox.bios, c.messages.apps.xemu.description]) assert.ok(t && !/[<>]/.test(t));
    }
  });
});
