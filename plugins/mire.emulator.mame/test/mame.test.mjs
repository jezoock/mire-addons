import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readSystemData } from '../../../sdk/src/systems.ts';

const ID = 'mire.emulator.mame';
const dir = new URL('../', import.meta.url);
const lire = (rel) => JSON.parse(readFileSync(new URL(rel, dir), 'utf8'));
// Motif simple de Mire : `*` et `?` seulement, sans séparateur de dossier (liens : adresse https:).
const motifSimple = (m) => typeof m === 'string' && m.length > 0 && m.length <= 200 && !/[\\:<>"|]/.test(m.replace(/^https:/, ''));
// Consoles du cœur de Mire que ce plugin cite sans les déclarer (packages/shared/src/systems.ts).
const DU_COEUR = [];
// Console que ce plugin ajoute (contribution `systems`), ou aucune.
const AJOUTEE = {"id": "arcade", "libretro": "MAME", "extensions": [], "bios": ["neogeo.zip", "pgm.zip", "playch10.zip"]};

describe(ID, () => {
  const manifeste = lire('mire-plugin.json');
  const emu = lire('apps/mame.json');
  const fr = lire('i18n/fr.json');
  const en = lire('i18n/en.json');

  it('est un plugin de données sans permission, en 1.1.0, avec un émulateur', () => {
    assert.equal(manifeste.id, ID);
    assert.equal(manifeste.version, '1.1.0');
    assert.equal(manifeste.level, 'data');
    assert.equal(manifeste.permissions, undefined);
    assert.equal(manifeste.main, undefined);
    assert.deepEqual(manifeste.contributes.apps, [{ id: 'mame', file: 'apps/mame.json' }]);
    assert.equal(emu.kind, 'emulator');
  });

  it('se télécharge depuis une source officielle en https:, motifs simples', () => {
    assert.equal(new URL(emu.site).protocol, 'https:');
    const s = emu.source;
    if (s.github) assert.match(s.github, /^[\w.-]+\/[\w.-]+$/);
    else assert.equal(new URL(s.page).protocol, 'https:');
    const motifs = s.github ? s.files : s.links;
    assert.deepEqual(Object.keys(motifs), ['windows']);
    assert.deepEqual(Object.keys(emu.program), ['windows']);
    for (const m of [...Object.values(motifs), ...Object.values(emu.program)]) assert.ok(motifSimple(m), m);
    if (s.page) for (const m of Object.values(s.links)) assert.ok(new URL(m.replaceAll('*', 'x')).hostname.endsWith(new URL(s.page).hostname.replace(/^www\./, '')), m);
  });

  it('déclare son .exe de Windows comme une archive auto-extractible (extraite par Mire, jamais lancée)', () => {
    assert.equal(emu.selfExtracting, true);
    assert.match(emu.source.files.windows, /\.exe$/);
  });

  it('lance le jeu avec {rom}, une seule fois, sans autre variable', () => {
    assert.deepEqual(emu.args, ['-skip_gameinfo', '{rom}']);
    assert.equal(emu.args.filter((a) => a.includes('{rom}')).length, 1);
    for (const a of emu.args) assert.ok(!/[{}]/.test(a.replaceAll('{rom}', '')), a);
  });

  it('ne déclare que la console prévue, et cite les autres', () => {
    if (AJOUTEE) {
      assert.deepEqual(manifeste.contributes.systems, [{ id: AJOUTEE.id, file: `systems/${AJOUTEE.id}.json` }]);
      const { system, issues } = readSystemData(lire(`systems/${AJOUTEE.id}.json`));
      assert.deepEqual(issues, []);
      assert.equal(system.libretro, AJOUTEE.libretro);
      assert.deepEqual(system.extensions, AJOUTEE.extensions);
      assert.deepEqual(system.bios, AJOUTEE.bios ?? []);
      // Jamais une extension déjà prise par d'autres consoles ou par les jeux PC.
      for (const e of system.extensions) assert.ok(!['.zip', '.7z', '.exe', '.com', '.bat', '.bin', '.iso', '.cue', '.chd'].includes(e), e);
      if (AJOUTEE.bios) for (const c of [fr, en]) assert.ok(c.messages.systems[AJOUTEE.id].bios);
    } else assert.equal(manifeste.contributes.systems, undefined);
    for (const c of emu.consoles) {
      assert.ok(DU_COEUR.includes(c.libretro) || c.libretro === AJOUTEE?.libretro, c.libretro);
      assert.ok(c.folder && !/[/\\]/.test(c.folder));
      assert.ok(c.extensions.length && c.extensions.every((e) => /^\.[a-z0-9]{1,8}$/.test(e)));
    }
  });

  it('a un nom, une présentation et un rappel des BIOS en français et en anglais, sans HTML', () => {
    for (const c of [fr, en]) {
      const t = c.messages.apps.mame;
      for (const k of ['name', 'description', 'bios']) assert.ok(typeof t[k] === 'string' && t[k] && !/[<>]/.test(t[k]), k);
      assert.ok(c.messages.plugin.name && c.messages.plugin.description);
    }
  });
});
