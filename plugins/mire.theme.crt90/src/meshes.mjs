/**
 * 13 icônes filaires 3D distinctes pour le carrousel CRT 90.
 * Chaque maillage est normalisé dans [-1, 1]^3 avec arêtes primaires (accent=0)
 * et détails secondaires (accent=1) pour le rendu double-ton Trinitron.
 */
import { rotateX, rotateY, rotateZ } from './engine3d.mjs';

/** Fabrique un constructeur de géométrie filaire évitant doublons et indices invalides. */
function createGeometryBuilder() {
  const vertices = [];
  const edgeMap = new Map();

  function v(x, y, z) {
    vertices.push([x, y, z]);
    return vertices.length - 1;
  }

  function e(a, b, accent = 0) {
    if (a === b || a < 0 || b < 0 || a >= vertices.length || b >= vertices.length) return;
    const min = a < b ? a : b;
    const max = a < b ? b : a;
    const key = `${min}:${max}`;
    const prev = edgeMap.get(key) ?? 0;
    edgeMap.set(key, accent ? 1 : prev);
  }

  function loop(indices, accent = 0) {
    for (let i = 0; i < indices.length; i += 1) {
      e(indices[i], indices[(i + 1) % indices.length], accent);
    }
  }

  function poly(indices, accent = 0) {
    for (let i = 0; i < indices.length - 1; i += 1) {
      e(indices[i], indices[i + 1], accent);
    }
  }

  function box(cx, cy, cz, hx, hy, hz, accent = 0) {
    const idx = [
      v(cx - hx, cy - hy, cz - hz),
      v(cx + hx, cy - hy, cz - hz),
      v(cx + hx, cy + hy, cz - hz),
      v(cx - hx, cy + hy, cz - hz),
      v(cx - hx, cy - hy, cz + hz),
      v(cx + hx, cy - hy, cz + hz),
      v(cx + hx, cy + hy, cz + hz),
      v(cx - hx, cy + hy, cz + hz),
    ];
    loop(idx.slice(0, 4), accent);
    loop(idx.slice(4, 8), accent);
    for (let i = 0; i < 4; i += 1) e(idx[i], idx[i + 4], accent);
    return idx;
  }

  function ring(cx, cy, cz, radius, segments, options = {}) {
    const { axis = 'z', accent = 0, rx = 0, ry = 0, rz = 0, phase = 0 } = options;
    const pts = [];
    for (let i = 0; i < segments; i += 1) {
      const a = phase + (i / segments) * Math.PI * 2;
      const ca = Math.cos(a) * radius;
      const sa = Math.sin(a) * radius;
      let p =
        axis === 'y'
          ? [ca, 0, sa]
          : axis === 'x'
            ? [0, ca, sa]
            : [ca, sa, 0];
      if (rx) p = rotateX(p, rx);
      if (ry) p = rotateY(p, ry);
      if (rz) p = rotateZ(p, rz);
      pts.push(v(cx + p[0], cy + p[1], cz + p[2]));
    }
    loop(pts, accent);
    return pts;
  }

  function cylinder(cx, cy, cz, radius, length, segments, options = {}) {
    const { axis = 'z', accent = 0, sideStep = 2, phase = 0 } = options;
    const half = length * 0.5;
    const offset =
      axis === 'y'
        ? [
            [0, -half, 0],
            [0, half, 0],
          ]
        : axis === 'x'
          ? [
              [-half, 0, 0],
              [half, 0, 0],
            ]
          : [
              [0, 0, -half],
              [0, 0, half],
            ];
    const rA = ring(cx + offset[0][0], cy + offset[0][1], cz + offset[0][2], radius, segments, { axis, accent, phase });
    const rB = ring(cx + offset[1][0], cy + offset[1][1], cz + offset[1][2], radius, segments, { axis, accent, phase });
    for (let i = 0; i < segments; i += sideStep) {
      e(rA[i], rB[i], accent);
    }
    return [rA, rB];
  }

  function finalize(id) {
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;

    for (const p of vertices) {
      if (p[0] < minX) minX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[2] < minZ) minZ = p[2];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] > maxY) maxY = p[1];
      if (p[2] > maxZ) maxZ = p[2];
    }

    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const maxExtent = Math.max(0.001, maxX - minX, maxY - minY, maxZ - minZ);
    const normScale = 1.88 / maxExtent; // Ajuste proprement dans [-0.94, 0.94]^3

    const normVerts = vertices.map((p) => [
      Number(((p[0] - cx) * normScale).toFixed(4)),
      Number(((p[1] - cy) * normScale).toFixed(4)),
      Number(((p[2] - cz) * normScale).toFixed(4)),
    ]);

    const edges = [];
    for (const [key, accent] of edgeMap.entries()) {
      const [a, b] = key.split(':').map(Number);
      edges.push(accent ? [a, b, 1] : [a, b, 0]);
    }

    return Object.freeze({
      id,
      vertices: Object.freeze(normVerts.map((p) => Object.freeze(p))),
      edges: Object.freeze(edges.map((edge) => Object.freeze(edge))),
    });
  }

  return { v, e, loop, poly, box, ring, cylinder, finalize };
}

