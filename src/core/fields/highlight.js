import { UI_IDS } from '../constants.js';
import { getSettings } from '../storage.js';
import { NARRATIVE_STYLES } from '../narrative-styles.js';

let inlineRewriteEl = null;
let currentFocusedNarrativeField = null;
let inlineRewriteCleanup = null;

export function scrollToField(element) {
  try {
    if (!element || !element.isConnected) return;
    element.scrollIntoView({
      behavior: 'smooth',
      block: 'center',
      inline: 'nearest',
    });
  } catch {
    try {
      element?.scrollIntoView?.(true);
    } catch {}
  }
}

export function highlightActiveField(element) {
  try {
    if (!element || !element.isConnected) return;
    element.style.transition = 'box-shadow 0.2s ease, outline 0.2s ease';
    element.style.outline = '2px solid #62C8FF';
    element.style.outlineOffset = '2px';
  } catch {}
}

export function highlightVerifiedField(element) {
  try {
    if (!element || !element.isConnected) return;
    element.style.outline = '2px solid #52D98C';
    element.style.outlineOffset = '2px';

    setTimeout(() => {
      try {
        if (element && element.isConnected) {
          element.style.outline = '';
          element.style.outlineOffset = '';
        }
      } catch {}
    }, 2000);
  } catch {}
}

export function highlightFailedField(element) {
  try {
    if (!element || !element.isConnected) return;
    element.style.outline = '2px solid #F06A6A';
    element.style.outlineOffset = '2px';
  } catch {}
}

export function clearHighlights(elements = []) {
  for (const el of elements) {
    try {
      if (el && el.isConnected) {
        el.style.outline = '';
        el.style.outlineOffset = '';
      }
    } catch {}
  }
}

const BADGE_ICONS = {
  spark: `<svg class="kr-rewrite-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/>
    <path d="M5 3v4"/><path d="M19 17v4"/><path d="M3 5h4"/><path d="M17 19h4"/>
  </svg>`,
  spin: `<svg class="kr-rewrite-icon kr-spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
    <path d="M21 12a9 9 0 1 1-6.219-8.56"/>
  </svg>`,
  check: `<svg class="kr-rewrite-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <polyline points="20 6 9 17 4 12"/>
  </svg>`,
  error: `<svg class="kr-rewrite-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
  </svg>`,
};

/**
 * Attaches a floating "Rewrite with AI" badge near focused narrative fields.
 * Uses Shadow DOM and explicit CSS properties to prevent host page styles
 * (e.g. Ashby's global `div { line-height: 0 }` rule) from collapsing the badge.
 */
