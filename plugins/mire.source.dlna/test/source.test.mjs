// Partages DLNA de la maison (P6-11) : réponses SSDP, descriptions et réponses SOAP écrites à la main et rejouées, sans
// aucun vrai réseau (`dgram`, `os` et `ctx.http` simulés). Réponses hostiles comprises : adresses publiques ou d'une
// autre machine, XML énorme, DTD et entités, faute SOAP.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import createSource, { MAX_REQUESTS, readAddresses, SCAN_BUDGET } from '../src/source.mjs';
import { discover, parseResponse, searchMessage, SSDP_ADDRESS, SSDP_PORT, MAX_DATAGRAM } from '../src/ssdp.mjs';
import { isPrivateAddress, localUrl, serverUrl } from '../src/net.mjs';
import { decode, elements, plainXml, XmlRefused } from '../src/xml.mjs';
import { parseDescription, MAX_DESCRIPTION } from '../src/description.mjs';
import { browseBody, browseHeaders, MAX_RESPONSE, PAGE_SIZE, parseBrowseResponse, parseDidl } from '../src/browse.mjs';
import { KEY_PREFIX } from '../src/crawl.mjs';
import {
  BOX,
  BOX_CONTROL,
  BOX_DESC,
  browseResponse,
  CDS,
  container,
  description,
  didl,
  fakeContext,
  fakeDgram,
  fakeOs,
  item,
  NAS,
  NAS_CONTROL,
  NAS_DESC,
  NAS_TREE,
  NAS_UDN,
  nasNetwork,
  soapFault,
  ssdpReply,
} from './helpers.mjs';

const read = (rel) => JSON.parse(readFileSync(path.join(import.meta.dirname, '..', rel), 'utf8'));
const manifest = read('mire-plugin.json');
const WINDOW = 20;

/** Analyse complète sur un réseau simulé. */
async function scanWith({ dgram, servers, settings, tick, down, source } = {}) {
  const f = fakeContext({ servers, settings, tick, down });
  const s = source ?? createSource(f.ctx, { dgram: dgram ?? fakeDgram(), os: fakeOs(), searchWindow: WINDOW, now: () => f.clock.t });
  return { ...f, source: s, elements: await s.scan(null) };
}

const byName = (elements) => Object.fromEntries(elements.map((e) => [e.name, e]));

describe('manifeste et contrat', () => {
  it('privileged pour la seule découverte SSDP : réseau local, aucun hôte Internet', () => {
    assert.equal(manifest.id, 'mire.source.dlna');
    assert.equal(manifest.level, 'privileged');
    assert.deepEqual(manifest.permissions, { localNetwork: true });
    assert.deepEqual(manifest.contributes, { sources: [{ id: 'src-dlna', main: 'src/source.mjs' }] });
    assert.deepEqual(
      manifest.settings.map((s) => [s.key, s.type]),
      [
        ['discover', 'toggle'],
        ['addresses', 'list'],
        ['ignore', 'list'],
      ],
    );
  });

  it('textes en français et en anglais, avec les mêmes clés', () => {
    const keys = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? keys(v, `${p}${k}.`) : [`${p}${k}`]));
    const fr = read('i18n/fr.json');
    const en = read('i18n/en.json');
    assert.deepEqual(keys(fr.messages).sort(), keys(en.messages).sort());
    for (const k of ['plugin.name', 'plugin.description', 'source.name', 'settings.discover.label', 'settings.addresses.label', 'settings.ignore.label'])
      assert.ok(keys(fr.messages).includes(k), k);
  });

  it('n’accepte aucun emplacement de la bibliothèque : analyse sans emplacement', async () => {
    const { ctx, asked } = fakeContext();
    const s = createSource(ctx, { dgram: fakeDgram(), os: fakeOs(), searchWindow: WINDOW });
    assert.equal(s.id, 'src-dlna');
    assert.deepEqual(s.tags, ['remote']);
    for (const l of [{ location: NAS_DESC, url: NAS_DESC, network: false, kinds: ['video'] }, { location: '/films', path: '/films', network: false, kinds: ['video'] }, null])
      assert.equal(s.handles(l), false);
    assert.deepEqual(await s.scan({ location: NAS_DESC, url: NAS_DESC, network: false, kinds: ['video'] }), []);
    assert.equal(asked.length, 0);
  });

  it('le budget de temps tient dans les dix minutes que Mire laisse à une analyse, et les requêtes dans ses 8', () => {
    assert.ok(SCAN_BUDGET <= 8 * 60000);
    assert.ok(MAX_REQUESTS <= 8);
  });
});

