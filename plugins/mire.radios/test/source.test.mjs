// Radios du monde : contrat attendu par Mire (manifeste, textes, hôtes), conversion des stations, analyse sans
// emplacement (`scan(null)`), bascule entre serveurs, liste gardée. Les réponses de l'annuaire sont celles de
// `test/fixtures/` : aucun test n'appelle le vrai service.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import createSource, { CACHE_TTL, defaultCountry, readSettings, searchParams } from '../src/source.mjs';
import { SERVERS, TIMEOUT, searchStations, searchUrl } from '../src/client.mjs';
import { stationElement, stationElements } from '../src/stations.mjs';
import { fakeContext, fixture, manifest, readJson } from './helpers.mjs';

const KEY_FIP = 'radio:9617a958-0601-11e8-ae97-52543be04c81';
const names = (elements) => elements.map((e) => e.name);

describe('manifeste et contrat', () => {
  it('niveau code, source sans emplacement, seulement les trois serveurs de l’annuaire', () => {
    assert.equal(manifest.id, 'mire.radios');
    assert.equal(manifest.level, 'code');
    assert.deepEqual(manifest.contributes.sources.map((s) => [s.id, s.main, s.tags]), [['svc-radios', 'src/source.mjs', ['radio']]]);
    assert.deepEqual(Object.keys(manifest.permissions), ['hosts']);
    // Chaque hôte déclaré un par un (pas de joker) et rien d'autre que les serveurs utilisés par le code.
    assert.deepEqual(manifest.permissions.hosts, [...SERVERS]);
    for (const h of manifest.permissions.hosts) assert.match(h, /^[a-z0-9]+\.api\.radio-browser\.info$/);
  });

  it('la fabrique rend la contribution déclarée, qui ne prend aucun emplacement', () => {
    const s = createSource(fakeContext().ctx);
    assert.equal(s.id, manifest.contributes.sources[0].id);
    assert.deepEqual([...s.tags], manifest.contributes.sources[0].tags);
    assert.equal(s.handles({ location: '/musique', path: '/musique', network: false, kinds: ['audio'] }), false);
    assert.equal(s.handles({ location: 'https://x/liste.m3u', url: 'https://x/liste.m3u', network: false, kinds: ['audio'] }), false);
  });

  it('réglages : clés, valeurs par défaut sûres, aucun secret (le service n’en demande pas)', () => {
    const byKey = Object.fromEntries(manifest.settings.map((s) => [s.key, s]));
    assert.deepEqual(Object.keys(byKey), ['countries', 'limit', 'tag', 'secureOnly']);
    assert.ok(!manifest.settings.some((s) => s.type === 'secret'));
    assert.equal(byKey.secureOnly.default, true);
    assert.deepEqual(byKey.countries.default, []);
    assert.equal(byKey.limit.default, '250');
  });

  it('textes en français et en anglais : plugin, source, tag, infos, réglages et leurs options', () => {
    for (const lang of ['fr', 'en']) {
      const catalog = readJson(`i18n/${lang}.json`);
      assert.equal(catalog.meta.code, lang);
      const m = catalog.messages;
      for (const k of [m.plugin.name, m.plugin.description, m.source.name, m.tags.radio]) assert.ok(typeof k === 'string' && k.length > 0);
      for (const id of Object.keys(manifest.contributes.sources[0].infos)) assert.ok(m.infos[id], `infos.${id} (${lang})`);
      for (const s of manifest.settings) assert.ok(m.settings[s.key]?.label, `settings.${s.key}.label (${lang})`);
      for (const o of manifest.settings.find((s) => s.key === 'limit').options) assert.equal(typeof m.settings.limit.options[o], 'string');
    }
  });
});

