// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: OOP keyboard-first modal for setting a timestamp on selected Day View
 * items, defaulting to the nearest 5-minute mark with 1-click rounded 10-minute
 * preset buttons before and after, plus free-form 24-hour HH:MM entry.
 * Docs:
 * - HTMLInputElement.select(): https://developer.mozilla.org/en-US/docs/Web/API/HTMLInputElement/select
 * - KeyboardEvent: https://developer.mozilla.org/en-US/docs/Web/API/KeyboardEvent
 */

import { escapeHtml } from '../shared/validation.ts';
import { CalendarDate, formatShortDisplayDate } from './calendarPanel.ts';
import {
  computeTenMinuteTimestampPresets,
  formatHmsHhMm,
  parseFlexibleTimeInputToHms,
  ResolvedServingHms,
} from './dayServingTransfer.ts';
import {
  capturePreviouslyFocusedElement,
  MODAL_SYSTEM_FONT_STACK,
  MODAL_Z_INDEX,
  restoreFocusSafely,
} from './modalShared.ts';
import type { ThemeMode } from './types.ts';

export const DAY_TIMESTAMP_MODAL_ID = 'cronometer-sc-day-timestamp-modal';
const DAY_TIMESTAMP_STYLE_ID = 'cronometer-sc-day-timestamp-styles';

export interface DayTimestampModalOptions {
  date: CalendarDate;
  theme: ThemeMode;
  itemCount: number;
  itemNounSingular: string;
  itemNounPlural: string;
  now?: Date;
  /** Optional existing 24-hour HH:MM timestamp to pre-fill (e.g. when double-clicking a row's Time cell). */
  initialTime?: string;
  onConfirm: (hms: ResolvedServingHms) => void | Promise<void>;
}

export interface DayTimestampModalPort {
  open(options: DayTimestampModalOptions): void;
  setTheme(theme: ThemeMode): void;
  isOpen(): boolean;
  close(): void;
  dispose(): void;
}

/** Pure Light/Dark stylesheet for the Day Timestamp modal (exported for unit tests). */
export function buildDayTimestampModalCss(): string {
  return `
    #${DAY_TIMESTAMP_MODAL_ID} {
      --dts-bg: #ffffff;
      --dts-surface: #f8fafc;
      --dts-border: #cbd5e1;
      --dts-border-soft: #e2e8f0;
      --dts-text: #0f172a;
      --dts-muted: #64748b;
      --dts-blue: #2563eb;
      --dts-blue-hover: #1d4ed8;
      --dts-blue-soft: #eff6ff;
      --dts-blue-border: #93c5fd;
      --dts-green: #16a34a;
      --dts-green-hover: #15803d;
      --dts-danger: #dc2626;
      --dts-danger-soft: #fef2f2;
      position: fixed;
      inset: 0;
      z-index: ${MODAL_Z_INDEX.timestamp};
      background: rgba(15, 23, 42, 0.54);
      backdrop-filter: blur(2px);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 18px;
      font-family: ${MODAL_SYSTEM_FONT_STACK};
    }

    #${DAY_TIMESTAMP_MODAL_ID}[data-theme="dark"] {
      --dts-bg: #0f172a;
      --dts-surface: #1e293b;
      --dts-border: #334155;
      --dts-border-soft: #263449;
      --dts-text: #f1f5f9;
      --dts-muted: #94a3b8;
      --dts-blue: #3b82f6;
      --dts-blue-hover: #2563eb;
      --dts-blue-soft: #172554;
      --dts-blue-border: #1d4ed8;
      --dts-green: #22c55e;
      --dts-green-hover: #16a34a;
      --dts-danger: #f87171;
      --dts-danger-soft: #450a0a;
    }

    .sc-dts-card {
      width: min(460px, 94vw);
      background: var(--dts-bg);
      color: var(--dts-text);
      border: 1px solid var(--dts-border);
      border-radius: 10px;
      box-shadow: 0 24px 54px rgba(2, 6, 23, 0.42);
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    .sc-dts-header {
      padding: 13px 16px;
      background: var(--dts-surface);
      border-bottom: 1px solid var(--dts-border-soft);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }

    .sc-dts-title {
      margin: 0;
      font-size: 15px;
      font-weight: 700;
      color: var(--dts-text);
    }

    .sc-dts-subtitle {
      font-size: 12px;
      color: var(--dts-muted);
      margin-top: 2px;
    }

    .sc-dts-close {
      border: 1px solid var(--dts-border);
      background: var(--dts-bg);
      color: var(--dts-text);
      border-radius: 6px;
      width: 28px;
      height: 28px;
      cursor: pointer;
      font-size: 16px;
      line-height: 1;
      flex-shrink: 0;
    }

    .sc-dts-close:hover {
      background: var(--dts-surface);
    }

    .sc-dts-body {
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }

    .sc-dts-band {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .sc-dts-band-label {
      font-size: 11.5px;
      font-weight: 600;
      color: var(--dts-muted);
    }

    .sc-dts-preset-row {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 6px;
    }

    .sc-dts-preset-btn {
      padding: 7px 4px;
      border-radius: 7px;
      border: 1px solid var(--dts-border);
      background: var(--dts-surface);
      color: var(--dts-text);
      font-size: 13px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      cursor: pointer;
      transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;
    }

    .sc-dts-preset-btn:hover,
    .sc-dts-preset-btn:focus-visible {
      background: var(--dts-blue-soft);
      border-color: var(--dts-blue);
      color: var(--dts-blue);
      outline: 2px solid var(--dts-blue);
      outline-offset: 1px;
    }

    .sc-dts-btn:focus-visible,
    .sc-dts-close:focus-visible {
      outline: 2px solid var(--dts-blue);
      outline-offset: 1px;
    }

    .sc-dts-preset-empty {
      font-size: 12px;
      color: var(--dts-muted);
      font-style: italic;
    }

    .sc-dts-center-box {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 6px;
      padding: 12px;
      border: 1px solid var(--dts-blue-border);
      border-radius: 8px;
      background: var(--dts-blue-soft);
    }

    .sc-dts-input-label {
      font-size: 12px;
      font-weight: 600;
      color: var(--dts-text);
    }

    .sc-dts-input {
      width: 148px;
      padding: 8px 12px;
      border-radius: 7px;
      border: 2px solid var(--dts-blue);
      background: var(--dts-bg);
      color: var(--dts-text);
      font-size: 20px;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      text-align: center;
      letter-spacing: 0.04em;
      box-sizing: border-box;
    }

    .sc-dts-input:focus {
      outline: none;
      box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.22);
    }

    .sc-dts-hint {
      font-size: 11.5px;
      color: var(--dts-muted);
      text-align: center;
    }

    .sc-dts-error {
      display: none;
      padding: 8px 10px;
      border-radius: 6px;
      background: var(--dts-danger-soft);
      color: var(--dts-danger);
      font-size: 12px;
      font-weight: 600;
      text-align: center;
    }

    .sc-dts-error.is-visible {
      display: block;
    }

    .sc-dts-footer {
      padding: 12px 16px;
      background: var(--dts-surface);
      border-top: 1px solid var(--dts-border-soft);
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 8px;
    }

    .sc-dts-btn {
      padding: 7px 14px;
      border-radius: 7px;
      border: 1px solid var(--dts-border);
      background: var(--dts-bg);
      color: var(--dts-text);
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }

    .sc-dts-btn:hover {
      background: var(--dts-surface);
    }

    .sc-dts-btn-primary {
      background: var(--dts-green);
      border-color: var(--dts-green);
      color: #ffffff;
    }

    .sc-dts-btn-primary:hover {
      background: var(--dts-green-hover);
      border-color: var(--dts-green-hover);
    }
  `;
}

