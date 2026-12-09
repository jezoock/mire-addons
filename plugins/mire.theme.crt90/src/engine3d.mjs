/**
 * Moteur 3D filaire pur JavaScript pour le thème CRT 90 :
 * - transformations affines 3D et projection perspective avec découpe au plan proche (`near`) ;
 * - palettes phosphore Trinitron (P22 cyan/ambre), écran vert (P31) et ambre (P3) ;
 * - rendu Canvas 2D avec grille horizon fuyante, halo au sol, tri par profondeur et halo cathodique.
 */

const PALETTES = Object.freeze({
  trinitron: Object.freeze({
    primary: '#38f2ff',
    accent: '#ffb347',
    glow: 'rgba(56, 242, 255, 0.44)',
    accentGlow: 'rgba(255, 179, 71, 0.42)',
    dim: 'rgba(56, 242, 255, 0.34)',
    chromaR: 'rgba(255, 72, 176, 0.46)',
    chromaB: 'rgba(75, 125, 255, 0.46)',
    grid: 'rgba(56, 242, 255, 0.24)',
    gridHorizon: 'rgba(255, 72, 176, 0.48)',
    ring: 'rgba(56, 242, 255, 0.56)',
    core: '#e9fbff',
  }),
  green: Object.freeze({
    primary: '#6dff96',
    accent: '#c2ffd1',
    glow: 'rgba(61, 255, 114, 0.46)',
    accentGlow: 'rgba(194, 255, 209, 0.4)',
    dim: 'rgba(61, 255, 114, 0.28)',
    chromaR: 'rgba(61, 255, 114, 0.22)',
    chromaB: 'rgba(158, 255, 184, 0.28)',
    grid: 'rgba(61, 255, 114, 0.22)',
    gridHorizon: 'rgba(115, 255, 151, 0.48)',
    ring: 'rgba(115, 255, 151, 0.5)',
    core: '#e4ffeb',
  }),
  amber: Object.freeze({
    primary: '#ffb020',
    accent: '#ffe08a',
    glow: 'rgba(255, 176, 32, 0.46)',
    accentGlow: 'rgba(255, 224, 138, 0.42)',
    dim: 'rgba(255, 176, 32, 0.28)',
    chromaR: 'rgba(255, 118, 30, 0.24)',
    chromaB: 'rgba(255, 224, 138, 0.28)',
    grid: 'rgba(255, 176, 32, 0.22)',
    gridHorizon: 'rgba(255, 208, 102, 0.48)',
    ring: 'rgba(255, 208, 102, 0.52)',
    core: '#fff5d6',
  }),
});

/** Retourne la palette vectorielle associée au phosphore actif. */
export function getVectorPalette(phosphor) {
  return PALETTES[phosphor] ?? PALETTES.trinitron;
}

/** Tourne un vecteur 3D autour de l'axe X (angle en radians). */
export function rotateX(v, a) {
  if (!a) return [v[0], v[1], v[2]];
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [v[0], v[1] * c - v[2] * s, v[1] * s + v[2] * c];
}

/** Tourne un vecteur 3D autour de l'axe Y (angle en radians). */
export function rotateY(v, a) {
  if (!a) return [v[0], v[1], v[2]];
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}

/** Tourne un vecteur 3D autour de l'axe Z (angle en radians). */
export function rotateZ(v, a) {
  if (!a) return [v[0], v[1], v[2]];
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [v[0] * c - v[1] * s, v[0] * s + v[1] * c, v[2]];
}

/** Applique échelle, rotations Euler (X -> Y -> Z) et translation à un point 3D. */
export function transformPoint(v, transform = {}) {
  const scale = transform.scale ?? 1;
  let p = [v[0] * scale, v[1] * scale, v[2] * scale];
  if (transform.rx) p = rotateX(p, transform.rx);
  if (transform.ry) p = rotateY(p, transform.ry);
  if (transform.rz) p = rotateZ(p, transform.rz);
  return [
    p[0] + (transform.tx ?? 0),
    p[1] + (transform.ty ?? 0),
    p[2] + (transform.tz ?? 0),
  ];
}