describe('client', () => {
  it('adresse : https, serveur déclaré, paramètres vides omis', () => {
    assert.equal(
      searchUrl('de1.api.radio-browser.info', { countrycode: 'FR', tag: '', limit: 100, order: 'votes' }),
      'https://de1.api.radio-browser.info/json/stations/search?countrycode=FR&limit=100&order=votes',
    );
  });

  it('bascule sur le serveur suivant quand l’un est en panne ou répond de travers', async () => {
    const { ctx, calls } = fakeContext({ down: [SERVERS[0]], answers: (u, server) => (server === SERVERS[1] ? { erreur: 'x' } : [{ stationuuid: 'a' }]) });
    const list = await searchStations(ctx, { countrycode: 'FR' }, 0);
    assert.deepEqual(list, [{ stationuuid: 'a' }]);
    assert.deepEqual(calls.map((c) => c.server), [SERVERS[0], SERVERS[1], SERVERS[2]]);
  });

  it('commence au serveur demandé et fait le tour ; lève si aucun ne répond', async () => {
    const { ctx, calls } = fakeContext({ down: [...SERVERS] });
    await assert.rejects(() => searchStations(ctx, {}, 2), /no server answered/);
    assert.deepEqual(calls.map((c) => c.server), [SERVERS[2], SERVERS[0], SERVERS[1]]);
  });

  it('délai borné, aucun User-Agent ni donnée de l’utilisateur dans la requête', async () => {
    const { ctx, calls } = fakeContext();
    await searchStations(ctx, { countrycode: 'FR' });
    assert.equal(calls[0].timeout, TIMEOUT);
    assert.ok(TIMEOUT * SERVERS.length < 60000, 'les trois serveurs tiennent dans la minute d’une analyse');
    // Mire écarte de toute façon le `user-agent` d'un plugin et envoie le sien, sans donnée personnelle.
    assert.deepEqual(Object.keys(calls[0].headers), ['accept']);
    assert.ok(!/user-agent|cookie|authorization/i.test(JSON.stringify(calls[0])));
  });
});

describe('stations', () => {
  const fr = fixture('stations-fr');

  it('élément : clé stable, flux https résolu, tags, infos propres, logo https', () => {
    const e = stationElement(fr[0]);
    assert.deepEqual(e, {
      key: KEY_FIP,
      name: 'FIP',
      open: { kind: 'stream', url: 'https://icecast.radiofrance.fr/fip-midfi.mp3' },
      tags: ['radio'],
      infos: { mediaType: 'audio', genres: ['eclectic', 'jazz', 'world'], country: 'France', language: 'french', codec: 'MP3', bitrate: 128 },
      images: { logo: 'https://www.radiofrance.fr/fip/favicon.png' },
    });
  });

  it('logo non sécurisé écarté, langues multiples, format en majuscules', () => {
    assert.deepEqual(stationElement(fr[1]).images, {});
    assert.equal(stationElement(fr[2], { secureOnly: false }).infos.language, 'french, english');
    assert.equal(stationElement(fr[7]).infos.codec, 'MP3');
  });

  it('écarte ce que Mire ne saurait pas lire : HLS, listes de lecture, stations en panne, sans nom ni identifiant', () => {
    const kept = fr.map((s) => stationElement(s, { secureOnly: false })?.name ?? null);
    assert.deepEqual(kept, ['FIP', 'France Inter', 'Radio en clair seulement', null, null, null, null, 'Adresse seulement dans url', null, null, null, null, null]);
  });

  it('flux sans sécurité : écartés par défaut, gardés si l’utilisateur le veut ; jamais d’identifiants ni de ftp', () => {
    assert.equal(stationElement(fr[2]), null);
    assert.equal(stationElement(fr[2], { secureOnly: false }).open.url, 'http://flux.exemple.fr/clair.mp3');
    assert.equal(stationElement(fr[6], { secureOnly: false }), null);
    assert.equal(stationElement(fr[10], { secureOnly: false }), null);
  });

  it('texte d’un tiers borné et sans espaces en trop', () => {
    const e = stationElement({ stationuuid: 'x1', name: `  ${'A'.repeat(500)}\n  B `, url_resolved: 'https://a.fr/s.mp3', tags: Array.from({ length: 30 }, (_, i) => `t${i}`).join(','), bitrate: 99999 });
    assert.equal(e.name.length, 120);
    assert.equal(e.infos.genres.length, 8);
    assert.ok(!('bitrate' in e.infos));
    assert.equal(stationElement({ stationuuid: 'a/../b', name: 'x', url_resolved: 'https://a.fr/s.mp3' }), null);
  });

  it('plusieurs pays : les plus votées d’abord, une station citée deux fois ne compte qu’une fois', () => {
    const elements = stationElements([fr, fixture('stations-be')], { secureOnly: true });
    assert.deepEqual(names(elements), ['France Inter', 'Radio belge', 'FIP', 'Adresse seulement dans url']);
    assert.equal(new Set(elements.map((e) => e.key)).size, elements.length);
  });
});