/** 1. Films : bobine de cinéma 3D à deux joues, rayons et pellicule déroulée. */
function buildMoviesMesh() {
  const g = createGeometryBuilder();
  const [fRim, bRim] = g.cylinder(-0.08, 0.08, 0, 0.78, 0.34, 12, { axis: 'z', accent: 0, sideStep: 2 });
  const [fHub, bHub] = g.cylinder(-0.08, 0.08, 0, 0.24, 0.42, 8, { axis: 'z', accent: 1, sideStep: 2 });

  // 6 rayons reliant le moyeu aux deux flasques de la bobine.
  for (let i = 0; i < 6; i += 1) {
    const rimIdx = i * 2;
    const hubIdx = Math.floor((i * 8) / 6);
    g.e(fHub[hubIdx], fRim[rimIdx], 0);
    g.e(bHub[hubIdx], bRim[rimIdx], 0);
  }

  // Petits ajours internes sur la joue avant pour la signature bobine 35 mm.
  for (let i = 0; i < 3; i += 1) {
    const a = (i * Math.PI * 2) / 3 + 0.3;
    g.ring(-0.08 + Math.cos(a) * 0.48, 0.08 + Math.sin(a) * 0.48, -0.17, 0.13, 6, { accent: 1 });
  }

  // Ruban de pellicule s'échappant par le bas à droite en ton ambre.
  const stripTop = [
    g.v(0.24, -0.58, -0.14),
    g.v(0.56, -0.68, -0.06),
    g.v(0.88, -0.64, 0.04),
    g.v(1.06, -0.52, 0.12),
  ];
  const stripBot = [
    g.v(0.24, -0.82, -0.14),
    g.v(0.56, -0.92, -0.06),
    g.v(0.88, -0.88, 0.04),
    g.v(1.06, -0.76, 0.12),
  ];
  g.poly(stripTop, 1);
  g.poly(stripBot, 1);
  for (let i = 0; i < stripTop.length; i += 1) {
    g.e(stripTop[i], stripBot[i], 1);
  }

  return g.finalize('movies');
}

