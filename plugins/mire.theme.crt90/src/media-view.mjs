/**
 * Navigateur média CRT 90 (grille style jaquettes VHS + panneau de télémétrie) :
 * - aides pures testables (`needsMore`, `moveGridIndex`, `extractElementTelemetry`) ;
 * - pagination incrémentale sur `pages.level` sans reconstruction des cartes existantes ;
 * - navigation multi-niveaux avec fil d'Ariane cliquable et restauration exacte de la position ;
 * - respect strict de la CSP Mire (zéro attribut `style`, zéro URL intégrée ou objet).
 */

const VALID_KINDS = new Set(['file', 'site', 'game', 'program', 'stream']);

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function formatTwoDigits(value) {
  const num = Number(value);
  if (Number.isFinite(num) && num >= 0) {
    return String(Math.trunc(num)).padStart(2, '0');
  }
  const clean = String(value ?? '').trim();
  return clean.length === 1 && /^\d$/.test(clean) ? `0${clean}` : clean;
}

/** Vérifie qu'une URL d'image provient du cœur Mire (`mire-theme://`), d'HTTP(S) ou d'un chemin relatif sûr. */
function isSafeImageUrl(url) {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('mire-theme://') || lower.startsWith('http://') || lower.startsWith('https://')) {
    return true;
  }
  return !lower.includes(':') && (trimmed.startsWith('/') || trimmed.startsWith('./'));
}

/** Extrait un monogramme de 1 à 2 caractères lisibles pour les pochettes sans affiche. */
function buildMonogram(name) {
  const clean = String(name ?? '')
    .replace(/\s*[(\[]\d{4}[)\]]\s*$/g, '')
    .trim();
  if (!clean) return 'TV';
  const words = clean
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) {
    const a = [...words[0]][0] ?? '';
    const b = [...words[1]][0] ?? '';
    return `${a}${b}`.toUpperCase() || 'TV';
  }
  const chars = [...(words[0] ?? clean)].slice(0, 2).join('');
  return chars.toUpperCase() || 'TV';
}

function normalizeStringList(value) {
  if (Array.isArray(value)) {
    return value
      .filter((item) => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean);
  }
  if (typeof value === 'string') {
    return value
      .split(/[,;/]+/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

function formatDurationValue(raw) {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed || '';
  }
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    // Au-delà de 600, l'info correspond typiquement à des secondes ; en deçà, à des minutes.
    const mins = raw >= 600 ? Math.round(raw / 60) : Math.round(raw);
    return `${Math.max(1, mins)} min`;
  }
  return '';
}

function formatRatingValue(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    const formatted = Number.isInteger(raw) ? String(raw) : raw.toFixed(1);
    return `★ ${formatted}`;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    return trimmed.startsWith('★') ? trimmed : `★ ${trimmed}`;
  }
  return '';
}

/** Indique s'il faut précharger la tranche suivante à l'approche de la fin de liste. */
export function needsMore(index, loadedCount, nextCursor, prefetchBuffer = 16) {
  if (nextCursor === null || nextCursor === undefined || nextCursor === '') return false;
  if (!Number.isFinite(loadedCount) || loadedCount < 0) return false;
  const safeIndex = Number.isFinite(index) ? Math.max(0, Math.trunc(index)) : 0;
  const buffer = Number.isFinite(prefetchBuffer) ? Math.max(0, prefetchBuffer) : 16;
  return loadedCount - safeIndex <= buffer;
}

/** Calcule le nouvel indice sélectionné dans une grille à `columns` colonnes, borné à `[0, count - 1]`. */
export function moveGridIndex(current, action, count, columns = 1) {
  if (!Number.isFinite(count) || count <= 0) return -1;
  const total = Math.trunc(count);
  const cols = Math.max(1, Number.isFinite(columns) ? Math.trunc(columns) : 1);
  const idx = clamp(Number.isFinite(current) ? Math.trunc(current) : 0, 0, total - 1);
  const pageStep = cols * 3;

  switch (action) {
    case 'left':
      return clamp(idx - 1, 0, total - 1);
    case 'right':
      return clamp(idx + 1, 0, total - 1);
    case 'up':
      return clamp(idx - cols, 0, total - 1);
    case 'down':
      return clamp(idx + cols, 0, total - 1);
    case 'home':
      return 0;
    case 'end':
      return total - 1;
    case 'pageUp':
      return clamp(idx - pageStep, 0, total - 1);
    case 'pageDown':
      return clamp(idx + pageStep, 0, total - 1);
    default:
      return idx;
  }
}

