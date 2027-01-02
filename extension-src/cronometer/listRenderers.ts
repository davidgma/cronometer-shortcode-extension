// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure DOM list renderers for the Cronometer sidebar glossary,
 * shortcodes manager, food mappings, excluded drinks, and trimmed endings lists,
 * with semantic theme classes for crisp Light/Dark contrast and responsive cards.
 * Docs:
 * - DOM Elements: https://developer.mozilla.org/en-US/docs/Web/API/Document/createElement
 */

import { escapeHtml } from '../shared/validation.ts';
import { MappingsMap, ShortcodesMap } from './types.ts';

/**
 * Extracts the alphabetic prefix from the last space-separated command token
 * (returning "" as soon as a trailing space is entered so multi-item commands work smoothly).
 */
export function extractLastTokenPrefix(inputVal: string): string {
  if (!inputVal || inputVal.endsWith(' ')) return '';
  const tokens = inputVal.split(/\s+/);
  const lastToken = tokens[tokens.length - 1];
  if (!lastToken) return '';
  const codeMatch = lastToken.match(/[a-z]+/i);
  const invalidChars = lastToken.replace(/[a-z0-9.]/gi, '');
  return codeMatch && !invalidChars ? codeMatch[0].toLowerCase() : '';
}

/**
 * Renders the Log Food glossary with responsive cards, semantic Light/Dark classes,
 * dynamic count heading, last-token prefix matching, and dedicated "⚡ Autolog" buttons.
 */
export function renderGlossaryList(params: {
  container: HTMLElement;
  headingEl: HTMLElement | null;
  shortcodes: ShortcodesMap;
  inputVal: string;
  onRunCode: (code: string) => void;
}): void {
  const { container, headingEl, shortcodes, inputVal, onRunCode } = params;
  container.innerHTML = '';

  const lookupPrefix = extractLastTokenPrefix(inputVal);
  const allCodes = Object.keys(shortcodes).sort();
  const codes = lookupPrefix
    ? allCodes.filter((code) => code.startsWith(lookupPrefix))
    : allCodes;

  if (headingEl) {
    headingEl.textContent = lookupPrefix
      ? `Matching Shortcodes (${codes.length})`
      : `My Registered Shortcodes (${allCodes.length})`;
  }

  if (codes.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'sc-glossary-empty';
    empty.style.cssText =
      'font-size: 11px; font-style: italic; text-align: center; padding: 12px;' +
      (lookupPrefix ? ' color: #94a3b8;' : ' color: #64748b;');
    empty.textContent = lookupPrefix
      ? `No registered shortcodes match typing search "${lookupPrefix}".`
      : 'No shortcuts saved yet.';
    container.appendChild(empty);
    return;
  }

  const frag = document.createDocumentFragment();
  for (const code of codes) {
    const data = shortcodes[code];
    const qty = data.defaultQuantity ?? data.baseQuantity ?? 1;

    const itemEl = document.createElement('div');
    itemEl.className = 'sc-glossary-card';
    Object.assign(itemEl.style, {
      backgroundColor: '#334155',
      padding: '8px 10px',
      borderRadius: '6px',
      display: 'flex',
      flexDirection: 'column',
      gap: '3px',
      fontSize: '12px',
      borderLeft: '3px solid #4caf50',
      minWidth: '0',
    });

    itemEl.innerHTML = `
      <div class="sc-glossary-header" style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 4px; min-width: 0;">
        <strong class="sc-glossary-code" style="font-family: 'JetBrains Mono', monospace; font-size: 13px; color: #4caf50;">${escapeHtml(code)}</strong>
        <span class="sc-glossary-qty" style="color: #cbd5e1; font-size: 10px;">${escapeHtml(qty)} ${escapeHtml(data.unit)}</span>
      </div>
      <div class="sc-glossary-name" style="color: #f1f5f9; text-overflow: ellipsis; overflow: hidden; white-space: nowrap; font-size: 11px; min-width: 0;" title="${escapeHtml(data.foodName)}">
        ${escapeHtml(data.foodName)}
      </div>
      <div class="sc-glossary-footer" style="display: flex; gap: 8px; justify-content: space-between; margin-top: 2px; border-top: 1px solid #475569; padding-top: 3px;">
        <button type="button" class="cronometer-sc-inject-btn" aria-label="Autolog ${escapeHtml(code)} (${escapeHtml(data.foodName)})" style="background: none; border: none; color: #4caf50; padding: 0; cursor: pointer; font-size: 10px; text-align: left; font-weight: 600;">⚡ Autolog</button>
      </div>
    `;

    itemEl.querySelector('.cronometer-sc-inject-btn')?.addEventListener('click', () => {
      onRunCode(code);
    });

    frag.appendChild(itemEl);
  }
  container.appendChild(frag);
}

/**
 * Compact v1.3.0 row actions (✏️ and ×) with non-blocking two-click delete confirmation
 * so the list stays uncluttered without using native window.confirm() popups.
 */