function ensureTimestampModalStyles(): void {
  if (document.getElementById(DAY_TIMESTAMP_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = DAY_TIMESTAMP_STYLE_ID;
  style.textContent = buildDayTimestampModalCss();
  (document.head || document.documentElement).appendChild(style);
}

/**
 * Interactive keyboard-first modal for applying a custom or quick-pick timestamp
 * to one or more selected diary rows.
 */
export class DayTimestampModal implements DayTimestampModalPort {
  private overlayEl: HTMLDivElement | null = null;
  private keydownHandler: ((ev: KeyboardEvent) => void) | null = null;
  private focusRafId: number | null = null;
  private returnFocusEl: HTMLElement | null = null;
  private currentTheme: ThemeMode = 'light';

  public isOpen(): boolean {
    return Boolean(this.overlayEl && this.overlayEl.isConnected);
  }

  public setTheme(theme: ThemeMode): void {
    this.currentTheme = theme;
    if (this.overlayEl) {
      this.overlayEl.setAttribute('data-theme', theme);
    }
  }

  public open(options: DayTimestampModalOptions): void {
    const prevFocus = this.isOpen() ? this.returnFocusEl : capturePreviouslyFocusedElement();
    this.close(false);
    this.returnFocusEl = prevFocus;
    ensureTimestampModalStyles();
    this.currentTheme = options.theme;

    const parsedInitial = options.initialTime
      ? parseFlexibleTimeInputToHms(options.initialTime)
      : null;
    const presetAnchorDate = parsedInitial
      ? new Date(2000, 0, 1, parsedInitial.hour, parsedInitial.minute, 0, 0)
      : (options.now ?? new Date());
    const presets = computeTenMinuteTimestampPresets(presetAnchorDate, 5);
    const initialInputValue = parsedInitial ? formatHmsHhMm(parsedInitial) : presets.defaultTime;
    const noun = options.itemCount === 1 ? options.itemNounSingular : options.itemNounPlural;
    const subtitle = `${options.itemCount} ${noun} · ${formatShortDisplayDate(options.date)}`;

    const renderPresetBand = (label: string, times: readonly string[]): string => {
      if (times.length === 0) {
        return `
          <div class="sc-dts-band">
            <div class="sc-dts-band-label">${escapeHtml(label)}</div>
            <div class="sc-dts-preset-empty">No 10-minute slots remaining on this day.</div>
          </div>
        `;
      }
      const buttons = times
        .map(
          (time) =>
            `<button type="button" class="sc-dts-preset-btn" data-dts-preset="${escapeHtml(time)}" title="Apply ${escapeHtml(time)} immediately">${escapeHtml(time)}</button>`
        )
        .join('');
      return `
        <div class="sc-dts-band">
          <div class="sc-dts-band-label">${escapeHtml(label)}</div>
          <div class="sc-dts-preset-row">${buttons}</div>
        </div>
      `;
    };

    const overlay = document.createElement('div');
    overlay.id = DAY_TIMESTAMP_MODAL_ID;
    overlay.setAttribute('data-theme', options.theme);
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'sc-dts-heading');

    overlay.innerHTML = `
      <form class="sc-dts-card" novalidate>
        <div class="sc-dts-header">
          <div>
            <h3 class="sc-dts-title" id="sc-dts-heading">Add Timestamp</h3>
            <div class="sc-dts-subtitle">${escapeHtml(subtitle)}</div>
          </div>
          <button type="button" class="sc-dts-close" data-dts-close aria-label="Close">×</button>
        </div>
        <div class="sc-dts-body">
          ${renderPresetBand('Earlier (10-minute intervals)', presets.earlierTimes)}
          <div class="sc-dts-center-box">
            <label class="sc-dts-input-label" for="sc-dts-time-input">Timestamp (24-hour HH:MM)</label>
            <input
              id="sc-dts-time-input"
              type="text"
              class="sc-dts-input"
              value="${escapeHtml(initialInputValue)}"
              inputmode="numeric"
              autocomplete="off"
              spellcheck="false"
              maxlength="8"
              placeholder="HH:MM"
            />
            <div class="sc-dts-hint">Press Enter to apply ${escapeHtml(initialInputValue)}, type a custom time, or click a quick-pick button.</div>
          </div>
          ${renderPresetBand('Later (10-minute intervals)', presets.laterTimes)}
          <div class="sc-dts-error" data-dts-error role="alert" aria-live="assertive"></div>
        </div>
        <div class="sc-dts-footer">
          <button type="button" class="sc-dts-btn" data-dts-close>Cancel (Esc)</button>
          <button type="submit" class="sc-dts-btn sc-dts-btn-primary">Apply (Enter)</button>
        </div>
      </form>
    `;

    const formEl = overlay.querySelector<HTMLFormElement>('form.sc-dts-card');
    const inputEl = overlay.querySelector<HTMLInputElement>('#sc-dts-time-input');
    const errorEl = overlay.querySelector<HTMLDivElement>('[data-dts-error]');

    const showError = (msg: string): void => {
      if (!errorEl) return;
      errorEl.textContent = msg;
      errorEl.classList.toggle('is-visible', Boolean(msg));
    };

    const submitHms = (hms: ResolvedServingHms): void => {
      this.close();
      void options.onConfirm(hms);
    };

    overlay.addEventListener('click', (ev) => {
      if (ev.target === overlay) {
        this.close();
        return;
      }
      const target = ev.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('[data-dts-close]')) {
        this.close();
        return;
      }
      const presetBtn = target.closest<HTMLButtonElement>('[data-dts-preset]');
      if (presetBtn) {
        const parsed = parseFlexibleTimeInputToHms(presetBtn.dataset.dtsPreset ?? '');
        if (parsed) {
          submitHms(parsed);
        }
      }
    });

    inputEl?.addEventListener('input', () => {
      showError('');
    });

    formEl?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const parsed = parseFlexibleTimeInputToHms(inputEl?.value ?? '');
      if (!parsed) {
        showError('Enter a valid 24-hour time such as 14:05 or 1405.');
        inputEl?.focus();
        inputEl?.select();
        return;
      }
      submitHms(parsed);
    });

    // Global capture Escape handler so Esc always closes the modal cleanly
    const onKeydown = (ev: KeyboardEvent): void => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        this.close();
      }
    };
    this.keydownHandler = onKeydown;
    document.addEventListener('keydown', onKeydown, true);

    document.body.appendChild(overlay);
    this.overlayEl = overlay;

    // Focus and select the pre-filled default so Enter applies immediately or typing replaces it
    this.focusRafId = requestAnimationFrame(() => {
      this.focusRafId = null;
      if (!this.overlayEl || !inputEl) return;
      inputEl.focus();
      inputEl.select();
    });
  }

  public close(restoreFocus = true): void {
    if (this.focusRafId !== null) {
      cancelAnimationFrame(this.focusRafId);
      this.focusRafId = null;
    }
    if (this.keydownHandler) {
      document.removeEventListener('keydown', this.keydownHandler, true);
      this.keydownHandler = null;
    }
    if (this.overlayEl) {
      this.overlayEl.remove();
      this.overlayEl = null;
    }
    const focusTarget = this.returnFocusEl;
    this.returnFocusEl = null;
    if (restoreFocus) {
      restoreFocusSafely(focusTarget);
    }
  }

  public dispose(): void {
    this.close();
    const styleEl = document.getElementById(DAY_TIMESTAMP_STYLE_ID);
    if (styleEl) styleEl.remove();
  }
}