/** Extrait les jetons de télémétrie et le résumé d'un `ThemeElement` de façon défensive. */
export function extractElementTelemetry(element, t = (k) => k) {
  if (!element || typeof element !== 'object') {
    return { chips: [], overview: '', year: null, unavailable: false, kind: '' };
  }

  const infos = element.infos && typeof element.infos === 'object' && !Array.isArray(element.infos) ? element.infos : {};
  const chips = [];
  const kind = typeof element.kind === 'string' ? element.kind.trim() : '';

  if (kind) {
    const kindLabel = VALID_KINDS.has(kind) ? t(`kind.${kind}`) : kind.toUpperCase();
    chips.push({ kind: 'type', text: kindLabel });
  }

  const unavailable = element.unavailable === true;
  if (unavailable) {
    chips.push({ kind: 'warn', text: t('media.unavailable') });
  }

  let year = null;
  if (typeof infos.year === 'number' && Number.isFinite(infos.year) && infos.year > 0) {
    year = String(Math.trunc(infos.year));
  } else if (typeof infos.year === 'string' && infos.year.trim()) {
    year = infos.year.trim();
  }
  if (year) {
    chips.push({ kind: 'year', text: year });
  }

  const duration = formatDurationValue(infos.duration);
  if (duration) {
    chips.push({ kind: 'duration', text: duration });
  }

  const hasSeason =
    (typeof infos.season === 'number' && Number.isFinite(infos.season) && infos.season >= 0) ||
    (typeof infos.season === 'string' && infos.season.trim() !== '');
  const hasEpisode =
    (typeof infos.episode === 'number' && Number.isFinite(infos.episode) && infos.episode >= 0) ||
    (typeof infos.episode === 'string' && infos.episode.trim() !== '');
  if (hasSeason || hasEpisode) {
    const sPart = hasSeason ? `S${formatTwoDigits(infos.season)}` : '';
    const ePart = hasEpisode ? `E${formatTwoDigits(infos.episode)}` : '';
    chips.push({ kind: 'episode', text: `${sPart}${ePart}` });
  }

  if (typeof infos.artist === 'string' && infos.artist.trim()) {
    chips.push({ kind: 'artist', text: infos.artist.trim() });
  }
  if (typeof infos.album === 'string' && infos.album.trim()) {
    chips.push({ kind: 'album', text: infos.album.trim() });
  }

  const seenLower = new Set();
  const genres = [...normalizeStringList(infos.genres), ...normalizeStringList(infos.genre)];
  for (const g of genres) {
    const low = g.toLowerCase();
    if (seenLower.has(low)) continue;
    seenLower.add(low);
    chips.push({ kind: 'genre', text: g });
    if (seenLower.size >= 4) break;
  }

  const rating = formatRatingValue(infos.rating);
  if (rating) {
    chips.push({ kind: 'rating', text: rating });
  }

  if (Array.isArray(element.tags)) {
    let addedTags = 0;
    for (const rawTag of element.tags) {
      if (typeof rawTag !== 'string') continue;
      const tag = rawTag.trim();
      if (!tag) continue;
      const low = tag.toLowerCase();
      if (seenLower.has(low)) continue;
      seenLower.add(low);
      chips.push({ kind: 'tag', text: tag });
      addedTags += 1;
      if (addedTags >= 5) break;
    }
  }

  let overview = '';
  for (const field of [infos.overview, infos.description, infos.summary]) {
    if (typeof field === 'string' && field.trim()) {
      overview = field.trim();
      break;
    }
  }

  return { chips, overview, year, unavailable, kind };
}

