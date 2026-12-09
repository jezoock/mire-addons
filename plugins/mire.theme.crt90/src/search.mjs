/**
 * Recherche rapide style Télétexte / Ceefax des années 90 pour le thème CRT 90 :
 * - aides pures testables (`MAX_SEARCH_QUERY`, `clampSearchQuery`, `flattenSearchResults`) ;
 * - contrôleur `createSearchOverlay` avec rebond 180 ms, garde anti-course `run`, navigation clavier/manette
 *   sans perte de saisie et lancement direct via `client.elements.open`.
 */

export const MAX_SEARCH_QUERY = 200;

const SEARCH_DEBOUNCE_MS = 180;
const SEARCH_LIMIT = 40;
const VALID_KINDS = new Set(['file', 'site', 'game', 'program', 'stream']);

/** Nettoie et borne une requête à `MAX_SEARCH_QUERY` caractères (`THEME_LIMITS.query`). */
export function clampSearchQuery(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, MAX_SEARCH_QUERY).trim();
}

/** Aplati un `ThemeSearchResult` groupé en `{ total, groups, flat }` indexable par clavier/manette. */
export function flattenSearchResults(result) {
  if (!result || typeof result !== 'object') {
    return { total: 0, groups: [], flat: [] };
  }
  const rawGroups = Array.isArray(result.groups) ? result.groups : [];
  const groups = [];
  const flat = [];

  for (const grp of rawGroups) {
    if (!grp || typeof grp !== 'object') continue;
    const page = typeof grp.page === 'string' && grp.page.trim() ? grp.page.trim() : null;
    const name = typeof grp.name === 'string' ? grp.name : '';
    const elements = Array.isArray(grp.elements)
      ? grp.elements.filter((el) => el && typeof el === 'object')
      : [];
    if (elements.length === 0) continue;

    const total =
      typeof grp.total === 'number' && Number.isFinite(grp.total) && grp.total >= 0 ? grp.total : elements.length;
    groups.push({ page, name, total, elements });
    for (const element of elements) {
      flat.push({ page, pageName: name, element });
    }
  }

  const total =
    typeof result.total === 'number' && Number.isFinite(result.total) && result.total >= 0
      ? result.total
      : flat.length;

  return { total, groups, flat };
}

function extractYear(element) {
  const raw = element?.infos?.year;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return String(Math.trunc(raw));
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  return '';
}

function teletextSubpageCode(page, groupIdx) {
  const num = 101 + groupIdx;
  if (!page) return `P${num}`;
  return `P${num} · ${page.toUpperCase()}`;
}