function createCompactRowActions(
  itemLabel: string,
  isConfirmingDelete: boolean,
  onEdit: () => void,
  onRequestDelete: () => void,
  onConfirmDelete: () => void
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.style.cssText = 'display: flex; gap: 4px; align-items: center; flex-shrink: 0;';

  const editBtn = document.createElement('button');
  editBtn.type = 'button';
  editBtn.title = 'Edit';
  editBtn.setAttribute('aria-label', `Edit ${itemLabel}`);
  editBtn.textContent = '✏️';
  editBtn.style.cssText =
    'background: none; border: none; color: #38bdf8; cursor: pointer; font-size: 12px; padding: 4px; line-height: 1;';
  editBtn.addEventListener('click', onEdit);

  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  if (isConfirmingDelete) {
    delBtn.title = 'Click again to confirm delete';
    delBtn.setAttribute('aria-label', `Confirm delete ${itemLabel}`);
    delBtn.textContent = 'Del?';
    delBtn.style.cssText =
      'background: #dc2626; border: none; color: #ffffff; cursor: pointer; font-size: 10px; font-weight: 600; padding: 2px 6px; border-radius: 3px; line-height: 1.3;';
    delBtn.addEventListener('click', onConfirmDelete);
  } else {
    delBtn.title = 'Delete';
    delBtn.setAttribute('aria-label', `Delete ${itemLabel}`);
    delBtn.innerHTML = '&times;';
    delBtn.style.cssText =
      'background: none; border: none; color: #ef4444; cursor: pointer; font-size: 15px; padding: 4px; line-height: 1;';
    delBtn.addEventListener('click', onRequestDelete);
  }

  wrap.appendChild(editBtn);
  wrap.appendChild(delBtn);
  return wrap;
}

export function renderManageShortcodesList(params: {
  container: HTMLElement;
  shortcodes: ShortcodesMap;
  codeFilter: string;
  nameFilter: string;
  editingKey: string | null;
  pendingDeleteKey: string | null;
  onEdit: (key: string) => void;
  onRequestDelete: (key: string) => void;
  onConfirmDelete: (key: string) => void;
}): void {
  const {
    container,
    shortcodes,
    codeFilter,
    nameFilter,
    editingKey,
    pendingDeleteKey,
    onEdit,
    onRequestDelete,
    onConfirmDelete,
  } = params;
  container.innerHTML = '';

  const cFilter = codeFilter.trim().toLowerCase();
  const nFilter = nameFilter.trim().toLowerCase();

  let codes = Object.keys(shortcodes).sort();
  if (cFilter) {
    codes = codes.filter((k) => k.toLowerCase().includes(cFilter));
  }
  if (nFilter) {
    codes = codes.filter((k) => shortcodes[k].foodName.toLowerCase().includes(nFilter));
  }

  if (codes.length === 0) {
    container.innerHTML =
      '<div class="sc-list-empty" style="color: #64748b; font-size: 11px; font-style: italic; text-align: center; padding: 12px;">No shortcuts saved yet.</div>';
    return;
  }

  const frag = document.createDocumentFragment();
  for (const code of codes) {
    const data = shortcodes[code];
    const qty = data.defaultQuantity ?? data.baseQuantity ?? 1;
    const div = document.createElement('div');
    div.className = 'sc-list-card';
    Object.assign(div.style, {
      backgroundColor: 'rgba(15, 23, 42, 0.25)',
      border: editingKey === code ? '1px solid #3b82f6' : '1px solid #334155',
      padding: '6px 8px',
      borderRadius: '4px',
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: '8px',
      minWidth: '0',
    });

    const info = document.createElement('div');
    info.style.cssText = 'min-width: 0; flex: 1;';
    info.innerHTML = `
      <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin-bottom: 2px;">
        <strong class="sc-glossary-code" style="font-family: 'JetBrains Mono', monospace; font-size: 12px; color: #4caf50;">${escapeHtml(code)}</strong>
        <span class="sc-list-sub" style="color: #94a3b8; font-size: 10px;">(${escapeHtml(qty)} ${escapeHtml(data.unit)})</span>
      </div>
      <div class="sc-list-title" style="font-size: 11px; color: #cbd5e1; text-overflow: ellipsis; overflow: hidden; white-space: nowrap;" title="${escapeHtml(data.foodName)}">${escapeHtml(data.foodName)}</div>
    `;

    div.appendChild(info);
    div.appendChild(
      createCompactRowActions(
        code,
        pendingDeleteKey === code,
        () => onEdit(code),
        () => onRequestDelete(code),
        () => onConfirmDelete(code)
      )
    );
    frag.appendChild(div);
  }
  container.appendChild(frag);
}