export function initInlineRewriteBadge(onRewriteClick, canRewrite = () => true) {
  if (document.getElementById(UI_IDS.INLINE_REWRITE)) {
    return;
  }

  inlineRewriteEl = document.createElement('div');
  inlineRewriteEl.id = UI_IDS.INLINE_REWRITE;
  inlineRewriteEl.style.cssText = `
    position: absolute !important;
    display: none !important;
    z-index: 2147483645 !important;
    line-height: normal !important;
    margin: 0 !important;
    padding: 0 !important;
    border: 0 !important;
    box-sizing: border-box !important;
    opacity: 0;
    transform: translateY(4px);
    transition: opacity 0.15s ease, transform 0.15s ease;
    pointer-events: auto !important;
  `;

  const shadow = inlineRewriteEl.attachShadow
    ? inlineRewriteEl.attachShadow({ mode: 'open' })
    : inlineRewriteEl;

  const styleEl = document.createElement('style');
  styleEl.textContent = `
    @keyframes kr-spin {
      0% { transform: rotate(0deg); }
      100% { transform: rotate(360deg); }
    }
    .kr-rewrite-controls {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 4px;
      max-width: calc(100vw - 16px); font: 11px/normal -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    .kr-style-label {
      display: inline-flex; align-items: center; gap: 4px; box-sizing: border-box;
      padding: 3px 6px; background: #fffefa; color: #20231c; border: 1px solid #777d6d; border-radius: 9px;
    }
    .kr-style-select {
      color-scheme: light; background: #fffefa; color: #20231c; border: 0;
      min-width: 0; max-width: 160px; font: inherit; line-height: normal;
    }
    .kr-rewrite-btn:focus-visible, .kr-style-select:focus-visible { outline: 2px solid #496b18; outline-offset: 2px; }
    .kr-rewrite-btn {
      all: initial;
      display: inline-flex !important;
      align-items: center !important;
      gap: 6px !important;
      height: 26px !important;
      box-sizing: border-box !important;
      padding: 0 10px !important;
      background: #c5f55a !important;
      color: #20231c !important;
      border: 1px solid transparent !important;
      border-radius: 9px !important;
      font-family: 'Kareer Geist', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
      font-size: 11px !important;
      font-weight: 650 !important;
      line-height: 1 !important;
      cursor: pointer !important;
      user-select: none !important;
      box-shadow: 0 10px 24px -18px #353b2850 !important;
      white-space: nowrap !important;
      transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
    }
    .kr-rewrite-btn:hover {
      background: #b6ea45 !important;
      color: #20231c !important;
    }
    .kr-rewrite-btn:active {
      transform: translateY(0) scale(0.98);
    }
    .kr-rewrite-icon {
      width: 12px !important;
      height: 12px !important;
      color: #385008 !important;
      flex-shrink: 0 !important;
      display: block !important;
    }
    .kr-spin {
      animation: kr-spin 0.8s linear infinite !important;
    }
    .kr-rewrite-btn[data-state="loading"] {
      pointer-events: none !important;
      background: #efeee6 !important;
      color: #51564a !important;
      cursor: wait !important;
    }
    .kr-rewrite-btn[data-state="success"] {
      background: #e3efcf !important;
      color: #3b5918 !important;
    }
    .kr-rewrite-btn[data-state="success"] .kr-rewrite-icon {
      color: #3b5918 !important;
    }
    .kr-rewrite-btn[data-state="error"] {
      background: #fdf2ed !important;
      color: #9a3412 !important;
    }
    .kr-rewrite-btn[data-state="error"] .kr-rewrite-icon {
      color: #9a3412 !important;
    }
  `;
  shadow.appendChild(styleEl);

  const controls = document.createElement('div');
  controls.className = 'kr-rewrite-controls';
  const styleLabel = document.createElement('label');
  styleLabel.className = 'kr-style-label';
  styleLabel.textContent = 'Writing style';
  const styleSelect = document.createElement('select');
  styleSelect.className = 'kr-style-select';
  for (const style of NARRATIVE_STYLES) {
    const option = document.createElement('option');
    option.value = style.id;
    option.textContent = style.label;
    styleSelect.append(option);
  }
  styleSelect.value = getSettings().narrativeStyle;
  styleLabel.append(styleSelect);
  controls.append(styleLabel);
  shadow.append(controls);
  let rewriting = false;

  const btn = document.createElement('button');
  btn.className = 'kr-rewrite-btn';
  btn.type = 'button';
  btn.setAttribute('data-state', 'idle');

  const iconSpan = document.createElement('span');
  iconSpan.style.display = 'contents';
  iconSpan.innerHTML = BADGE_ICONS.spark;

  const labelSpan = document.createElement('span');
  labelSpan.textContent = 'Rewrite with AI';

  btn.append(iconSpan, labelSpan);
  controls.appendChild(btn);

  function setBadgeState(state, customLabel) {
    if (!btn) return;
    btn.setAttribute('data-state', state);
    btn.disabled = rewriting || state === 'loading';
    styleSelect.disabled = btn.disabled;
    const icons = {
      loading: BADGE_ICONS.spin,
      success: BADGE_ICONS.check,
      error: BADGE_ICONS.error,
    };
    iconSpan.innerHTML = icons[state] || BADGE_ICONS.spark;

    const defaultLabels = {
      loading: 'Rewriting...',
      success: 'Rewritten ✓',
      error: 'Rewrite failed',
    };
    labelSpan.textContent = customLabel || defaultLabels[state] || 'Rewrite with AI';
  }

  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (rewriting || !currentFocusedNarrativeField || typeof onRewriteClick !== 'function') return;
    if (!canRewrite()) {
      currentFocusedNarrativeField = null;
      hideRewriteBadge();
      return;
    }
    const field = currentFocusedNarrativeField;
    rewriting = true;
    setBadgeState('loading');
    const updateState = (state, label) => {
      if (currentFocusedNarrativeField === field) setBadgeState(state, label);
    };
    let result;
    try { result = onRewriteClick(field, updateState, styleSelect.value); }
    catch { updateState('error'); }
    Promise.resolve(result).catch(() => {
      updateState('error');
    }).finally(() => {
      rewriting = false;
      if (currentFocusedNarrativeField !== field || btn.dataset.state === 'loading') setBadgeState('idle');
      else { btn.disabled = false; styleSelect.disabled = false; }
    });
  });

  document.body.appendChild(inlineRewriteEl);

  const badge = inlineRewriteEl;
  const badgeDocument = document;
  let focusTimer = null;
  const onFocusIn = (e) => {
    const target = e.target;
    if (!target || typeof target.getAttribute !== 'function') return;
    if (target.tagName === 'TEXTAREA' || target.getAttribute('contenteditable') === 'true') {
      if (!canRewrite()) {
        currentFocusedNarrativeField = null;
        hideRewriteBadge();
        return;
      }
      if (currentFocusedNarrativeField !== target) {
        styleSelect.value = getSettings().narrativeStyle;
        setBadgeState(rewriting ? 'loading' : 'idle');
      }
      currentFocusedNarrativeField = target;
      positionRewriteBadge(target);
    }
  };

  const onFocusOut = () => {
    clearTimeout(focusTimer);
    focusTimer = setTimeout(() => {
      if (inlineRewriteEl !== badge) return;
      const isHovered = inlineRewriteEl?.matches(':hover') || btn?.matches(':hover');
      if (badgeDocument.activeElement !== currentFocusedNarrativeField && badgeDocument.activeElement !== badge && !isHovered) {
        hideRewriteBadge();
      }
    }, 250);
  };
  const reposition = () => {
    if (badge.style.display !== 'none') positionRewriteBadge(currentFocusedNarrativeField);
  };
  window.addEventListener('resize', reposition);
  window.addEventListener('scroll', reposition, true);
  badgeDocument.addEventListener('focusin', onFocusIn);
  badgeDocument.addEventListener('focusout', onFocusOut);
  inlineRewriteCleanup = () => {
    clearTimeout(focusTimer);
    window.removeEventListener('resize', reposition);
    window.removeEventListener('scroll', reposition, true);
    badgeDocument.removeEventListener('focusin', onFocusIn);
    badgeDocument.removeEventListener('focusout', onFocusOut);
  };
}

