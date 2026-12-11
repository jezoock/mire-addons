/**
 * Tiroir calligraphique des tags en pierres à encre (#tags-drawer) de Sumi Pastel :
 * tri des tags par fréquence, filtrage des éléments retournés par la recherche
 * (avec repli sûr si l’hôte ne répète pas le tag), sceau hanko actif, et
 * navigation complète à deux zones ('tags' / 'results') au clavier, à la manette
 * et à la souris.
 */
import { CATEGORY_ASSETS, SVG_ORNAMENTS } from './assets.mjs';
import { describeThemeError } from './bridge.mjs';
import { flattenSearchGroups } from './search.mjs';
import { formatCount } from './texts.mjs';

const DEFAULT_TAG_COLUMNS = 3;

function normalizeTagToken(value) {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

/**
 * Filtre les entrées invalides, normalise `{ id, name, count }` et trie les tags
 * par `count` décroissant puis `name` croissant (tri FR/ASCII déterministe).
 */
export function sortTagsByCount(tags) {
  if (!Array.isArray(tags)) return [];
  const valid = [];

  for (const raw of tags) {
    if (!raw || typeof raw !== 'object') continue;
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    if (!id) continue;
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id;
    const count = Number.isFinite(raw.count) ? Math.max(0, Math.trunc(raw.count)) : 0;
    valid.push({ id, name, count });
  }

  valid.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    const cmp = a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' });
    if (cmp !== 0) return cmp;
    if (a.name !== b.name) return a.name < b.name ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  return valid;
}

/**
 * Extrait les éléments uniques d’un `ThemeSearchResult` correspondant à `tag.id` ou
 * `tag.name` dans `element.tags` (normalisé sans casse ni accents), avec repli sûr
 * sur tous les éléments retournés si l’hôte ne répète pas l’étiquette verbatim.
 */
export function filterItemsByTag(searchResult, tag) {
  const flat = flattenSearchGroups(searchResult);
  if (flat.items.length === 0) return [];

  const uniqueItems = [];
  const seenIds = new Set();
  for (const item of flat.items) {
    if (seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    uniqueItems.push(item);
  }

  const targets = new Set();
  if (typeof tag === 'string') {
    const tok = normalizeTagToken(tag);
    if (tok) targets.add(tok);
  } else if (tag && typeof tag === 'object') {
    const idTok = normalizeTagToken(tag.id);
    const nameTok = normalizeTagToken(tag.name);
    if (idTok) targets.add(idTok);
    if (nameTok) targets.add(nameTok);
  }

  if (targets.size === 0) {
    return uniqueItems;
  }

  const matched = uniqueItems.filter((item) => {
    const elTags = item.element?.tags;
    if (!Array.isArray(elTags)) return false;
    return elTags.some((rawTag) => targets.has(normalizeTagToken(rawTag)));
  });

  return matched.length > 0 ? matched : uniqueItems;
}

function buildTagsDom(root, doc) {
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

  const drawer = el('div', 'sumi-tags-drawer sumi-glass');

  for (const pos of ['is-tl', 'is-tr', 'is-bl', 'is-br']) {
    drawer.append(el('img', `sumi-corner-ornament ${pos}`, {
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
  const titleEl = el('h2', 'sumi-modal-title', { id: 'tags-title', text: 'Tags' });
  const countEl = el('span', 'sumi-modal-count', { id: 'tags-count', text: '' });
  titleCluster.append(hanko, titleEl, countEl);

  const closeBtn = el('button', 'sumi-btn sumi-pill sumi-modal-close', {
    id: 'tags-close-btn',
    type: 'button',
    text: 'Close',
  });
  header.append(titleCluster, closeBtn);

  const stonesSection = el('div', 'sumi-tags-stones-wrap');
  const stonesList = el('div', 'sumi-tags-stones', {
    id: 'tags-stones',
    role: 'listbox',
  });
  const tagsEmptyEl = el('p', 'sumi-empty sumi-tags-empty', {
    id: 'tags-empty',
    hidden: true,
    text: 'No tags available.',
  });
  stonesSection.append(stonesList, tagsEmptyEl);

  const rule = el('img', 'sumi-ink-divider sumi-modal-divider', {
    src: SVG_ORNAMENTS.inkDivider,
    alt: '',
    'aria-hidden': 'true',
  });

  const resultsWrap = el('div', 'sumi-tags-results-wrap', { id: 'tags-results-wrap' });
  const statusEl = el('p', 'sumi-empty sumi-tags-status', {
    id: 'tags-status',
    hidden: true,
    text: 'No items to show.',
  });
  const resultsGrid = el('div', 'sumi-tags-grid', {
    id: 'tags-results-grid',
    role: 'listbox',
  });
  resultsWrap.append(statusEl, resultsGrid);

  drawer.append(header, stonesSection, rule, resultsWrap);
  root.replaceChildren?.(drawer);

  return {
    drawer,
    titleEl,
    countEl,
    closeBtn,
    stonesList,
    tagsEmptyEl,
    resultsWrap,
    statusEl,
    resultsGrid,
  };
}

/**
 * Crée et pilote le tiroir des tags en pierres à encre dans `#tags-drawer`.
 */
export function createTagsDrawer({
  root = null,
  doc = root?.ownerDocument ?? (typeof document !== 'undefined' ? document : null),
  t: initialT = (key) => key,
  audio = null,
  inkCanvas = null,
  onSearchTag = null,
  onOpenElement = null,
  onEditElement = null,
  onOpen = null,
  onClose = null,
  onReportError = null,
  columns = DEFAULT_TAG_COLUMNS,
} = {}) {
  const drawerRoot = root ?? doc?.getElementById?.('tags-drawer') ?? null;
  if (!drawerRoot || !doc) {
    return {
      open: () => {},
      close: () => {},
      toggle: () => {},
      isOpen: () => false,
      setTags: () => [],
      setTranslator: () => {},
      setVisible: () => {},
      handleKey: () => false,
      handlePad: () => false,
      getState: () => ({
        open: false,
        visible: true,
        loading: false,
        focusZone: 'tags',
        tagCount: 0,
        tagIndex: 0,
        activeTag: null,
        resultCount: 0,
        resultIndex: 0,
      }),
      destroy: () => {},
    };
  }

  const dom = buildTagsDom(drawerRoot, doc);
  let translate = typeof initialT === 'function' ? initialT : (key) => key;
  let open = !drawerRoot.hidden;
  let visible = true;
  let destroyed = false;

  let tags = [];
  let tagIndex = 0;
  let tagButtons = [];
  let items = [];
  let resultCards = [];
  let resultIndex = 0;
  let focusZone = 'tags';
  let loading = false;
  let loadedForTagId = null;
  let tagRun = 0;
  let syncingFocus = false;

  function reportErrorSafely(err) {
    if (!err) return;
    const msg = describeThemeError(err, translate);
    if (msg === null) return;
    onReportError?.(err);
  }

  function focusElementSafely(el) {
    if (!el || typeof el.focus !== 'function') return;
    syncingFocus = true;
    try {
      el.focus({ preventScroll: true });
    } finally {
      syncingFocus = false;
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

  function updateFocusStyles({ scroll = false } = {}) {
    drawerRoot.setAttribute('data-focus-zone', focusZone);

    tagButtons.forEach((btn, idx) => {
      const isActive = idx === tagIndex;
      const isFocused = focusZone === 'tags' && isActive;
      btn.classList?.toggle('is-active', isActive);
      btn.classList?.toggle('is-focused', isFocused);
      btn.classList?.toggle('sumi-card-focus', isFocused);
      btn.setAttribute('aria-selected', String(isActive));
      if (isActive && scroll) {
        btn.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      }
    });

    resultCards.forEach((card, idx) => {
      const isFocused = focusZone === 'results' && idx === resultIndex;
      card.classList?.toggle('is-focused', isFocused);
      card.classList?.toggle('sumi-card-focus', isFocused);
      card.setAttribute('aria-selected', String(isFocused));
      if (isFocused && scroll) {
        card.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      }
    });
  }

  function updateHeaderCount() {
    if (!dom.countEl) return;
    if (tags.length === 0) {
      dom.countEl.textContent = '';
      return;
    }
    if (loading) {
      dom.countEl.textContent = translate('media.loading');
      return;
    }
    dom.countEl.textContent = formatCount(translate, 'tags.countOne', 'tags.count', items.length);
  }

  function renderResults() {
    resultCards = [];
    dom.resultsGrid?.replaceChildren?.();
    updateHeaderCount();

    if (tags.length === 0) {
      if (dom.statusEl) dom.statusEl.hidden = true;
      updateFocusStyles({ scroll: false });
      return;
    }

    if (loading) {
      if (dom.statusEl) {
        dom.statusEl.textContent = translate('media.loading');
        dom.statusEl.hidden = false;
      }
      if (focusZone === 'results') focusZone = 'tags';
      updateFocusStyles({ scroll: false });
      return;
    }

    if (items.length === 0) {
      if (dom.statusEl) {
        dom.statusEl.textContent = translate('media.empty');
        dom.statusEl.hidden = false;
      }
      if (focusZone === 'results') focusZone = 'tags';
      resultIndex = 0;
      updateFocusStyles({ scroll: false });
      return;
    }

    if (dom.statusEl) dom.statusEl.hidden = true;
    resultIndex = Math.max(0, Math.min(resultIndex, items.length - 1));

    items.forEach((item, idx) => {
      const card = doc.createElement('button');
      card.type = 'button';
      card.className = 'sumi-tags-card sumi-glass';
      card.setAttribute('data-tag-result-index', String(idx));
      card.setAttribute('data-element-id', item.id);
      card.setAttribute('role', 'option');
      card.setAttribute('aria-selected', 'false');
      if (item.element?.unavailable) {
        card.setAttribute('data-unavailable', 'true');
      }

      const thumb = doc.createElement('div');
      thumb.className = 'sumi-tags-thumb';

      const fallback = doc.createElement('div');
      fallback.className = 'sumi-tags-fallback';
      const mono = doc.createElement('span');
      mono.className = 'sumi-tags-monogram';
      mono.textContent = item.monogram;
      const crest = doc.createElement('img');
      crest.className = 'sumi-tags-crest sumi-crest-icon';
      crest.src = CATEGORY_ASSETS.default.crest;
      crest.alt = '';
      crest.width = 20;
      crest.height = 20;
      fallback.append(mono, crest);

      if (item.image) {
        fallback.hidden = true;
        const poster = doc.createElement('img');
        poster.className = 'sumi-tags-poster';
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
      body.className = 'sumi-tags-card-body';
      const titleEl = doc.createElement('span');
      titleEl.className = 'sumi-tags-card-title';
      titleEl.textContent = item.name;
      const metaEl = doc.createElement('span');
      metaEl.className = 'sumi-tags-card-meta';
      metaEl.textContent = formatItemMeta(item);
      body.append(titleEl, metaEl);

      card.append(thumb, body);

      card.addEventListener('focus', () => {
        if (destroyed || syncingFocus || !open) return;
        focusZone = 'results';
        resultIndex = idx;
        updateFocusStyles({ scroll: false });
      });

      card.addEventListener('click', () => {
        if (destroyed || !open) return;
        focusZone = 'results';
        resultIndex = idx;
        updateFocusStyles({ scroll: false });
        void openResultAt(idx);
      });

      resultCards.push(card);
      dom.resultsGrid?.append(card);
    });

    updateFocusStyles({ scroll: false });
  }

  function triggerRipple(targetEl) {
    if (!inkCanvas) return;
    const rect = typeof targetEl?.getBoundingClientRect === 'function' ? targetEl.getBoundingClientRect() : null;
    if (rect && (rect.width > 0 || rect.height > 0)) {
      inkCanvas.triggerRipple(rect.left + rect.width * 0.5, rect.top + rect.height * 0.5, '#2a9cb4');
    }
  }

  async function queryTag(tag, { force = false } = {}) {
    if (destroyed || !tag) return;
    if (!force && loadedForTagId === tag.id && !loading) return;

    const runId = ++tagRun;
    loadedForTagId = null;
    loading = true;
    items = [];
    resultIndex = 0;
    renderResults();

    if (typeof onSearchTag !== 'function') {
      if (destroyed || runId !== tagRun) return;
      loading = false;
      loadedForTagId = tag.id;
      renderResults();
      return;
    }

    try {
      const searchResult = await onSearchTag(tag);
      if (destroyed || !open || runId !== tagRun) return;
      loading = false;
      loadedForTagId = tag.id;
      items = filterItemsByTag(searchResult, tag);
      resultIndex = 0;
      renderResults();
    } catch (err) {
      if (destroyed || !open || runId !== tagRun) return;
      loading = false;
      loadedForTagId = null;
      items = [];
      renderResults();
      reportErrorSafely(err);
    }
  }

  function renderPills() {
    tagButtons = [];
    dom.stonesList?.replaceChildren?.();

    const hasTags = tags.length > 0;
    if (dom.stonesList) dom.stonesList.hidden = !hasTags;
    if (dom.tagsEmptyEl) {
      dom.tagsEmptyEl.textContent = translate('tags.empty');
      dom.tagsEmptyEl.hidden = hasTags;
    }

    if (!hasTags) {
      updateHeaderCount();
      renderResults();
      return;
    }

    tagIndex = Math.max(0, Math.min(tagIndex, tags.length - 1));

    tags.forEach((tag, idx) => {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'sumi-tag-stone';
      btn.setAttribute('data-tag-id', tag.id);
      btn.setAttribute('data-tag-index', String(idx));
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', String(idx === tagIndex));

      const hanko = doc.createElement('span');
      hanko.className = 'sumi-tag-hanko';
      hanko.setAttribute('aria-hidden', 'true');

      const nameEl = doc.createElement('span');
      nameEl.className = 'sumi-tag-name';
      nameEl.textContent = tag.name;

      const countEl = doc.createElement('span');
      countEl.className = 'sumi-tag-count';
      countEl.textContent = String(tag.count);

      btn.append(hanko, nameEl, countEl);

      btn.addEventListener('focus', () => {
        if (destroyed || syncingFocus || !open) return;
        focusZone = 'tags';
        if (idx !== tagIndex) {
          selectTag(idx, { sound: 'move', focusDom: false, query: true });
        } else {
          updateFocusStyles({ scroll: false });
        }
      });

      btn.addEventListener('click', () => {
        if (destroyed || !open) return;
        focusZone = 'tags';
        selectTag(idx, { sound: 'select', ripple: true, focusDom: true, query: true, force: true });
      });

      tagButtons.push(btn);
      dom.stonesList?.append(btn);
    });

    updateFocusStyles({ scroll: false });
  }

  function selectTag(idx, {
    sound = 'none',
    ripple = false,
    focusDom = false,
    query = true,
    force = false,
  } = {}) {
    if (destroyed || tags.length === 0) return null;
    const nextIdx = Math.max(0, Math.min(tags.length - 1, Math.trunc(idx)));
    const changed = nextIdx !== tagIndex;
    tagIndex = nextIdx;
    const tag = tags[tagIndex];

    updateFocusStyles({ scroll: true });
    if (focusDom && tagButtons[tagIndex]) {
      focusElementSafely(tagButtons[tagIndex]);
    }
    if (sound === 'select') {
      audio?.playSelect?.();
    } else if (sound === 'move' && changed) {
      audio?.playMove?.(tagIndex);
    }
    if (ripple) {
      triggerRipple(tagButtons[tagIndex]);
    }
    if (query && open) {
      void queryTag(tag, { force: force || changed || loadedForTagId !== tag.id });
    }
    return tag;
  }

  function stepTag(delta) {
    if (tags.length === 0) return false;
    const nextIdx = Math.max(0, Math.min(tags.length - 1, tagIndex + delta));
    if (nextIdx !== tagIndex) {
      selectTag(nextIdx, { sound: 'move', ripple: true, focusDom: true, query: true, force: true });
    }
    return true;
  }

  function getResultsColumns() {
    if (resultCards.length >= 2) {
      const r0 = resultCards[0].getBoundingClientRect?.();
      if (r0 && r0.width > 0) {
        let count = 1;
        for (let i = 1; i < resultCards.length && i < 12; i += 1) {
          const ri = resultCards[i].getBoundingClientRect?.();
          if (ri && ri.width > 0 && Math.abs(ri.top - r0.top) <= 4 && ri.left > r0.left + 4) {
            count += 1;
          } else {
            break;
          }
        }
        if (count > 1) return count;
      }
    }
    const gridW = Number(dom.resultsGrid?.clientWidth) || Number(dom.resultsGrid?.getBoundingClientRect?.().width) || 0;
    if (gridW > 200) {
      return Math.max(1, Math.min(5, Math.floor((gridW + 14) / 235)));
    }
    return Math.max(1, Math.trunc(columns || DEFAULT_TAG_COLUMNS));
  }

  function enterResultsZone() {
    if (items.length === 0) return false;
    focusZone = 'results';
    resultIndex = Math.max(0, Math.min(resultIndex, items.length - 1));
    updateFocusStyles({ scroll: true });
    audio?.playMove?.(resultIndex);
    if (resultCards[resultIndex]) {
      focusElementSafely(resultCards[resultIndex]);
    }
    return true;
  }

  function returnToTagsZone({ playBack = true } = {}) {
    focusZone = 'tags';
    updateFocusStyles({ scroll: true });
    if (playBack) audio?.playBack?.();
    if (tagButtons[tagIndex]) {
      focusElementSafely(tagButtons[tagIndex]);
    }
    return true;
  }

  function moveResult(delta) {
    if (items.length === 0) return false;
    const nextIdx = Math.max(0, Math.min(items.length - 1, resultIndex + delta));
    if (nextIdx !== resultIndex) {
      resultIndex = nextIdx;
      updateFocusStyles({ scroll: true });
      audio?.playMove?.(resultIndex);
      if (resultCards[resultIndex]) {
        focusElementSafely(resultCards[resultIndex]);
      }
    }
    return true;
  }

  async function openResultAt(idx) {
    const item = items[idx];
    if (!item || destroyed || !open) return false;
    audio?.playOpen?.();
    triggerRipple(resultCards[idx]);
    if (typeof onOpenElement === 'function') {
      try {
        await onOpenElement(item.element);
      } catch (err) {
        reportErrorSafely(err);
      }
    }
    return true;
  }

  async function editResultAt(idx) {
    const item = items[idx];
    if (!item || destroyed || !open) return false;
    audio?.playSelect?.();
    triggerRipple(resultCards[idx]);
    if (typeof onEditElement === 'function') {
      try {
        await onEditElement(item.element);
      } catch (err) {
        reportErrorSafely(err);
      }
    }
    return true;
  }

  function applyTexts() {
    if (dom.titleEl) dom.titleEl.textContent = translate('tags.title');
    if (dom.closeBtn) {
      const closeLabel = translate('tags.close');
      dom.closeBtn.textContent = closeLabel;
      dom.closeBtn.setAttribute('aria-label', closeLabel);
      dom.closeBtn.setAttribute('title', closeLabel);
    }
    if (dom.tagsEmptyEl) dom.tagsEmptyEl.textContent = translate('tags.empty');
    drawerRoot.setAttribute('aria-label', translate('tags.title'));
    renderResults();
  }

  function openDrawer() {
    if (destroyed) return;
    const wasOpen = open;
    open = true;
    focusZone = 'tags';
    drawerRoot.hidden = false;
    drawerRoot.setAttribute('data-open', 'true');
    updateFocusStyles({ scroll: false });

    if (tags.length > 0) {
      const activeTag = tags[tagIndex];
      if (tagButtons[tagIndex]) {
        focusElementSafely(tagButtons[tagIndex]);
      }
      if (activeTag) {
        void queryTag(activeTag, { force: loadedForTagId !== activeTag.id });
      }
    } else {
      focusElementSafely(dom.closeBtn);
    }

    if (!wasOpen) {
      onOpen?.();
    }
  }

  function closeDrawer({ silent = false } = {}) {
    if (destroyed) return;
    const wasOpen = open;
    tagRun += 1;
    loading = false;
    open = false;
    drawerRoot.hidden = true;
    drawerRoot.setAttribute('data-open', 'false');
    if (wasOpen && !silent) {
      audio?.playBack?.();
      onClose?.();
    }
  }

  function toggleDrawer() {
    if (open) {
      closeDrawer();
    } else {
      openDrawer();
    }
  }

  function handleKey(event) {
    if (destroyed || !visible || !open || !event) return false;
    if (event.ctrlKey || event.metaKey || event.altKey) return false;

    const rawKey = typeof event.key === 'string' ? event.key : '';
    const lowerKey = rawKey.toLowerCase();

    if (rawKey === 'Escape') {
      event.preventDefault?.();
      if (!event.repeat) closeDrawer();
      return true;
    }

    if (rawKey === 'Tab') {
      if (focusZone === 'tags' && items.length > 0) {
        event.preventDefault?.();
        return enterResultsZone();
      }
      if (focusZone === 'results') {
        event.preventDefault?.();
        return returnToTagsZone({ playBack: false });
      }
      return false;
    }

    if (event.target === dom.closeBtn && (rawKey === 'Enter' || rawKey === ' ')) {
      return false;
    }

    if (focusZone === 'tags') {
      if (rawKey === 'ArrowRight') {
        event.preventDefault?.();
        return stepTag(1);
      }
      if (rawKey === 'ArrowLeft' || rawKey === 'ArrowUp') {
        event.preventDefault?.();
        return stepTag(-1);
      }
      if (rawKey === 'ArrowDown') {
        event.preventDefault?.();
        if (items.length > 0) return enterResultsZone();
        return stepTag(1);
      }
      if (rawKey === 'Enter' || rawKey === ' ') {
        event.preventDefault?.();
        if (event.repeat) return true;
        if (items.length > 0) return enterResultsZone();
        if (tags[tagIndex]) void queryTag(tags[tagIndex], { force: true });
        return true;
      }
      return false;
    }

    // Zone 'results'
    const cols = getResultsColumns();
    if (rawKey === 'ArrowLeft') {
      event.preventDefault?.();
      return moveResult(-1);
    }
    if (rawKey === 'ArrowRight') {
      event.preventDefault?.();
      return moveResult(1);
    }
    if (rawKey === 'ArrowDown') {
      event.preventDefault?.();
      return moveResult(cols);
    }
    if (rawKey === 'ArrowUp') {
      event.preventDefault?.();
      if (resultIndex < cols) {
        return returnToTagsZone({ playBack: true });
      }
      return moveResult(-cols);
    }
    if (rawKey === 'Enter' || rawKey === ' ') {
      event.preventDefault?.();
      if (event.repeat) return true;
      void openResultAt(resultIndex);
      return true;
    }
    if (lowerKey === 'e') {
      event.preventDefault?.();
      if (event.repeat) return true;
      void editResultAt(resultIndex);
      return true;
    }
    if (rawKey === 'Backspace') {
      event.preventDefault?.();
      if (!event.repeat) returnToTagsZone({ playBack: true });
      return true;
    }
    return false;
  }

  function handlePad(button, repeat = false) {
    if (destroyed || !visible || !open || !button) return false;

    if (focusZone === 'tags') {
      if (button === 'right') return stepTag(1);
      if (button === 'left' || button === 'up') return stepTag(-1);
      if (button === 'down') {
        if (items.length > 0) return enterResultsZone();
        return stepTag(1);
      }
      if (repeat) return false;
      if (button === 'a') {
        if (items.length > 0) return enterResultsZone();
        if (tags[tagIndex]) void queryTag(tags[tagIndex], { force: true });
        return true;
      }
      if (button === 'b') {
        closeDrawer();
        return true;
      }
      return false;
    }

    // Zone 'results'
    const cols = getResultsColumns();
    if (button === 'left') return moveResult(-1);
    if (button === 'right') return moveResult(1);
    if (button === 'down') return moveResult(cols);
    if (button === 'up') {
      if (resultIndex < cols) return returnToTagsZone({ playBack: true });
      return moveResult(-cols);
    }
    if (repeat) return false;
    if (button === 'a') {
      void openResultAt(resultIndex);
      return true;
    }
    if (button === 'x') {
      void editResultAt(resultIndex);
      return true;
    }
    if (button === 'b') {
      return returnToTagsZone({ playBack: true });
    }
    return false;
  }

  const onCloseClick = () => {
    if (destroyed) return;
    closeDrawer();
  };

  const onBackdropClick = (event) => {
    if (destroyed || !open) return;
    if (event?.target === drawerRoot) {
      closeDrawer();
    }
  };

  dom.closeBtn?.addEventListener?.('click', onCloseClick);
  drawerRoot.addEventListener?.('click', onBackdropClick);

  applyTexts();

  return {
    open: openDrawer,
    close: closeDrawer,
    toggle: toggleDrawer,
    isOpen: () => open,

    setTags(rawTags) {
      if (destroyed) return [];
      const prevId = tags[tagIndex]?.id ?? null;
      tags = sortTagsByCount(rawTags);
      if (tags.length === 0) {
        tagIndex = 0;
        items = [];
        loadedForTagId = null;
        focusZone = 'tags';
        renderPills();
        return tags;
      }
      const foundIdx = prevId ? tags.findIndex((entry) => entry.id === prevId) : -1;
      tagIndex = foundIdx >= 0 ? foundIdx : 0;
      renderPills();
      if (open && tags[tagIndex]) {
        void queryTag(tags[tagIndex], { force: true });
      }
      return tags;
    },

    setTranslator(nextT) {
      if (destroyed) return;
      translate = typeof nextT === 'function' ? nextT : (key) => key;
      applyTexts();
    },

    setVisible(nextVisible) {
      if (destroyed) return;
      visible = Boolean(nextVisible);
      drawerRoot.setAttribute('data-visible', String(visible));
    },

    handleKey,
    handlePad,

    getState() {
      return {
        open,
        visible,
        loading,
        focusZone,
        tagCount: tags.length,
        tagIndex,
        activeTag: tags[tagIndex] ?? null,
        resultCount: items.length,
        resultIndex,
      };
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      tagRun += 1;
      open = false;
      dom.closeBtn?.removeEventListener?.('click', onCloseClick);
      drawerRoot.removeEventListener?.('click', onBackdropClick);
      tags = [];
      tagButtons = [];
      items = [];
      resultCards = [];
    },
  };
}