/** 2. Séries : téléviseur cathodique rétro 90s avec tube arrière et antennes lapin en V. */
function buildSeriesMesh() {
  const g = createGeometryBuilder();
  // Coffret principal du téléviseur.
  g.box(0, -0.14, -0.08, 0.84, 0.56, 0.36, 0);

  // Cône arrière du tube cathodique.
  const neckFront = [
    g.v(-0.56, -0.46, 0.28),
    g.v(0.56, -0.46, 0.28),
    g.v(0.56, 0.18, 0.28),
    g.v(-0.56, 0.18, 0.28),
  ];
  const neckBack = [
    g.v(-0.24, -0.28, 0.72),
    g.v(0.24, -0.28, 0.72),
    g.v(0.24, 0.06, 0.72),
    g.v(-0.24, 0.06, 0.72),
  ];
  g.loop(neckFront, 0);
  g.loop(neckBack, 0);
  for (let i = 0; i < 4; i += 1) g.e(neckFront[i], neckBack[i], 0);

  // Écran bombé encastré à l'avant en accent.
  const screenOuter = [
    g.v(-0.68, -0.52, -0.46),
    g.v(0.32, -0.52, -0.46),
    g.v(0.32, 0.24, -0.46),
    g.v(-0.68, 0.24, -0.46),
  ];
  const screenBulge = [
    g.v(-0.62, -0.46, -0.51),
    g.v(0.26, -0.46, -0.51),
    g.v(0.26, 0.18, -0.51),
    g.v(-0.62, 0.18, -0.51),
  ];
  g.loop(screenOuter, 1);
  g.loop(screenBulge, 1);
  for (let i = 0; i < 4; i += 1) g.e(screenOuter[i], screenBulge[i], 1);

  // Boutons rotatifs de réglage et fentes haut-parleur sur le flanc droit.
  g.ring(0.58, 0.14, -0.46, 0.1, 8, { accent: 1 });
  g.ring(0.58, -0.1, -0.46, 0.1, 8, { accent: 1 });
  for (let i = 0; i < 3; i += 1) {
    const sy = -0.32 - i * 0.08;
    const sA = g.v(0.46, sy, -0.46);
    const sB = g.v(0.7, sy, -0.46);
    g.e(sA, sB, 0);
  }

  // Base antenne et double tige télescopique en V ("oreilles de lapin").
  g.box(0, 0.48, -0.06, 0.16, 0.06, 0.12, 0);
  const antL0 = g.v(-0.08, 0.54, -0.06);
  const antL1 = g.v(-0.62, 1.02, 0.08);
  const antR0 = g.v(0.08, 0.54, -0.06);
  const antR1 = g.v(0.62, 1.02, 0.08);
  g.e(antL0, antL1, 1);
  g.e(antR0, antR1, 1);
  g.ring(-0.62, 1.02, 0.08, 0.06, 6, { accent: 1 });
  g.ring(0.62, 1.02, 0.08, 0.06, 6, { accent: 1 });

  return g.finalize('series');
}

/** 3. Musique : cassette audio C-90 avec pont trapézoïdal et deux bobines internes. */
function buildMusicMesh() {
  const g = createGeometryBuilder();
  // Coque principale de la cassette.
  g.box(0, 0.04, 0, 0.9, 0.56, 0.14, 0);

  // Pont inférieur trapézoïdal typique pour les têtes de lecture.
  const bridgeF = [
    g.v(-0.64, -0.52, -0.18),
    g.v(0.64, -0.52, -0.18),
    g.v(0.54, -0.3, -0.18),
    g.v(-0.54, -0.3, -0.18),
  ];
  const bridgeB = [
    g.v(-0.64, -0.52, 0.18),
    g.v(0.64, -0.52, 0.18),
    g.v(0.54, -0.3, 0.18),
    g.v(-0.54, -0.3, 0.18),
  ];
  g.loop(bridgeF, 0);
  g.loop(bridgeB, 0);
  for (let i = 0; i < 4; i += 1) g.e(bridgeF[i], bridgeB[i], 0);

  // Fenêtre centrale de bande magnétique et deux bobines crantées en accent.
  g.box(0, 0.1, 0, 0.32, 0.14, 0.16, 1);
  g.cylinder(-0.42, 0.1, 0, 0.2, 0.28, 8, { axis: 'z', accent: 1, sideStep: 2 });
  g.cylinder(0.42, 0.1, 0, 0.2, 0.28, 8, { axis: 'z', accent: 1, sideStep: 2 });
  g.ring(-0.42, 0.1, -0.15, 0.09, 6, { accent: 0 });
  g.ring(0.42, 0.1, -0.15, 0.09, 6, { accent: 0 });

  return g.finalize('music');
}