describe('adresses du réseau de la maison', () => {
  it('adresses IP privées seulement', () => {
    for (const h of ['192.168.1.20', '10.0.0.2', '172.16.5.4', '172.31.255.1', '169.254.3.3', '[fd12:3456::1]', '[fe80::1]', '[::ffff:192.168.1.2]'])
      assert.ok(isPrivateAddress(h), h);
    for (const h of ['8.8.8.8', '93.184.216.34', '172.32.0.1', '127.0.0.1', '[::1]', '0.0.0.0', '224.0.0.1', 'nas.local', 'nas', 'localhost', '192.168.1', '192.168.01.2', '[2001:db8::1]', ''])
      assert.ok(!isPrivateAddress(h), h);
  });

  it('localUrl : http(s), IP privée, sans identifiants ni séparateur encodé', () => {
    assert.equal(localUrl(NAS_DESC)?.href, NAS_DESC);
    assert.equal(localUrl('http://192.168.1.20:8200/a#b')?.href, 'http://192.168.1.20:8200/a');
    for (const bad of ['http://8.8.8.8/', 'http://nas.local:8200/', 'http://u:p@192.168.1.20/', 'ftp://192.168.1.20/', 'file:///etc/passwd', 'http://192.168.1.20/a%2fb', 'http://127.0.0.1:8200/', `http://192.168.1.20/${'a'.repeat(2100)}`, 42, null])
      assert.equal(localUrl(bad), null, String(bad).slice(0, 60));
  });

  it('serverUrl : une adresse du serveur lui-même (même machine, autre port permis)', () => {
    assert.equal(serverUrl('/MediaItems/1.mkv', NAS_DESC)?.href, `http://${NAS}:8200/MediaItems/1.mkv`);
    assert.equal(serverUrl(`http://${NAS}:9000/x.mkv`, NAS_DESC)?.href, `http://${NAS}:9000/x.mkv`);
    assert.equal(serverUrl('http://192.168.1.99:8200/x.mkv', NAS_DESC), null);
    assert.equal(serverUrl('http://93.184.216.34/x.mkv', NAS_DESC), null);
  });

  it('adresses saisies : invalides ignorées, sans doublon', () => {
    const { ctx, logs } = fakeContext({ settings: { addresses: [NAS_DESC, ` ${NAS_DESC} `, 'http://exemple.com/desc.xml', 'n’importe quoi', 3, BOX_DESC] } });
    assert.deepEqual(readAddresses(ctx), [NAS_DESC, BOX_DESC]);
    assert.equal(logs.length, 2);
  });
});

