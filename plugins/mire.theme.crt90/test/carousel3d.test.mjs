import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  drawFloorHalo,
  drawHorizonGrid,
  drawWireframeMesh,
  getVectorPalette,
  projectPoint,
  rotateX,
  rotateY,
  rotateZ,
  transformPoint,
} from '../dist/engine3d.mjs';
import { getMeshForChannel, MESH_IDS, MESHES, resolveMeshId } from '../dist/meshes.mjs';
import {
  createCarousel3D,
  hitTestChannel,
  ringSlotPosition,
  shortestAngleDelta,
  wrapIndex,
} from '../dist/carousel.mjs';

/** Fabrique un contexte Canvas 2D minimal traçant les primitives 2D sans DOM. */
function makeMockCtx() {
  const strokes = [];
  let pathOps = 0;
  return {
    strokes,
    saveCount: 0,
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    strokeStyle: '#000',
    fillStyle: '#000',
    shadowColor: 'transparent',
    shadowBlur: 0,
    save() {
      this.saveCount += 1;
    },
    restore() {
      this.saveCount -= 1;
    },
    setTransform() {},
    clearRect() {},
    fillRect() {},
    beginPath() {
      pathOps = 0;
    },
    moveTo() {
      pathOps += 1;
    },
    lineTo() {
      pathOps += 1;
    },
    stroke() {
      strokes.push({
        ops: pathOps,
        color: this.strokeStyle,
        alpha: this.globalAlpha,
        width: this.lineWidth,
      });
    },
    createLinearGradient() {
      return { addColorStop() {} };
    },
  };
}

/** Fabrique un faux élément DOM compatible avec `createCarousel3D`. */
function makeFakeEl(extra = {}) {
  const attrs = new Map();
  const listeners = new Map();
  return {
    hidden: false,
    textContent: '',
    dataset: {},
    clientWidth: 960,
    clientHeight: 540,
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: (k) => attrs.get(k) ?? null,
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: (type) => listeners.delete(type),
    _attrs: attrs,
    _listeners: listeners,
    ...extra,
  };
}

/** Fabrique un mock d'horloge et de `requestAnimationFrame` pilotable manuellement. */
function makeScheduler() {
  let time = 0;
  let nextId = 1;
  const pending = new Map();
  return {
    get time() {
      return time;
    },
    set time(v) {
      time = v;
    },
    now: () => time,
    requestFrame: (cb) => {
      const id = nextId++;
      pending.set(id, cb);
      return id;
    },
    cancelFrame: (id) => {
      pending.delete(id);
    },
    pendingCount: () => pending.size,
    stepTo: (nextMs) => {
      time = nextMs;
      const entries = [...pending.entries()];
      pending.clear();
      for (const [, cb] of entries) cb(time);
    },
  };
}