/** 4. Images : appareil photo reflex 35 mm à pentaprisme et objectif multi-bagues. */
function buildImagesMesh() {
  const g = createGeometryBuilder();
  // Boîtier principal.
  g.box(0, -0.14, 0.08, 0.88, 0.44, 0.28, 0);

  // Prisme supérieur incliné (viseur reflex).
  const prismF = [
    g.v(-0.34, 0.3, -0.16),
    g.v(0.34, 0.3, -0.16),
    g.v(0.22, 0.6, -0.06),
    g.v(-0.22, 0.6, -0.06),
  ];
  const prismB = [
    g.v(-0.34, 0.3, 0.28),
    g.v(0.34, 0.3, 0.28),
    g.v(0.22, 0.6, 0.22),
    g.v(-0.22, 0.6, 0.22),
  ];
  g.loop(prismF, 0);
  g.loop(prismB, 0);
  for (let i = 0; i < 4; i += 1) g.e(prismF[i], prismB[i], 0);

  // Déclencheur et molette d'armement sur le capot supérieur.
  g.cylinder(-0.62, 0.38, -0.02, 0.1, 0.14, 8, { axis: 'y', accent: 1, sideStep: 2 });
  g.cylinder(0.62, 0.37, 0.04, 0.12, 0.12, 8, { axis: 'y', accent: 0, sideStep: 2 });

  // Fût d'objectif cylindrique proéminent vers l'avant avec lentille frontale.
  g.cylinder(0.02, -0.14, -0.44, 0.42, 0.46, 12, { axis: 'z', accent: 1, sideStep: 2 });
  const frontGlass = g.ring(0.02, -0.14, -0.7, 0.28, 10, { accent: 1 });
  g.e(frontGlass[1], frontGlass[4], 1);
  g.e(frontGlass[6], frontGlass[9], 1);

  return g.finalize('images');
}

/** 5. Jeux : joystick d'arcade avec socle incliné, boule supérieure et boutons d'action. */
function buildGamesMesh() {
  const g = createGeometryBuilder();
  // Socle ergonomique incliné vers le joueur.
  const base = [
    g.v(-0.92, -0.62, -0.66),
    g.v(0.92, -0.62, -0.66),
    g.v(0.92, -0.62, 0.66),
    g.v(-0.92, -0.62, 0.66),
    g.v(-0.88, -0.28, -0.62),
    g.v(0.88, -0.28, -0.62),
    g.v(0.88, -0.12, 0.62),
    g.v(-0.88, -0.12, 0.62),
  ];
  g.loop(base.slice(0, 4), 0);
  g.loop(base.slice(4, 8), 0);
  for (let i = 0; i < 4; i += 1) g.e(base[i], base[i + 4], 0);

  // Collerette et tige du manche.
  g.ring(-0.28, -0.2, 0, 0.22, 8, { axis: 'y', accent: 0 });
  g.cylinder(-0.28, 0.14, 0, 0.06, 0.68, 6, { axis: 'y', accent: 0, sideStep: 2 });

  // Pommeau sphérique facetté en accent.
  const ballCenter = [-0.28, 0.56, 0];
  const r = 0.26;
  const top = g.v(ballCenter[0], ballCenter[1] + r, ballCenter[2]);
  const bot = g.v(ballCenter[0], ballCenter[1] - r, ballCenter[2]);
  const eq = g.ring(ballCenter[0], ballCenter[1], ballCenter[2], r, 8, { axis: 'y', accent: 1 });
  const upRing = g.ring(ballCenter[0], ballCenter[1] + r * 0.55, ballCenter[2], r * 0.78, 8, { axis: 'y', accent: 1 });
  for (let i = 0; i < 8; i += 1) {
    g.e(top, upRing[i], 1);
    g.e(upRing[i], eq[i], 1);
    if (i % 2 === 0) g.e(bot, eq[i], 1);
  }

  // Deux gros boutons arcade circulaires sur la droite du plateau.
  g.cylinder(0.28, -0.17, 0.18, 0.15, 0.1, 8, { axis: 'y', accent: 1, sideStep: 2 });
  g.cylinder(0.62, -0.21, -0.14, 0.15, 0.1, 8, { axis: 'y', accent: 1, sideStep: 2 });

  return g.finalize('games');
}