describe('SSDP', () => {
  it('message de recherche conforme', () => {
    const m = searchMessage('urn:schemas-upnp-org:device:MediaServer:1');
    assert.match(m, /^M-SEARCH \* HTTP\/1\.1\r\nHOST: 239\.255\.255\.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: urn:schemas-upnp-org:device:MediaServer:1\r\n/);
    assert.ok(m.endsWith('\r\n\r\n'));
  });

  it('réponse gardée : adresse de description privée, sur la machine qui répond', () => {
    assert.deepEqual(parseResponse(Buffer.from(ssdpReply({ location: NAS_DESC })), NAS), { location: NAS_DESC, usn: `${NAS_UDN}::urn:schemas-upnp-org:device:MediaServer:1` });
    assert.ok(parseResponse(ssdpReply({ location: NAS_DESC, st: CDS }), NAS));
  });

  it('réponses hostiles ou étrangères refusées', () => {
    const cases = [
      [ssdpReply({ location: 'http://93.184.216.34/desc.xml' }), '93.184.216.34'],
      [ssdpReply({ location: 'http://93.184.216.34/desc.xml' }), NAS],
      [ssdpReply({ location: BOX_DESC }), NAS],
      [ssdpReply({ location: 'http://nas.local:8200/rootDesc.xml' }), NAS],
      [ssdpReply({ location: 'http://127.0.0.1:8200/rootDesc.xml' }), '127.0.0.1'],
      [ssdpReply({ location: 'file:///etc/passwd' }), NAS],
      [ssdpReply({ location: NAS_DESC, status: 'HTTP/1.1 404 Not Found' }), NAS],
      [ssdpReply({ location: NAS_DESC, st: 'urn:schemas-upnp-org:device:InternetGatewayDevice:1' }), NAS],
      [ssdpReply({ location: NAS_DESC }).replace('LOCATION', 'X-LOCATION'), NAS],
      [`NOTIFY * HTTP/1.1\r\nLOCATION: ${NAS_DESC}\r\nNT: ${CDS}\r\n\r\n`, NAS],
      [ssdpReply({ location: NAS_DESC }) + 'X'.repeat(MAX_DATAGRAM), NAS],
      ['', NAS],
    ];
    for (const [data, from] of cases) assert.equal(parseResponse(Buffer.from(data, 'latin1'), from), null, data.slice(0, 80));
  });

  it('recherche : une socket UDP sur un port choisi par le système, TTL 2, par chaque interface, fermée après la fenêtre', async () => {
    const dgram = fakeDgram([
      { data: ssdpReply({ location: NAS_DESC }), from: NAS },
      { data: ssdpReply({ location: NAS_DESC, st: CDS }), from: NAS },
      { data: ssdpReply({ location: 'http://93.184.216.34/desc.xml' }), from: NAS },
      { data: ssdpReply({ location: BOX_DESC }), from: BOX },
    ]);
    const os = fakeOs({ eth0: [{ family: 'IPv4', address: '192.168.1.5', internal: false }], wlan0: [{ family: 'IPv4', address: '10.0.0.7', internal: false }, { family: 'IPv6', address: 'fe80::1', internal: false }], tun0: [{ family: 'IPv4', address: '8.8.4.4', internal: false }] });
    const found = await discover({ dgram, os, window: WINDOW });
    assert.deepEqual(found.map((f) => f.location), [NAS_DESC, BOX_DESC]);
    assert.equal(dgram.sockets.length, 1);
    const [s] = dgram.sockets;
    assert.deepEqual(s.options, { type: 'udp4' });
    assert.equal(s.bound, 0);
    assert.equal(s.ttl, 2);
    assert.deepEqual(s.interfaces, ['192.168.1.5', '10.0.0.7']);
    assert.deepEqual(s.memberships, []);
    assert.equal(s.sent.length, 4);
    assert.ok(s.sent.every((m) => m.address === SSDP_ADDRESS && m.port === SSDP_PORT && m.text.startsWith('M-SEARCH')));
    // Chaque recherche part par son interface : la suivante n'est choisie qu'une fois l'envoi fait.
    assert.deepEqual(s.sent.map((m) => m.iface), ['192.168.1.5', '192.168.1.5', '10.0.0.7', '10.0.0.7']);
    assert.ok(s.closed);
  });

  it('une interface en panne n’empêche pas la recherche par les autres', async () => {
    const dgram = fakeDgram([{ data: ssdpReply({ location: NAS_DESC }), from: NAS }]);
    const create = dgram.createSocket;
    dgram.createSocket = (o) => Object.assign(create(o), { failOn: (iface) => (iface === '192.168.1.5' ? new Error('EHOSTUNREACH') : null) });
    const logs = [];
    const os = fakeOs({ eth0: [{ family: 'IPv4', address: '192.168.1.5', internal: false }], wlan0: [{ family: 'IPv4', address: '10.0.0.7', internal: false }] });
    const found = await discover({ dgram, os, window: WINDOW, log: { warn: (m) => logs.push(m) } });
    assert.deepEqual(found.map((f) => f.location), [NAS_DESC]);
    assert.equal(dgram.sockets[0].sent.length, 4);
    assert.equal(logs.length, 2);
  });

  it('une erreur de la socket termine la recherche sans lever', async () => {
    const dgram = fakeDgram();
    const p = discover({ dgram, os: fakeOs(), window: 5000 });
    await new Promise((r) => setImmediate(r));
    dgram.sockets[0].emit('error', new Error('EADDRINUSE'));
    assert.deepEqual(await p, []);
    assert.ok(dgram.sockets[0].closed);
    assert.deepEqual(await discover({ dgram: { createSocket: () => { throw new Error('non'); } }, os: fakeOs() }), []);
  });
});