describe('réglages', () => {
  it('pays : réglage, sinon celui de la langue de Mire, sinon le monde', () => {
    assert.equal(defaultCountry('fr'), 'FR');
    assert.equal(defaultCountry('fr-BE'), 'BE');
    assert.equal(defaultCountry('en-US'), 'US');
    assert.equal(defaultCountry('en'), '');
    assert.equal(defaultCountry('zh-Hans-CN'), 'CN');
    assert.equal(defaultCountry('!!'), '');
    assert.deepEqual(readSettings(fakeContext({ locale: 'fr' }).ctx).countries, ['FR']);
    assert.deepEqual(readSettings(fakeContext({ locale: 'en' }).ctx).countries, ['']);
    assert.deepEqual(readSettings(fakeContext({ settings: { countries: ['be', ' ch ', 'BE', 'zzz', '1', 'ca', 'us', 'de', 'it'] } }).ctx).countries, ['BE', 'CH', 'CA', 'US', 'DE']);
  });

  it('valeurs illisibles : retour aux valeurs par défaut', () => {
    const s = readSettings(fakeContext({ settings: { limit: '7', tag: '  Jazz ', secureOnly: 'peut-être', countries: 'FR' } }).ctx);
    assert.equal(s.limit, 250);
    assert.equal(s.tag, 'jazz');
    assert.equal(s.secureOnly, true);
    assert.deepEqual(s.countries, ['FR']);
  });

  it('paramètres de recherche : pays, genre exact, stations en panne exclues, plus votées d’abord', () => {
    const s = readSettings(fakeContext({ settings: { tag: 'jazz', limit: '100' } }).ctx);
    assert.deepEqual(searchParams(s, 'FR'), { countrycode: 'FR', tag: 'jazz', tagExact: 'true', hidebroken: 'true', is_https: 'true', order: 'votes', reverse: 'true', limit: 100 });
    assert.equal(searchParams({ ...s, tag: '', secureOnly: false }, '').tagExact, '');
  });
});

