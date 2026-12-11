import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { flattenTexts, textVariables, validateManifest } from '@mire/plugin-sdk';
import { validatePluginDir } from '@mire/plugin-sdk/validate';
import { buildTheme } from '../build.mjs';
import { connectMire, describeThemeError, isSafeImageUrl } from '../dist/bridge.mjs';
import { CATALOGS } from '../dist/catalogs.mjs';
import { connect as connectClient, THEME_API_VERSION, ThemeApiError } from '../dist/mire-theme-client.mjs';
import { applySettings, DEFAULT_SETTINGS, normalizeSettings, SETTING_OPTIONS } from '../dist/settings.mjs';
import { applyTranslations, createTranslator, formatCount, normalizeLanguage } from '../dist/texts.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_DIR = path.dirname(HERE);
const DIST_DIR = path.join(PLUGIN_DIR, 'dist');

const ALLOWED_MIME_EXTENSIONS = new Set([
  '.html',
  '.css',
  '.mjs',
  '.svg',
  '.webp',
  '.png',
  '.jpg',
  '.jpeg',
  '.woff2',
]);

function walkFiles(dir, base = '') {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const rel = base ? `${base}/${name}` : name;
    const st = lstatSync(full);
    assert.equal(st.isSymbolicLink(), false, `Lien symbolique interdit : ${rel}`);
    if (st.isDirectory()) {
      out.push(...walkFiles(full, rel));
    } else {
      out.push({ rel, full });
    }
  }
  return out;
}

function createTempDir(prefix) {
  return mkdtempSync(path.join(tmpdir(), prefix));
}

describe('manifeste, structure et i18n de mire.theme.sumi', () => {
  it('passe validateManifest et validatePluginDir en mode officiel', async () => {
    const manifest = JSON.parse(readFileSync(path.join(PLUGIN_DIR, 'mire-plugin.json'), 'utf8'));
    const manifestResult = validateManifest(manifest, { official: true });
    assert.deepEqual(manifestResult.issues, []);
    assert.equal(manifestResult.ok, true);
    assert.equal(manifest.permissions, undefined);

    const dirResult = await validatePluginDir(PLUGIN_DIR, { official: true });
    assert.deepEqual(dirResult.issues, []);
    assert.equal(dirResult.ok, true);
  });

  it('déclare theme.json, les 5 réglages et un package.json propre', () => {
    const manifest = JSON.parse(readFileSync(path.join(PLUGIN_DIR, 'mire-plugin.json'), 'utf8'));
    const theme = JSON.parse(readFileSync(path.join(PLUGIN_DIR, 'theme.json'), 'utf8'));
    const pkg = JSON.parse(readFileSync(path.join(PLUGIN_DIR, 'package.json'), 'utf8'));

    assert.deepEqual(theme, {
      format: 1,
      id: 'sumi',
      name: { key: 'themes.sumi.name' },
      description: { key: 'themes.sumi.description' },
    });

    assert.deepEqual(
      manifest.settings.map((s) => s.key),
      ['paper', 'motion', 'inkTexture', 'cyberFx', 'sound'],
    );

    assert.equal(pkg.name, 'mire.theme.sumi');
    assert.equal(pkg.private, true);
    assert.equal(pkg.dependencies, undefined);
    assert.deepEqual(pkg.files, ['mire-plugin.json', 'theme.json', 'i18n/', 'dist/']);
    for (const excluded of ['src/', 'dev/', 'test/', 'node_modules/']) {
      assert.equal(pkg.files.includes(excluded), false);
    }
  });

  it('garantit la parité exacte des clés, variables et absence de HTML entre en.json et fr.json', () => {
    const en = JSON.parse(readFileSync(path.join(PLUGIN_DIR, 'i18n', 'en.json'), 'utf8'));
    const fr = JSON.parse(readFileSync(path.join(PLUGIN_DIR, 'i18n', 'fr.json'), 'utf8'));

    assert.equal(en.meta.code, 'en');
    assert.equal(fr.meta.code, 'fr');

    const enFlat = flattenTexts(en.messages);
    const frFlat = flattenTexts(fr.messages);
    assert.deepEqual([...frFlat.keys()].sort(), [...enFlat.keys()].sort());

    const htmlTag = /<[a-zA-Z/!?]/;
    for (const [key, enVal] of enFlat) {
      const frVal = frFlat.get(key);
      assert.equal(typeof enVal, 'string', `Texte attendu pour ${key} (en)`);
      assert.equal(typeof frVal, 'string', `Texte attendu pour ${key} (fr)`);
      assert.equal(htmlTag.test(enVal), false, `HTML interdit dans en.json (${key})`);
      assert.equal(htmlTag.test(frVal), false, `HTML interdit dans fr.json (${key})`);
      assert.deepEqual(textVariables(frVal), textVariables(enVal), `Variables différentes pour ${key}`);
    }
  });
});