describe('XML sans DTD ni entités', () => {
  it('DTD, entités externes et « milliard de rires » refusés', () => {
    const xxe = `<?xml version="1.0"?><!DOCTYPE root [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><root><friendlyName>&xxe;</friendlyName></root>`;
    const lol = `<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;">]><lolz>&lol2;</lolz>`;
    for (const x of [xxe, lol, '<!doctype html><html/>', '<root><!ELEMENT a ANY></root>']) assert.throws(() => plainXml(x), XmlRefused);
    assert.throws(() => parseDescription(xxe, NAS_DESC), XmlRefused);
  });

  it('seules les entités prédéfinies et numériques sont décodées, une fois', () => {
    assert.equal(decode('a &amp;lt; b &lt; &#233;&#xE9; &xxe; &#0; &#xD800; &constructor;'), 'a &lt; b < éé &xxe; &#0; &#xD800; &constructor;');
  });

  it('commentaire non fermé refusé ; document trop gros refusé', () => {
    assert.throws(() => plainXml('<a><!-- sans fin'), XmlRefused);
    assert.throws(() => plainXml('<a/>'.repeat(10), 20), XmlRefused);
  });

  it('éléments imbriqués et attributs sans prototype', () => {
    const els = elements('<d:a x="1"><a __proto__="p" y=\'2\'><a/></a></d:a><a/><ab/>', 'a');
    assert.equal(els.length, 2);
    assert.equal(els[0].attrs.x, '1');
    assert.equal(Object.getPrototypeOf(els[0].attrs), null);
    assert.equal(elements(els[0].inner, 'a')[0].attrs.__proto__, 'p');
  });

  it('un document hostile ne fait pas tourner la lecture en temps quadratique', () => {
    const t0 = Date.now();
    elements('<item '.repeat(400000), 'item');
    elements(`<item>${'<item>'.repeat(300000)}`, 'item');
    assert.throws(() => plainXml('<!--'.repeat(500000)), XmlRefused);
    assert.ok(Date.now() - t0 < 3000, `${Date.now() - t0} ms`);
  });
});