/** 6. Télévision : pylône d'émission HF treillis avec parabole et ondes rayonnantes. */
function buildTvMesh() {
  const g = createGeometryBuilder();
  const levels = [
    { y: -0.92, s: 0.54 },
    { y: -0.44, s: 0.38 },
    { y: 0.04, s: 0.24 },
    { y: 0.44, s: 0.11 },
  ];

  const rings = levels.map((lvl) => {
    const idx = [
      g.v(-lvl.s, lvl.y, -lvl.s),
      g.v(lvl.s, lvl.y, -lvl.s),
      g.v(lvl.s, lvl.y, lvl.s),
      g.v(-lvl.s, lvl.y, lvl.s),
    ];
    g.loop(idx, 0);
    return idx;
  });

  // Montants et croisillons de treillis entre chaque étage.
  for (let l = 0; l < rings.length - 1; l += 1) {
    for (let i = 0; i < 4; i += 1) {
      const next = (i + 1) % 4;
      g.e(rings[l][i], rings[l + 1][i], 0);
      g.e(rings[l][i], rings[l + 1][next], 0);
    }
  }

  // Mât émetteur et balise sommitale.
  const mastBase = g.v(0, 0.44, 0);
  const beacon = g.v(0, 0.74, 0);
  g.e(mastBase, beacon, 0);
  for (let i = 0; i < 4; i += 1) g.e(rings[3][i], mastBase, 0);

  // Trois ondes circulaires concentriques rayonnant autour de l'émetteur en accent.
  g.ring(0, 0.74, 0, 0.26, 12, { axis: 'y', accent: 1 });
  g.ring(0, 0.78, 0, 0.48, 14, { axis: 'y', accent: 1 });
  g.ring(0, 0.82, 0, 0.72, 16, { axis: 'y', accent: 1 });

  return g.finalize('tv');
}

/** 7. Streaming / Web : globe filaire avec méridiens, parallèles et anneau orbital. */
function buildStreamingMesh() {
  const g = createGeometryBuilder();
  const r = 0.68;

  // Parallèles de latitude.
  g.ring(0, 0, 0, r, 16, { axis: 'y', accent: 0 });
  g.ring(0, r * 0.52, 0, r * 0.85, 14, { axis: 'y', accent: 0 });
  g.ring(0, -r * 0.52, 0, r * 0.85, 14, { axis: 'y', accent: 0 });

  // Méridiens de longitude.
  for (let i = 0; i < 4; i += 1) {
    g.ring(0, 0, 0, r, 16, { axis: 'z', ry: (i * Math.PI) / 4, accent: 0 });
  }

  // Anneau orbital satellite incliné et nœud relais en ton ambre.
  const orbit = g.ring(0, 0, 0, 0.98, 20, { axis: 'y', rx: 0.46, rz: -0.28, accent: 1 });
  g.ring(0, 0, 0, 0.08, 6, { axis: 'z', accent: 1 });
  const satIdx = orbit[2];
  const satRef = orbit[12];
  g.e(satIdx, g.v(0, 0, 0), 1);
  g.e(satRef, g.v(0, 0, 0), 1);

  return g.finalize('streaming');
}