/** Convertit un point monde en coordonnées caméra (+Y haut, +Z profondeur). */
function worldToCamera(v, camera = {}) {
  let dx = v[0] - (camera.x ?? 0);
  let dy = v[1] - (camera.y ?? 0.5);
  let dz = v[2] - (camera.z ?? -5.6);

  const yaw = camera.yaw ?? 0;
  if (yaw) {
    const cy = Math.cos(-yaw);
    const sy = Math.sin(-yaw);
    const nx = dx * cy + dz * sy;
    const nz = -dx * sy + dz * cy;
    dx = nx;
    dz = nz;
  }

  const pitch = camera.pitch ?? 0.13;
  if (pitch) {
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const ny = dy * cp + dz * sp;
    const nz = -dy * sp + dz * cp;
    dy = ny;
    dz = nz;
  }

  return [dx, dy, dz];
}

/** Projette un point déjà en espace caméra vers l'écran. */
function projectCameraPoint(cam, camera = {}, viewport = {}) {
  const near = camera.near ?? 0.25;
  const fov = camera.fov ?? 460;
  const vcx = viewport.cx ?? (viewport.width ?? 800) * 0.5;
  const vcy = viewport.cy ?? (viewport.height ?? 450) * 0.42;
  const depth = cam[2];
  if (!Number.isFinite(depth) || depth <= near) {
    return { x: 0, y: 0, z: depth, scale: 0, visible: false };
  }
  const scale = fov / depth;
  return {
    x: vcx + cam[0] * scale,
    y: vcy - cam[1] * scale,
    z: depth,
    scale,
    visible: true,
  };
}

/** Projette un point 3D monde vers le viewport 2D ; découpe si `depth <= camera.near`. */
export function projectPoint(v, camera = {}, viewport = {}) {
  return projectCameraPoint(worldToCamera(v, camera), camera, viewport);
}