/** Crée le contrôleur de l'overlay de recherche rapide Télétexte CRT. */
export function createSearchOverlay(options = {}) {
  const {
    overlayEl = null,
    inputEl = null,
    countEl = null,
    resultsEl = null,
    emptyEl = null,
    closeBtn = null,
    nativeSearchBtn = null,
    client = null,
    audio = null,
    t = (k) => k,
    onStatus = null,
    onReportError = null,
    onAfterOpenElement = null,
    setTimeoutFn = (...args) => globalThis.setTimeout(...args),
    clearTimeoutFn = (id) => globalThis.clearTimeout(id),
    doc = overlayEl?.ownerDocument ?? resultsEl?.ownerDocument ?? globalThis.document ?? null,
  } = options;

  let opened = false;
  let destroyed = false;
  let run = 0;
  let debounceTimer = null;
  let query = '';
  let loading = false;
  let total = 0;
  let groups = [];
  let flat = [];
  let selected = -1;
  let itemEls = [];
  let returnFocusEl = null;

  function el(tag, className = '', text = '') {
    if (!doc) return null;
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function clearDebounce() {
    if (debounceTimer !== null) {
      clearTimeoutFn(debounceTimer);
      debounceTimer = null;
    }
  }

  function updateStatusLine() {
    if (!countEl) return;
    if (!query) {
      countEl.textContent = t('search.prompt');
      return;
    }
    if (loading) {
      countEl.textContent = t('search.loading');
      return;
    }
    countEl.textContent = t('search.results', { count: total });
  }

  function updateEmptyState() {
    if (!emptyEl) return;
    if (!query || loading || flat.length > 0) {
      emptyEl.hidden = true;
      emptyEl.textContent = '';
      return;
    }
    emptyEl.hidden = false;
    emptyEl.textContent = t('search.empty', { query });
  }

  function applySelection(index, { scroll = true } = {}) {
    if (flat.length === 0) {
      selected = -1;
      inputEl?.removeAttribute?.('aria-activedescendant');
      return;
    }
    const nextIdx = Math.max(0, Math.min(flat.length - 1, Math.trunc(index)));
    const prevEl = itemEls[selected];
    if (prevEl && prevEl !== itemEls[nextIdx]) {
      prevEl.classList?.remove('crt-search-item--selected');
      prevEl.setAttribute?.('aria-selected', 'false');
    }
    selected = nextIdx;
    const nextEl = itemEls[selected];
    if (nextEl) {
      nextEl.classList?.add('crt-search-item--selected');
      nextEl.setAttribute?.('aria-selected', 'true');
      if (nextEl.id) inputEl?.setAttribute?.('aria-activedescendant', nextEl.id);
      if (scroll && typeof nextEl.scrollIntoView === 'function') {
        nextEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    }
  }

  function renderResults() {
    itemEls = [];
    if (resultsEl) {
      resultsEl.replaceChildren();
    }

    if (!doc || !resultsEl || groups.length === 0) {
      selected = -1;
      inputEl?.removeAttribute?.('aria-activedescendant');
      updateStatusLine();
      updateEmptyState();
      return;
    }

    let flatIdx = 0;
    groups.forEach((grp, grpIdx) => {
      const section = el('section', 'crt-search-group');
      const head = el('div', 'crt-search-group-head');

      const pageTag = el('span', 'crt-search-page-tag', teletextSubpageCode(grp.page, grpIdx));
      if (pageTag?.dataset && grp.page) {
        pageTag.dataset.page = grp.page;
      }
      const grpName = el('span', 'crt-search-group-name', grp.name || '');
      const grpCount = el('span', 'crt-search-group-count', t('media.groupCount', { count: grp.total }));
      head.append(pageTag, grpName, grpCount);

      const list = el('ul', 'crt-search-group-list');
      list.setAttribute('role', 'presentation');

      for (const element of grp.elements) {
        const idx = flatIdx++;
        const li = el('li', 'crt-search-row');
        li.setAttribute('role', 'presentation');

        const btn = el('button', 'crt-search-item');
        btn.type = 'button';
        btn.id = `crt-search-opt-${idx}`;
        btn.setAttribute('role', 'option');
        btn.setAttribute('aria-selected', 'false');
        btn.dataset.flatIndex = String(idx);
        if (element.unavailable) {
          btn.classList.add('crt-search-item--unavailable');
        }

        const left = el('span', 'crt-search-item-main');
        const idxEl = el('span', 'crt-search-item-idx', String(idx + 1).padStart(2, '0'));
        const titleEl = el('span', 'crt-search-item-title', element.name || '—');
        left.append(idxEl, titleEl);

        const chips = el('span', 'crt-search-item-chips');
        const kind = typeof element.kind === 'string' ? element.kind.trim() : '';
        if (kind) {
          const kindLabel = VALID_KINDS.has(kind) ? t(`kind.${kind}`) : kind.toUpperCase();
          chips.append(el('span', 'crt-search-chip crt-search-chip--kind', kindLabel));
        }
        const year = extractYear(element);
        if (year) {
          chips.append(el('span', 'crt-search-chip crt-search-chip--year', year));
        }
        if (element.unavailable) {
          chips.append(el('span', 'crt-search-chip crt-search-chip--warn', t('media.unavailable')));
        }

        btn.append(left, chips);
        itemEls.push(btn);
        li.append(btn);
        list.append(li);
      }

      section.append(head, list);
      resultsEl.append(section);
    });

    if (flat.length > 0) {
      const target = selected >= 0 && selected < flat.length ? selected : 0;
      applySelection(target, { scroll: false });
    } else {
      selected = -1;
    }

    updateStatusLine();
    updateEmptyState();
  }

  function clearResults() {
    groups = [];
    flat = [];
    total = 0;
    selected = -1;
    itemEls = [];
    resultsEl?.replaceChildren?.();
    inputEl?.removeAttribute?.('aria-activedescendant');
    updateStatusLine();
    updateEmptyState();
  }

  /** Exécute la recherche Mire avec garde anti-course `scheduledRun === run`. */
  async function executeSearch(searchQuery, scheduledRun) {
    if (destroyed || !opened || scheduledRun !== run || !client?.search) return null;

    loading = true;
    updateStatusLine();
    updateEmptyState();

    try {
      const result = await client.search(searchQuery, { limit: SEARCH_LIMIT });
      if (destroyed || !opened || scheduledRun !== run) return null;

      loading = false;
      const flattened = flattenSearchResults(result);
      total = flattened.total;
      groups = flattened.groups;
      flat = flattened.flat;
      selected = flat.length > 0 ? 0 : -1;
      renderResults();
      return flattened;
    } catch (err) {
      if (destroyed || !opened || scheduledRun !== run) return null;
      loading = false;
      clearResults();
      if (err?.code !== 'inactive') {
        onReportError?.(err);
      }
      return null;
    }
  }

  /** Ouvre l'élément sélectionné via `client.elements.open`. */
  async function activateIndex(index = selected) {
    if (destroyed || !opened) return false;
    const entry = flat[index];
    if (!entry?.element) return false;

    if (entry.element.unavailable) {
      audio?.playBack?.();
      onStatus?.(t('status.notFound'));
      return false;
    }

    if (!client?.elements?.open) return false;
    audio?.unlock?.();
    audio?.playSelect?.();
    onStatus?.(t('status.opening'));

    try {
      const ok = await client.elements.open(entry.element.id);
      if (ok === false) {
        onStatus?.(t('status.notFound'));
        return false;
      }
      onStatus?.('');
      onAfterOpenElement?.(entry.element, entry);
      return true;
    } catch (err) {
      if (err?.code === 'inactive') {
        onStatus?.('');
        return false;
      }
      onReportError?.(err);
      return false;
    }
  }

  /** Ouvre la recherche complète du cœur de Mire (`client.screens.open('search')`). */
  async function openNativeSearch() {
    if (destroyed || !client?.screens?.open) return false;
    audio?.unlock?.();
    audio?.playSelect?.();
    try {
      const ok = await client.screens.open('search');
      if (ok !== false) {
        close({ silent: true });
      }
      return ok !== false;
    } catch (err) {
      if (err?.code === 'inactive') {
        onStatus?.('');
        return false;
      }
      onReportError?.(err);
      return false;
    }
  }

  /** Ouvre la fenêtre de recherche Télétexte et place le focus sur le champ de saisie. */
  function open() {
    if (destroyed) return;
    if (!opened) {
      const active = doc?.activeElement ?? null;
      const isInsideOverlay = Boolean(overlayEl?.contains?.(active));
      returnFocusEl = !isInsideOverlay && active !== doc?.body ? active : null;
    }
    opened = true;
    if (overlayEl) {
      overlayEl.hidden = false;
      overlayEl.setAttribute?.('aria-hidden', 'false');
    }
    audio?.unlock?.();
    audio?.playSelect?.();
    updateStatusLine();
    updateEmptyState();
    inputEl?.focus?.();
    inputEl?.select?.();
  }

  /** Ferme la recherche Télétexte, annule tout minuteur en vol et invalide les requêtes tardives. */
  function close({ silent = false } = {}) {
    if (destroyed || !opened) return;
    opened = false;
    clearDebounce();
    run += 1;
    loading = false;
    if (overlayEl) {
      overlayEl.hidden = true;
      overlayEl.setAttribute?.('aria-hidden', 'true');
    }
    if (!silent) {
      audio?.playBack?.();
    }
    if (returnFocusEl && !returnFocusEl.hidden && typeof returnFocusEl.focus === 'function') {
      returnFocusEl.focus();
    }
    returnFocusEl = null;
  }

  function isOpen() {
    return opened && !destroyed;
  }

  function moveSelection(delta) {
    if (flat.length === 0) return false;
    const base = selected < 0 ? 0 : selected;
    const next = Math.max(0, Math.min(flat.length - 1, base + delta));
    const changed = next !== selected;
    applySelection(next, { scroll: true });
    if (changed) {
      audio?.playChannelTick?.();
    }
    return true;
  }

  /** Traite les actions clavier/manette lorsque l'overlay est affiché. */
  function handleAction(action) {
    if (destroyed || !opened) return false;
    if (action === 'close' || action === 'back') {
      close();
      return true;
    }
    if (action === 'down') {
      moveSelection(1);
      return true;
    }
    if (action === 'up') {
      moveSelection(-1);
      return true;
    }
    if (action === 'activate') {
      if (debounceTimer !== null && query) {
        clearDebounce();
        void executeSearch(query, run);
        return true;
      }
      if (selected >= 0 && flat[selected]) {
        void activateIndex(selected);
      }
      return true;
    }
    if (action === 'native') {
      void openNativeSearch();
      return true;
    }
    return false;
  }

  function refreshTexts() {
    if (destroyed) return;
    if (inputEl) {
      inputEl.placeholder = t('search.placeholder');
    }
    if (flat.length > 0) {
      renderResults();
    } else {
      updateStatusLine();
      updateEmptyState();
    }
  }

  function onInput() {
    if (destroyed || !opened) return;
    clearDebounce();
    const nextQuery = clampSearchQuery(inputEl?.value ?? '');
    query = nextQuery;

    if (!nextQuery) {
      run += 1;
      loading = false;
      clearResults();
      return;
    }

    const scheduledRun = ++run;
    loading = true;
    updateStatusLine();
    updateEmptyState();
    debounceTimer = setTimeoutFn(() => {
      debounceTimer = null;
      void executeSearch(nextQuery, scheduledRun);
    }, SEARCH_DEBOUNCE_MS);
  }

  function onResultsClick(event) {
    const item = event?.target?.closest?.('.crt-search-item')
      ?? (event?.target?.dataset?.flatIndex !== undefined ? event.target : null);
    if (!item) return;
    const idx = Number(item.dataset?.flatIndex);
    if (!Number.isFinite(idx)) return;
    applySelection(idx, { scroll: false });
    void activateIndex(idx);
  }

  function onCloseClick(event) {
    event?.stopPropagation?.();
    audio?.unlock?.();
    close();
  }

  function onNativeClick(event) {
    event?.stopPropagation?.();
    void openNativeSearch();
  }

  function onOverlayClick(event) {
    if (event?.target === overlayEl) {
      close();
    }
  }

  inputEl?.addEventListener?.('input', onInput);
  resultsEl?.addEventListener?.('click', onResultsClick);
  closeBtn?.addEventListener?.('click', onCloseClick);
  nativeSearchBtn?.addEventListener?.('click', onNativeClick);
  overlayEl?.addEventListener?.('click', onOverlayClick);

  function destroy() {
    if (destroyed) return;
    close({ silent: true });
    destroyed = true;
    inputEl?.removeEventListener?.('input', onInput);
    resultsEl?.removeEventListener?.('click', onResultsClick);
    closeBtn?.removeEventListener?.('click', onCloseClick);
    nativeSearchBtn?.removeEventListener?.('click', onNativeClick);
    overlayEl?.removeEventListener?.('click', onOverlayClick);
    clearResults();
  }

  return {
    open,
    close,
    isOpen,
    handleAction,
    refreshTexts,
    activateIndex,
    openNativeSearch,
    destroy,
    getState: () => ({
      open: opened,
      query,
      loading,
      total,
      selected,
      count: flat.length,
      groups: [...groups],
      flat: [...flat],
    }),
  };
}