/** 8. Listes : pile de 3 cassettes VHS / boîtiers décalés en éventail. */
function buildListMesh() {
  const g = createGeometryBuilder();
  const slabs = [
    { y: -0.52, tx: -0.06, tz: 0.06, ry: -0.14 },
    { y: 0, tx: 0.04, tz: -0.04, ry: 0.08 },
    { y: 0.52, tx: -0.02, tz: 0.02, ry: -0.06 },
  ];

  for (const slab of slabs) {
    const corners = [
      [-0.78, -0.16, -0.44],
      [0.78, -0.16, -0.44],
      [0.78, 0.16, -0.44],
      [-0.78, 0.16, -0.44],
      [-0.78, -0.16, 0.44],
      [0.78, -0.16, 0.44],
      [0.78, 0.16, 0.44],
      [-0.78, 0.16, 0.44],
    ];
    const idx = corners.map((c) => {
      const rot = rotateY(c, slab.ry);
      return g.v(rot[0] + slab.tx, rot[1] + slab.y, rot[2] + slab.tz);
    });
    g.loop(idx.slice(0, 4), 0);
    g.loop(idx.slice(4, 8), 0);
    for (let i = 0; i < 4; i += 1) g.e(idx[i], idx[i + 4], 0);

    // Étiquette de tranche sur la face avant en accent.
    const spine = [
      [-0.56, -0.08, -0.46],
      [0.56, -0.08, -0.46],
      [0.56, 0.08, -0.46],
      [-0.56, 0.08, -0.46],
    ].map((c) => {
      const rot = rotateY(c, slab.ry);
      return g.v(rot[0] + slab.tx, rot[1] + slab.y, rot[2] + slab.tz);
    });
    g.loop(spine, 1);
  }

  return g.finalize('list');
}

/** 9. Recherche : loupe 3D à monture chanfreinée et manche cylindrique oblique. */
function buildSearchMesh() {
  const g = createGeometryBuilder();
  const cx = -0.18;
  const cy = 0.2;

  // Couronne extérieure et intérieure de la lentille.
  const [outF, outB] = g.cylinder(cx, cy, 0, 0.58, 0.2, 12, { axis: 'z', accent: 0, sideStep: 2 });
  const [inF, inB] = g.cylinder(cx, cy, 0, 0.42, 0.18, 12, { axis: 'z', accent: 1, sideStep: 3 });
  for (let i = 0; i < 12; i += 3) {
    g.e(outF[i], inF[i], 1);
    g.e(outB[i], inB[i], 1);
  }

  // Reflet oblique à l'intérieur du verre.
  const glintA = g.v(cx - 0.24, cy + 0.06, -0.06);
  const glintB = g.v(cx - 0.06, cy + 0.24, -0.06);
  g.e(glintA, glintB, 1);

  // Manche orienté à 45° vers le bas à droite.
  const dir = [Math.SQRT1_2, -Math.SQRT1_2, 0];
  const perp = [Math.SQRT1_2, Math.SQRT1_2, 0];
  function handleRing(dist, r, accent) {
    const pts = [];
    for (let i = 0; i < 6; i += 1) {
      const a = (i / 6) * Math.PI * 2;
      const ca = Math.cos(a) * r;
      const sa = Math.sin(a) * r;
      pts.push(
        g.v(
          cx + dir[0] * dist + perp[0] * ca,
          cy + dir[1] * dist + perp[1] * ca,
          sa,
        ),
      );
    }
    g.loop(pts, accent);
    return pts;
  }

  const collar = handleRing(0.58, 0.13, 1);
  const mid = handleRing(0.82, 0.12, 0);
  const end = handleRing(1.26, 0.14, 0);
  for (let i = 0; i < 6; i += 1) {
    g.e(collar[i], mid[i], 1);
    g.e(mid[i], end[i], 0);
  }

  return g.finalize('search');
}

/** 10. Centre : tesseract / hypercube 4D projeté (cube externe + cube interne + 8 diagonales). */
function buildCentreMesh() {
  const g = createGeometryBuilder();
  const outer = g.box(0, 0, 0, 0.82, 0.82, 0.82, 0);
  const inner = g.box(0, 0, 0, 0.4, 0.4, 0.4, 1);
  for (let i = 0; i < 8; i += 1) {
    g.e(outer[i], inner[i], 1);
  }
  return g.finalize('centre');
}