export function destroyInlineRewriteBadge() {
  inlineRewriteCleanup?.();
  inlineRewriteCleanup = null;
  inlineRewriteEl?.remove();
  inlineRewriteEl = null;
  currentFocusedNarrativeField = null;
}

function positionRewriteBadge(target) {
  if (!inlineRewriteEl || !target) return;

  const rect = target.getBoundingClientRect();
  inlineRewriteEl.style.setProperty('display', 'block', 'important');
  const size = inlineRewriteEl.getBoundingClientRect();
  const top = window.scrollY + rect.top - size.height - 6;
  const viewportLeft = Math.max(8, Math.min(rect.right - size.width, window.innerWidth - size.width - 8));
  inlineRewriteEl.style.setProperty('top', `${Math.max(window.scrollY + 8, top)}px`, 'important');
  inlineRewriteEl.style.setProperty('left', `${window.scrollX + viewportLeft}px`, 'important');

  const badge = inlineRewriteEl;
  requestAnimationFrame(() => {
    if (inlineRewriteEl !== badge || currentFocusedNarrativeField !== target) return;
    badge.style.opacity = '1';
    badge.style.transform = 'translateY(0)';
  });
}

function hideRewriteBadge() {
  if (!inlineRewriteEl) return;
  inlineRewriteEl.style.opacity = '0';
  inlineRewriteEl.style.transform = 'translateY(4px)';
  const badge = inlineRewriteEl;
  setTimeout(() => {
    if (inlineRewriteEl === badge && inlineRewriteEl.style.opacity === '0') {
      inlineRewriteEl.style.setProperty('display', 'none', 'important');
    }
  }, 150);
}

