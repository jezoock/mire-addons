import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ID = 'mire.theme.compact';
const THEME = 'compact';
const dir = new URL('../', import.meta.url);
const lire = (rel) => JSON.parse(readFileSync(new URL(rel, dir), 'utf8'));

// Jetons obligatoires du cœur de Mire (PALETTE_TOKENS) : couleurs #rrggbb, sauf ring-mix (pourcentage).
const OBLIGATOIRES = ['bg', 'bg-rail', 'surface', 'surface-2', 'line', 'line-strong', 'text', 'muted', 'ink',
  'bar-white', 'bar-yellow', 'bar-cyan', 'bar-green', 'bar-magenta', 'bar-red', 'bar-blue', 'ring-mix'];
const FACULTATIFS = ['ring-w', 'ring-from', 'mire-edge', 'mono-mix'];
const FONDS = ['bg', 'bg-rail', 'surface', 'surface-2'];
const BARRES = OBLIGATOIRES.filter((k) => k.startsWith('bar-'));

// Contrastes WCAG 2 (mêmes règles que test/a11y/contrast.js de Mire).
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contraste = (a, b) => {
  const [haut, bas] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (haut + 0.05) / (bas + 0.05);
};

describe(ID, () => {
  const manifeste = lire('mire-plugin.json');
  const theme = lire('theme.json');
  const palette = lire(`palettes/${THEME}.json`);
  const t = palette.tokens;

  it('est un plugin de données sans permission ni main, en 1.0.0', () => {
    assert.equal(manifeste.id, ID);
    assert.equal(manifeste.version, '1.0.0');
    assert.equal(manifeste.level, 'data');
    assert.equal(manifeste.permissions, undefined);
    assert.equal(manifeste.main, undefined);
  });

  it('apporte un thème et sa palette, désignés par leur fichier', () => {
    assert.deepEqual(Object.keys(manifeste.contributes).sort(), ['palettes', 'themes']);
    assert.deepEqual(manifeste.contributes.themes, [{ id: THEME, file: 'theme.json' }]);
    assert.deepEqual(manifeste.contributes.palettes, [{ id: THEME, file: `palettes/${THEME}.json` }]);
  });

  it('a la mise en page prévue (menu, accueil, pages)', () => {
    assert.equal(theme.format, 1);
    assert.equal(theme.id, THEME);
    assert.equal(theme.palette, THEME);
    assert.equal(theme.menu.position, 'left');
    assert.equal(theme.home.layout, 'grid');
    assert.deepEqual(theme.page, { layout: 'grid', card: 'line', size: 's', background: 'none' });
  });

  it('ne référence aucun fichier (images, sons, polices avec file) : ceux des thèmes de plugin ne sont pas servis', () => {
    assert.equal(theme.images, undefined);
    assert.equal(theme.sounds, undefined);
    for (const [nom, police] of Object.entries(theme.fonts ?? {})) {
      assert.equal(police?.file, undefined, `fonts.${nom}.file`);
      // Familles : lettres, chiffres, espaces, virgules, tirets et guillemets seulement (règle du cœur).
      assert.match(police.family, /^[\p{L}\p{N} ,'"-]+$/u, `fonts.${nom}.family`);
    }
  });

  it('a une palette sombre qui définit tous les jetons obligatoires dans leur forme', () => {
    assert.equal(palette.scheme, 'dark');
    for (const nom of OBLIGATOIRES) {
      assert.equal(typeof t[nom], 'string', `jeton absent : ${nom}`);
      assert.match(t[nom], nom === 'ring-mix' ? /^\d{1,3}%$/ : /^#[0-9a-f]{6}$/i, nom);
    }
    for (const nom of Object.keys(t)) assert.ok(OBLIGATOIRES.includes(nom) || FACULTATIFS.includes(nom), `jeton inconnu : ${nom}`);
    // Longueur facultative : entière, en pixels, au plus 8 px.
    assert.equal(t['ring-w'], undefined);
  });

  it('texte et texte secondaire : au moins 4.5:1 sur le fond et les surfaces', () => {
    for (const fg of ['text', 'muted']) {
      for (const bg of FONDS) assert.ok(contraste(t[fg], t[bg]) >= 4.5, `${fg} sur ${bg} : ${contraste(t[fg], t[bg]).toFixed(2)}`);
    }
  });

  it('couleurs des sections : au moins 4,5:1 en texte sur les fonds et sous l’encre des barres', () => {
    for (const barre of BARRES) {
      for (const bg of FONDS) assert.ok(contraste(t[barre], t[bg]) >= 4.5, `${barre} sur ${bg} : ${contraste(t[barre], t[bg]).toFixed(2)}`);
      assert.ok(contraste(t.ink, t[barre]) >= 4.5, `ink sur ${barre}`);
    }
  });

  it('anneau de focus et bordures des champs : au moins 3:1 sur le fond et les surfaces', () => {
    const part = parseInt(t['ring-mix'], 10) / 100;
    const melange = (hex) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * part).toString(16).padStart(2, '0')).join('');
    for (const barre of BARRES) {
      for (const bg of FONDS) assert.ok(contraste(melange(t[barre]), t[bg]) >= 3, `anneau ${barre} sur ${bg}`);
    }
    for (const bg of FONDS) assert.ok(contraste(t['line-strong'], t[bg]) >= 3, `line-strong sur ${bg}`);
  });

  it('a ses textes en français et en anglais', () => {
    for (const l of ['fr', 'en']) {
      const m = lire(`i18n/${l}.json`).messages;
      assert.ok(m.plugin.name && m.plugin.description, l);
      assert.ok(m.themes[THEME].name && m.themes[THEME].description, l);
      assert.ok(m.palettes[THEME].name, l);
    }
  });
});
