// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP Day View modal for creating and editing Cronometer diary notes
 * (multi-line note text, meal group selector, and optional HH:MM timestamp with
 * current-time default on add and one-click Clear button).
 * Docs:
 * - ARIA dialog role: https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Roles/dialog_role
 * - HTMLTextAreaElement: https://developer.mozilla.org/en-US/docs/Web/API/HTMLTextAreaElement
 * - HTMLInputElement (time): https://developer.mozilla.org/en-US/docs/Web/HTML/Element/input/time
 */

import { escapeHtml } from '../shared/validation.ts';
import { CalendarDate } from './calendarPanel.ts';
import { formatFullDisplayDate } from './dayView.ts';
import { DayMealGroupOption } from './directApiClient.ts';
import {
  capturePreviouslyFocusedElement,
  formatCurrentLocalTimeHm as formatLocalTimeHm,
  MODAL_SYSTEM_FONT_STACK,
  MODAL_Z_INDEX,
  normalizeTimeToHm,
  restoreFocusSafely,
} from './modalShared.ts';
import { ThemeMode } from './types.ts';

export { formatLocalTimeHm };

export const DAY_NOTE_MODAL_ID = 'cronometer-sc-day-note-modal';
const DAY_NOTE_STYLE_ID = 'cronometer-sc-day-note-style';

export type DayNoteModalMode = 'add' | 'edit';

export interface DayNoteSubmitPayload {
  mode: DayNoteModalMode;
  /** Existing GWT base-64 note ID when editing; null when adding. */
  entryId: string | null;
  text: string;
  group: number;
  /** Preserved order when staying in the same group; appended nextOrder when adding or moving groups. */
  order: number;
  /** Normalized "HH:MM" or empty string when cleared. */
  time: string;
}

export interface DayNoteModalContext {
  mode: DayNoteModalMode;
  date: CalendarDate;
  theme: ThemeMode;
  mealGroups: DayMealGroupOption[];
  initialGroupIndex: number;
  initialOrder: number;
  initialText?: string;
  /** Optional "HH:MM" override; on 'add', defaults to current local HH:MM when undefined. */
  initialTime?: string;
  entryId?: string | null;
  onSubmit(payload: DayNoteSubmitPayload): Promise<void>;
  onRequestDelete?(): void;
}

export interface DayNoteModalPort {
  open(ctx: DayNoteModalContext): void;
  setTheme(theme: ThemeMode): void;
  close(): void;
  isOpen(): boolean;
  dispose(): void;
}

