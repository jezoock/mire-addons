/**
 * Recherche calligraphique instantanée (#search-overlay) de Sumi Pastel :
 * modale en papier washi givré, requête débouncée à 180 ms avec garde de course
 * monotone (`run`), résultats groupés, aperçu monogramme/poster sûr, et
 * navigation complète au clavier, à la manette et à la souris.
 */
import { CATEGORY_ASSETS, SVG_ORNAMENTS } from './assets.mjs';
import { describeThemeError, isSafeImageUrl } from './bridge.mjs';
import { THEME_LIMITS } from './mire-theme-api.mjs';
import { formatCount } from './texts.mjs';

const DEFAULT_DEBOUNCE_MS = 180;
const DEFAULT_SEARCH_LIMIT = 40;
const VALID_KINDS = new Set(['file', 'site', 'game', 'program', 'stream']);

function buildMonogram(name) {
  if (typeof name !== 'string' || !name.trim()) return '✦';
  const clean = name.replace(/\s*[(\[]\d{4}[)\]]\s*$/g, '').trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    const a = Array.from(words[0])[0] ?? '';
    const b = Array.from(words[1])[0] ?? '';
    return `${a}${b}`.toUpperCase() || '✦';
  }
  const chars = Array.from(words[0] || clean);
  return chars.slice(0, 2).join('').toUpperCase() || '✦';
}

function extractYear(infos) {
  if (!infos || typeof infos !== 'object') return null;
  if (typeof infos.year === 'number' && Number.isFinite(infos.year) && infos.year > 0) {
    return String(Math.trunc(infos.year));
  }
  if (typeof infos.year === 'string' && infos.year.trim()) {
    return infos.year.trim();
  }
  return null;
}

/**
 * Nettoie et borne une requête de recherche à `maxLen` caractères (200 par défaut,
 * selon `THEME_LIMITS.query`), sans couper une paire de substitution UTF-16.
 */
export function clampSearchQuery(raw, maxLen = THEME_LIMITS.query) {
  if (typeof raw !== 'string') return '';
  const limit = Number.isFinite(maxLen) && maxLen > 0 ? Math.trunc(maxLen) : 0;
  if (limit <= 0) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.length <= limit) return trimmed;
  let cut = limit;
  const lastCode = trimmed.charCodeAt(cut - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff && cut > 1) {
    cut -= 1;
  }
  return trimmed.slice(0, cut).trim();
}

/**
 * Aplatit un `ThemeSearchResult` (`{ query, total, groups }`) en `{ total, groups, items }`
 * en validant chaque URL d’image par `isSafeImageUrl`.
 */
export function flattenSearchGroups(result) {
  if (!result || typeof result !== 'object') {
    return { total: 0, groups: [], items: [] };
  }

  const rawGroups = Array.isArray(result.groups) ? result.groups : [];
  const groups = [];
  const items = [];

  for (const grp of rawGroups) {
    if (!grp || typeof grp !== 'object') continue;
    const page = typeof grp.page === 'string' && grp.page.trim() ? grp.page.trim() : null;
    const groupName = typeof grp.name === 'string' && grp.name.trim()
      ? grp.name.trim()
      : (page || '');
    const rawElements = Array.isArray(grp.elements) ? grp.elements : [];
    const groupItems = [];

    for (const el of rawElements) {
      if (!el || typeof el !== 'object' || el.id === undefined || el.id === null) continue;
      const id = String(el.id).trim();
      if (!id) continue;
      const name = typeof el.name === 'string' && el.name.trim() ? el.name.trim() : id;
      const images = el.images && typeof el.images === 'object' ? el.images : {};
      const image = isSafeImageUrl(images.poster)
        ? images.poster.trim()
        : (isSafeImageUrl(images.background) ? images.background.trim() : null);
      const kind = typeof el.kind === 'string' ? el.kind.trim() : '';
      const kindLabelKey = VALID_KINDS.has(kind) ? `kind.${kind}` : null;
      const year = extractYear(el.infos);
      const monogram = buildMonogram(name);

      const flatItem = {
        id,
        name,
        element: el,
        groupName,
        page,
        image,
        kindLabelKey,
        year,
        monogram,
      };
      groupItems.push(flatItem);
      items.push(flatItem);
    }

    if (groupItems.length > 0) {
      const grpTotal = Number.isFinite(grp.total)
        ? Math.max(groupItems.length, Math.trunc(grp.total))
        : groupItems.length;
      groups.push({
        page,
        name: groupName,
        total: grpTotal,
        items: groupItems,
      });
    }
  }

  const total = Number.isFinite(result.total)
    ? Math.max(items.length, Math.trunc(result.total))
    : items.length;

  return { total, groups, items };
}

