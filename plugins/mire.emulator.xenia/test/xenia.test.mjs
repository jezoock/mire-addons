import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const dir = new URL('../', import.meta.url);
const lire = (rel) => JSON.parse(readFileSync(new URL(rel, dir), 'utf8'));

describe('mire.emulator.xenia', () => {
  const manifeste = lire('mire-plugin.json');
  const emu = lire('apps/xenia.json');
  const sys = lire('systems/xbox360.json');
  const fr = lire('i18n/fr.json');
  const en = lire('i18n/en.json');

  it('est un plugin de données sans permission, avec un émulateur et sa console', () => {
    assert.equal(manifeste.level, 'data');
    assert.equal(manifeste.permissions, undefined);
    assert.deepEqual(manifeste.contributes.apps, [{ id: 'xenia', file: 'apps/xenia.json' }]);
    assert.deepEqual(manifeste.contributes.systems, [{ id: 'xbox360', file: 'systems/xbox360.json' }]);
  });

  it('se télécharge depuis une adresse https:', () => {
    assert.equal(new URL(emu.site).protocol, 'https:');
    assert.equal(emu.source.github, 'xenia-canary/xenia-canary-releases');
  });

  it('lance le jeu avec {rom}, une seule fois', () => {
    assert.deepEqual(emu.args, ["--fullscreen","{rom}"]);
    assert.equal(emu.args.filter((a) => a.includes('{rom}')).length, 1);
  });

  it('la console de l’émulateur est celle que le plugin déclare', () => {
    assert.equal(emu.consoles[0].libretro, sys.libretro);
    assert.ok((sys.bios ?? []).every((n) => !/[\\/]/.test(n)));
  });

  it('a ses textes en français et en anglais, sans HTML', () => {
    for (const c of [fr, en]) {
      for (const t of [c.messages.plugin.description, c.messages.apps.xenia.description, c.messages.apps.xenia.bios, c.messages.systems.xbox360.bios]) assert.ok(t && !/[<>]/.test(t));
    }
  });
});