export function renderMappingsList(params: {
  container: HTMLElement;
  mappings: MappingsMap;
  sourceFilter: string;
  editingKey: string | null;
  pendingDeleteKey: string | null;
  onEdit: (key: string) => void;
  onRequestDelete: (key: string) => void;
  onConfirmDelete: (key: string) => void;
}): void {
  const {
    container,
    mappings,
    sourceFilter,
    editingKey,
    pendingDeleteKey,
    onEdit,
    onRequestDelete,
    onConfirmDelete,
  } = params;
  container.innerHTML = '';

  const filterVal = sourceFilter.trim().toLowerCase();
  let sourceKeys = Object.keys(mappings).sort();
  if (filterVal) {
    sourceKeys = sourceKeys.filter((k) => k.toLowerCase().includes(filterVal));
  }

  if (sourceKeys.length === 0) {
    container.innerHTML =
      '<div class="sc-list-empty" style="color: #64748b; font-size: 11px; font-style: italic; text-align: center; padding: 12px;">No mappings saved yet.</div>';
    return;
  }

  const frag = document.createDocumentFragment();
  for (const sourceKey of sourceKeys) {
    const targetName = mappings[sourceKey];
    const div = document.createElement('div');
    div.className = 'sc-list-card';
    Object.assign(div.style, {
      backgroundColor: 'rgba(15, 23, 42, 0.25)',
      border: editingKey === sourceKey ? '1px solid #3b82f6' : '1px solid #334155',
      padding: '6px 8px',
      borderRadius: '4px',
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: '8px',
      minWidth: '0',
    });

    const info = document.createElement('div');
    info.style.cssText = 'min-width: 0; flex: 1;';
    info.innerHTML = `
      <div class="sc-list-title" style="font-size: 11px; color: #cbd5e1; text-overflow: ellipsis; overflow: hidden; white-space: nowrap;" title="${escapeHtml(sourceKey)}">${escapeHtml(sourceKey)}</div>
      <div class="sc-list-sub" style="color: #94a3b8; font-size: 10px; margin-top: 2px; text-overflow: ellipsis; overflow: hidden; white-space: nowrap;" title="${escapeHtml(targetName)}">&rarr; ${escapeHtml(targetName)}</div>
    `;

    div.appendChild(info);
    div.appendChild(
      createCompactRowActions(
        sourceKey,
        pendingDeleteKey === sourceKey,
        () => onEdit(sourceKey),
        () => onRequestDelete(sourceKey),
        () => onConfirmDelete(sourceKey)
      )
    );
    frag.appendChild(div);
  }
  container.appendChild(frag);
}

export function renderSimpleStringList(params: {
  container: HTMLElement;
  items: readonly string[];
  filterVal: string;
  emptyText: string;
  monospacePill?: boolean;
  editingValue: string | null;
  pendingDeleteValue: string | null;
  onEdit: (val: string) => void;
  onRequestDelete: (val: string) => void;
  onConfirmDelete: (val: string) => void;
}): void {
  const {
    container,
    items,
    filterVal,
    emptyText,
    monospacePill = false,
    editingValue,
    pendingDeleteValue,
    onEdit,
    onRequestDelete,
    onConfirmDelete,
  } = params;
  container.innerHTML = '';

  const lowerFilter = filterVal.toLowerCase();
  const filtered = lowerFilter
    ? items.filter((item) => item.toLowerCase().includes(lowerFilter))
    : [...items];

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'sc-list-empty';
    empty.style.cssText =
      'color: #64748b; font-size: 11px; font-style: italic; text-align: center; padding: 12px;';
    empty.textContent = emptyText;
    container.appendChild(empty);
    return;
  }

  const frag = document.createDocumentFragment();
  for (const val of filtered) {
    const div = document.createElement('div');
    div.className = 'sc-list-card';
    Object.assign(div.style, {
      backgroundColor: 'rgba(15, 23, 42, 0.25)',
      border: editingValue === val ? '1px solid #3b82f6' : '1px solid #334155',
      padding: '6px 8px',
      borderRadius: '4px',
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: '8px',
      minWidth: '0',
    });

    const wrap = document.createElement('div');
    wrap.style.cssText = 'min-width: 0; flex: 1;';

    const label = document.createElement('div');
    label.className = monospacePill ? 'sc-list-pill' : 'sc-list-title';
    label.style.cssText = monospacePill
      ? "font-size: 11px; color: #cbd5e1; font-family: 'JetBrains Mono', monospace; background: #0f172a; padding: 2px 4px; border-radius: 3px; white-space: pre; overflow: hidden; text-overflow: ellipsis;"
      : 'font-size: 11px; color: #cbd5e1; text-overflow: ellipsis; overflow: hidden; white-space: nowrap;';
    label.textContent = val;
    label.title = val;
    wrap.appendChild(label);

    div.appendChild(wrap);
    div.appendChild(
      createCompactRowActions(
        val,
        pendingDeleteValue === val,
        () => onEdit(val),
        () => onRequestDelete(val),
        () => onConfirmDelete(val)
      )
    );
    frag.appendChild(div);
  }
  container.appendChild(frag);
}