/** 11. Réglages : roue dentée mécanique 3D extrudée avec moyeu central. */
function buildSettingsMesh() {
  const g = createGeometryBuilder();
  const teeth = 8;
  const rOut = 0.88;
  const rRoot = 0.64;
  const halfD = 0.17;
  const front = [];
  const back = [];

  for (let i = 0; i < teeth; i += 1) {
    const base = (i / teeth) * Math.PI * 2;
    const step = (Math.PI * 2) / teeth;
    const angles = [
      { a: base + step * 0.08, r: rRoot },
      { a: base + step * 0.24, r: rOut },
      { a: base + step * 0.46, r: rOut },
      { a: base + step * 0.62, r: rRoot },
    ];
    for (const pt of angles) {
      const x = Math.cos(pt.a) * pt.r;
      const y = Math.sin(pt.a) * pt.r;
      front.push(g.v(x, y, -halfD));
      back.push(g.v(x, y, halfD));
    }
  }

  g.loop(front, 0);
  g.loop(back, 0);
  for (let i = 0; i < front.length; i += 1) {
    g.e(front[i], back[i], 0);
  }

  const [boreF, boreB] = g.cylinder(0, 0, 0, 0.28, halfD * 2.1, 8, { axis: 'z', accent: 1, sideStep: 2 });
  for (let i = 0; i < 4; i += 1) {
    g.e(boreF[i * 2], front[i * 8], 1);
    g.e(boreB[i * 2], back[i * 8], 1);
  }

  return g.finalize('settings');
}

/** 12. Dossiers / Explorateur : disquette 3,5 pouces à volet métallique coulissant. */
function buildExplorerMesh() {
  const g = createGeometryBuilder();
  const halfZ = 0.09;

  // Contour chanfreiné du boîtier plastique.
  const fBody = [
    g.v(-0.78, -0.82, -halfZ),
    g.v(0.78, -0.82, -halfZ),
    g.v(0.78, 0.56, -halfZ),
    g.v(0.52, 0.82, -halfZ),
    g.v(-0.78, 0.82, -halfZ),
  ];
  const bBody = [
    g.v(-0.78, -0.82, halfZ),
    g.v(0.78, -0.82, halfZ),
    g.v(0.78, 0.56, halfZ),
    g.v(0.52, 0.82, halfZ),
    g.v(-0.78, 0.82, halfZ),
  ];
  g.loop(fBody, 0);
  g.loop(bBody, 0);
  for (let i = 0; i < fBody.length; i += 1) g.e(fBody[i], bBody[i], 0);

  // Volet métallique coulissant supérieur en accent.
  g.box(-0.08, 0.58, 0, 0.42, 0.24, 0.12, 1);
  g.box(0.1, 0.58, -0.02, 0.12, 0.16, 0.12, 1);

  // Étiquette inférieure encastrée avec lignes.
  g.box(0, -0.34, -0.02, 0.54, 0.38, 0.1, 0);
  for (const ly of [-0.2, -0.36, -0.52]) {
    const la = g.v(-0.4, ly, -0.12);
    const lb = g.v(0.4, ly, -0.12);
    g.e(la, lb, 1);
  }

  return g.finalize('explorer');
}

/** 13. Repli générique : cristal octaédrique entouré d'un anneau orbital. */
function buildPrismMesh() {
  const g = createGeometryBuilder();
  const top = g.v(0, 0.84, 0);
  const bot = g.v(0, -0.84, 0);
  const eq = [
    g.v(0.68, 0, 0),
    g.v(0, 0, 0.68),
    g.v(-0.68, 0, 0),
    g.v(0, 0, -0.68),
  ];
  g.loop(eq, 0);
  for (const pt of eq) {
    g.e(top, pt, 0);
    g.e(bot, pt, 0);
  }
  g.e(top, bot, 1);
  g.ring(0, 0, 0, 0.96, 16, { axis: 'y', rx: 0.42, rz: 0.28, accent: 1 });
  return g.finalize('prism');
}

export const MESHES = Object.freeze({
  movies: buildMoviesMesh(),
  series: buildSeriesMesh(),
  music: buildMusicMesh(),
  images: buildImagesMesh(),
  games: buildGamesMesh(),
  tv: buildTvMesh(),
  streaming: buildStreamingMesh(),
  list: buildListMesh(),
  search: buildSearchMesh(),
  centre: buildCentreMesh(),
  settings: buildSettingsMesh(),
  explorer: buildExplorerMesh(),
  prism: buildPrismMesh(),
});