describe('mire.theme.crt90 — moteur 3D filaire (engine3d.mjs)', () => {
  it('préserve la norme euclidienne sous rotateX, rotateY et rotateZ', () => {
    const v = [1.25, -0.8, 0.65];
    const norm = Math.hypot(...v);

    for (const angle of [0, 0.42, Math.PI / 2, -2.1, Math.PI * 1.7]) {
      assert.ok(Math.abs(Math.hypot(...rotateX(v, angle)) - norm) < 1e-12);
      assert.ok(Math.abs(Math.hypot(...rotateY(v, angle)) - norm) < 1e-12);
      assert.ok(Math.abs(Math.hypot(...rotateZ(v, angle)) - norm) < 1e-12);
    }

    const transformed = transformPoint([1, 0, 0], { scale: 2, ry: Math.PI / 2, tx: 3, ty: -1, tz: 5 });
    assert.ok(Math.abs(transformed[0] - 3) < 1e-12);
    assert.ok(Math.abs(transformed[1] - -1) < 1e-12);
    assert.ok(Math.abs(transformed[2] - 3) < 1e-12);
  });

  it('projette inversement à la profondeur et découpe derrière camera.near', () => {
    const camera = { x: 0, y: 0, z: -5, pitch: 0, yaw: 0, fov: 500, near: 0.5 };
    const viewport = { width: 800, height: 600, cx: 400, cy: 300 };

    const nearPt = projectPoint([1, 1, 0], camera, viewport);
    const farPt = projectPoint([1, 1, 5], camera, viewport);
    assert.equal(nearPt.visible, true);
    assert.equal(farPt.visible, true);
    assert.ok(nearPt.scale > farPt.scale);
    assert.ok(nearPt.x > farPt.x);
    assert.ok(nearPt.y < farPt.y);

    // Point sur ou derrière le plan `near` -> invisible.
    assert.equal(projectPoint([0, 0, -4.5], camera, viewport).visible, false);
    assert.equal(projectPoint([0, 0, -6.0], camera, viewport).visible, false);
  });

  it('résout les palettes vectorielles des 3 phosphores', () => {
    const colorPattern = /^(#[0-9a-f]{6}|rgba?\(.+\))$/i;
    const requiredKeys = ['primary', 'accent', 'glow', 'dim', 'chromaR', 'chromaB', 'grid', 'gridHorizon', 'ring'];

    for (const mode of ['trinitron', 'green', 'amber']) {
      const pal = getVectorPalette(mode);
      for (const key of requiredKeys) {
        assert.equal(typeof pal[key], 'string', `${mode}.${key} doit être une chaîne`);
        assert.match(pal[key], colorPattern, `${mode}.${key} couleur invalide : ${pal[key]}`);
      }
    }
    assert.deepEqual(getVectorPalette('unknown'), getVectorPalette('trinitron'));
  });

  it('exécute drawHorizonGrid, drawFloorHalo et drawWireframeMesh sur un contexte Canvas 2D mock', () => {
    const ctx = makeMockCtx();
    const camera = { x: 0, y: 0.5, z: -5.6, yaw: 0, pitch: 0.135, fov: 440, near: 0.25 };
    const viewport = { width: 800, height: 480, cx: 400, cy: 190 };
    const pal = getVectorPalette('trinitron');

    drawHorizonGrid(ctx, camera, viewport, pal, { scrollZ: 0.5, yawOffset: 0.2, intensity: 1 });
    drawFloorHalo(ctx, [0, -1.35, -2.1], 1.1, camera, viewport, pal, 1);

    const hit = drawWireframeMesh(
      ctx,
      MESHES.movies,
      { rx: 0.15, ry: 0.4, scale: 1, tx: 0, ty: -0.1, tz: -2.1 },
      camera,
      viewport,
      pal,
      { active: true },
    );

    assert.equal(ctx.saveCount, 0);
    assert.ok(ctx.strokes.length > 20);
    assert.ok(hit);
    assert.ok(Number.isFinite(hit.cx) && Number.isFinite(hit.cy));
    assert.ok(hit.minX < hit.maxX && hit.minY < hit.maxY);
    assert.ok(hit.radius > 10);
    assert.ok(hit.depth > camera.near);

    // Maillage entièrement derrière la caméra -> null.
    const clipped = drawWireframeMesh(
      ctx,
      MESHES.movies,
      { scale: 1, tx: 0, ty: 0, tz: -12 },
      camera,
      viewport,
      pal,
    );
    assert.equal(clipped, null);
  });
});

describe('mire.theme.crt90 — 13 maillages filaires et correspondances (meshes.mjs)', () => {
  it('fournit exactement 13 maillages normalisés et valides géométriquement', () => {
    const expectedIds = [
      'centre',
      'explorer',
      'games',
      'images',
      'list',
      'movies',
      'music',
      'prism',
      'search',
      'series',
      'settings',
      'streaming',
      'tv',
    ];
    assert.deepEqual(MESH_IDS, expectedIds);
    assert.equal(Object.keys(MESHES).length, 13);

    for (const id of MESH_IDS) {
      const mesh = MESHES[id];
      assert.equal(mesh.id, id);
      assert.ok(mesh.vertices.length >= 6, `${id} doit avoir >= 6 sommets`);
      assert.ok(mesh.edges.length >= 6, `${id} doit avoir >= 6 arêtes`);

      for (const v of mesh.vertices) {
        assert.equal(v.length, 3);
        for (const c of v) {
          assert.ok(Number.isFinite(c), `${id} coordonnée non finie`);
          assert.ok(c >= -1.5 && c <= 1.5, `${id} coordonnée hors [-1.5, 1.5] : ${c}`);
        }
      }

      for (const edge of mesh.edges) {
        const [a, b] = edge;
        assert.ok(Number.isInteger(a) && a >= 0 && a < mesh.vertices.length, `${id} indice a invalide`);
        assert.ok(Number.isInteger(b) && b >= 0 && b < mesh.vertices.length, `${id} indice b invalide`);
        assert.notEqual(a, b, `${id} arête dégénérée`);
      }
    }
  });

  it('associe icônes officielles Mire, identifiants, listes, mots-clés FR/EN et repli prism', () => {
    assert.equal(resolveMeshId({ id: 'movies', icon: 'movie', name: 'Films' }), 'movies');
    assert.equal(resolveMeshId({ id: 'series', icon: 'tv', name: 'Séries' }), 'series');
    assert.equal(resolveMeshId({ id: 'music', icon: 'music', name: 'Musique' }), 'music');
    assert.equal(resolveMeshId({ id: 'images', icon: 'image', name: 'Images' }), 'images');
    assert.equal(resolveMeshId({ id: 'games', icon: 'game', name: 'Jeux' }), 'games');
    assert.equal(resolveMeshId({ id: 'tv', icon: 'antenna', name: 'Télévision' }), 'tv');
    assert.equal(resolveMeshId({ id: 'streaming', icon: 'stream', name: 'Streaming' }), 'streaming');
    assert.equal(resolveMeshId({ id: 'web', name: 'Web' }), 'streaming');
    assert.equal(resolveMeshId({ id: 'list:fav', kind: 'list', name: 'Favoris' }), 'list');
    assert.equal(resolveMeshId({ id: 'search', name: 'Search' }), 'search');
    assert.equal(resolveMeshId({ id: 'centre', name: 'Hub' }), 'centre');
    assert.equal(resolveMeshId({ id: 'settings', name: 'Settings' }), 'settings');
    assert.equal(resolveMeshId({ id: 'explorer', name: 'Folders' }), 'explorer');

    // Mots-clés bilingues FR / EN.
    assert.equal(resolveMeshId({ id: 'custom-1', name: 'Cinéma et Films' }), 'movies');
    assert.equal(resolveMeshId({ id: 'custom-2', name: 'My Favorite Photos' }), 'images');
    assert.equal(resolveMeshId({ id: 'custom-3', name: 'Rétro Jeux Arcade' }), 'games');
    assert.equal(resolveMeshId({ id: 'custom-4', name: 'Chaînes Télé Direct' }), 'tv');
    assert.equal(resolveMeshId({ id: 'custom-5', name: 'Épisodes & Séries' }), 'series');
    assert.equal(resolveMeshId({ id: 'custom-6', name: 'Albums Musique' }), 'music');

    // Repli sur prism.
    assert.equal(resolveMeshId({ id: 'custom-other', name: 'Archives secrètes' }), 'prism');
    assert.equal(resolveMeshId(null), 'prism');
    assert.equal(getMeshForChannel({ id: 'movies', icon: 'movie' }), MESHES.movies);
    assert.equal(getMeshForChannel({ id: 'unknown' }), MESHES.prism);
  });
});

describe('mire.theme.crt90 — contrôleur carrousel 3D (carousel.mjs)', () => {
  it('boucle wrapIndex et prend le plus court chemin angulaire dans [-π, π]', () => {
    assert.equal(wrapIndex(0, 5), 0);
    assert.equal(wrapIndex(5, 5), 0);
    assert.equal(wrapIndex(-1, 5), 4);
    assert.equal(wrapIndex(-7, 5), 3);
    assert.equal(wrapIndex(2, 0), 0);

    const a = shortestAngleDelta(0, 1.9 * Math.PI);
    assert.ok(Math.abs(a - -0.1 * Math.PI) < 1e-12);
    const b = shortestAngleDelta(1.9 * Math.PI, 0);
    assert.ok(Math.abs(b - 0.1 * Math.PI) < 1e-12);
    assert.ok(Math.abs(shortestAngleDelta(0.2, 0.2)) < 1e-12);
  });

  it('place la chaîne active au premier plan Z avec la plus forte proéminence', () => {
    const count = 8;
    const activeIndex = 3;
    const currentAngle = activeIndex * ((Math.PI * 2) / count);
    const front = ringSlotPosition(activeIndex, currentAngle, count);

    assert.ok(Math.abs(front.x) < 1e-12);
    assert.ok(Math.abs(front.angle) < 1e-12);
    assert.ok(Math.abs(front.prominence - 1) < 1e-12);

    for (let i = 0; i < count; i += 1) {
      if (i === activeIndex) continue;
      const other = ringSlotPosition(i, currentAngle, count);
      assert.ok(front.z < other.z, `slot ${i} doit être plus profond que le front`);
      assert.ok(front.prominence > other.prominence, `slot ${i} doit avoir une moindre proéminence`);
    }
  });

  it('hitTestChannel sélectionne l’icône la plus proche devant la caméra', () => {
    const hits = [
      { index: 4, cx: 400, cy: 200, radius: 50, minX: 350, minY: 150, maxX: 450, maxY: 250, depth: 8.2 },
      { index: 0, cx: 400, cy: 200, radius: 75, minX: 325, minY: 125, maxX: 475, maxY: 275, depth: 3.5 },
      { index: 1, cx: 650, cy: 210, radius: 48, minX: 602, minY: 162, maxX: 698, maxY: 258, depth: 5.0 },
    ];
    assert.equal(hitTestChannel(405, 202, hits), 0);
    assert.equal(hitTestChannel(645, 212, hits), 1);
    assert.equal(hitTestChannel(50, 50, hits), -1);
    assert.equal(hitTestChannel(400, 200, []), -1);
  });

  it('préserve la chaîne active lors de setChannels, gère setVisible et reducedMotion', () => {
    const ctx = makeMockCtx();
    const canvas = makeFakeEl({
      width: 960,
      height: 540,
      getContext: (kind) => (kind === '2d' ? ctx : null),
    });
    const stageEl = makeFakeEl();
    const osdEl = makeFakeEl();
    const nameEl = makeFakeEl();
    const numEl = makeFakeEl();
    const metaEl = makeFakeEl();
    const prevBtn = makeFakeEl();
    const nextBtn = makeFakeEl();
    const scheduler = makeScheduler();

    const changes = [];
    const activations = [];

    const carousel = createCarousel3D({
      canvas,
      stageEl,
      osdEl,
      nameEl,
      numEl,
      metaEl,
      prevBtn,
      nextBtn,
      getPhosphor: () => 'trinitron',
      t: (k, v = {}) => `${k}:${JSON.stringify(v)}`,
      onChange: (ch, idx) => changes.push([ch.id, idx]),
      onActivate: (ch, idx) => activations.push([ch.id, idx]),
      now: scheduler.now,
      requestFrame: scheduler.requestFrame,
      cancelFrame: scheduler.cancelFrame,
    });

    const initial = [
      { id: 'movies', name: 'Films', icon: 'movie', kind: 'page' },
      { id: 'series', name: 'Séries', icon: 'tv', kind: 'page' },
      { id: 'music', name: 'Musique', icon: 'music', kind: 'page' },
      { id: 'games', name: 'Jeux', icon: 'game', kind: 'page' },
    ];
    carousel.setChannels(initial, 'music');
    assert.equal(carousel.getActiveIndex(), 2);
    assert.equal(carousel.getActiveChannel().id, 'music');
    assert.equal(nameEl.textContent, 'Musique');
    assert.ok(scheduler.pendingCount() >= 1);

    // Réordonnancement : 'music' doit rester sélectionné sur son nouvel indice.
    carousel.setChannels([
      { id: 'movies', name: 'Films', icon: 'movie', kind: 'page' },
      { id: 'music', name: 'Musique HD', icon: 'music', kind: 'page' },
      { id: 'series', name: 'Séries', icon: 'tv', kind: 'page' },
      { id: 'games', name: 'Jeux', icon: 'game', kind: 'page' },
      { id: 'list:fav', name: 'Favoris', kind: 'list', count: 3 },
    ]);
    assert.equal(carousel.getActiveChannel().id, 'music');
    assert.equal(carousel.getActiveIndex(), 1);
    assert.equal(nameEl.textContent, 'Musique HD');

    // step() boucle proprement et notifie onChange.
    carousel.step(-2);
    assert.equal(carousel.getActiveIndex(), 4);
    assert.equal(carousel.getActiveChannel().id, 'list:fav');
    assert.deepEqual(changes[0], ['list:fav', 4]);

    // Pause / reprise RAF selon la visibilité.
    carousel.setVisible(false);
    assert.equal(scheduler.pendingCount(), 0);
    carousel.setVisible(true);
    assert.equal(scheduler.pendingCount(), 1);

    // Laisse l'animation à ressort amener la chaîne 4 au premier plan, puis teste le clic sur flanc et sur icône active.
    for (let ms = 16; ms <= 640; ms += 16) {
      scheduler.stepTo(ms);
    }
    const hits = carousel.renderFrame(scheduler.time + 16);
    const activeHit = hits.find((h) => h.index === 4);
    const flankHit = hits.find((h) => h.index === 0);
    assert.ok(activeHit);
    assert.ok(flankHit);

    canvas._listeners.get('pointermove')?.({ offsetX: activeHit.cx, offsetY: activeHit.cy });
    assert.equal(canvas.dataset.hover, 'true');
    canvas._listeners.get('click')?.({ offsetX: activeHit.cx, offsetY: activeHit.cy });
    assert.deepEqual(activations[0], ['list:fav', 4]);

    // Clic sur une icône latérale -> sélectionne cette chaîne sans l'ouvrir.
    canvas._listeners.get('click')?.({ offsetX: flankHit.cx, offsetY: flankHit.cy });
    assert.equal(carousel.getActiveIndex(), 0);
    assert.equal(activations.length, 1);

    // En mouvement réduit, la sélection cale immédiatement sans boucle RAF infinie.
    carousel.setReducedMotion(true);
    assert.equal(scheduler.pendingCount(), 0);
    carousel.select(2);
    assert.equal(carousel.getActiveIndex(), 2);
    assert.equal(scheduler.pendingCount(), 0);

    // Hook PR 4 setExternalRenderState maintient un rendu propre sans exception.
    carousel.setExternalRenderState({ cameraZOffset: 2.2, fovBoost: 120, activeScaleBoost: 1.5, hideOthersAlpha: 0.2, gridSpeedBoost: 3 });
    const zoomHits = carousel.renderFrame(scheduler.time + 32);
    assert.ok(zoomHits.length >= 1);
    carousel.setExternalRenderState(null);

    carousel.destroy();
    assert.equal(scheduler.pendingCount(), 0);
  });
});