function buildNoteModalCss(): string {
  return `
    #${DAY_NOTE_MODAL_ID} {
      position: fixed;
      inset: 0;
      z-index: ${MODAL_Z_INDEX.crudDialog};
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      background: rgba(15, 23, 42, 0.56);
      font-family: ${MODAL_SYSTEM_FONT_STACK};
      box-sizing: border-box;
      user-select: text;
    }

    #${DAY_NOTE_MODAL_ID}[data-theme="light"] {
      --dn-bg: #ffffff;
      --dn-bg-subtle: #f8fafc;
      --dn-border: #cbd5e1;
      --dn-border-soft: #e2e8f0;
      --dn-text: #0f172a;
      --dn-text-muted: #475569;
      --dn-accent: #2563eb;
      --dn-accent-hover: #1d4ed8;
      --dn-red: #dc2626;
      --dn-red-bg: #fef2f2;
      --dn-red-border: #fecaca;
    }

    #${DAY_NOTE_MODAL_ID}[data-theme="dark"] {
      --dn-bg: #0f172a;
      --dn-bg-subtle: #1e293b;
      --dn-border: #334155;
      --dn-border-soft: #1e293b;
      --dn-text: #f8fafc;
      --dn-text-muted: #94a3b8;
      --dn-accent: #3b82f6;
      --dn-accent-hover: #2563eb;
      --dn-red: #ef4444;
      --dn-red-bg: #450a0a;
      --dn-red-border: #991b1b;
    }

    .sc-dn-dialog {
      width: min(520px, 96vw);
      max-height: 90vh;
      display: flex;
      flex-direction: column;
      background: var(--dn-bg);
      color: var(--dn-text);
      border: 1px solid var(--dn-border);
      border-radius: 10px;
      box-shadow: 0 22px 60px rgba(0, 0, 0, 0.34);
      overflow: hidden;
    }

    .sc-dn-header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
      padding: 14px 18px;
      border-bottom: 1px solid var(--dn-border-soft);
      background: var(--dn-bg-subtle);
    }

    .sc-dn-title {
      font-size: 15px;
      font-weight: 600;
      color: var(--dn-text);
      line-height: 1.3;
    }

    .sc-dn-subtitle {
      font-size: 12px;
      color: var(--dn-text-muted);
      margin-top: 2px;
    }

    .sc-dn-close {
      background: transparent;
      border: 1px solid var(--dn-border);
      border-radius: 6px;
      color: var(--dn-text-muted);
      width: 28px;
      height: 28px;
      font-size: 16px;
      line-height: 1;
      cursor: pointer;
      flex-shrink: 0;
    }

    .sc-dn-close:hover {
      color: var(--dn-text);
      border-color: var(--dn-accent);
    }

    .sc-dn-body {
      padding: 16px 18px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }

    .sc-dn-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
    }

    .sc-dn-field {
      display: flex;
      flex-direction: column;
      gap: 5px;
      min-width: 0;
    }

    .sc-dn-label {
      font-size: 12px;
      font-weight: 600;
      color: var(--dn-text-muted);
    }

    .sc-dn-textarea,
    .sc-dn-input,
    .sc-dn-select {
      width: 100%;
      box-sizing: border-box;
      padding: 8px 10px;
      border: 1px solid var(--dn-border);
      border-radius: 6px;
      background: var(--dn-bg);
      color: var(--dn-text);
      font-size: 13px;
      font-family: inherit;
      outline: none;
    }

    .sc-dn-textarea {
      min-height: 112px;
      resize: vertical;
      line-height: 1.45;
    }

    .sc-dn-textarea:focus,
    .sc-dn-input:focus,
    .sc-dn-select:focus {
      border-color: var(--dn-accent);
      box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.16);
    }

    .sc-dn-time-row {
      display: flex;
      gap: 6px;
      align-items: center;
    }

    .sc-dn-hint {
      font-size: 11.5px;
      color: var(--dn-text-muted);
    }

    .sc-dn-error {
      padding: 8px 10px;
      border-radius: 6px;
      border: 1px solid var(--dn-red-border);
      background: var(--dn-red-bg);
      color: var(--dn-red);
      font-size: 12px;
      line-height: 1.4;
    }

    .sc-dn-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 12px 18px;
      border-top: 1px solid var(--dn-border-soft);
      background: var(--dn-bg-subtle);
      flex-wrap: wrap;
    }

    .sc-dn-footer-group {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .sc-dn-btn {
      padding: 7px 13px;
      border-radius: 6px;
      border: 1px solid var(--dn-border);
      background: var(--dn-bg);
      color: var(--dn-text);
      font-size: 12.5px;
      font-weight: 500;
      cursor: pointer;
    }

    .sc-dn-btn:hover:not(:disabled) {
      border-color: var(--dn-accent);
    }

    .sc-dn-btn:disabled {
      opacity: 0.55;
      cursor: not-allowed;
    }

    .sc-dn-btn-primary {
      background: var(--dn-accent);
      border-color: var(--dn-accent);
      color: #ffffff;
      font-weight: 600;
    }

    .sc-dn-btn-primary:hover:not(:disabled) {
      background: var(--dn-accent-hover);
      border-color: var(--dn-accent-hover);
    }

    .sc-dn-btn-danger-outline {
      background: transparent;
      border-color: var(--dn-red-border);
      color: var(--dn-red);
    }

    .sc-dn-btn-danger-outline:hover:not(:disabled) {
      background: var(--dn-red-bg);
      border-color: var(--dn-red);
    }

    .sc-dn-btn:focus-visible,
    .sc-dn-close:focus-visible {
      outline: 2px solid var(--dn-accent);
      outline-offset: 2px;
    }
  `;
}