/** Découpe un segment 3D en espace caméra contre le plan `near` et retourne ses extrémités projetées. */
function clipAndProjectSegment(camA, camB, camera, viewport) {
  const near = camera?.near ?? 0.25;
  const za = camA[2];
  const zb = camB[2];
  if (za <= near && zb <= near) return null;

  let a = camA;
  let b = camB;
  if (za <= near) {
    const t = (near + 0.001 - za) / (zb - za);
    a = [camA[0] + (camB[0] - camA[0]) * t, camA[1] + (camB[1] - camA[1]) * t, near + 0.001];
  } else if (zb <= near) {
    const t = (near + 0.001 - zb) / (za - zb);
    b = [camB[0] + (camA[0] - camB[0]) * t, camB[1] + (camA[1] - camB[1]) * t, near + 0.001];
  }

  const pA = projectCameraPoint(a, camera, viewport);
  const pB = projectCameraPoint(b, camera, viewport);
  if (!pA.visible || !pB.visible) return null;
  return { a: pA, b: pB };
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function positiveMod(value, mod) {
  return ((value % mod) + mod) % mod;
}

/** Dessine la grille perspective fuyant vers l'horizon (typique des années 90). */
export function drawHorizonGrid(ctx, camera = {}, viewport = {}, palette = PALETTES.trinitron, options = {}) {
  if (!ctx) return;
  const width = viewport.width ?? 800;
  const height = viewport.height ?? 450;
  const floorY = options.floorY ?? -1.35;
  const intensity = clamp(options.intensity ?? 1, 0, 1.5);
  const scrollZ = options.scrollZ ?? 0;
  const yawOffset = options.yawOffset ?? 0;

  if (intensity <= 0.01) return;

  const horizonPoint = projectPoint([0, floorY, 260], camera, viewport);
  const horizonY = horizonPoint.visible ? clamp(horizonPoint.y, 0, height * 0.72) : height * 0.26;

  ctx.save?.();
  ctx.lineCap = 'round';

  // Halos subtils autour de la ligne d'horizon si le contexte supporte les dégradés linéaires.
  if (typeof ctx.createLinearGradient === 'function') {
    const bandTop = Math.max(0, horizonY - 26);
    const bandBot = Math.min(height, horizonY + 120);
    const grad = ctx.createLinearGradient(0, bandTop, 0, bandBot);
    grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
    grad.addColorStop(0.22, palette.gridHorizon);
    grad.addColorStop(0.45, palette.grid);
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.globalAlpha = 0.34 * intensity;
    ctx.fillStyle = grad;
    ctx.fillRect?.(0, bandTop, width, bandBot - bandTop);
  }

  // Ligne d'horizon nette.
  ctx.beginPath();
  ctx.moveTo(0, horizonY);
  ctx.lineTo(width, horizonY);
  ctx.strokeStyle = palette.gridHorizon;
  ctx.lineWidth = 1.4;
  ctx.globalAlpha = 0.65 * intensity;
  ctx.stroke();

  const zMin = Math.max((camera.z ?? -5.6) + (camera.near ?? 0.25) + 0.5, -4.6);
  const zMax = 34;
  const stepZ = 2.0;
  const stepX = 2.15;
  const zShift = positiveMod(scrollZ, stepZ);
  const xShift = positiveMod(yawOffset, stepX);

  // Lignes transversales (profondeur décroissante vers l'horizon).
  const firstRow = Math.floor(zMin / stepZ) * stepZ - zShift;
  for (let z = firstRow; z <= zMax; z += stepZ) {
    if (z <= zMin) continue;
    const distNorm = clamp((z - zMin) / (zMax - zMin), 0, 1);
    const fade = Math.pow(1 - distNorm, 1.55) * 0.68 * intensity;
    if (fade < 0.015) continue;

    const seg = clipAndProjectSegment(
      worldToCamera([-26, floorY, z], camera),
      worldToCamera([26, floorY, z], camera),
      camera,
      viewport,
    );
    if (!seg) continue;

    ctx.beginPath();
    ctx.moveTo(seg.a.x, seg.a.y);
    ctx.lineTo(seg.b.x, seg.b.y);
    ctx.strokeStyle = palette.grid;
    ctx.lineWidth = 0.7 + (1 - distNorm) * 0.75;
    ctx.globalAlpha = fade;
    ctx.stroke();
  }

  // Lignes fuyantes longitudinales regroupées par bandes de profondeur pour un dégradé propre.
  const bands = [
    { start: zMin, end: 4, alpha: 0.62 * intensity, width: 1.25 },
    { start: 4, end: 14, alpha: 0.36 * intensity, width: 0.95 },
    { start: 14, end: zMax, alpha: 0.14 * intensity, width: 0.75 },
  ];

  for (const band of bands) {
    if (band.end <= band.start || band.alpha < 0.01) continue;
    ctx.beginPath();
    for (let i = -12; i <= 12; i += 1) {
      const gx = i * stepX - xShift;
      const seg = clipAndProjectSegment(
        worldToCamera([gx, floorY, band.start], camera),
        worldToCamera([gx, floorY, band.end], camera),
        camera,
        viewport,
      );
      if (!seg) continue;
      ctx.moveTo(seg.a.x, seg.a.y);
      ctx.lineTo(seg.b.x, seg.b.y);
    }
    ctx.strokeStyle = palette.grid;
    ctx.lineWidth = band.width;
    ctx.globalAlpha = band.alpha;
    ctx.stroke();
  }

  ctx.restore?.();
}

/** Trace un anneau 3D projeté sur le plan horizontal XZ. */
function strokeHorizontalRing(ctx, center, radius, steps, camera, viewport) {
  let started = false;
  ctx.beginPath();
  for (let i = 0; i <= steps; i += 1) {
    const theta = (i / steps) * Math.PI * 2;
    const p = projectPoint(
      [center[0] + Math.cos(theta) * radius, center[1], center[2] + Math.sin(theta) * radius],
      camera,
      viewport,
    );
    if (!p.visible) {
      started = false;
      continue;
    }
    if (!started) {
      ctx.moveTo(p.x, p.y);
      started = true;
    } else {
      ctx.lineTo(p.x, p.y);
    }
  }
}

/** Dessine un halo elliptique projeté au sol sous l'icône active. */
export function drawFloorHalo(ctx, pos3d, radius = 1.0, camera = {}, viewport = {}, palette = PALETTES.trinitron, alpha = 1) {
  if (!ctx || !pos3d || alpha <= 0.01) return;
  const center = projectPoint(pos3d, camera, viewport);
  if (!center.visible) return;

  ctx.save?.();

  // Anneau externe diffus + tracé net.
  strokeHorizontalRing(ctx, pos3d, radius, 28, camera, viewport);
  ctx.strokeStyle = palette.glow;
  ctx.lineWidth = 6;
  ctx.globalAlpha = 0.28 * alpha;
  ctx.stroke();

  ctx.strokeStyle = palette.ring;
  ctx.lineWidth = 1.6;
  ctx.globalAlpha = 0.78 * alpha;
  ctx.stroke();

  // Anneau interne accentué.
  strokeHorizontalRing(ctx, pos3d, radius * 0.58, 22, camera, viewport);
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 1.25;
  ctx.globalAlpha = 0.52 * alpha;
  ctx.stroke();

  // Légers repères cardinaux autour du halo.
  ctx.beginPath();
  for (let i = 0; i < 4; i += 1) {
    const a = (i * Math.PI) / 2;
    const pIn = projectPoint(
      [pos3d[0] + Math.cos(a) * radius * 0.88, pos3d[1], pos3d[2] + Math.sin(a) * radius * 0.88],
      camera,
      viewport,
    );
    const pOut = projectPoint(
      [pos3d[0] + Math.cos(a) * radius * 1.18, pos3d[1], pos3d[2] + Math.sin(a) * radius * 1.18],
      camera,
      viewport,
    );
    if (pIn.visible && pOut.visible) {
      ctx.moveTo(pIn.x, pIn.y);
      ctx.lineTo(pOut.x, pOut.y);
    }
  }
  ctx.strokeStyle = palette.primary;
  ctx.lineWidth = 1.2;
  ctx.globalAlpha = 0.45 * alpha;
  ctx.stroke();

  ctx.restore?.();
}

/**
 * Projette et dessine un maillage filaire 3D avec tri de peintre, atténuation par profondeur,
 * séparation chromatique optionnelle et halo phosphore. Retourne sa boîte englobante 2D.
 */
export function drawWireframeMesh(ctx, mesh, transform = {}, camera = {}, viewport = {}, palette = PALETTES.trinitron, options = {}) {
  if (!ctx || !mesh || !Array.isArray(mesh.vertices) || !Array.isArray(mesh.edges)) {
    return null;
  }

  const active = Boolean(options.active);
  const baseAlpha = clamp(options.alpha ?? 1, 0, 1);
  if (baseAlpha <= 0.01) return null;

  const baseWidth = options.lineWidth ?? (active ? 1.85 : 1.15);
  const useGlow = options.glow !== false;
  const useChroma = options.chroma !== false && active;

  // Transforme et projette tous les sommets une seule fois.
  const camVerts = new Array(mesh.vertices.length);
  const projVerts = new Array(mesh.vertices.length);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let visibleCount = 0;

  for (let i = 0; i < mesh.vertices.length; i += 1) {
    const world = transformPoint(mesh.vertices[i], transform);
    const cam = worldToCamera(world, camera);
    const proj = projectCameraPoint(cam, camera, viewport);
    camVerts[i] = cam;
    projVerts[i] = proj;
    if (proj.visible) {
      visibleCount += 1;
      if (proj.x < minX) minX = proj.x;
      if (proj.y < minY) minY = proj.y;
      if (proj.x > maxX) maxX = proj.x;
      if (proj.y > maxY) maxY = proj.y;
    }
  }

  // Construit et trie les arêtes du fond vers l'avant (`avgZ` décroissant).
  const sortedEdges = [];
  let minEdgeZ = Infinity;
  let maxEdgeZ = -Infinity;

  for (let i = 0; i < mesh.edges.length; i += 1) {
    const edge = mesh.edges[i];
    const ia = edge[0];
    const ib = edge[1];
    const camA = camVerts[ia];
    const camB = camVerts[ib];
    if (!camA || !camB) continue;

    let a = projVerts[ia];
    let b = projVerts[ib];
    if (!a.visible || !b.visible) {
      const clipped = clipAndProjectSegment(camA, camB, camera, viewport);
      if (!clipped) continue;
      a = clipped.a;
      b = clipped.b;
      if (a.x < minX) minX = a.x;
      if (a.y < minY) minY = a.y;
      if (a.x > maxX) maxX = a.x;
      if (a.y > maxY) maxY = a.y;
      if (b.x < minX) minX = b.x;
      if (b.y < minY) minY = b.y;
      if (b.x > maxX) maxX = b.x;
      if (b.y > maxY) maxY = b.y;
      visibleCount += 1;
    }

    const avgZ = (a.z + b.z) * 0.5;
    if (avgZ < minEdgeZ) minEdgeZ = avgZ;
    if (avgZ > maxEdgeZ) maxEdgeZ = avgZ;
    sortedEdges.push({
      ax: a.x,
      ay: a.y,
      bx: b.x,
      by: b.y,
      avgZ,
      accent: edge[2] ? 1 : 0,
    });
  }

  if (sortedEdges.length === 0 || visibleCount === 0) return null;
  sortedEdges.sort((e1, e2) => e2.avgZ - e1.avgZ);

  const zSpan = Math.max(0.001, maxEdgeZ - minEdgeZ);
  const centerCam = worldToCamera([transform.tx ?? 0, transform.ty ?? 0, transform.tz ?? 0], camera);

  ctx.save?.();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Passe 1 : léger décalage chromatique rouge/bleu sur l'icône active (tube Trinitron).
  if (useChroma) {
    const offset = Math.max(1.1, baseWidth * 0.85);
    ctx.lineWidth = baseWidth * 0.95;
    ctx.globalAlpha = baseAlpha * 0.36;

    ctx.beginPath();
    for (const e of sortedEdges) {
      ctx.moveTo(e.ax - offset, e.ay);
      ctx.lineTo(e.bx - offset, e.by);
    }
    ctx.strokeStyle = palette.chromaR;
    ctx.stroke();

    ctx.beginPath();
    for (const e of sortedEdges) {
      ctx.moveTo(e.ax + offset, e.ay);
      ctx.lineTo(e.bx + offset, e.by);
    }
    ctx.strokeStyle = palette.chromaB;
    ctx.stroke();
  }

  // Passe 2 : halo phosphore doux en lots séparés (primaire / accent) sans coût ShadowBlur par arête.
  if (useGlow) {
    for (const accentFlag of [0, 1]) {
      ctx.beginPath();
      let hasEdges = false;
      for (const e of sortedEdges) {
        if (e.accent !== accentFlag) continue;
        hasEdges = true;
        ctx.moveTo(e.ax, e.ay);
        ctx.lineTo(e.bx, e.by);
      }
      if (!hasEdges) continue;
      ctx.strokeStyle = accentFlag ? palette.accentGlow ?? palette.glow : palette.glow;
      ctx.lineWidth = baseWidth * (active ? 3.8 : 2.6);
      ctx.globalAlpha = baseAlpha * (active ? 0.22 : 0.14);
      ctx.stroke();

      if (active) {
        ctx.lineWidth = baseWidth * 2.0;
        ctx.globalAlpha = baseAlpha * 0.34;
        ctx.stroke();
      }
    }
  }

  // Passe 3 : tracé net trié du fond vers l'avant avec atténuation par profondeur.
  if (active && useGlow && 'shadowColor' in ctx) {
    ctx.shadowColor = palette.primary;
    ctx.shadowBlur = 9;
  }

  for (const e of sortedEdges) {
    const depthNorm = clamp((maxEdgeZ - e.avgZ) / zSpan, 0, 1);
    const depthAlpha = active ? 0.48 + 0.52 * depthNorm : 0.34 + 0.66 * depthNorm;
    const widthMul = 0.72 + 0.36 * depthNorm;

    ctx.beginPath();
    ctx.moveTo(e.ax, e.ay);
    ctx.lineTo(e.bx, e.by);
    ctx.strokeStyle = e.accent ? palette.accent : palette.primary;
    ctx.lineWidth = baseWidth * widthMul;
    ctx.globalAlpha = clamp(baseAlpha * depthAlpha, 0, 1);
    ctx.stroke();

    if (active && depthNorm > 0.62) {
      ctx.beginPath();
      ctx.moveTo(e.ax, e.ay);
      ctx.lineTo(e.bx, e.by);
      ctx.strokeStyle = palette.core ?? '#ffffff';
      ctx.lineWidth = Math.max(0.55, baseWidth * 0.38);
      ctx.globalAlpha = clamp(baseAlpha * (depthNorm - 0.62) * 1.15, 0, 0.52);
      ctx.stroke();
    }
  }

  ctx.restore?.();

  const spanX = Math.max(0, maxX - minX);
  const spanY = Math.max(0, maxY - minY);
  return {
    cx: (minX + maxX) * 0.5,
    cy: (minY + maxY) * 0.5,
    radius: Math.max(20, Math.hypot(spanX, spanY) * 0.5),
    minX,
    minY,
    maxX,
    maxY,
    depth: centerCam[2],
  };
}