describe('analyse sans emplacement', () => {
  it('rend les radios du pays de la langue de Mire, depuis un seul pays demandé', async () => {
    const { ctx, calls } = fakeContext();
    const elements = await createSource(ctx).scan(null);
    assert.deepEqual(names(elements), ['France Inter', 'FIP', 'Adresse seulement dans url']);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].params.countrycode, 'FR');
    assert.equal(calls[0].params.limit, '250');
    assert.equal(calls[0].url.startsWith('https://'), true);
  });

  it('plusieurs pays : une requête chacun, fusion triée, sans doublon', async () => {
    const { ctx, calls } = fakeContext({ settings: { countries: ['FR', 'BE'] } });
    const elements = await createSource(ctx).scan(null);
    assert.deepEqual(names(elements), ['France Inter', 'Radio belge', 'FIP', 'Adresse seulement dans url']);
    assert.deepEqual(calls.map((c) => c.params.countrycode).sort(), ['BE', 'FR']);
  });

  it('flux sans sécurité listés si le réglage est désactivé', async () => {
    const { ctx, calls } = fakeContext({ settings: { secureOnly: false } });
    const elements = await createSource(ctx).scan(null);
    assert.ok(names(elements).includes('Radio en clair seulement'));
    assert.equal(calls[0].params.is_https, undefined);
  });

  it('serveur de départ choisi au hasard, puis bascule en cas de panne', async () => {
    const a = fakeContext({ down: [SERVERS[2]] });
    await createSource(a.ctx, { random: () => 0.99 }).scan(null);
    assert.deepEqual(a.calls.map((c) => c.server), [SERVERS[2], SERVERS[0]]);
    const b = fakeContext();
    await createSource(b.ctx, { random: () => 0 }).scan(null);
    assert.deepEqual(b.calls.map((c) => c.server), [SERVERS[0]]);
  });

  it('annuaire injoignable : jamais d’erreur (elle désactiverait le plugin), liste vide la première fois', async () => {
    const { ctx, logs } = fakeContext({ down: [...SERVERS] });
    assert.deepEqual(await createSource(ctx).scan(null), []);
    assert.ok(logs.length >= 1);
    assert.match(String(logs[0][0]), /no server answered/);
  });

  it('liste gardée : réutilisée tant qu’elle est récente, sans rappeler l’annuaire', async () => {
    const { ctx, calls } = fakeContext();
    let t = 1_000_000;
    const source = createSource(ctx, { now: () => t });
    const first = await source.scan(null);
    t += CACHE_TTL - 1;
    assert.deepEqual(await source.scan(null), first);
    assert.equal(calls.length, 1);
    t += 2;
    await source.scan(null);
    assert.equal(calls.length, 2);
  });

  it('réglages changés : la liste gardée n’est plus bonne, l’annuaire est rappelé', async () => {
    const { ctx, calls, values } = fakeContext();
    const source = createSource(ctx);
    await source.scan(null);
    values.countries = ['BE'];
    assert.deepEqual(names(await source.scan(null)), ['Radio belge', 'FIP']);
    assert.equal(calls.length, 2);
  });

  it('panne après une liste gardée (périmée) : on rend la dernière liste connue', async () => {
    const { ctx, values } = fakeContext();
    let t = 0;
    const source = createSource(ctx, { now: () => t });
    const first = await source.scan(null);
    assert.equal(first.length, 3);
    t += CACHE_TTL + 1;
    const { ctx: down } = fakeContext({ down: [...SERVERS], stored: { stations: await ctx.storage.get('stations') } });
    assert.deepEqual(await createSource(down, { now: () => t }).scan(null), first);
    // Autres réglages : la liste gardée ne vaut rien, on ne rend pas des radios d'un autre pays.
    values.countries = ['BE'];
    const { ctx: other } = fakeContext({ down: [...SERVERS], settings: { countries: ['BE'] }, stored: { stations: await ctx.storage.get('stations') } });
    assert.deepEqual(await createSource(other, { now: () => t }).scan(null), []);
  });

  it('un pays en panne sur deux : la liste complète gardée vaut mieux qu’une liste amputée', async () => {
    const answers = (u) => (u.searchParams.get('countrycode') === 'BE' ? new Error('HTTP request failed.') : fixture('stations-fr'));
    const first = fakeContext({ settings: { countries: ['FR', 'BE'] } });
    const full = await createSource(first.ctx, { now: () => 0 }).scan(null);
    assert.equal(full.length, 4);
    const second = fakeContext({ settings: { countries: ['FR', 'BE'] }, answers, stored: { stations: await first.ctx.storage.get('stations') } });
    assert.deepEqual(await createSource(second.ctx, { now: () => CACHE_TTL + 1 }).scan(null), full);
    // Sans liste gardée, on rend ce qu'on a, et on ne le garde pas (la prochaine analyse retentera).
    const third = fakeContext({ settings: { countries: ['FR', 'BE'] }, answers });
    assert.deepEqual(names(await createSource(third.ctx).scan(null)), ['France Inter', 'FIP', 'Adresse seulement dans url']);
    assert.equal(await third.ctx.storage.get('stations'), undefined);
  });

  it('tout ce qui est rendu est conforme à ce que Mire accepte : https, flux en direct, clés propres, rien d’autre', async () => {
    const { ctx, calls } = fakeContext({ settings: { countries: ['FR', 'BE'] } });
    const elements = await createSource(ctx).scan(null);
    for (const e of elements) {
      assert.match(e.key, /^radio:[0-9a-zA-Z-]+$/);
      assert.equal(e.open.kind, 'stream');
      assert.match(e.open.url, /^https:\/\//);
      assert.deepEqual(e.tags, ['radio']);
      assert.ok(Object.keys(e.infos).every((k) => ['mediaType', 'genres', 'country', 'language', 'codec', 'bitrate'].includes(k)));
    }
    for (const c of calls) assert.ok(manifest.permissions.hosts.includes(c.server));
  });
});