export const MESH_IDS = Object.freeze(Object.keys(MESHES).sort());

const ICON_TO_MESH = Object.freeze({
  movie: 'movies',
  movies: 'movies',
  film: 'movies',
  video: 'movies',
  tv: 'series',
  series: 'series',
  show: 'series',
  music: 'music',
  audio: 'music',
  image: 'images',
  images: 'images',
  photo: 'images',
  game: 'games',
  games: 'games',
  gamepad: 'games',
  antenna: 'tv',
  broadcast: 'tv',
  radio: 'tv',
  stream: 'streaming',
  streaming: 'streaming',
  web: 'streaming',
  globe: 'streaming',
  list: 'list',
  playlist: 'list',
  search: 'search',
  centre: 'centre',
  hub: 'centre',
  settings: 'settings',
  gear: 'settings',
  explorer: 'explorer',
  folder: 'explorer',
  files: 'explorer',
});

const ID_TO_MESH = Object.freeze({
  movies: 'movies',
  series: 'series',
  music: 'music',
  images: 'images',
  games: 'games',
  tv: 'tv',
  streaming: 'streaming',
  web: 'streaming',
  list: 'list',
  search: 'search',
  centre: 'centre',
  settings: 'settings',
  explorer: 'explorer',
  prism: 'prism',
});

const KEYWORD_RULES = [
  [/\b(film|films|movie|movies|cinema|cine|video|videos)\b/, 'movies'],
  [/\b(serie|series|episode|episodes|show|shows|anime|animes)\b/, 'series'],
  [/\b(musique|musiques|music|audio|song|songs|album|albums|son|mp3)\b/, 'music'],
  [/\b(image|images|photo|photos|galerie|gallery|picture|pictures)\b/, 'images'],
  [/\b(jeu|jeux|game|games|arcade|rom|roms)\b/, 'games'],
  [/\b(tele|television|live|direct|antenne|antenna)\b/, 'tv'],
  [/\b(stream|streaming|flux|web|internet|replay|vod)\b/, 'streaming'],
  [/\b(liste|listes|list|lists|favori|favoris|favorite|favorites|playlist|watchlist|voir)\b/, 'list'],
  [/\b(recherche|rechercher|search|trouver)\b/, 'search'],
  [/\b(centre|hub|accueil)\b/, 'centre'],
  [/\b(reglage|reglages|setting|settings|parametres|config)\b/, 'settings'],
  [/\b(dossier|dossiers|folder|folders|explorer|explorateur|fichier|fichiers|files)\b/, 'explorer'],
];

function normalizeText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/** Résout l'identifiant du maillage 3D correspondant à une chaîne/page/liste Mire. */
export function resolveMeshId(channel) {
  if (!channel) return 'prism';
  if (typeof channel === 'string') {
    const key = normalizeText(channel);
    if (key.startsWith('list:')) return 'list';
    if (Object.hasOwn(ID_TO_MESH, key)) return ID_TO_MESH[key];
    for (const [pattern, meshId] of KEYWORD_RULES) {
      if (pattern.test(key)) return meshId;
    }
    return 'prism';
  }

  const kind = normalizeText(channel.kind);
  const id = normalizeText(channel.id);
  if (kind === 'list' || id.startsWith('list:')) return 'list';

  const icon = normalizeText(channel.icon);
  if (icon && Object.hasOwn(ICON_TO_MESH, icon)) return ICON_TO_MESH[icon];

  if (id && Object.hasOwn(ID_TO_MESH, id)) return ID_TO_MESH[id];

  const name = normalizeText(channel.name);
  if (name) {
    for (const [pattern, meshId] of KEYWORD_RULES) {
      if (pattern.test(name)) return meshId;
    }
  }

  return 'prism';
}

/** Retourne le maillage 3D complet associé à une chaîne Mire. */
export function getMeshForChannel(channel) {
  return MESHES[resolveMeshId(channel)] ?? MESHES.prism;
}