function buildSearchDom(root, doc) {
  const el = (tag, className, attrs = {}) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null) continue;
      if (k === 'text') node.textContent = v;
      else if (k === 'hidden') node.hidden = Boolean(v);
      else node.setAttribute(k, String(v));
    }
    return node;
  };

  const modal = el('div', 'sumi-search-modal sumi-glass');

  for (const pos of ['is-tl', 'is-tr', 'is-bl', 'is-br']) {
    modal.append(el('img', `sumi-corner-ornament ${pos}`, {
      src: SVG_ORNAMENTS.cornerBracket,
      alt: '',
      'aria-hidden': 'true',
      width: 24,
      height: 24,
    }));
  }

  const header = el('header', 'sumi-modal-head');
  const titleCluster = el('div', 'sumi-modal-title-cluster');
  const hanko = el('span', 'sumi-hanko-dot', { 'aria-hidden': 'true' });
  const titleEl = el('h2', 'sumi-modal-title', { id: 'search-title', text: 'Search' });
  const countEl = el('span', 'sumi-modal-count', { id: 'search-count', text: '' });
  titleCluster.append(hanko, titleEl, countEl);

  const headActions = el('div', 'sumi-modal-actions');
  const coreBtn = el('button', 'sumi-btn sumi-pill sumi-search-core-btn', {
    id: 'search-core-btn',
    type: 'button',
    text: 'Open Mire search',
  });
  const closeBtn = el('button', 'sumi-btn sumi-pill sumi-modal-close', {
    id: 'search-close-btn',
    type: 'button',
    text: 'Close',
  });
  headActions.append(coreBtn, closeBtn);
  header.append(titleCluster, headActions);

  const inputWrap = el('div', 'sumi-search-input-wrap');
  const inputEl = el('input', 'sumi-search-input', {
    id: 'search-input',
    type: 'search',
    autocomplete: 'off',
    spellcheck: 'false',
    'data-i18n-placeholder': 'search.placeholder',
    placeholder: 'Search titles, artists, genres…',
  });
  const hintEl = el('p', 'sumi-search-hint', {
    id: 'search-hint',
    text: 'Type a keyword to filter your library.',
  });
  inputWrap.append(inputEl, hintEl);

  const rule = el('img', 'sumi-ink-divider sumi-modal-divider', {
    src: SVG_ORNAMENTS.inkDivider,
    alt: '',
    'aria-hidden': 'true',
  });

  const resultsBody = el('div', 'sumi-search-results', {
    id: 'search-results',
    role: 'listbox',
  });
  const statusEl = el('p', 'sumi-empty sumi-search-status', {
    id: 'search-status',
    text: 'Start typing to search your library.',
  });
  const groupsWrap = el('div', 'sumi-search-groups', { id: 'search-groups' });
  resultsBody.append(statusEl, groupsWrap);

  modal.append(header, inputWrap, rule, resultsBody);
  root.replaceChildren?.(modal);

  return {
    modal,
    titleEl,
    countEl,
    coreBtn,
    closeBtn,
    inputEl,
    hintEl,
    resultsBody,
    statusEl,
    groupsWrap,
  };
}

/**
 * Crée et pilote la superposition de recherche calligraphique dans `#search-overlay`.
 */