describe('construction déterministe et conformité CSP stricte de dist/', () => {
  it('produit exactement les mêmes octets sur deux exécutions via --out sous SOURCE_DATE_EPOCH', () => {
    const outA = createTempDir('sumi-build-a-');
    const outB = createTempDir('sumi-build-b-');
    try {
      const env = { ...process.env, SOURCE_DATE_EPOCH: '315532800' };
      const rA = spawnSync(process.execPath, ['build.mjs', '--out', outA], { cwd: PLUGIN_DIR, env, encoding: 'utf8' });
      const rB = spawnSync(process.execPath, ['build.mjs', '--out', outB], { cwd: PLUGIN_DIR, env, encoding: 'utf8' });
      assert.equal(rA.status, 0, rA.stderr);
      assert.equal(rB.status, 0, rB.stderr);

      const filesA = walkFiles(outA);
      const filesB = walkFiles(outB);
      assert.deepEqual(filesA.map((f) => f.rel), filesB.map((f) => f.rel));
      for (let i = 0; i < filesA.length; i++) {
        assert.equal(
          readFileSync(filesA[i].full).equals(readFileSync(filesB[i].full)),
          true,
          `Sortie non déterministe pour ${filesA[i].rel}`,
        );
      }
    } finally {
      rmSync(outA, { recursive: true, force: true });
      rmSync(outB, { recursive: true, force: true });
    }
  });

  it('préserve les fichiers binaires octet pour octet et refuse liens symboliques ou extensions inconnues', async () => {
    const work = createTempDir('sumi-bin-');
    try {
      const src = path.join(work, 'src');
      const out = path.join(work, 'out');
      mkdirSync(src, { recursive: true });
      const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0x80]);
      writeFileSync(path.join(src, 'pixel.png'), pngBytes);
      writeFileSync(path.join(src, 'index.html'), '<!doctype html>\r\n<html></html>\r\n', 'utf8');

      await buildTheme({ srcDir: src, outDir: out, i18nDir: path.join(PLUGIN_DIR, 'i18n') });
      assert.equal(readFileSync(path.join(out, 'pixel.png')).equals(pngBytes), true);
      assert.equal(readFileSync(path.join(out, 'index.html'), 'utf8'), '<!doctype html>\n<html></html>\n');

      writeFileSync(path.join(src, 'bad.txt'), 'forbidden');
      await assert.rejects(
        buildTheme({ srcDir: src, outDir: out, i18nDir: path.join(PLUGIN_DIR, 'i18n') }),
        /Extension non autorisée/,
      );
      rmSync(path.join(src, 'bad.txt'));

      symlinkSync(path.join(src, 'pixel.png'), path.join(src, 'link.png'));
      await assert.rejects(
        buildTheme({ srcDir: src, outDir: out, i18nDir: path.join(PLUGIN_DIR, 'i18n') }),
        /Lien symbolique refusé/,
      );
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it('ne contient aucun motif interdit par la CSP stricte dans dist/', () => {
    const files = walkFiles(DIST_DIR);
    assert.ok(files.length > 0);
    for (const { rel, full } of files) {
      const ext = path.extname(rel).toLowerCase();
      assert.equal(ALLOWED_MIME_EXTENSIONS.has(ext), true, `Extension hors THEME_MIME : ${rel}`);

      if (ext === '.html' || ext === '.css' || ext === '.mjs' || ext === '.svg') {
        const text = readFileSync(full, 'utf8');
        assert.equal(/\bdata:/i.test(text), false, `URL data: interdite dans ${rel}`);
        assert.equal(/\bblob:/i.test(text), false, `URL blob: interdite dans ${rel}`);
        assert.equal(/<style\b/i.test(text), false, `<style> interdit dans ${rel}`);
        assert.equal(/\bstyle\s*=/i.test(text), false, `Attribut style= interdit dans ${rel}`);
        assert.equal(/\beval\s*\(/.test(text), false, `eval() interdit dans ${rel}`);
        assert.equal(/\bnew\s+Function\b/.test(text), false, `new Function interdit dans ${rel}`);
        assert.equal(/\bnew\s+Worker\s*\(/.test(text), false, `Worker() interdit dans ${rel}`);
        assert.equal(/\bfetch\s*\(/.test(text), false, `fetch() interdit dans ${rel}`);
        if (ext === '.html') {
          for (const tag of text.matchAll(/<script\b([^>]*)>/gi)) {
            assert.match(tag[1], /\bsrc\s*=/i, `Script inline interdit dans ${rel}`);
          }
        }
      }
    }
  });
});

describe('modules runtime dist/ (texts, settings, bridge)', () => {
  it('normalise les langues, traduit avec variables et applique aux attributs data-i18n*', () => {
    assert.equal(normalizeLanguage('fr-FR'), 'fr');
    assert.equal(normalizeLanguage('EN_us'), 'en');
    assert.equal(normalizeLanguage('ja-JP'), 'en');
    assert.equal(normalizeLanguage(null), 'en');

    const tFr = createTranslator('fr-CA', CATALOGS);
    assert.equal(tFr.lang, 'fr');
    assert.equal(tFr('home.itemCount', { count: 7 }), '7 éléments');
    assert.equal(formatCount(tFr, 'home.itemCountOne', 'home.itemCount', 1), '1 élément');
    assert.equal(formatCount(tFr, 'home.itemCountOne', 'home.itemCount', 2), '2 éléments');
    assert.equal(formatCount(tFr, 'home.itemCountOne', 'home.itemCount', 0), '0 éléments');
    assert.equal(tFr('missing.key'), 'missing.key');

    const tEn = createTranslator('en', CATALOGS);
    assert.equal(formatCount(tEn, 'home.itemCountOne', 'home.itemCount', 1), '1 item');
    assert.equal(formatCount(tEn, 'home.itemCountOne', 'home.itemCount', 0), '0 items');
    assert.equal(formatCount(tEn, 'search.resultsCountOne', 'search.resultsCount', 1), '1 result');
    assert.equal(formatCount(tEn, 'tags.countOne', 'tags.count', 1), '1 tagged item');

    const tFallback = createTranslator('fr', {
      en: { greet: 'Hello {name}', onlyEn: 'Fallback {n}' },
      fr: { greet: 'Bonjour {name}' },
    });
    assert.equal(tFallback('greet', { name: 'Mire' }), 'Bonjour Mire');
    assert.equal(tFallback('onlyEn', { n: 2 }), 'Fallback 2');

    const makeEl = (attrs) => ({
      attrs: new Map(Object.entries(attrs)),
      textContent: '',
      getAttribute(k) {
        return this.attrs.get(k) ?? null;
      },
      setAttribute(k, v) {
        this.attrs.set(k, String(v));
      },
    });
    const elText = makeEl({ 'data-i18n': 'nav.search', 'data-i18n-aria': 'nav.search' });
    const elInput = makeEl({ 'data-i18n-placeholder': 'search.placeholder', 'data-i18n-title': 'search.hint' });
    const fakeRoot = {
      querySelectorAll(selector) {
        if (selector === '[data-i18n]' || selector === '[data-i18n-aria]') return [elText];
        if (selector === '[data-i18n-placeholder]' || selector === '[data-i18n-title]') return [elInput];
        return [];
      },
    };
    applyTranslations(fakeRoot, tFr);
    assert.equal(elText.textContent, 'Rechercher');
    assert.equal(elText.getAttribute('aria-label'), 'Rechercher');
    assert.equal(elInput.getAttribute('placeholder'), tFr('search.placeholder'));
    assert.equal(elInput.getAttribute('title'), tFr('search.hint'));
  });

  it('valide les réglages et applique les attributs data-* sur rootEl', () => {
    assert.deepEqual(SETTING_OPTIONS.paper, ['sakura', 'celadon', 'crepuscule']);
    assert.deepEqual(SETTING_OPTIONS.motion, ['dynamic', 'calm', 'reduced']);
    assert.deepEqual(normalizeSettings(undefined), DEFAULT_SETTINGS);
    assert.deepEqual(
      normalizeSettings({ paper: 'invalid', motion: 'calm', inkTexture: 'yes', cyberFx: false, sound: true }),
      { paper: 'sakura', motion: 'calm', inkTexture: true, cyberFx: false, sound: true },
    );

    const attrs = new Map();
    const fakeRoot = { setAttribute: (k, v) => attrs.set(k, v) };
    const applied = applySettings(fakeRoot, { paper: 'crepuscule', motion: 'reduced', inkTexture: false, cyberFx: true, sound: false });
    assert.deepEqual(applied, { paper: 'crepuscule', motion: 'reduced', inkTexture: false, cyberFx: true, sound: false });
    assert.equal(attrs.get('data-paper'), 'crepuscule');
    assert.equal(attrs.get('data-motion'), 'reduced');
    assert.equal(attrs.get('data-ink-texture'), 'false');
    assert.equal(attrs.get('data-cyber-fx'), 'true');
    assert.equal(attrs.get('data-sound'), 'false');
  });

  it('filtre les URLs d’image et traduit les erreurs thème', () => {
    assert.equal(isSafeImageUrl('mire-theme://sumi/_core/image/a.png'), true);
    assert.equal(isSafeImageUrl('https://cdn.exemple.org/poster.jpg'), true);
    assert.equal(isSafeImageUrl('http://127.0.0.1:4179/theme/_core/image/a.svg'), true);
    assert.equal(isSafeImageUrl('/theme/_core/image/a.svg'), true);
    assert.equal(isSafeImageUrl('./cover.webp'), true);
    assert.equal(isSafeImageUrl('//evil.example/a.png'), false);
    assert.equal(isSafeImageUrl('data:image/png;base64,AAA'), false);
    assert.equal(isSafeImageUrl('blob:https://mire.local/123'), false);
    assert.equal(isSafeImageUrl('javascript:alert(1)'), false);
    assert.equal(isSafeImageUrl(''), false);

    const t = createTranslator('fr', CATALOGS);
    assert.equal(describeThemeError(new ThemeApiError('inactive'), t), null);
    assert.equal(describeThemeError(new ThemeApiError('no-input'), t), t('status.errorNoInput'));
    assert.equal(describeThemeError(new ThemeApiError('not-found'), t), t('status.errorNotFound'));
    assert.equal(describeThemeError(new ThemeApiError('failed'), t), t('status.errorFailed'));
    assert.equal(describeThemeError(new Error('other'), t), t('status.errorGeneric'));
  });
});

describe('poignée de main MessageChannel v2 et client dist/mire-theme-client.mjs', () => {
  it('exécute la poignée de main v2, les appels, les événements et la gestion d’erreurs', async () => {
    const listeners = new Set();
    const hostParent = {};
    const channel = new MessageChannel();

    const mockWindow = {
      parent: {
        postMessage(msg) {
          if (msg?.['mire-theme'] === 'ready') {
            queueMicrotask(() => {
              for (const fn of listeners) {
                fn({ source: hostParent, data: { 'mire-theme': 'port' }, ports: [channel.port2] });
              }
            });
          }
        },
      },
      addEventListener(type, fn) {
        if (type === 'message') listeners.add(fn);
      },
      removeEventListener(type, fn) {
        if (type === 'message') listeners.delete(fn);
      },
      setTimeout,
      clearTimeout,
    };
    // `e.source === win.parent` dans `receivePort`
    hostParent.postMessage = mockWindow.parent.postMessage;
    mockWindow.parent = hostParent;

    const storage = new Map();
    let active = true;
    channel.port1.onmessage = (event) => {
      const m = event.data;
      if (m.type === 'hello') {
        assert.deepEqual(m.versions, [1, 2]);
        channel.port1.postMessage({
          type: 'welcome',
          version: 2,
          methods: ['app.info', 'pages.list', 'settings.get', 'storage.set', 'storage.get', 'screens.open'],
          events: ['view.changed', 'language.changed'],
        });
      } else if (m.type === 'call') {
        if (m.method === 'app.info') {
          channel.port1.postMessage({ type: 'result', id: m.id, ok: true, value: { apiVersion: 2, language: 'fr' } });
        } else if (m.method === 'pages.list') {
          channel.port1.postMessage({ type: 'result', id: m.id, ok: true, value: [{ id: 'movies', name: 'Films', pinned: true }] });
        } else if (m.method === 'settings.get') {
          channel.port1.postMessage({ type: 'result', id: m.id, ok: true, value: { paper: 'celadon', motion: 'calm' } });
        } else if (m.method === 'storage.set') {
          storage.set(m.args[0], m.args[1]);
          channel.port1.postMessage({ type: 'result', id: m.id, ok: true, value: true });
        } else if (m.method === 'storage.get') {
          channel.port1.postMessage({ type: 'result', id: m.id, ok: true, value: storage.get(m.args[0]) ?? null });
        } else if (m.method === 'screens.open') {
          if (!active) {
            channel.port1.postMessage({ type: 'result', id: m.id, ok: false, error: 'inactive' });
          } else if (m.args[0] === 'missing') {
            channel.port1.postMessage({ type: 'result', id: m.id, ok: false, error: 'not-found' });
          } else {
            channel.port1.postMessage({ type: 'result', id: m.id, ok: true, value: true });
          }
        }
      }
    };

    const client = await connectMire({ window: mockWindow, timeout: 1000 });
    assert.equal(client.version, THEME_API_VERSION);
    assert.deepEqual(await client.app.info(), { apiVersion: 2, language: 'fr' });
    assert.deepEqual(await client.pages.list(), [{ id: 'movies', name: 'Films', pinned: true }]);
    assert.deepEqual(await client.settings.get(), { paper: 'celadon', motion: 'calm' });
    assert.equal(await client.storage.set('tab', 'movies'), true);
    assert.equal(await client.storage.get('tab'), 'movies');
    assert.equal(await client.screens.open('settings'), true);

    active = false;
    await assert.rejects(client.screens.open('settings'), (e) => e instanceof ThemeApiError && e.code === 'inactive');
    active = true;
    await assert.rejects(client.screens.open('missing'), (e) => e instanceof ThemeApiError && e.code === 'not-found');

    const received = [];
    const off = client.on('view.changed', (v) => received.push(v));
    channel.port1.postMessage({ type: 'event', name: 'view.changed', data: { visible: false } });
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(received, [{ visible: false }]);
    off();

    client.close();
    await assert.rejects(client.app.info(), (e) => e instanceof ThemeApiError && e.code === 'closed');
    channel.port1.close();
  });

  it('exporte également connect depuis mire-theme-client.mjs', () => {
    assert.equal(typeof connectClient, 'function');
  });
});