/** Crée le contrôleur du navigateur média CRT 90 (grille VHS, fil d'Ariane et télémétrie). */
export function createMediaView(options = {}) {
  const {
    rootEl = null,
    backBtn = null,
    crumbsEl = null,
    countEl = null,
    gridEl = null,
    emptyEl = null,
    moreEl = null,
    detailTagEl = null,
    detailVisualEl = null,
    detailTitleEl = null,
    detailChipsEl = null,
    detailOverviewEl = null,
    detailOpenBtn = null,
    detailEditBtn = null,
    detailHintEl = null,
    client = null,
    audio = null,
    t = (k) => k,
    onStatus = null,
    onReportError = null,
    onExitToHome = null,
    doc = rootEl?.ownerDocument ?? globalThis.document ?? null,
  } = options;

  const state = {
    channel: null,
    channelIndex: 0,
    trail: [],
    items: [],
    total: 0,
    next: null,
    selected: 0,
    run: 0,
    loading: false,
    loadingMore: false,
    open: false,
    destroyed: false,
    drillTimer: null,
  };

  function el(tag, className = '', text = '') {
    if (!doc) return null;
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function channelCode() {
    return String(state.channelIndex + 1).padStart(2, '0');
  }

  function currentGroupRef() {
    return state.trail.length > 0 ? state.trail[state.trail.length - 1].ref : null;
  }

  function getCardEl(index) {
    if (!gridEl) return null;
    if (typeof gridEl.querySelector === 'function') {
      return gridEl.querySelector(`[data-index="${index}"]`);
    }
    const slots = gridEl.children ?? [];
    for (const slot of slots) {
      const btn = slot?.firstElementChild ?? slot?.children?.[0];
      if (btn?.dataset?.index === String(index)) return btn;
    }
    return null;
  }

  /** Mesure dynamiquement le nombre de colonnes de la grille CSS affichée. */
  function measureColumns() {
    if (!gridEl) return 1;

    const slots = [...(gridEl.children ?? [])];
    if (slots.length >= 2) {
      const firstTop =
        typeof slots[0]?.getBoundingClientRect === 'function'
          ? slots[0].getBoundingClientRect().top
          : slots[0]?.offsetTop;
      if (typeof firstTop === 'number' && Number.isFinite(firstTop)) {
        let cols = 1;
        for (let i = 1; i < slots.length; i += 1) {
          const top =
            typeof slots[i]?.getBoundingClientRect === 'function'
              ? slots[i].getBoundingClientRect().top
              : slots[i]?.offsetTop;
          if (typeof top !== 'number' || Math.abs(top - firstTop) > 4) break;
          cols += 1;
        }
        if (cols >= 1) return cols;
      }
    }

    if (typeof globalThis.getComputedStyle === 'function') {
      try {
        const computed = globalThis.getComputedStyle(gridEl);
        const tpl = computed?.gridTemplateColumns;
        if (typeof tpl === 'string' && tpl.trim() && tpl !== 'none') {
          const count = tpl.trim().split(/\s+/).filter(Boolean).length;
          if (count >= 1) return count;
        }
      } catch {
        // Ignoré si l'élément est détaché ou non stylé.
      }
    }

    return 1;
  }

  function updateCounter() {
    if (!countEl) return;
    if (state.loading && state.items.length === 0) {
      countEl.textContent = t('media.loading');
      return;
    }
    const total = Math.max(state.total, state.items.length);
    if (total === 0) {
      countEl.textContent = t('media.itemsTotal', { count: 0 });
      return;
    }
    const currentStr = String(state.selected + 1).padStart(2, '0');
    const totalStr = String(total).padStart(2, '0');
    countEl.textContent = t('media.itemCounter', { current: currentStr, total: totalStr });
  }

  function drawCrumbs() {
    if (!crumbsEl || !doc) return;
    crumbsEl.replaceChildren();

    const chName = state.channel?.name ?? '—';
    const rootLabel = `${t('carousel.channelTag', { channel: channelCode() })} // ${chName}`;
    const segments = [rootLabel, ...state.trail.map((entry) => entry.name)];

    segments.forEach((label, depth) => {
      const li = el('li', 'crt-crumb');
      if (depth > 0) {
        const sep = el('span', 'crt-crumb-sep', '//');
        sep?.setAttribute('aria-hidden', 'true');
        if (sep) li.append(sep);
      }

      const isCurrent = depth === segments.length - 1;
      const btn = el('button', isCurrent ? 'crt-crumb-btn crt-crumb-btn--current' : 'crt-crumb-btn', label);
      btn.type = 'button';
      btn.dataset.depth = String(depth);
      if (isCurrent) {
        btn.setAttribute('aria-current', 'location');
        btn.disabled = true;
      }
      li.append(btn);
      crumbsEl.append(li);
    });
  }

  function createCoverFallback(name, isGroup, badgeText, extraClass = '') {
    const box = el(
      'span',
      `crt-card-fallback ${isGroup ? 'crt-card-fallback--folder' : ''} ${extraClass}`.trim(),
    );
    if (!box) return null;
    const topLabel = el('span', 'crt-fallback-label', isGroup ? t('media.folderBadge') : t('media.vhsTape'));
    const mono = el('span', 'crt-fallback-mono', buildMonogram(name));
    const stamp = el('span', 'crt-fallback-stamp', badgeText);
    box.append(topLabel, mono, stamp);
    return box;
  }

  /** Crée une jaquette VHS / dossier pour un regroupement ou un élément. */
  function buildCard(item, index) {
    const li = el('li', 'crt-grid-slot');
    li?.setAttribute('role', 'presentation');

    const isGroup = Boolean(item.group);
    const name = isGroup ? item.group.name : item.element.name;
    const card = el('button', 'crt-card');
    card.type = 'button';
    card.setAttribute('role', 'option');
    card.setAttribute('aria-selected', 'false');
    card.dataset.index = String(index);
    card.dataset.kind = isGroup ? 'group' : 'element';
    if (isGroup) card.classList.add('crt-card--group');
    if (item.element?.unavailable) card.classList.add('crt-card--unavailable');

    const telemetry = isGroup ? null : extractElementTelemetry(item.element, t);
    const badgeText = isGroup
      ? t('media.folderBadge')
      : telemetry.year || (telemetry.kind ? t(`kind.${telemetry.kind}`) : t('media.vhsTape'));

    // Bandeau supérieur façon tranche de cassette VHS.
    const spine = el('span', 'crt-card-spine');
    const spineLabel = isGroup ? t('media.folderBadge') : telemetry.kindLabel || t('media.vhsTape');
    const spineBadge = el('span', 'crt-card-badge', String(spineLabel).toUpperCase());
    const spineIdx = el('span', 'crt-card-num', `#${String(index + 1).padStart(2, '0')}`);
    spine.append(spineBadge, spineIdx);

    // Visuel : affiche Mire paresseuse ou pochette monogramme rétro.
    const cover = el('span', 'crt-card-cover');
    const imgUrl = !isGroup
      ? isSafeImageUrl(item.element?.images?.poster)
        ? item.element.images.poster
        : isSafeImageUrl(item.element?.images?.background)
          ? item.element.images.background
          : null
      : null;

    if (imgUrl) {
      const img = el('img', 'crt-card-img');
      img.src = imgUrl;
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.addEventListener('error', () => {
        const fallback = createCoverFallback(name, false, badgeText);
        if (fallback) cover.replaceChildren(fallback);
      });
      cover.append(img);
    } else {
      const fallback = createCoverFallback(name, isGroup, badgeText);
      if (fallback) cover.append(fallback);
    }

    const caption = el('span', 'crt-card-caption');
    const title = el('span', 'crt-card-title', name);
    const subText = isGroup
      ? t('media.groupCount', { count: item.group.count })
      : [
          telemetry.unavailable ? t('media.unavailable') : telemetry.year || '',
          telemetry.kind ? t(`kind.${telemetry.kind}`) : '',
        ]
          .filter(Boolean)
          .join(' · ');
    const sub = el('span', 'crt-card-sub', subText);
    caption.append(title, sub);

    card.append(spine, cover, caption);
    li.append(card);
    return li;
  }

  /** Met à jour le panneau de télémétrie à droite selon l'élément ou dossier sélectionné. */
  function renderDetail(item) {
    const chTag = channelCode();
    if (!item) {
      if (detailTagEl) detailTagEl.textContent = t('media.previewTag', { channel: chTag });
      if (detailVisualEl) detailVisualEl.replaceChildren();
      if (detailTitleEl) detailTitleEl.textContent = state.channel?.name ?? '—';
      if (detailChipsEl) detailChipsEl.replaceChildren();
      if (detailOverviewEl) detailOverviewEl.textContent = '';
      if (detailOpenBtn) {
        detailOpenBtn.disabled = true;
        setButtonLabel(detailOpenBtn, t('media.play'));
      }
      if (detailEditBtn) {
        detailEditBtn.hidden = true;
        detailEditBtn.disabled = true;
      }
      return;
    }

    const isGroup = Boolean(item.group);
    const name = isGroup ? item.group.name : item.element.name;

    if (detailTagEl) {
      detailTagEl.textContent = t(isGroup ? 'media.folderTag' : 'media.previewTag', { channel: chTag });
    }

    if (detailVisualEl && doc) {
      detailVisualEl.replaceChildren();
      const visualUrl = !isGroup
        ? isSafeImageUrl(item.element?.images?.background)
          ? item.element.images.background
          : isSafeImageUrl(item.element?.images?.poster)
            ? item.element.images.poster
            : null
        : null;

      if (visualUrl) {
        const img = el('img', 'crt-detail-img');
        img.src = visualUrl;
        img.alt = '';
        img.decoding = 'async';
        img.addEventListener('error', () => {
          const fallback = createCoverFallback(name, false, t('media.vhsTape'), 'crt-detail-fallback');
          if (fallback) detailVisualEl.replaceChildren(fallback);
        });
        detailVisualEl.append(img);
      } else {
        const stamp = isGroup
          ? t('media.groupCount', { count: item.group.count })
          : t('media.previewTag', { channel: chTag });
        const fallback = createCoverFallback(name, isGroup, stamp, 'crt-detail-fallback');
        if (fallback) detailVisualEl.append(fallback);
      }
    }

    if (isGroup) {
      if (detailTitleEl) detailTitleEl.textContent = name;
      if (detailChipsEl && doc) {
        detailChipsEl.replaceChildren();
        const folderChip = el('span', 'crt-chip crt-chip--type', t('media.folderBadge'));
        const countChip = el('span', 'crt-chip crt-chip--accent', t('media.groupCount', { count: item.group.count }));
        detailChipsEl.append(folderChip, countChip);
      }
      if (detailOverviewEl) {
        detailOverviewEl.textContent = t('media.openGroup');
      }
      if (detailOpenBtn) {
        detailOpenBtn.disabled = false;
        setButtonLabel(detailOpenBtn, t('media.openGroup'));
      }
      if (detailEditBtn) {
        detailEditBtn.hidden = true;
        detailEditBtn.disabled = true;
      }
      return;
    }

    const telemetry = extractElementTelemetry(item.element, t);
    if (detailTitleEl) {
      detailTitleEl.textContent =
        telemetry.year && !name.includes(telemetry.year) ? `${name} // ${telemetry.year}` : name;
    }

    if (detailChipsEl && doc) {
      detailChipsEl.replaceChildren();
      for (const chip of telemetry.chips) {
        const chipEl = el('span', `crt-chip crt-chip--${chip.kind}`, chip.text);
        detailChipsEl.append(chipEl);
      }
    }

    if (detailOverviewEl) {
      detailOverviewEl.textContent = telemetry.overview || t('media.noOverview');
    }

    if (detailOpenBtn) {
      detailOpenBtn.disabled = Boolean(telemetry.unavailable);
      const openKey =
        item.element.kind === 'file' || item.element.kind === 'stream' ? 'media.openVideo' : 'media.play';
      setButtonLabel(detailOpenBtn, t(openKey));
    }

    if (detailEditBtn) {
      detailEditBtn.hidden = false;
      detailEditBtn.disabled = false;
      setButtonLabel(detailEditBtn, t('media.edit'));
    }
  }

  /** Met à jour le libellé d'un bouton tout en conservant son éventuel pictogramme span. */
  function setButtonLabel(btn, text) {
    if (!btn) return;
    const textSpan = btn.querySelector?.('[data-btn-text]');
    if (textSpan) textSpan.textContent = text;
    else btn.textContent = text;
  }

  /** Ajoute une tranche de `pages.level` sans recréer les cartes déjà rendues. */
  function take(level) {
    const added =
      level?.kind === 'groups'
        ? (level.groups ?? []).map((group) => ({ group }))
        : (level?.elements ?? []).map((element) => ({ element }));

    const first = state.items.length;
    state.items.push(...added);
    state.total = typeof level?.total === 'number' && Number.isFinite(level.total) ? level.total : state.items.length;
    state.next = level?.next ?? null;

    if (gridEl && doc && added.length > 0) {
      const nodes = [];
      for (let i = 0; i < added.length; i += 1) {
        const node = buildCard(added[i], first + i);
        if (node) nodes.push(node);
      }
      if (nodes.length > 0) gridEl.append(...nodes);
    }

    if (gridEl?.dataset) {
      gridEl.dataset.total = String(state.total);
      gridEl.dataset.loaded = String(state.items.length);
    }
    if (emptyEl) emptyEl.hidden = state.items.length > 0;
    if (moreEl) moreEl.hidden = !state.loadingMore;
    updateCounter();
  }

  /** Sélectionne la carte d'indice `index`, met à jour la télémétrie et précharge si besoin. */
  function selectCard(index, { scroll = true, silent = false } = {}) {
    if (state.destroyed) return;
    if (state.items.length === 0) {
      state.selected = 0;
      updateCounter();
      renderDetail(null);
      return;
    }

    const nextIdx = clamp(Math.trunc(index), 0, state.items.length - 1);
    const changed = nextIdx !== state.selected;

    const prevEl = getCardEl(state.selected);
    if (prevEl && prevEl !== getCardEl(nextIdx)) {
      prevEl.classList?.remove('crt-card--selected');
      prevEl.setAttribute?.('aria-selected', 'false');
    }

    state.selected = nextIdx;
    const nextEl = getCardEl(nextIdx);
    if (nextEl) {
      nextEl.classList?.add('crt-card--selected');
      nextEl.setAttribute?.('aria-selected', 'true');
      if (scroll && typeof nextEl.scrollIntoView === 'function') {
        nextEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    }

    updateCounter();
    renderDetail(state.items[nextIdx]);

    if (!silent && changed) {
      audio?.playChannelTick?.();
    }

    if (needsMore(nextIdx, state.items.length, state.next)) {
      void loadMore();
    }
  }

  /** Charge la première tranche du niveau courant avec garde anti-course `state.run`. */
  async function loadLevel() {
    if (state.destroyed || !state.channel || !client?.pages?.level) return null;
    const run = ++state.run;
    const channelId = state.channel.id;
    const groupRef = currentGroupRef();

    state.items = [];
    state.next = null;
    state.total = 0;
    state.selected = 0;
    state.loading = true;
    state.loadingMore = false;

    gridEl?.replaceChildren?.();
    gridEl?.setAttribute?.('aria-busy', 'true');
    if (gridEl) gridEl.scrollTop = 0;
    if (gridEl?.dataset) {
      gridEl.dataset.total = '0';
      gridEl.dataset.loaded = '0';
    }
    if (emptyEl) emptyEl.hidden = true;
    if (moreEl) moreEl.hidden = true;
    drawCrumbs();
    updateCounter();
    renderDetail(null);

    try {
      const level = await client.pages.level(channelId, groupRef);
      if (run !== state.run || state.destroyed || !state.open) return null;
      state.loading = false;
      gridEl?.setAttribute?.('aria-busy', 'false');

      if (!level) {
        if (emptyEl) emptyEl.hidden = false;
        updateCounter();
        renderDetail(null);
        return null;
      }

      take(level);
      if (state.items.length > 0) {
        selectCard(0, { scroll: false, silent: true });
      } else {
        if (emptyEl) emptyEl.hidden = false;
        renderDetail(null);
      }
      return level;
    } catch (err) {
      if (run !== state.run || state.destroyed || !state.open) return null;
      state.loading = false;
      gridEl?.setAttribute?.('aria-busy', 'false');
      if (emptyEl) emptyEl.hidden = false;
      updateCounter();
      onReportError?.(err);
      return null;
    }
  }

  /** Charge la tranche suivante (`state.next`) sans doublonner les requêtes en vol. */
  async function loadMore() {
    if (state.destroyed || !state.open || !state.channel) return false;
    if (state.loading || state.loadingMore || state.next === null || state.next === undefined) return false;
    if (!client?.pages?.level) return false;

    const run = state.run;
    const channelId = state.channel.id;
    const groupRef = currentGroupRef();
    const cursor = state.next;

    state.loadingMore = true;
    if (moreEl) moreEl.hidden = false;

    try {
      const level = await client.pages.level(channelId, groupRef, cursor);
      if (run !== state.run || state.destroyed || !state.open) return false;
      state.loadingMore = false;
      if (moreEl) moreEl.hidden = true;
      if (!level) {
        state.next = null;
        return false;
      }
      take(level);
      return true;
    } catch {
      if (run !== state.run || state.destroyed || !state.open) return false;
      state.loadingMore = false;
      if (moreEl) moreEl.hidden = true;
      state.next = null;
      return false;
    }
  }

  /** Charge les tranches successives jusqu'à disposer de l'indice `index` au retour. */
  async function fillTo(index) {
    const run = state.run;
    while (!state.destroyed && state.open && run === state.run && state.items.length <= index && state.next !== null) {
      const ok = await loadMore();
      if (!ok) break;
    }
  }

  function triggerDrillPulse() {
    if (!gridEl?.classList) return;
    if (state.drillTimer) {
      clearTimeout(state.drillTimer);
      state.drillTimer = null;
    }
    gridEl.classList.remove('crt-media-grid--drill');
    // Force une relance propre de l'animation CSS entre deux dossiers successifs.
    void gridEl.offsetWidth;
    gridEl.classList.add('crt-media-grid--drill');
    state.drillTimer = setTimeout(() => {
      gridEl.classList?.remove('crt-media-grid--drill');
      state.drillTimer = null;
    }, 260);
  }

  /** Ouvre une chaîne à sa racine (peut démarrer en parallèle du zoom 3D). */
  function openChannel(channel, channelIndex = 0) {
    if (state.destroyed || !channel) return Promise.resolve(null);
    state.channel = channel;
    state.channelIndex = Number.isFinite(channelIndex) ? channelIndex : 0;
    state.trail = [];
    state.open = true;
    state.selected = 0;
    return loadLevel();
  }

  /** Entre dans un sous-regroupement avec impulsion micro-zoom et mise au point sur la carte 0. */
  async function enterGroup(group) {
    if (state.destroyed || !state.open || !group) return;
    audio?.playSelect?.();
    state.trail.push({ ref: group.ref, name: group.name, back: state.selected });
    triggerDrillPulse();
    const expectedRun = state.run + 1;
    await loadLevel();
    if (state.run === expectedRun && !state.destroyed && state.open && state.items.length > 0) {
      selectCard(0, { scroll: true, silent: true });
      getCardEl(0)?.focus?.({ preventScroll: true });
    }
  }

  /** Remonte d'un niveau en restaurant exactement la sélection précédente, ou quitte vers l'accueil. */
  async function upLevel() {
    if (state.destroyed || !state.open) return;
    if (state.trail.length === 0) {
      onExitToHome?.();
      return;
    }
    const { back } = state.trail.pop();
    audio?.playBack?.();
    const expectedRun = state.run + 1;
    await loadLevel();
    await fillTo(back);
    if (state.run === expectedRun && !state.destroyed && state.open && state.items.length > 0) {
      const target = Math.min(back, state.items.length - 1);
      selectCard(target, { scroll: true, silent: true });
      getCardEl(target)?.focus?.({ preventScroll: true });
    }
  }

  /** Revient directement à une profondeur du fil d'Ariane cliquée par l'utilisateur. */
  async function jumpToCrumb(depth) {
    if (state.destroyed || !state.open) return;
    const safeDepth = Math.trunc(depth);
    if (!Number.isFinite(safeDepth) || safeDepth < 0 || safeDepth >= state.trail.length) return;

    const targetBack = state.trail[safeDepth]?.back ?? 0;
    state.trail = state.trail.slice(0, safeDepth);
    audio?.playBack?.();
    const expectedRun = state.run + 1;
    await loadLevel();
    await fillTo(targetBack);
    if (state.run === expectedRun && !state.destroyed && state.open && state.items.length > 0) {
      const target = Math.min(targetBack, state.items.length - 1);
      selectCard(target, { scroll: true, silent: true });
      getCardEl(target)?.focus?.({ preventScroll: true });
    }
  }

  /** Ouvre le dossier ou lance l'élément sélectionné via `client.elements.open`. */
  async function activateSelected() {
    if (state.destroyed || !state.open) return;
    const item = state.items[state.selected];
    if (!item) return;

    if (item.group) {
      await enterGroup(item.group);
      return;
    }

    const element = item.element;
    if (element.unavailable) {
      audio?.playBack?.();
      onStatus?.(t('status.notFound'));
      return;
    }

    if (!client?.elements?.open) return;
    audio?.playSelect?.();
    onStatus?.(t('status.opening'));
    try {
      const ok = await client.elements.open(element.id);
      if (ok === false) onStatus?.(t('status.notFound'));
      else onStatus?.('');
    } catch (err) {
      if (err?.code === 'inactive') {
        onStatus?.('');
        return;
      }
      onReportError?.(err);
    }
  }

  /** Ouvre la fiche d'édition Mire sur l'élément actif via `client.elements.edit`. */
  async function editSelected() {
    if (state.destroyed || !state.open) return;
    const item = state.items[state.selected];
    if (!item?.element || !client?.elements?.edit) return;

    audio?.playSelect?.();
    try {
      const ok = await client.elements.edit(item.element.id);
      if (ok === false) onStatus?.(t('status.notFound'));
    } catch (err) {
      if (err?.code === 'inactive') {
        onStatus?.('');
        return;
      }
      onReportError?.(err);
    }
  }

  /** Traite une action unifiée clavier/manette sur la vue média. */
  function handleAction(action) {
    if (state.destroyed || !state.open) return false;

    if (action === 'back') {
      void upLevel();
      return true;
    }
    if (action === 'activate') {
      if (state.items.length === 0) return false;
      void activateSelected();
      return true;
    }
    if (action === 'edit') {
      if (!state.items[state.selected]?.element) return false;
      void editSelected();
      return true;
    }

    if (
      action === 'left' ||
      action === 'right' ||
      action === 'up' ||
      action === 'down' ||
      action === 'home' ||
      action === 'end' ||
      action === 'pageUp' ||
      action === 'pageDown'
    ) {
      if (state.items.length === 0) return false;
      const cols = measureColumns();
      const next = moveGridIndex(state.selected, action, state.items.length, cols);
      if (next >= 0) {
        selectCard(next, { scroll: true, silent: false });
        getCardEl(next)?.focus?.({ preventScroll: true });
      }
      return true;
    }

    return false;
  }

  /** Recharge le niveau affiché lors d'un événement `pages.changed` ou `lists.changed`. */
  async function refreshCurrentLevel(updatedChannel = null, updatedIndex = null) {
    if (state.destroyed || !state.open || !state.channel) return;
    if (updatedChannel) state.channel = updatedChannel;
    if (typeof updatedIndex === 'number' && Number.isFinite(updatedIndex)) {
      state.channelIndex = updatedIndex;
    }

    const prevSelected = state.selected;
    const expectedRun = state.run + 1;
    const level = await loadLevel();
    if (state.run !== expectedRun || state.destroyed || !state.open) return;

    if (!level && state.trail.length > 0) {
      state.trail.pop();
      await loadLevel();
      return;
    }

    if (prevSelected > 0 && state.items.length > 0) {
      await fillTo(prevSelected);
      if (state.run === expectedRun && !state.destroyed && state.open) {
        selectCard(Math.min(prevSelected, state.items.length - 1), { scroll: false, silent: true });
      }
    }
  }

  /** Met à jour les textes localisés sans recharger la liste depuis Mire. */
  function refreshTexts() {
    if (state.destroyed || !state.open) return;
    drawCrumbs();
    updateCounter();
    if (detailHintEl) detailHintEl.textContent = t('media.hint');
    if (moreEl) moreEl.textContent = t('media.loadingMore');
    if (emptyEl) emptyEl.textContent = t('media.empty');

    state.items.forEach((item, idx) => {
      const card = getCardEl(idx);
      if (!card) return;
      const sub = card.querySelector?.('.crt-card-sub');
      if (sub) {
        if (item.group) {
          sub.textContent = t('media.groupCount', { count: item.group.count });
        } else {
          const tel = extractElementTelemetry(item.element, t);
          sub.textContent = [
            tel.unavailable ? t('media.unavailable') : tel.year || '',
            tel.kind ? t(`kind.${tel.kind}`) : '',
          ]
            .filter(Boolean)
            .join(' · ');
        }
      }
      const badge = card.querySelector?.('.crt-fallback-label');
      if (badge) badge.textContent = item.group ? t('media.folderBadge') : t('media.vhsTape');
    });

    renderDetail(state.items[state.selected] ?? null);
  }

  function focusCurrent() {
    if (!state.open || state.destroyed) return;
    const card = getCardEl(state.selected);
    if (card?.focus) card.focus({ preventScroll: true });
    else backBtn?.focus?.({ preventScroll: true });
  }

  function isOpen() {
    return state.open && !state.destroyed;
  }

  function close() {
    state.open = false;
    state.run += 1;
    state.loading = false;
    state.loadingMore = false;
    if (state.drillTimer) {
      clearTimeout(state.drillTimer);
      state.drillTimer = null;
    }
    if (moreEl) moreEl.hidden = true;
  }

  function onBackClick() {
    audio?.unlock?.();
    void upLevel();
  }

  function onCrumbsClick(event) {
    const btn = event?.target?.closest?.('.crt-crumb-btn');
    if (!btn) return;
    const depth = Number(btn.dataset?.depth);
    if (!Number.isFinite(depth)) return;
    audio?.unlock?.();
    void jumpToCrumb(depth);
  }

  function onGridClick(event) {
    if (event?.detail === 0) return;
    const card = event?.target?.closest?.('.crt-card') ?? (event?.target?.dataset?.index !== undefined ? event.target : null);
    if (!card) return;
    const index = Number(card.dataset?.index);
    if (!Number.isFinite(index)) return;
    audio?.unlock?.();
    if (index === state.selected) {
      void activateSelected();
    } else {
      selectCard(index, { scroll: false, silent: false });
      card.focus?.({ preventScroll: true });
    }
  }

  function onGridDblClick(event) {
    const card = event?.target?.closest?.('.crt-card');
    if (!card) return;
    const index = Number(card.dataset?.index);
    if (!Number.isFinite(index)) return;
    audio?.unlock?.();
    selectCard(index, { scroll: false, silent: true });
    void activateSelected();
  }

  function onGridScroll() {
    if (!gridEl || state.loading || state.loadingMore || state.next === null) return;
    const remaining = gridEl.scrollHeight - (gridEl.scrollTop + gridEl.clientHeight);
    if (remaining <= 240) {
      void loadMore();
    }
  }

  function onOpenBtnClick() {
    audio?.unlock?.();
    void activateSelected();
  }

  function onEditBtnClick() {
    audio?.unlock?.();
    void editSelected();
  }

  backBtn?.addEventListener?.('click', onBackClick);
  crumbsEl?.addEventListener?.('click', onCrumbsClick);
  gridEl?.addEventListener?.('click', onGridClick);
  gridEl?.addEventListener?.('dblclick', onGridDblClick);
  gridEl?.addEventListener?.('scroll', onGridScroll, { passive: true });
  detailOpenBtn?.addEventListener?.('click', onOpenBtnClick);
  detailEditBtn?.addEventListener?.('click', onEditBtnClick);

  function destroy() {
    if (state.destroyed) return;
    close();
    state.destroyed = true;
    backBtn?.removeEventListener?.('click', onBackClick);
    crumbsEl?.removeEventListener?.('click', onCrumbsClick);
    gridEl?.removeEventListener?.('click', onGridClick);
    gridEl?.removeEventListener?.('dblclick', onGridDblClick);
    gridEl?.removeEventListener?.('scroll', onGridScroll);
    detailOpenBtn?.removeEventListener?.('click', onOpenBtnClick);
    detailEditBtn?.removeEventListener?.('click', onEditBtnClick);
    state.items = [];
    state.trail = [];
  }

  return {
    openChannel,
    loadLevel,
    loadMore,
    fillTo,
    enterGroup,
    upLevel,
    jumpToCrumb,
    selectCard,
    activateSelected,
    editSelected,
    handleAction,
    refreshCurrentLevel,
    refreshTexts,
    focusCurrent,
    isOpen,
    close,
    destroy,
    getState: () => ({
      channel: state.channel,
      channelIndex: state.channelIndex,
      trail: state.trail.map((item) => ({ ...item })),
      items: [...state.items],
      total: state.total,
      next: state.next,
      selected: state.selected,
      loading: state.loading,
      loadingMore: state.loadingMore,
      open: state.open,
    }),
  };
}