export function createSearchOverlay({
  root = null,
  doc = root?.ownerDocument ?? (typeof document !== 'undefined' ? document : null),
  t: initialT = (key) => key,
  audio = null,
  inkCanvas = null,
  onSearch = null,
  onOpenElement = null,
  onEditElement = null,
  onOpenCoreSearch = null,
  onOpen = null,
  onClose = null,
  onReportError = null,
  debounceMs = DEFAULT_DEBOUNCE_MS,
  limit = DEFAULT_SEARCH_LIMIT,
  setTimeoutFn = (...args) => globalThis.setTimeout(...args),
  clearTimeoutFn = (id) => globalThis.clearTimeout(id),
} = {}) {
  const overlayRoot = root ?? doc?.getElementById?.('search-overlay') ?? null;
  if (!overlayRoot || !doc) {
    return {
      open: () => {},
      close: () => {},
      toggle: () => {},
      isOpen: () => false,
      setTranslator: () => {},
      setVisible: () => {},
      handleKey: () => false,
      handlePad: () => false,
      getState: () => ({
        open: false,
        visible: true,
        loading: false,
        query: '',
        total: 0,
        itemCount: 0,
        selectedIndex: 0,
      }),
      destroy: () => {},
    };
  }

  const dom = buildSearchDom(overlayRoot, doc);
  let translate = typeof initialT === 'function' ? initialT : (key) => key;
  let open = !overlayRoot.hidden;
  let visible = true;
  let destroyed = false;

  let query = '';
  let loading = false;
  let hasSearched = false;
  let flattened = { total: 0, groups: [], items: [] };
  let cardEls = [];
  let selectedIndex = 0;
  let debounceTimer = null;
  let searchRun = 0;

  function reportErrorSafely(err) {
    if (!err) return;
    const msg = describeThemeError(err, translate);
    if (msg === null) return;
    onReportError?.(err);
  }

  function clearDebounce() {
    if (debounceTimer !== null) {
      clearTimeoutFn(debounceTimer);
      debounceTimer = null;
    }
  }

  function formatItemMeta(item) {
    const parts = [];
    if (item.element?.unavailable) {
      parts.push(translate('media.unavailable'));
    }
    const artist = typeof item.element?.infos?.artist === 'string' && item.element.infos.artist.trim()
      ? item.element.infos.artist.trim()
      : null;
    if (artist) parts.push(artist);
    if (item.kindLabelKey) {
      const lbl = translate(item.kindLabelKey);
      if (lbl && lbl !== item.kindLabelKey) parts.push(lbl);
    }
    if (item.year) parts.push(item.year);
    return parts.join(' · ');
  }

  function updateSelectionDom({ scroll = false } = {}) {
    cardEls.forEach((card, idx) => {
      const isSelected = idx === selectedIndex;
      card.classList?.toggle('is-focused', isSelected);
      card.classList?.toggle('sumi-card-focus', isSelected);
      card.setAttribute('aria-selected', String(isSelected));
      if (isSelected && scroll) {
        card.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      }
    });
  }

  function renderStatusAndCounter() {
    if (dom.hintEl) {
      dom.hintEl.hidden = Boolean(query);
    }

    if (dom.countEl) {
      if (loading) {
        dom.countEl.textContent = translate('media.loading');
      } else if (hasSearched && query) {
        dom.countEl.textContent = formatCount(translate, 'search.resultsCountOne', 'search.resultsCount', flattened.total);
      } else {
        dom.countEl.textContent = '';
      }
    }

    if (!dom.statusEl) return;
    if (loading) {
      dom.statusEl.textContent = translate('media.loading');
      dom.statusEl.hidden = false;
      return;
    }
    if (!query) {
      dom.statusEl.textContent = translate('search.emptyPrompt');
      dom.statusEl.hidden = false;
      return;
    }
    if (hasSearched && flattened.items.length === 0) {
      dom.statusEl.textContent = translate('search.noResults');
      dom.statusEl.hidden = false;
      return;
    }
    dom.statusEl.hidden = true;
  }

  function renderResults() {
    cardEls = [];
    dom.groupsWrap?.replaceChildren?.();
    renderStatusAndCounter();

    if (loading || !query || flattened.items.length === 0) {
      return;
    }

    selectedIndex = Math.max(0, Math.min(selectedIndex, flattened.items.length - 1));
    let flatCursor = 0;

    for (const grp of flattened.groups) {
      const section = doc.createElement('section');
      section.className = 'sumi-search-group';

      const head = doc.createElement('div');
      head.className = 'sumi-search-group-head';
      const pill = doc.createElement('span');
      pill.className = 'sumi-search-group-pill';
      pill.textContent = grp.name || translate('home.collections');
      const grpCount = doc.createElement('span');
      grpCount.className = 'sumi-search-group-count';
      grpCount.textContent = String(grp.total);
      head.append(pill, grpCount);

      const list = doc.createElement('div');
      list.className = 'sumi-search-group-grid';

      for (const item of grp.items) {
        const idx = flatCursor++;
        const card = doc.createElement('button');
        card.type = 'button';
        card.className = 'sumi-search-card sumi-glass';
        card.setAttribute('data-search-index', String(idx));
        card.setAttribute('data-element-id', item.id);
        card.setAttribute('role', 'option');
        card.setAttribute('aria-selected', String(idx === selectedIndex));
        if (item.element?.unavailable) {
          card.setAttribute('data-unavailable', 'true');
        }

        const thumb = doc.createElement('div');
        thumb.className = 'sumi-search-thumb';

        const fallback = doc.createElement('div');
        fallback.className = 'sumi-search-fallback';
        const mono = doc.createElement('span');
        mono.className = 'sumi-search-monogram';
        mono.textContent = item.monogram;
        const crest = doc.createElement('img');
        crest.className = 'sumi-search-crest sumi-crest-icon';
        crest.src = CATEGORY_ASSETS.default.crest;
        crest.alt = '';
        crest.width = 20;
        crest.height = 20;
        fallback.append(mono, crest);

        if (item.image) {
          fallback.hidden = true;
          const poster = doc.createElement('img');
          poster.className = 'sumi-search-poster';
          poster.src = item.image;
          poster.alt = item.name;
          poster.loading = 'lazy';
          poster.decoding = 'async';
          poster.addEventListener('error', () => {
            poster.hidden = true;
            fallback.hidden = false;
          });
          thumb.append(poster, fallback);
        } else {
          thumb.append(fallback);
        }

        const body = doc.createElement('div');
        body.className = 'sumi-search-card-body';
        const titleEl = doc.createElement('span');
        titleEl.className = 'sumi-search-card-title';
        titleEl.textContent = item.name;
        const metaEl = doc.createElement('span');
        metaEl.className = 'sumi-search-card-meta';
        metaEl.textContent = formatItemMeta(item);
        body.append(titleEl, metaEl);

        card.append(thumb, body);

        card.addEventListener('pointerenter', (event) => {
          if (destroyed || !open || event?.pointerType === 'touch') return;
          if (selectedIndex !== idx) {
            selectedIndex = idx;
            updateSelectionDom({ scroll: false });
          }
        });

        card.addEventListener('focus', () => {
          if (destroyed || !open) return;
          if (selectedIndex !== idx) {
            selectedIndex = idx;
            updateSelectionDom({ scroll: false });
          }
        });

        card.addEventListener('click', () => {
          if (destroyed || !open) return;
          selectedIndex = idx;
          updateSelectionDom({ scroll: false });
          void activateIndex(idx);
        });

        cardEls.push(card);
        list.append(card);
      }

      section.append(head, list);
      dom.groupsWrap?.append(section);
    }

    updateSelectionDom({ scroll: false });
  }

  function applyTexts() {
    if (dom.titleEl) dom.titleEl.textContent = translate('search.title');
    if (dom.coreBtn) {
      const coreLabel = translate('search.openCoreSearch');
      dom.coreBtn.textContent = coreLabel;
      dom.coreBtn.setAttribute('aria-label', coreLabel);
    }
    if (dom.closeBtn) {
      const closeLabel = translate('search.close');
      dom.closeBtn.textContent = closeLabel;
      dom.closeBtn.setAttribute('aria-label', closeLabel);
      dom.closeBtn.setAttribute('title', closeLabel);
    }
    if (dom.inputEl) {
      const ph = translate('search.placeholder');
      dom.inputEl.setAttribute('placeholder', ph);
      dom.inputEl.setAttribute('aria-label', ph);
    }
    if (dom.hintEl) dom.hintEl.textContent = translate('search.hint');
    overlayRoot.setAttribute('aria-label', translate('search.title'));
    renderResults();
  }

  async function runQuery(clampedQuery, runId) {
    if (destroyed || !open || runId !== searchRun) return;
    if (typeof onSearch !== 'function') {
      loading = false;
      hasSearched = true;
      flattened = { total: 0, groups: [], items: [] };
      renderResults();
      return;
    }

    loading = true;
    renderResults();

    try {
      const result = await onSearch(clampedQuery, { limit });
      if (destroyed || !open || runId !== searchRun) return;
      loading = false;
      hasSearched = true;
      flattened = flattenSearchGroups(result);
      selectedIndex = 0;
      renderResults();
    } catch (err) {
      if (destroyed || !open || runId !== searchRun) return;
      loading = false;
      hasSearched = true;
      flattened = { total: 0, groups: [], items: [] };
      renderResults();
      reportErrorSafely(err);
    }
  }

  function scheduleQuery(rawValue) {
    clearDebounce();
    searchRun += 1;
    const clamped = clampSearchQuery(rawValue);
    query = clamped;

    if (!clamped) {
      loading = false;
      hasSearched = false;
      flattened = { total: 0, groups: [], items: [] };
      selectedIndex = 0;
      renderResults();
      return;
    }

    const runId = searchRun;
    loading = true;
    renderResults();

    debounceTimer = setTimeoutFn(() => {
      debounceTimer = null;
      void runQuery(clamped, runId);
    }, Math.max(0, debounceMs));
  }

  function triggerRipple(targetEl) {
    if (!inkCanvas) return;
    const rect = typeof targetEl?.getBoundingClientRect === 'function' ? targetEl.getBoundingClientRect() : null;
    if (rect && (rect.width > 0 || rect.height > 0)) {
      inkCanvas.triggerRipple(rect.left + rect.width * 0.5, rect.top + rect.height * 0.5, '#2a9cb4');
    }
  }

  async function activateIndex(idx) {
    const item = flattened.items[idx];
    if (!item || destroyed || !open) return false;
    audio?.playOpen?.();
    triggerRipple(cardEls[idx]);
    if (typeof onOpenElement === 'function') {
      try {
        await onOpenElement(item.element);
      } catch (err) {
        reportErrorSafely(err);
      }
    }
    return true;
  }

  async function editIndex(idx) {
    const item = flattened.items[idx];
    if (!item || destroyed || !open) return false;
    audio?.playSelect?.();
    triggerRipple(cardEls[idx]);
    if (typeof onEditElement === 'function') {
      try {
        await onEditElement(item.element);
      } catch (err) {
        reportErrorSafely(err);
      }
    }
    return true;
  }

  function moveSelection(delta) {
    if (flattened.items.length === 0) return false;
    const nextIdx = Math.max(0, Math.min(flattened.items.length - 1, selectedIndex + delta));
    if (nextIdx !== selectedIndex) {
      selectedIndex = nextIdx;
      updateSelectionDom({ scroll: true });
      audio?.playMove?.(selectedIndex);
    }
    return true;
  }

  function openOverlay() {
    if (destroyed) return;
    const wasOpen = open;
    open = true;
    overlayRoot.hidden = false;
    overlayRoot.setAttribute('data-open', 'true');
    dom.inputEl?.focus?.();
    if (!wasOpen) {
      onOpen?.();
    }
  }

  function closeOverlay({ silent = false } = {}) {
    if (destroyed) return;
    const wasOpen = open;
    clearDebounce();
    searchRun += 1;
    loading = false;
    open = false;
    overlayRoot.hidden = true;
    overlayRoot.setAttribute('data-open', 'false');
    if (wasOpen && !silent) {
      audio?.playBack?.();
      onClose?.();
    }
  }

  function toggleOverlay() {
    if (open) {
      closeOverlay();
    } else {
      openOverlay();
    }
  }

  function handleKey(event) {
    if (destroyed || !visible || !open || !event) return false;
    if (event.ctrlKey || event.metaKey || event.altKey) return false;

    const key = typeof event.key === 'string' ? event.key : '';
    const lower = key.toLowerCase();
    const isInInput = event.target === dom.inputEl;

    if (key === 'Escape') {
      event.preventDefault?.();
      if (!event.repeat) closeOverlay();
      return true;
    }
    if (key === 'ArrowDown') {
      event.preventDefault?.();
      return moveSelection(1);
    }
    if (key === 'ArrowUp') {
      event.preventDefault?.();
      return moveSelection(-1);
    }
    if (key === 'Enter') {
      if (event.target === dom.closeBtn || event.target === dom.coreBtn) {
        return false;
      }
      if (flattened.items.length === 0) return false;
      event.preventDefault?.();
      if (!event.repeat) void activateIndex(selectedIndex);
      return true;
    }
    if (!isInInput && lower === 'e') {
      if (flattened.items.length === 0) return false;
      event.preventDefault?.();
      if (!event.repeat) void editIndex(selectedIndex);
      return true;
    }
    return false;
  }

  function handlePad(button, repeat = false) {
    if (destroyed || !visible || !open || !button) return false;
    if (button === 'down') return moveSelection(1);
    if (button === 'up') return moveSelection(-1);
    if (repeat) return false;
    if (button === 'a') {
      if (flattened.items.length === 0) return false;
      void activateIndex(selectedIndex);
      return true;
    }
    if (button === 'x') {
      if (flattened.items.length === 0) return false;
      void editIndex(selectedIndex);
      return true;
    }
    if (button === 'b' || button === 'y') {
      closeOverlay();
      return true;
    }
    return false;
  }

  const onInputChange = (event) => {
    if (destroyed || !open) return;
    const raw = event?.target?.value ?? dom.inputEl?.value ?? '';
    scheduleQuery(raw);
  };

  const onCloseClick = () => {
    if (destroyed) return;
    closeOverlay();
  };

  const onCoreSearchClick = () => {
    if (destroyed) return;
    audio?.playSelect?.();
    triggerRipple(dom.coreBtn);
    onOpenCoreSearch?.();
  };

  const onBackdropClick = (event) => {
    if (destroyed || !open) return;
    if (event?.target === overlayRoot) {
      closeOverlay();
    }
  };

  dom.inputEl?.addEventListener?.('input', onInputChange);
  dom.closeBtn?.addEventListener?.('click', onCloseClick);
  dom.coreBtn?.addEventListener?.('click', onCoreSearchClick);
  overlayRoot.addEventListener?.('click', onBackdropClick);

  applyTexts();

  return {
    open: openOverlay,
    close: closeOverlay,
    toggle: toggleOverlay,
    isOpen: () => open,

    setTranslator(nextT) {
      if (destroyed) return;
      translate = typeof nextT === 'function' ? nextT : (key) => key;
      applyTexts();
    },

    setVisible(nextVisible) {
      if (destroyed) return;
      visible = Boolean(nextVisible);
      overlayRoot.setAttribute('data-visible', String(visible));
    },

    handleKey,
    handlePad,

    getState() {
      return {
        open,
        visible,
        loading,
        query,
        total: flattened.total,
        itemCount: flattened.items.length,
        selectedIndex,
      };
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      clearDebounce();
      searchRun += 1;
      open = false;
      dom.inputEl?.removeEventListener?.('input', onInputChange);
      dom.closeBtn?.removeEventListener?.('click', onCloseClick);
      dom.coreBtn?.removeEventListener?.('click', onCoreSearchClick);
      overlayRoot.removeEventListener?.('click', onBackdropClick);
      cardEls = [];
      flattened = { total: 0, groups: [], items: [] };
    },
  };
}