function ensureNoteModalStyles(): void {
  if (document.getElementById(DAY_NOTE_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = DAY_NOTE_STYLE_ID;
  style.textContent = buildNoteModalCss();
  document.head.appendChild(style);
}

/**
 * OOP dialog controller for adding and editing Cronometer diary notes.
 * Mounts its overlay on open and removes it completely on close so global modal
 * guards (`document.getElementById(DAY_NOTE_MODAL_ID)`) stay exact.
 */
export class DayNoteModal implements DayNoteModalPort {
  private overlayEl: HTMLDivElement | null = null;
  private ctx: DayNoteModalContext | null = null;
  private noteText = '';
  private selectedGroupIndex = 0;
  private timeStr = '';
  private submitting = false;
  private errorText: string | null = null;
  private previouslyFocusedEl: HTMLElement | null = null;
  private keydownHandler: ((ev: KeyboardEvent) => void) | null = null;

  public open(ctx: DayNoteModalContext): void {
    const prevFocus = this.previouslyFocusedEl ?? capturePreviouslyFocusedElement();
    this.close(false);
    this.previouslyFocusedEl = prevFocus;
    ensureNoteModalStyles();

    this.ctx = ctx;
    this.noteText = ctx.initialText ?? '';
    this.selectedGroupIndex = ctx.initialGroupIndex;
    this.timeStr =
      ctx.initialTime !== undefined
        ? normalizeTimeToHm(ctx.initialTime)
        : ctx.mode === 'add'
          ? formatLocalTimeHm()
          : '';
    this.submitting = false;
    this.errorText = null;

    const div = document.createElement('div');
    div.id = DAY_NOTE_MODAL_ID;
    div.dataset.theme = ctx.theme;
    div.setAttribute('role', 'dialog');
    div.setAttribute('aria-modal', 'true');
    div.setAttribute('aria-label', ctx.mode === 'edit' ? 'Edit Diary Note' : 'Add Diary Note');
    div.addEventListener('click', (ev) => {
      if (ev.target === div && !this.submitting) {
        this.close();
      }
    });
    document.body.appendChild(div);
    this.overlayEl = div;

    this.keydownHandler = (ev: KeyboardEvent): void => {
      if (!this.isOpen()) return;
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        if (!this.submitting) this.close();
      } else if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
        ev.preventDefault();
        ev.stopPropagation();
        void this.handleSubmit();
      }
    };
    window.addEventListener('keydown', this.keydownHandler, true);

    this.render();
    this.focusTextarea();
  }

  public setTheme(theme: ThemeMode): void {
    if (this.ctx) {
      this.ctx = { ...this.ctx, theme };
    }
    if (this.overlayEl) {
      this.overlayEl.dataset.theme = theme;
    }
  }

  public close(restoreFocus = true): void {
    if (this.keydownHandler) {
      window.removeEventListener('keydown', this.keydownHandler, true);
      this.keydownHandler = null;
    }
    this.ctx = null;
    this.submitting = false;
    this.errorText = null;
    if (this.overlayEl) {
      this.overlayEl.remove();
      this.overlayEl = null;
    }
    const prevFocus = this.previouslyFocusedEl;
    this.previouslyFocusedEl = null;
    if (restoreFocus) {
      restoreFocusSafely(prevFocus);
    }
  }

  public isOpen(): boolean {
    return this.overlayEl !== null && this.ctx !== null;
  }

  public dispose(): void {
    this.close(false);
    document.getElementById(DAY_NOTE_STYLE_ID)?.remove();
  }

  private focusTextarea(): void {
    const textarea = this.overlayEl?.querySelector<HTMLTextAreaElement>('#sc-dn-text-input');
    if (textarea) {
      textarea.focus();
      const end = textarea.value.length;
      textarea.setSelectionRange(end, end);
    }
  }

  private render(): void {
    if (!this.overlayEl || !this.ctx) return;
    const ctx = this.ctx;
    const isEdit = ctx.mode === 'edit';
    const title = isEdit ? 'Edit Diary Note' : 'Add Diary Note';

    const groupOptions = ctx.mealGroups.some((g) => g.index === this.selectedGroupIndex)
      ? ctx.mealGroups
      : [
          ...ctx.mealGroups,
          {
            index: this.selectedGroupIndex,
            label: `Group ${this.selectedGroupIndex}`,
            nextOrder: ctx.initialOrder,
          },
        ];

    const groupOptionsHtml = groupOptions
      .map(
        (g) =>
          `<option value="${g.index}" ${g.index === this.selectedGroupIndex ? 'selected' : ''}>${escapeHtml(
            g.label
          )}</option>`
      )
      .join('');

    this.overlayEl.innerHTML = `
      <div class="sc-dn-dialog">
        <div class="sc-dn-header">
          <div>
            <div class="sc-dn-title">${escapeHtml(title)}</div>
            <div class="sc-dn-subtitle">${escapeHtml(formatFullDisplayDate(ctx.date))}</div>
          </div>
          <button type="button" class="sc-dn-close" id="sc-dn-close-btn" aria-label="Close" ${this.submitting ? 'disabled' : ''}>×</button>
        </div>

        <form id="sc-dn-form" style="display: flex; flex-direction: column; min-height: 0;">
          <div class="sc-dn-body">
            <label class="sc-dn-field">
              <span class="sc-dn-label">Note</span>
              <textarea
                id="sc-dn-text-input"
                class="sc-dn-textarea"
                placeholder="Write a diary note…"
                ${this.submitting ? 'disabled' : ''}
                required
              >${escapeHtml(this.noteText)}</textarea>
            </label>

            <div class="sc-dn-grid">
              <label class="sc-dn-field">
                <span class="sc-dn-label">Meal Group</span>
                <select id="sc-dn-group-select" class="sc-dn-select" ${this.submitting ? 'disabled' : ''}>
                  ${groupOptionsHtml}
                </select>
              </label>

              <div class="sc-dn-field">
                <label class="sc-dn-label" for="sc-dn-time-input">Time (optional)</label>
                <div class="sc-dn-time-row">
                  <input
                    type="time"
                    id="sc-dn-time-input"
                    class="sc-dn-input"
                    value="${escapeHtml(this.timeStr)}"
                    ${this.submitting ? 'disabled' : ''}
                  />
                  <button type="button" class="sc-dn-btn" id="sc-dn-clear-time-btn" title="Clear timestamp"${this.timeStr ? '' : ' hidden'}${this.submitting ? ' disabled' : ''}>Clear</button>
                </div>
              </div>
            </div>

            <div class="sc-dn-hint">Press Ctrl+Enter to save or Esc to cancel.</div>
            ${this.errorText ? `<div class="sc-dn-error" role="alert">${escapeHtml(this.errorText)}</div>` : ''}
          </div>

          <div class="sc-dn-footer">
            <div class="sc-dn-footer-group">
              ${
                isEdit && ctx.onRequestDelete
                  ? `<button type="button" class="sc-dn-btn sc-dn-btn-danger-outline" id="sc-dn-delete-btn" ${this.submitting ? 'disabled' : ''}>Delete Note…</button>`
                  : ''
              }
            </div>
            <div class="sc-dn-footer-group">
              <button type="button" class="sc-dn-btn" id="sc-dn-cancel-btn" ${this.submitting ? 'disabled' : ''}>Cancel</button>
              <button type="submit" class="sc-dn-btn sc-dn-btn-primary" id="sc-dn-save-btn" ${this.submitting ? 'disabled' : ''}>
                ${this.submitting ? 'Saving…' : isEdit ? 'Save Changes' : 'Add Note'}
              </button>
            </div>
          </div>
        </form>
      </div>
    `;

    this.bindEvents();
  }

  private bindEvents(): void {
    const root = this.overlayEl;
    if (!root || !this.ctx) return;
    const ctx = this.ctx;

    root.querySelector('#sc-dn-close-btn')?.addEventListener('click', () => {
      if (!this.submitting) this.close();
    });
    root.querySelector('#sc-dn-cancel-btn')?.addEventListener('click', () => {
      if (!this.submitting) this.close();
    });
    root.querySelector('#sc-dn-delete-btn')?.addEventListener('click', () => {
      if (this.submitting || !ctx.onRequestDelete) return;
      const onDelete = ctx.onRequestDelete;
      this.close(false);
      onDelete();
    });

    const textInput = root.querySelector<HTMLTextAreaElement>('#sc-dn-text-input');
    textInput?.addEventListener('input', () => {
      this.noteText = textInput.value;
    });

    const groupSelect = root.querySelector<HTMLSelectElement>('#sc-dn-group-select');
    groupSelect?.addEventListener('change', () => {
      const nextGroup = Number.parseInt(groupSelect.value, 10);
      if (Number.isInteger(nextGroup) && nextGroup >= 0) {
        this.selectedGroupIndex = nextGroup;
      }
    });

    const timeInput = root.querySelector<HTMLInputElement>('#sc-dn-time-input');
    const clearTimeBtn = root.querySelector<HTMLButtonElement>('#sc-dn-clear-time-btn');
    timeInput?.addEventListener('input', () => {
      this.timeStr = timeInput.value;
      if (clearTimeBtn) {
        clearTimeBtn.hidden = this.timeStr.length === 0;
      }
    });

    clearTimeBtn?.addEventListener('click', () => {
      this.timeStr = '';
      if (timeInput) {
        timeInput.value = '';
        timeInput.focus();
      }
      clearTimeBtn.hidden = true;
    });

    const form = root.querySelector<HTMLFormElement>('#sc-dn-form');
    form?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      void this.handleSubmit();
    });
  }

  private async handleSubmit(): Promise<void> {
    if (!this.ctx || this.submitting) return;
    const ctx = this.ctx;
    const trimmed = this.noteText.trim();
    if (!trimmed) {
      this.errorText = 'Please enter note text before saving.';
      this.render();
      this.focusTextarea();
      return;
    }

    const movedGroup = ctx.mode === 'add' || this.selectedGroupIndex !== ctx.initialGroupIndex;
    const targetGroupMeta = ctx.mealGroups.find((g) => g.index === this.selectedGroupIndex);
    const nextOrder = movedGroup ? (targetGroupMeta?.nextOrder ?? 1) : ctx.initialOrder;

    this.submitting = true;
    this.errorText = null;
    this.render();

    try {
      await ctx.onSubmit({
        mode: ctx.mode,
        entryId: ctx.mode === 'edit' ? (ctx.entryId ?? null) : null,
        text: trimmed,
        group: this.selectedGroupIndex,
        order: nextOrder,
        time: normalizeTimeToHm(this.timeStr),
      });
      if (this.ctx !== ctx || !this.overlayEl) return;
      this.close();
    } catch (err) {
      if (this.ctx !== ctx || !this.overlayEl) return;
      this.submitting = false;
      this.errorText =
        err instanceof Error ? err.message : 'Could not save diary note in Cronometer.';
      this.render();
    }
  }
}