describe('description du serveur', () => {
  it('nom, identifiant, adresse de contrôle', () => {
    assert.deepEqual(parseDescription(description(), NAS_DESC), { udn: NAS_UDN, name: 'NAS du salon', controlUrl: NAS_CONTROL, serviceType: CDS });
    assert.equal(parseDescription(description({ urlBase: `http://${NAS}:9000/base/`, control: 'ctl' }), NAS_DESC).controlUrl, `http://${NAS}:9000/base/ctl`);
    assert.equal(parseDescription(description({ serviceType: 'urn:schemas-upnp-org:service:ContentDirectory:4' }), NAS_DESC).serviceType, 'urn:schemas-upnp-org:service:ContentDirectory:4');
    // Identifiant douteux : remplacé par l'adresse du serveur.
    assert.equal(parseDescription(description({ udn: 'uuid:a|b' }), NAS_DESC).udn, `${NAS}:8200`);
  });

  it('adresse de contrôle ailleurs (Internet, autre machine) ou service absent : refusé', () => {
    for (const d of [
      description({ control: 'http://93.184.216.34/ctl' }),
      description({ control: `http://${BOX}:8200/ctl` }),
      description({ urlBase: 'http://93.184.216.34/' }),
      description({ control: 'javascript:alert(1)' }),
      description({ serviceType: 'urn:schemas-upnp-org:service:AVTransport:1' }),
    ])
      assert.equal(parseDescription(d, NAS_DESC), null);
    assert.throws(() => parseDescription('x'.repeat(MAX_DESCRIPTION + 1), NAS_DESC), XmlRefused);
  });
});

describe('action Browse', () => {
  it('corps et en-têtes : toujours Browse, BrowseDirectChildren, identifiant échappé', () => {
    const body = browseBody(CDS, '64$0<&>"', 400);
    assert.match(body, /<u:Browse xmlns:u="urn:schemas-upnp-org:service:ContentDirectory:1">/);
    assert.match(body, /<ObjectID>64\$0&lt;&amp;&gt;&quot;<\/ObjectID>/);
    assert.match(body, /<BrowseFlag>BrowseDirectChildren<\/BrowseFlag>/);
    assert.match(body, /<StartingIndex>400<\/StartingIndex><RequestedCount>200<\/RequestedCount>/);
    assert.deepEqual(browseHeaders(CDS), { 'Content-Type': 'text/xml; charset="utf-8"', SOAPACTION: `"${CDS}#Browse"` });
  });

  it('réponse : DIDL-Lite décodé, dossiers et éléments', () => {
    const r = parseBrowseResponse(browseResponse(NAS_TREE[1], { total: 3 }));
    assert.equal(r.returned, 3);
    assert.equal(r.total, 3);
    const { containers, items } = parseDidl(r.didl);
    assert.deepEqual(containers, []);
    assert.equal(items.length, 3);
    assert.deepEqual(items[0], {
      id: '1$1',
      title: 'Début',
      kind: 'audio',
      res: [{ url: `http://${NAS}:8200/MediaItems/30.mp3`, mime: 'audio/mpeg' }],
      art: `http://${NAS}:8200/AlbumArt/7-30.jpg`,
      artist: 'Camille',
      album: 'Le Fil',
      track: 1,
      year: 2005,
    });
    assert.deepEqual(parseDidl(didl([container('7', 'A & B')])).containers, [{ id: '7', title: 'A & B' }]);
  });

  it('faute SOAP, réponse sans résultat, DTD cachée dans le résultat : refusées', () => {
    assert.throws(() => parseBrowseResponse(soapFault), /No such object/);
    assert.throws(() => parseBrowseResponse('<s:Envelope><s:Body/></s:Envelope>'), /sans résultat/);
    const hidden = browseResponse([]).replace(/<Result>[\s\S]*<\/Result>/, '<Result>&lt;!DOCTYPE x [&lt;!ENTITY e SYSTEM "file:///etc/passwd"&gt;]&gt;&lt;DIDL-Lite&gt;&amp;e;&lt;/DIDL-Lite&gt;</Result>');
    assert.throws(() => parseBrowseResponse(hidden), XmlRefused);
  });

  it('objet sans type de média reconnu ignoré', () => {
    const { items } = parseDidl(didl([item('9', 'Texte', { url: `http://${NAS}/a.txt`, cls: 'object.item.textItem', mime: 'text/plain' }), item('10', 'Vidéo', { url: `http://${NAS}/b`, cls: 'object.item', mime: 'video/mp4' })]));
    assert.deepEqual(items.map((i) => [i.id, i.kind]), [['10', 'video']]);
  });
});

