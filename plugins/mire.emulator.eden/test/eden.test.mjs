import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const dir = new URL('../', import.meta.url);
const lire = (rel) => JSON.parse(readFileSync(new URL(rel, dir), 'utf8'));

describe('mire.emulator.eden', () => {
  const manifeste = lire('mire-plugin.json');
  const emu = lire('apps/eden.json');
  const sys = lire('systems/switch.json');
  const fr = lire('i18n/fr.json');
  const en = lire('i18n/en.json');

  it('est un plugin de données sans permission, avec un émulateur et sa console', () => {
    assert.equal(manifeste.level, 'data');
    assert.equal(manifeste.permissions, undefined);
    assert.deepEqual(manifeste.contributes.apps, [{ id: 'eden', file: 'apps/eden.json' }]);
    assert.deepEqual(manifeste.contributes.systems, [{ id: 'switch', file: 'systems/switch.json' }]);
  });

  it('se télécharge depuis une adresse https:', () => {
    assert.equal(new URL(emu.site).protocol, 'https:');
    assert.equal(new URL(emu.source.page).hostname, 'git.eden-emu.dev');
    for (const l of Object.values(emu.source.links)) assert.ok(l.startsWith('https://git.eden-emu.dev/'));
  });

  it('lance le jeu avec {rom}, une seule fois', () => {
    assert.deepEqual(emu.args, ["-f","-g","{rom}"]);
    assert.equal(emu.args.filter((a) => a.includes('{rom}')).length, 1);
  });

  it('la console de l’émulateur est celle que le plugin déclare', () => {
    assert.equal(emu.consoles[0].libretro, sys.libretro);
    assert.ok(sys.bios.every((n) => !/[\\/]/.test(n)));
  });

  it('a ses textes en français et en anglais, sans HTML', () => {
    for (const c of [fr, en]) {
      for (const t of [c.messages.plugin.description, c.messages.apps.eden.description, c.messages.apps.eden.bios, c.messages.systems.switch.bios]) assert.ok(t && !/[<>]/.test(t));
    }
  });
});
