import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MessageChannel } from 'node:worker_threads';
import { validateManifest } from '@mire/plugin-sdk';
import { validatePluginDir } from '@mire/plugin-sdk/validate';
import { THEME_API_VERSION, THEME_HANDSHAKE_KEY, themeEvents, themeMethods } from '../dist/mire-theme-api.mjs';
import { connect, ThemeApiError } from '../dist/mire-theme-client.mjs';
import { applySettings, DEFAULT_SETTINGS, normalizeSettings } from '../dist/settings.mjs';
import { t, useLanguage } from '../dist/texts.mjs';

const PLUGIN_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DIST_DIR = path.join(PLUGIN_DIR, 'dist');
const ALLOWED_MIME_EXTS = new Set([
  '.html',
  '.css',
  '.mjs',
  '.js',
  '.json',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.svg',
  '.woff2',
  '.ogg',
  '.wav',
]);

const readJson = (rel) => JSON.parse(readFileSync(path.join(PLUGIN_DIR, rel), 'utf8'));

function walkFiles(dir, prefix = '') {
  const out = [];
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    const st = lstatSync(full);
    assert.equal(st.isSymbolicLink(), false, `Lien symbolique interdit : ${rel}`);
    if (st.isDirectory()) out.push(...walkFiles(full, rel));
    else if (st.isFile()) out.push({ rel, full });
  }
  return out;
}

function flattenKeys(obj, prefix = '', out = new Map()) {
  for (const [k, v] of Object.entries(obj ?? {})) {
    const next = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') out.set(next, v);
    else if (v && typeof v === 'object' && !Array.isArray(v)) flattenKeys(v, next, out);
  }
  return out;
}