describe('analyse', () => {
  it('trouve le NAS, parcourt ses vues et rend ses fichiers, sans doublon', async () => {
    const { elements, asked } = await scanWith(nasNetwork());
    const e = byName(elements);
    assert.deepEqual(Object.keys(e).sort(), ['Amélie & co', 'Début', 'Plage', 'Sans extension']);
    assert.deepEqual(e['Amélie & co'], {
      key: `${KEY_PREFIX}${NAS_UDN}|/MediaItems/23.mkv`,
      name: 'Amélie & co',
      open: { kind: 'file', path: `http://${NAS}:8200/MediaItems/23.mkv` },
      tags: ['remote'],
      // Vue la plus profonde (« Parcourir les dossiers / Films ») plutôt que « Vidéos ».
      infos: { folder: 'Films', server: 'NAS du salon', mediaType: 'video', year: 2001 },
      images: {},
    });
    assert.deepEqual(e['Début'].infos, { folder: 'Musique', server: 'NAS du salon', mediaType: 'audio', artist: 'Camille', album: 'Le Fil', track: 1, year: 2005 });
    assert.deepEqual(e['Début'].images, { poster: `http://${NAS}:8200/AlbumArt/7-30.jpg` });
    assert.equal(e['Sans extension'].infos.mediaType, 'video');
    assert.equal(e.Plage.infos.mediaType, 'image');
    // Seulement la description (GET) et des Browse (POST) vers l'adresse de contrôle du NAS.
    assert.deepEqual(asked[0], { url: NAS_DESC, method: 'GET', headers: {}, body: undefined, maxBytes: MAX_DESCRIPTION, timeout: 5000 });
    for (const a of asked.slice(1)) {
      assert.equal(a.url, NAS_CONTROL);
      assert.equal(a.method, 'POST');
      assert.equal(a.headers.SOAPACTION, `"${CDS}#Browse"`);
      assert.equal(a.maxBytes, MAX_RESPONSE);
      assert.ok(a.timeout <= 10000);
    }
    assert.equal(asked.length, 1 + 7);
  });

  it('ressources et images hors du serveur écartées : Internet, autre machine du réseau', async () => {
    const { elements, asked } = await scanWith(nasNetwork());
    assert.ok(!elements.some((e) => e.name === 'Pirate' || e.name === 'Voisin'));
    assert.ok(elements.every((e) => new URL(e.open.path).hostname === NAS && Object.values(e.images).every((u) => new URL(u).hostname === NAS)));
    assert.ok(asked.every((a) => new URL(a.url).hostname === NAS));
  });

  it('pages de 200 enfants suivies jusqu’au total', async () => {
    const many = Array.from({ length: 450 }, (_, i) => item(`2$${i}`, `Film ${i}`, { url: `http://${NAS}:8200/MediaItems/${1000 + i}.mp4`, mime: 'video/mp4' }));
    const { elements, asked } = await scanWith(nasNetwork({ servers: { [NAS_CONTROL]: { 0: [container('2', 'Vidéos')], 2: many } } }));
    assert.equal(elements.length, 450);
    assert.deepEqual(
      asked.filter((a) => a.body?.includes('<ObjectID>2</ObjectID>')).map((a) => /<StartingIndex>(\d+)/.exec(a.body)[1]),
      ['0', '200', '400'],
    );
    assert.equal(PAGE_SIZE, 200);
  });

  it('serveur sans total connu : pages suivies tant qu’elles sont pleines', async () => {
    const many = Array.from({ length: 250 }, (_, i) => item(`x${i}`, `Film ${i}`, { url: `http://${NAS}:8200/m/${i}.mp4`, mime: 'video/mp4' }));
    const control = (id, start, _b, count) => (id === '0' ? browseResponse(many.slice(start, start + count), { total: 0 }) : soapFault);
    const { elements } = await scanWith(nasNetwork({ servers: { [NAS_CONTROL]: control } }));
    assert.equal(elements.length, 250);
  });

  it('réponse énorme, faute SOAP, XML piégé : le dossier est passé, l’analyse continue et ne lève pas', async () => {
    const huge = browseResponse([item('h', 'Énorme', { url: `http://${NAS}:8200/h.mkv`, extra: `<desc>${'x'.repeat(MAX_RESPONSE)}</desc>` })]);
    const trap = `<!DOCTYPE s [<!ENTITY e SYSTEM "file:///etc/passwd">]>${browseResponse([item('t', '&e;', { url: `http://${NAS}:8200/t.mkv` })])}`;
    const control = (id) => ({ 0: browseResponse([container('a', 'A'), container('b', 'B'), container('c', 'C'), container('d', 'D')]), a: huge, b: soapFault, c: trap, d: browseResponse(NAS_TREE[2]) })[id] ?? soapFault;
    const { elements, logs } = await scanWith(nasNetwork({ servers: { [NAS_CONTROL]: control } }));
    assert.deepEqual(elements.map((e) => e.name).sort(), ['Amélie & co', 'Sans extension']);
    assert.ok(logs.some((l) => /« A »/.test(l)) && logs.some((l) => /« B »/.test(l)) && logs.some((l) => /« C »/.test(l)));
  });

  it('description hostile : contrôle sur Internet, DTD, trop grosse → serveur ignoré, rien d’autre demandé', async () => {
    for (const desc of [description({ control: 'http://93.184.216.34/ctl' }), `<!DOCTYPE r [<!ENTITY x SYSTEM "http://93.184.216.34/">]>${description()}`, description() + ' '.repeat(MAX_DESCRIPTION)]) {
      const { elements, asked } = await scanWith(nasNetwork({ servers: { [NAS_DESC]: desc } }));
      assert.deepEqual(elements, []);
      assert.deepEqual(asked.map((a) => a.url), [NAS_DESC]);
    }
  });

  it('une réponse SSDP qui désigne Internet n’est jamais suivie', async () => {
    const dgram = fakeDgram([{ data: ssdpReply({ location: 'http://93.184.216.34/rootDesc.xml' }), from: '93.184.216.34' }, { data: ssdpReply({ location: 'http://93.184.216.34/rootDesc.xml' }), from: NAS }]);
    const { elements, asked } = await scanWith({ dgram, servers: {} });
    assert.deepEqual(elements, []);
    assert.deepEqual(asked, []);
  });

  it('deux serveurs ; le même vu deux fois (deux réponses) n’est parcouru qu’une fois', async () => {
    const boxTree = { 0: [item('b1', 'Journal', { url: `http://${BOX}:52424/rec/1.ts`, mime: 'video/mp2t' })] };
    const net = nasNetwork({
      replies: [
        { data: ssdpReply({ location: NAS_DESC, st: CDS }), from: NAS },
        { data: ssdpReply({ location: BOX_DESC }), from: BOX },
      ],
      servers: { [BOX_DESC]: description({ udn: 'uuid:box', name: 'Box TV', control: '/upnp/control/ContentDirectory' }), [BOX_CONTROL]: boxTree },
    });
    const { elements, asked } = await scanWith(net);
    assert.equal(elements.length, 5);
    assert.equal(byName(elements).Journal.key, `${KEY_PREFIX}uuid:box|/rec/1.ts`);
    assert.equal(byName(elements).Journal.infos.server, 'Box TV');
    assert.equal(asked.filter((a) => a.url === NAS_DESC).length, 1);
  });

  it('réglages : recherche coupée, adresses saisies, partages ignorés', async () => {
    const dgram = fakeDgram();
    const { elements } = await scanWith({ ...nasNetwork(), dgram, settings: { discover: false, addresses: [NAS_DESC, 'http://exemple.com/x.xml'] } });
    assert.equal(dgram.sockets.length, 0);
    assert.equal(elements.length, 4);
    const ignored = await scanWith({ ...nasNetwork(), settings: { ignore: ['nas DU salon'] } });
    assert.deepEqual(ignored.elements, []);
    assert.deepEqual(ignored.asked.map((a) => a.url), [NAS_DESC]);
  });

  it('serveur éteint à l’analyse suivante : ses éléments restent ; ignoré ensuite : ils partent', async () => {
    const settings = {};
    let off = false;
    const f = fakeContext({ servers: nasNetwork().servers, settings, down: () => off });
    const s = createSource(f.ctx, { dgram: nasNetwork().dgram, os: fakeOs(), searchWindow: WINDOW, now: () => f.clock.t });
    assert.equal((await s.scan(null)).length, 4);
    off = true;
    assert.equal((await s.scan(null)).length, 4);
    settings.ignore = ['NAS du salon'];
    assert.equal((await s.scan(null)).length, 0);
  });

  it('dossiers illisibles à l’analyse suivante : leurs fichiers restent', async () => {
    let broken = false;
    const control = (id, start, _b, count) => {
      if (broken && (id === '2' || id === '64$0')) return soapFault;
      const children = NAS_TREE[id];
      return children ? browseResponse(children.slice(start, start + count)) : soapFault;
    };
    const f = fakeContext({ servers: { [NAS_DESC]: description(), [NAS_CONTROL]: control } });
    const s = createSource(f.ctx, { dgram: nasNetwork().dgram, os: fakeOs(), searchWindow: WINDOW, now: () => f.clock.t });
    assert.equal((await s.scan(null)).length, 4);
    broken = true;
    assert.deepEqual((await s.scan(null)).map((e) => e.name).sort(), ['Amélie & co', 'Début', 'Plage', 'Sans extension']);
  });

  it('parcours coupé par le temps : rend ce qu’il a, puis reprend à l’analyse suivante', async () => {
    const many = Array.from({ length: 30 }, (_, i) => container(`c${i}`, `Dossier ${i}`));
    const control = (id) =>
      id === '0' ? browseResponse(many) : browseResponse([item(`${id}$1`, `Film ${id}`, { url: `http://${NAS}:8200/m/${id}.mkv` })]);
    const servers = { [NAS_DESC]: description(), [NAS_CONTROL]: control };
    // Chaque requête « dure » 4/45 du budget (4 s pour 45 s) : il ne suffit pas aux 31 requêtes (3 à la fois).
    const f = fakeContext({ servers, tick: Math.round((SCAN_BUDGET * 4) / 45) });
    const s = createSource(f.ctx, { dgram: nasNetwork().dgram, os: fakeOs(), searchWindow: WINDOW, now: () => f.clock.t });
    const first = await s.scan(null);
    assert.ok(first.length > 0 && first.length < 30, String(first.length));
    const second = await s.scan(null);
    assert.ok(second.length > first.length, `${first.length} → ${second.length}`);
    const third = await s.scan(null);
    assert.equal(third.length, 30);
    // Le dossier racine n'a été lu qu'une fois par parcours.
    assert.equal(f.asked.filter((a) => a.body?.includes('<ObjectID>0</ObjectID>')).length, 1);
  });

  it('jamais d’erreur levée : tout en panne', async () => {
    const f = fakeContext();
    f.ctx.http.request = async () => {
      throw new Error('panne');
    };
    f.ctx.settings.get = () => {
      throw new Error('réglages');
    };
    const s = createSource(f.ctx, { dgram: { createSocket: () => { throw new Error('udp'); } }, os: fakeOs(), searchWindow: WINDOW });
    assert.deepEqual(await s.scan(null), []);
  });
});