function extractVars(str) {
  return [...str.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
}

function hashDir(dir = DIST_DIR) {
  const map = new Map();
  for (const { rel, full } of walkFiles(dir)) {
    const hash = createHash('sha256').update(readFileSync(full)).digest('hex');
    map.set(rel, hash);
  }
  return map;
}

describe('mire.theme.crt90 — manifeste, thème et i18n', () => {
  const manifest = readJson('mire-plugin.json');
  const theme = readJson('theme.json');
  const en = readJson('i18n/en.json');
  const fr = readJson('i18n/fr.json');

  it('passe la validation officielle du SDK', async () => {
    assert.equal(validateManifest(manifest, { official: true }).ok, true);
    const dirResult = await validatePluginDir(PLUGIN_DIR, { official: true });
    assert.deepEqual(dirResult.issues, []);
  });

  it('déclare le thème crt90 et les 5 réglages attendus', () => {
    assert.equal(manifest.id, 'mire.theme.crt90');
    assert.equal(manifest.level, 'code');
    assert.deepEqual(manifest.contributes.themes, [{ id: 'crt90', file: 'theme.json', entry: 'dist/index.html' }]);
    assert.equal(theme.format, 1);
    assert.equal(theme.id, 'crt90');
    assert.deepEqual(
      manifest.settings.map((s) => s.key),
      ['phosphor', 'scanlines', 'curvature', 'bootStatic', 'sound'],
    );
  });

  it('aligne i18n/en.json et i18n/fr.json (clés, réglages, variables, sûreté)', () => {
    assert.equal(en.meta.code, 'en');
    assert.equal(fr.meta.code, 'fr');

    const enMap = flattenKeys(en.messages);
    const frMap = flattenKeys(fr.messages);
    assert.deepEqual([...enMap.keys()].sort(), [...frMap.keys()].sort());

    for (const req of [
      'plugin.name',
      'plugin.description',
      'themes.crt90.name',
      'themes.crt90.description',
      'ui.title',
      'ui.boot.noSignal',
      'ui.boot.tuning',
      'ui.boot.locked',
      'ui.boot.skip',
      'ui.osd.av',
      'ui.osd.stereo',
      'ui.osd.channel',
      'ui.osd.items',
      'ui.carousel.title',
      'ui.carousel.hint',
      'ui.carousel.empty',
      'ui.media.back',
      'ui.media.empty',
      'ui.media.loading',
      'ui.media.groupCount',
      'ui.media.position',
      'ui.media.play',
      'ui.media.edit',
      'ui.media.unavailable',
      'ui.kind.file',
      'ui.kind.site',
      'ui.kind.game',
      'ui.kind.program',
      'ui.kind.stream',
      'ui.screen.search',
      'ui.screen.centre',
      'ui.screen.explorer',
      'ui.screen.settings',
      'ui.vcr.play',
      'ui.vcr.pause',
      'ui.vcr.stop',
      'ui.vcr.idle',
      'ui.search.placeholder',
      'ui.search.empty',
      'ui.search.results',
      'ui.status.connecting',
      'ui.status.opening',
      'ui.status.notFound',
      'ui.status.failed',
    ]) {
      assert.ok(enMap.has(req), `Clé manquante dans en.json : ${req}`);
      assert.ok(frMap.has(req), `Clé manquante dans fr.json : ${req}`);
    }

    for (const [key, enVal] of enMap) {
      const frVal = frMap.get(key);
      assert.deepEqual(extractVars(enVal), extractVars(frVal), `Variables différentes pour ${key}`);
      assert.equal(/<[a-zA-Z/!?]/.test(enVal), false, `HTML interdit dans en:${key}`);
      assert.equal(/<[a-zA-Z/!?]/.test(frVal), false, `HTML interdit dans fr:${key}`);
    }
  });
});

describe('mire.theme.crt90 — construction, CSP et paquet', () => {
  it('produit une sortie déterministe et idempotente sous SOURCE_DATE_EPOCH=315532800', () => {
    const env = { ...process.env, SOURCE_DATE_EPOCH: '315532800' };
    // Construit dans deux dossiers temporaires isolés pour ne jamais supprimer `dist/` pendant
    // que les autres suites (`node --test` en parallèle) lisent ou importent les fichiers construits.
    const tmpBase = mkdtempSync(path.join(tmpdir(), 'crt90-build-'));
    const out1 = path.join(tmpBase, 'run1');
    const out2 = path.join(tmpBase, 'run2');
    try {
      execFileSync(process.execPath, ['build.mjs', '--out', out1], { cwd: PLUGIN_DIR, env });
      execFileSync(process.execPath, ['build.mjs', '--out', out2], { cwd: PLUGIN_DIR, env });
      const first = hashDir(out1);
      const second = hashDir(out2);
      const current = hashDir(DIST_DIR);

      assert.deepEqual([...first.entries()], [...second.entries()]);
      assert.deepEqual([...first.entries()], [...current.entries()]);
      assert.ok(first.has('index.html'));
      assert.ok(first.has('mire-theme-api.mjs'));
      assert.ok(first.has('mire-theme-client.mjs'));
      assert.ok(first.has('catalogs.mjs'));
    } finally {
      rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  it('respecte strictement la CSP Mire dans dist/ et ne contient aucun lien symbolique', () => {
    // Vérifie aussi qu'aucun lien symbolique n'existe nulle part dans le dossier du plugin.
    walkFiles(PLUGIN_DIR);

    const distFiles = walkFiles(DIST_DIR);
    for (const { rel, full } of distFiles) {
      const ext = path.extname(rel).toLowerCase();
      assert.ok(ALLOWED_MIME_EXTS.has(ext), `Extension non autorisée dans dist/ : ${rel}`);

      const content = readFileSync(full, 'utf8');
      assert.equal(/\bdata:/i.test(content), false, `URL data: interdite dans ${rel}`);
      assert.equal(/\bblob:/i.test(content), false, `URL blob: interdite dans ${rel}`);

      if (ext === '.html') {
        assert.equal(/<style\b/i.test(content), false, `<style> inline interdit dans ${rel}`);
        assert.equal(/\sstyle\s*=/i.test(content), false, `Attribut style= interdit dans ${rel}`);
        for (const m of content.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
          assert.match(m[1], /\bsrc\s*=/i, `Script sans src interdit dans ${rel}`);
          assert.equal(m[2].trim(), '', `Contenu inline dans <script> interdit dans ${rel}`);
        }
      }

      if (ext === '.mjs' || ext === '.html') {
        assert.equal(/\beval\s*\(/.test(content), false, `eval() interdit dans ${rel}`);
        assert.equal(/\bnew\s+Function\s*\(/.test(content), false, `new Function() interdit dans ${rel}`);
        assert.equal(/\b(?:Shared)?Worker\s*\(/.test(content), false, `Web Worker interdit dans ${rel}`);
        assert.equal(/\bfetch\s*\(/.test(content), false, `fetch() interdit dans ${rel}`);
      }
    }
  });

  it('n’empaquette que les fichiers runtime requis dans package.json#files', () => {
    const pkg = readJson('package.json');
    assert.equal(pkg.name, 'mire.theme.crt90');
    assert.equal(pkg.private, true);
    assert.equal(pkg.version, undefined);
    assert.deepEqual(pkg.devDependencies, { '@mire/plugin-sdk': '0.1.0' });
    assert.equal(pkg.dependencies, undefined);
    assert.deepEqual(pkg.files, ['mire-plugin.json', 'theme.json', 'i18n/', 'dist/']);
    for (const excluded of ['src/', 'dev/', 'test/', 'node_modules/']) {
      assert.equal(pkg.files.includes(excluded), false);
    }
  });
});

describe('mire.theme.crt90 — textes, réglages et client Mire v2', () => {
  it('résout les textes avec repli sur l’anglais et substitution de variables', () => {
    assert.equal(useLanguage('fr-FR'), 'fr');
    assert.equal(t('osd.channel', { channel: '04' }), 'CH 04');
    assert.equal(t('search.empty', { query: 'Akira' }), 'Aucun résultat pour « Akira ».');
    assert.equal(useLanguage('de'), 'en');
    assert.equal(t('search.empty', { query: 'Akira' }), 'No results for “Akira”.');
    assert.equal(t('inconnue.cle'), 'inconnue.cle');
  });

  it('normalise et applique les réglages sur un élément racine', () => {
    const bad = normalizeSettings({ phosphor: 'neon', scanlines: 99, curvature: 'oui' });
    assert.deepEqual(bad, DEFAULT_SETTINGS);

    const custom = normalizeSettings({ phosphor: 'amber', scanlines: 'strong', curvature: false, sound: false });
    const fakeRoot = { dataset: {} };
    applySettings(fakeRoot, custom);
    assert.equal(fakeRoot.dataset.phosphor, 'amber');
    assert.equal(fakeRoot.dataset.scanlines, 'strong');
    assert.equal(fakeRoot.dataset.curvature, 'false');
  });

  it('effectue la poignée de main MessageChannel v2 et gère appels, événements et erreurs', async () => {
    const { port1: hostPort, port2: themePort } = new MessageChannel();
    const listeners = new Set();
    const fakeParent = {
      postMessage(msg) {
        if (msg?.[THEME_HANDSHAKE_KEY] === 'ready') {
          queueMicrotask(() => {
            for (const fn of listeners) {
              fn({
                source: fakeParent,
                data: { [THEME_HANDSHAKE_KEY]: 'port' },
                ports: [themePort],
              });
            }
          });
        }
      },
    };
    const fakeWin = {
      parent: fakeParent,
      addEventListener(type, fn) {
        if (type === 'message') listeners.add(fn);
      },
      removeEventListener(type, fn) {
        if (type === 'message') listeners.delete(fn);
      },
      setTimeout,
      clearTimeout,
    };

    hostPort.onmessage = (event) => {
      const m = event.data;
      if (m.type === 'hello') {
        assert.ok(m.versions.includes(THEME_API_VERSION));
        hostPort.postMessage({
          type: 'welcome',
          version: 2,
          methods: [...themeMethods(2)],
          events: [...themeEvents(2)],
        });
        return;
      }
      if (m.type === 'call') {
        if (m.method === 'app.info') {
          hostPort.postMessage({ type: 'result', id: m.id, ok: true, value: { apiVersion: 2, language: 'fr' } });
        } else if (m.method === 'pages.list') {
          hostPort.postMessage({
            type: 'result',
            id: m.id,
            ok: true,
            value: [{ id: 'movies', name: 'Films', pinned: true, order: 0 }],
          });
        } else if (m.method === 'settings.get') {
          hostPort.postMessage({ type: 'result', id: m.id, ok: true, value: { phosphor: 'green' } });
        } else if (m.method === 'elements.open') {
          hostPort.postMessage({ type: 'result', id: m.id, ok: false, error: 'no-input' });
        }
      }
    };

    const client = await connect({ window: fakeWin, timeout: 2000 });
    assert.equal(client.version, 2);
    assert.deepEqual(await client.app.info(), { apiVersion: 2, language: 'fr' });
    assert.deepEqual(await client.pages.list(), [{ id: 'movies', name: 'Films', pinned: true, order: 0 }]);
    assert.deepEqual(await client.settings.get(), { phosphor: 'green' });

    await assert.rejects(
      () => client.elements.open('el-1'),
      (err) => err instanceof ThemeApiError && err.code === 'no-input',
    );

    let eventCount = 0;
    const off = client.on('pages.changed', () => {
      eventCount += 1;
    });
    hostPort.postMessage({ type: 'event', name: 'pages.changed' });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(eventCount, 1);
    off();

    client.close();
    hostPort.close();
  });
});
