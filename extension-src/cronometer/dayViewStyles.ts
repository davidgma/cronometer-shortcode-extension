// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Pure Light/Dark CSS stylesheet generator for the Workbench Day View
 * main-panel tab, including table layout, meal-group headers, row states, pattern
 * selection modal, summary cards, context menu, and embedded nutrient breakdown CSS.
 * Docs:
 * - MDN CSS Custom Properties: https://developer.mozilla.org/en-US/docs/Web/CSS/Using_CSS_custom_properties
 * - MDN CSS Grid Layout: https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_grid_layout
 */

import { buildDayViewNutrientsCss } from './dayViewNutrients.ts';

/** Generates the Light/Dark theme stylesheet for the Day View main-panel tab. */
export function buildDayViewCss(): string {
  return `
    #cronometer-wb-day-view {
      --dv-surface: #ffffff;
      --dv-panel: #f8fafc;
      --dv-row-hover: #f1f5f9;
      --dv-row-selected-bg: #dbeafe;
      --dv-row-selected-hover-bg: #bfdbfe;
      --dv-group-bg: #dcfce7;
      --dv-note-bg: #fef9c3;
      --dv-exercise-bg: #ecfdf5;
      --dv-biometric-bg: #eff6ff;
      --dv-note-badge-border: #ca8a04;
      --dv-note-badge-text: #854d0e;
      --dv-border: #e2e8f0;
      --dv-border-strong: #cbd5e1;
      --dv-text: #0f172a;
      --dv-text-strong: #000000;
      --dv-muted: #475569;
      --dv-blue: #2563eb;
      --dv-blue-tint: #eff6ff;
      --dv-blue-border: #bfdbfe;
      --dv-green: #16a34a;
      --dv-green-tint: #f0fdf4;
      --dv-green-border: #86efac;
      --dv-red: #dc2626;
      --dv-red-tint: #fef2f2;
      --dv-red-border: #fecaca;
      background-color: var(--dv-surface);
      color: var(--dv-text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Inter", sans-serif;
      user-select: text;
    }

    #cronometer-wb-day-view:focus {
      outline: none;
    }

    #cronometer-wb-day-view[data-theme="dark"] {
      --dv-surface: #0f172a;
      --dv-panel: #0b1120;
      --dv-row-hover: #1e293b;
      --dv-row-selected-bg: #1e3a5f;
      --dv-row-selected-hover-bg: #1d4ed8;
      --dv-group-bg: #14532d;
      --dv-note-bg: #2e2611;
      --dv-exercise-bg: #052e16;
      --dv-biometric-bg: #0c1f3f;
      --dv-note-badge-border: #a16207;
      --dv-note-badge-text: #fde047;
      --dv-border: #1e293b;
      --dv-border-strong: #334155;
      --dv-text: #e2e8f0;
      --dv-text-strong: #f8fafc;
      --dv-muted: #94a3b8;
      --dv-blue: #60a5fa;
      --dv-blue-tint: #172554;
      --dv-blue-border: #1d4ed8;
      --dv-green: #4ade80;
      --dv-green-tint: #052e16;
      --dv-green-border: #166534;
      --dv-red: #f87171;
      --dv-red-tint: #450a0a;
      --dv-red-border: #991b1b;
    }

    .sc-dv-header {
      background-color: var(--dv-panel);
      border-bottom: 1px solid var(--dv-border-strong);
      padding: 12px 20px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-shrink: 0;
    }

    .sc-dv-title-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }

    .sc-dv-title {
      margin: 0;
      font-size: 16px;
      font-weight: 600;
      color: var(--dv-text-strong);
      line-height: 1.3;
    }

    .sc-dv-today-badge {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: 4px;
      font-size: 11px;
      font-weight: 600;
      background-color: var(--dv-green-tint);
      border: 1px solid var(--dv-green-border);
      color: var(--dv-green);
    }

    .sc-dv-complete-badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 8px;
      border-radius: 4px;
      font-size: 11px;
      font-weight: 600;
      background-color: var(--dv-green-tint);
      border: 1px solid var(--dv-green-border);
      color: var(--dv-green);
    }

    .sc-dv-note-badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 8px;
      border-radius: 4px;
      font-size: 11.5px;
      font-weight: 500;
      background-color: var(--dv-blue-tint);
      border: 1px solid var(--dv-blue-border);
      color: var(--dv-blue);
    }

    .sc-dv-subtitle {
      margin-top: 3px;
      font-size: 12px;
      color: var(--dv-muted);
      font-variant-numeric: tabular-nums;
    }

    .sc-dv-actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }

    .sc-dv-btn {
      background-color: var(--dv-surface);
      color: var(--dv-text);
      border: 1px solid var(--dv-border-strong);
      border-radius: 6px;
      padding: 6px 12px;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      line-height: 1.25;
      transition: background-color 0.14s ease, border-color 0.14s ease;
    }

    .sc-dv-btn:hover:not(:disabled) {
      background-color: var(--dv-row-hover);
    }

    .sc-dv-btn:focus-visible {
      outline: 2px solid var(--dv-blue);
      outline-offset: 2px;
    }

    .sc-dv-btn:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }

    .sc-dv-btn-sm {
      padding: 4px 9px;
      font-size: 11.5px;
    }

    .sc-dv-btn-icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 26px;
      height: 26px;
      padding: 0;
      flex-shrink: 0;
    }

    .sc-dv-btn-icon svg {
      width: 14px;
      height: 14px;
      display: block;
      pointer-events: none;
    }

    .sc-dv-btn-add-entry {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 5px 10px;
      height: 30px;
      box-sizing: border-box;
    }

    .sc-dv-plus-icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: var(--dv-blue);
      flex-shrink: 0;
    }

    .sc-dv-plus-icon svg {
      width: 15px;
      height: 15px;
      display: block;
      pointer-events: none;
    }

    .sc-dv-btn-hdr-icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 30px;
      height: 30px;
      padding: 0;
      flex-shrink: 0;
      box-sizing: border-box;
    }

    .sc-dv-btn-hdr-icon svg {
      width: 16px;
      height: 16px;
      display: block;
      pointer-events: none;
    }

    .sc-dv-hdr-green {
      color: var(--dv-green);
    }

    .sc-dv-hdr-red {
      color: var(--dv-red);
    }

    .sc-dv-hdr-close {
      color: #0f172a;
    }

    #cronometer-wb-day-view[data-theme="dark"] .sc-dv-hdr-close {
      color: #f8fafc;
    }

    .sc-dv-hdr-emoji {
      font-size: 15px;
      line-height: 1;
      display: block;
      pointer-events: none;
    }

    .sc-dv-btn-primary {
      background-color: #2563eb;
      border-color: #2563eb;
      color: #ffffff;
    }

    .sc-dv-btn-primary:hover:not(:disabled) {
      background-color: #1d4ed8;
      border-color: #1d4ed8;
    }

    .sc-dv-btn-add {
      background-color: #16a34a;
      border-color: #16a34a;
      color: #ffffff;
      font-weight: 600;
    }

    .sc-dv-btn-add:hover:not(:disabled) {
      background-color: #15803d;
      border-color: #15803d;
    }

    .sc-dv-btn-complete {
      color: var(--dv-green);
      border-color: var(--dv-green-border);
    }

    .sc-dv-btn-complete:hover:not(:disabled) {
      background-color: var(--dv-green-tint);
      border-color: var(--dv-green);
    }

    .sc-dv-btn-complete.is-complete {
      background-color: var(--dv-green-tint);
      border-color: var(--dv-green);
      color: var(--dv-green);
      font-weight: 600;
    }

    .sc-dv-btn-danger {
      color: var(--dv-red);
      border-color: var(--dv-red-border);
    }

    .sc-dv-btn-danger:hover:not(:disabled) {
      background-color: #dc2626;
      border-color: #dc2626;
      color: #ffffff;
    }

    #cronometer-wb-day-view[data-theme="dark"] .sc-dv-btn-danger {
      color: #f87171;
      border-color: rgba(248, 113, 113, 0.4);
    }

    #cronometer-wb-day-view[data-theme="dark"] .sc-dv-btn-danger:hover:not(:disabled) {
      background-color: #dc2626;
      border-color: #dc2626;
      color: #ffffff;
    }

    .sc-dv-body {
      flex: 1;
      overflow-y: auto;
      overflow-x: hidden;
      padding: 16px 20px 28px 20px;
      display: flex;
      flex-direction: column;
      gap: 16px;
      min-height: 0;
    }

    .sc-dv-section {
      flex-shrink: 0;
      width: 100%;
      min-width: 0;
      overflow: hidden;
      box-sizing: border-box;
      border: 1px solid var(--dv-border-strong);
      border-radius: 8px;
      background-color: var(--dv-surface);
    }

    .sc-dv-toolbar {
      background-color: var(--dv-panel);
      border-bottom: 1px solid var(--dv-border);
      border-radius: 7px 7px 0 0;
      padding: 8px 12px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }

    .sc-dv-toolbar-controls {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }

    .sc-dv-section-heading {
      font-size: 13px;
      font-weight: 600;
      color: var(--dv-text-strong);
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .sc-dv-count-hint {
      font-size: 11.5px;
      font-weight: 500;
      color: var(--dv-muted);
      font-variant-numeric: tabular-nums;
    }

    .sc-dv-filter-input {
      background-color: var(--dv-surface);
      color: var(--dv-text-strong);
      border: 1px solid var(--dv-border-strong);
      border-radius: 6px;
      padding: 4px 10px;
      font-size: 12px;
      width: 210px;
      max-width: 100%;
      box-sizing: border-box;
    }

    .sc-dv-filter-input:focus-visible {
      outline: 2px solid var(--dv-blue);
      outline-offset: 1px;
      border-color: var(--dv-blue);
    }

    /* Fixed single-line Diary toolbar prevents vertical reflow and scroll jumps on row selection */
    .sc-dv-diary-toolbar {
      flex-wrap: nowrap;
      height: 38px;
      min-height: 38px;
      padding: 0 12px;
      gap: 8px;
      box-sizing: border-box;
      overflow: hidden;
    }

    .sc-dv-diary-toolbar .sc-dv-section-heading {
      min-width: 0;
      flex: 1 1 auto;
      flex-wrap: nowrap;
      white-space: nowrap;
      overflow: hidden;
      gap: 6px;
    }

    .sc-dv-diary-toolbar .sc-dv-count-hint {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
    }

    .sc-dv-diary-toolbar .sc-dv-selection-slot {
      display: inline-flex;
      align-items: center;
      flex-shrink: 0;
    }

    .sc-dv-diary-toolbar .sc-dv-selection-bar {
      display: inline-flex;
      align-items: center;
      flex-wrap: nowrap;
      gap: 4px;
      margin-left: 2px;
    }

    .sc-dv-diary-toolbar .sc-dv-selection-badge {
      white-space: nowrap;
      padding: 1px 6px;
      font-size: 11px;
      line-height: 1.4;
    }

    .sc-dv-diary-toolbar .sc-dv-toolbar-controls {
      flex-wrap: nowrap;
      flex-shrink: 0;
      gap: 5px;
    }

    .sc-dv-diary-toolbar .sc-dv-filter-input {
      width: 148px;
      min-width: 84px;
      height: 26px;
      padding: 2px 8px;
    }

    .sc-dv-banner {
      padding: 9px 12px;
      border-radius: 6px;
      font-size: 12px;
      line-height: 1.45;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }

    .sc-dv-banner-info {
      background-color: var(--dv-blue-tint);
      border: 1px solid var(--dv-blue-border);
      color: var(--dv-blue);
    }

    .sc-dv-banner-warn {
      background-color: var(--dv-red-tint);
      border: 1px solid var(--dv-red-border);
      color: var(--dv-red);
    }

    .sc-dv-table-wrap {
      width: 100%;
      overflow-x: auto;
      overflow-y: visible;
    }

    .sc-dv-table {
      width: 100%;
      table-layout: fixed;
      border-collapse: collapse;
      font-size: 12.5px;
      line-height: 1.4;
      font-variant-numeric: tabular-nums;
    }

    .sc-dv-col-filler {
      width: auto;
    }

    .sc-dv-filler-cell {
      padding: 0 !important;
    }

    .sc-dv-table thead th {
      position: relative;
      background-color: var(--dv-panel);
      color: var(--dv-muted);
      font-weight: 600;
      font-size: 11.5px;
      text-align: left;
      padding: 7px 14px 7px 12px;
      border-bottom: 1px solid var(--dv-border-strong);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      box-sizing: border-box;
    }

    .sc-dv-table thead th.sc-dv-num {
      text-align: right;
    }

    .sc-dv-col-resizer {
      position: absolute;
      top: 0;
      right: 0;
      bottom: 0;
      width: 7px;
      cursor: col-resize;
      z-index: 3;
    }

    .sc-dv-col-resizer::after {
      content: '';
      position: absolute;
      top: 5px;
      bottom: 5px;
      right: 1px;
      width: 1px;
      background-color: var(--dv-border-strong);
      opacity: 0.65;
      transition: background-color 0.12s ease, opacity 0.12s ease, width 0.12s ease;
    }

    .sc-dv-col-resizer:hover::after,
    .sc-dv-col-resizer.is-resizing::after {
      background-color: var(--dv-blue);
      opacity: 1;
      width: 2px;
    }

    .sc-dv-sort-btn {
      background: transparent;
      border: none;
      padding: 0;
      margin: 0;
      font: inherit;
      color: inherit;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .sc-dv-sort-btn:hover {
      color: var(--dv-blue);
    }

    .sc-dv-sort-btn:focus-visible {
      outline: 2px solid var(--dv-blue);
      outline-offset: 2px;
      border-radius: 3px;
    }

    .sc-dv-table tbody tr.sc-dv-food-row {
      border-bottom: 1px solid var(--dv-border);
      cursor: pointer;
      transition: background-color 0.1s ease;
    }

    .sc-dv-table tbody tr.sc-dv-food-row:hover {
      background-color: var(--dv-row-hover);
    }

    .sc-dv-table tbody tr.sc-dv-note-row {
      background-color: var(--dv-note-bg);
    }

    .sc-dv-table tbody tr.sc-dv-note-row:hover {
      filter: brightness(0.97);
    }

    .sc-dv-table tbody tr.sc-dv-exercise-row {
      background-color: var(--dv-exercise-bg);
    }

    .sc-dv-table tbody tr.sc-dv-exercise-row:hover {
      filter: brightness(0.97);
    }

    .sc-dv-table tbody tr.sc-dv-biometric-row {
      background-color: var(--dv-biometric-bg);
    }

    .sc-dv-table tbody tr.sc-dv-biometric-row:hover {
      filter: brightness(0.97);
    }

    .sc-dv-table tbody tr.sc-dv-food-row.is-selected {
      background-color: var(--dv-row-selected-bg);
      filter: none;
    }

    .sc-dv-table tbody tr.sc-dv-food-row.is-selected:hover {
      background-color: var(--dv-row-selected-hover-bg);
      filter: none;
    }

    .sc-dv-table tbody tr.sc-dv-food-row.is-selected td:first-child {
      box-shadow: inset 3px 0 0 var(--dv-blue);
    }

    .sc-dv-table tbody tr.sc-dv-food-row.is-cursor {
      outline: 1px dashed var(--dv-blue);
      outline-offset: -1px;
    }

    .sc-dv-table tbody td {
      padding: 6px 12px;
      color: var(--dv-text);
      vertical-align: middle;
      box-sizing: border-box;
    }

    .sc-dv-col-time {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      color: var(--dv-muted);
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 11.5px;
    }

    .sc-dv-col-name {
      color: var(--dv-text-strong);
      font-weight: 500;
      white-space: normal;
      overflow-wrap: anywhere;
    }

    .sc-dv-name-wrap {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      max-width: 100%;
    }

    .sc-dv-name-text-group {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
      min-width: 0;
    }

    .sc-entry-icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    .sc-entry-icon-img {
      display: block;
      object-fit: contain;
      border-radius: 3px;
    }

    .sc-dv-kind-badge {
      display: inline-flex;
      align-items: center;
      padding: 1px 6px;
      border-radius: 4px;
      font-size: 10.5px;
      font-weight: 600;
      line-height: 1.35;
      flex-shrink: 0;
    }

    .sc-dv-kind-note {
      background-color: var(--dv-surface);
      border: 1px solid var(--dv-note-badge-border);
      color: var(--dv-note-badge-text);
    }

    .sc-dv-kind-exercise {
      background-color: var(--dv-surface);
      border: 1px solid var(--dv-green-border);
      color: var(--dv-green);
    }

    .sc-dv-kind-biometric {
      background-color: var(--dv-surface);
      border: 1px solid var(--dv-blue-border);
      color: var(--dv-blue);
    }

    .sc-dv-col-num {
      text-align: right;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      font-weight: 500;
    }

    .sc-dv-cal-exercise {
      color: var(--dv-green);
      font-weight: 600;
    }

    .sc-dv-col-unit {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      color: var(--dv-muted);
    }

    .sc-dv-group-row {
      cursor: pointer;
    }

    .sc-dv-group-row td {
      background-color: var(--dv-group-bg);
      border-top: 1px solid var(--dv-border-strong);
      border-bottom: 1px solid var(--dv-border);
      padding: 5px 12px;
      font-size: 11.5px;
      font-weight: 600;
      color: var(--dv-text-strong);
      transition: filter 0.1s ease;
    }

    .sc-dv-group-row:hover td {
      filter: brightness(0.96);
    }

    .sc-dv-group-row.is-group-selected td:first-child {
      box-shadow: inset 3px 0 0 var(--dv-blue);
    }

    .sc-dv-group-inner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }

    .sc-dv-group-meta {
      font-weight: 500;
      color: var(--dv-muted);
    }

    .sc-dv-selection-bar {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }

    .sc-dv-selection-badge {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: 4px;
      font-size: 11px;
      font-weight: 600;
      background-color: var(--dv-blue-tint);
      border: 1px solid var(--dv-blue-border);
      color: var(--dv-blue);
      white-space: nowrap;
    }

    #cronometer-dv-pattern-modal {
      --dvp-surface: #ffffff;
      --dvp-panel: #f8fafc;
      --dvp-border: #cbd5e1;
      --dvp-text: #0f172a;
      --dvp-muted: #475569;
      --dvp-blue: #2563eb;
      --dvp-blue-hover: #1d4ed8;
      position: fixed;
      inset: 0;
      z-index: 1000011;
      background-color: rgba(15, 23, 42, 0.56);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      box-sizing: border-box;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Inter", sans-serif;
    }

    #cronometer-dv-pattern-modal[data-theme="dark"] {
      --dvp-surface: #0f172a;
      --dvp-panel: #0b1120;
      --dvp-border: #334155;
      --dvp-text: #f1f5f9;
      --dvp-muted: #94a3b8;
      --dvp-blue: #3b82f6;
      --dvp-blue-hover: #2563eb;
      background-color: rgba(2, 6, 23, 0.74);
    }

    .sc-dvp-dialog {
      width: min(440px, 94vw);
      background-color: var(--dvp-surface);
      color: var(--dvp-text);
      border: 1px solid var(--dvp-border);
      border-radius: 10px;
      box-shadow: 0 20px 44px rgba(0, 0, 0, 0.34);
      padding: 18px 20px;
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .sc-dvp-title {
      margin: 0;
      font-size: 15px;
      font-weight: 600;
      color: var(--dvp-text);
    }

    .sc-dvp-hint {
      font-size: 11.5px;
      color: var(--dvp-muted);
      line-height: 1.45;
    }

    .sc-dvp-input {
      width: 100%;
      box-sizing: border-box;
      background-color: var(--dvp-panel);
      color: var(--dvp-text);
      border: 1px solid var(--dvp-border);
      border-radius: 6px;
      padding: 8px 10px;
      font-size: 13px;
    }

    .sc-dvp-input:focus-visible {
      outline: 2px solid var(--dvp-blue);
      outline-offset: 1px;
      border-color: var(--dvp-blue);
    }

    .sc-dvp-check {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      font-size: 12px;
      color: var(--dvp-text);
      cursor: pointer;
    }

    .sc-dvp-preview {
      font-size: 12px;
      font-weight: 500;
      color: var(--dvp-blue);
    }

    .sc-dvp-footer {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      margin-top: 4px;
    }

    .sc-dvp-btn {
      background-color: var(--dvp-panel);
      color: var(--dvp-text);
      border: 1px solid var(--dvp-border);
      border-radius: 6px;
      padding: 6px 13px;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
    }

    .sc-dvp-btn:focus-visible {
      outline: 2px solid var(--dvp-blue);
      outline-offset: 2px;
    }

    .sc-dvp-btn-primary {
      background-color: var(--dvp-blue);
      border-color: var(--dvp-blue);
      color: #ffffff;
      font-weight: 600;
    }

    .sc-dvp-btn-primary:hover {
      background-color: var(--dvp-blue-hover);
    }

    .sc-dv-table tfoot td {
      background-color: var(--dv-panel);
      border-top: 1px solid var(--dv-border-strong);
      padding: 8px 12px;
      font-weight: 600;
      color: var(--dv-text-strong);
      white-space: nowrap;
    }

    .sc-dv-table tfoot tr.sc-dv-foot-sub td {
      border-top: 1px solid var(--dv-border);
      padding: 6px 12px;
      font-weight: 500;
      color: var(--dv-muted);
    }

    .sc-dv-table tfoot tr:last-child td:first-child {
      border-bottom-left-radius: 7px;
    }

    .sc-dv-table tfoot tr:last-child td:last-child {
      border-bottom-right-radius: 7px;
    }

    .sc-dv-empty {
      padding: 28px 16px;
      text-align: center;
      color: var(--dv-muted);
      font-size: 12.5px;
      line-height: 1.5;
    }

    .sc-dv-summary-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      gap: 10px;
      padding: 12px;
      font-variant-numeric: tabular-nums;
    }

    .sc-dv-summary-card {
      background-color: var(--dv-panel);
      border: 1px solid var(--dv-border);
      border-radius: 6px;
      padding: 9px 11px;
      display: flex;
      flex-direction: column;
      gap: 3px;
      min-width: 0;
    }

    .sc-dv-summary-card-accent {
      background-color: var(--dv-blue-tint);
      border-color: var(--dv-blue-border);
    }

    .sc-dv-summary-label {
      font-size: 11px;
      font-weight: 500;
      color: var(--dv-muted);
      line-height: 1.3;
    }

    .sc-dv-summary-value {
      font-size: 15px;
      font-weight: 600;
      color: var(--dv-text-strong);
      line-height: 1.3;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .sc-dv-summary-value-blue {
      color: var(--dv-blue);
    }

    .sc-dv-summary-value-green {
      color: var(--dv-green);
    }

    .sc-dv-summary-value-red {
      color: var(--dv-red);
    }

    .sc-dv-summary-sub {
      font-size: 10.5px;
      color: var(--dv-muted);
      line-height: 1.3;
    }

    #cronometer-wb-dv-context-menu {
      position: fixed;
      z-index: 1000013;
      min-width: 196px;
      max-width: 280px;
      padding: 5px;
      border-radius: 7px;
      background-color: #ffffff;
      border: 1px solid #cbd5e1;
      color: #0f172a;
      box-shadow: 0 10px 26px rgba(15, 23, 42, 0.22);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 12.5px;
      box-sizing: border-box;
    }

    #cronometer-wb-dv-context-menu[data-theme="dark"] {
      background-color: #1e293b;
      border-color: #334155;
      color: #f1f5f9;
      box-shadow: 0 12px 30px rgba(0, 0, 0, 0.45);
    }

    #cronometer-wb-dv-context-menu .sc-dv-ctx-header {
      padding: 4px 8px 6px;
      margin-bottom: 4px;
      border-bottom: 1px solid #e2e8f0;
      font-size: 11px;
      font-weight: 600;
      color: #64748b;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    #cronometer-wb-dv-context-menu[data-theme="dark"] .sc-dv-ctx-header {
      border-bottom-color: #334155;
      color: #94a3b8;
    }

    #cronometer-wb-dv-context-menu .sc-dv-ctx-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      width: 100%;
      padding: 6px 8px;
      border: none;
      border-radius: 5px;
      background: transparent;
      color: inherit;
      font-family: inherit;
      font-size: 12.5px;
      font-weight: 500;
      text-align: left;
      cursor: pointer;
    }

    #cronometer-wb-dv-context-menu .sc-dv-ctx-item:hover:not(:disabled),
    #cronometer-wb-dv-context-menu .sc-dv-ctx-item:focus-visible:not(:disabled) {
      background-color: #2563eb;
      color: #ffffff;
      outline: none;
    }

    #cronometer-wb-dv-context-menu .sc-dv-ctx-item.sc-dv-ctx-danger {
      color: #dc2626;
    }

    #cronometer-wb-dv-context-menu[data-theme="dark"] .sc-dv-ctx-item.sc-dv-ctx-danger {
      color: #f87171;
    }

    #cronometer-wb-dv-context-menu .sc-dv-ctx-item.sc-dv-ctx-danger:hover:not(:disabled),
    #cronometer-wb-dv-context-menu .sc-dv-ctx-item.sc-dv-ctx-danger:focus-visible:not(:disabled) {
      background-color: #dc2626;
      color: #ffffff;
    }

    #cronometer-wb-dv-context-menu .sc-dv-ctx-sep {
      height: 1px;
      margin: 4px 2px;
      background-color: #e2e8f0;
    }

    #cronometer-wb-dv-context-menu[data-theme="dark"] .sc-dv-ctx-sep {
      background-color: #334155;
    }

    #cronometer-wb-dv-context-menu .sc-dv-ctx-subwrap {
      position: relative;
    }

    #cronometer-wb-dv-context-menu .sc-dv-ctx-subwrap.is-open > .sc-dv-ctx-item:not(:disabled) {
      background-color: #2563eb;
      color: #ffffff;
    }

    #cronometer-wb-dv-context-menu .sc-dv-ctx-subarrow {
      margin-left: 16px;
      font-size: 11px;
      opacity: 0.72;
      flex-shrink: 0;
    }

    #cronometer-wb-dv-context-menu .sc-dv-ctx-submenu {
      display: none;
      position: absolute;
      top: -5px;
      left: calc(100% - 2px);
      min-width: 224px;
      max-width: 310px;
      padding: 5px;
      border-radius: 7px;
      background-color: #ffffff;
      border: 1px solid #cbd5e1;
      color: #0f172a;
      box-shadow: 0 10px 26px rgba(15, 23, 42, 0.22);
      box-sizing: border-box;
      z-index: 1000014;
    }

    #cronometer-wb-dv-context-menu[data-theme="dark"] .sc-dv-ctx-submenu {
      background-color: #1e293b;
      border-color: #334155;
      color: #f1f5f9;
      box-shadow: 0 12px 30px rgba(0, 0, 0, 0.45);
    }

    #cronometer-wb-dv-context-menu .sc-dv-ctx-subwrap.is-open > .sc-dv-ctx-submenu {
      display: block;
    }

    #cronometer-wb-dv-context-menu .sc-dv-ctx-submenu.is-flip-left {
      left: auto;
      right: calc(100% - 2px);
    }

    #cronometer-wb-dv-context-menu .sc-dv-ctx-submenu.is-flip-up {
      top: auto;
      bottom: -5px;
    }

    .sc-dv-macro-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px 10px;
      margin-top: 2px;
      font-size: 12px;
      font-weight: 600;
      color: var(--dv-text-strong);
    }

    .sc-dv-macro-item {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      white-space: nowrap;
    }

    .sc-dv-macro-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      flex-shrink: 0;
    }

    .sc-dv-macro-dot-fat {
      background-color: var(--dv-red);
    }

    .sc-dv-macro-dot-carbs {
      background-color: var(--dv-blue);
    }

    .sc-dv-macro-dot-protein {
      background-color: var(--dv-green);
    }
    .sc-dv-food-row[draggable="true"] {
      cursor: grab;
    }
    .sc-dv-food-row.is-dragging {
      opacity: 0.45;
    }
    .sc-dv-food-row.is-cut-pending {
      opacity: 0.52;
    }
    .sc-dv-food-row.is-cut-pending td {
      border-top: 1px dashed var(--dv-blue);
      border-bottom: 1px dashed var(--dv-blue);
    }
    .sc-dv-food-row.is-drop-before td {
      box-shadow: inset 0 4px 0 0 var(--dv-blue);
    }
    .sc-dv-food-row.is-drop-after td {
      box-shadow: inset 0 -4px 0 0 var(--dv-blue);
    }
    .sc-dv-group-row.is-drop-target td {
      box-shadow: inset 0 0 0 3px var(--dv-blue);
      background-color: rgba(37, 99, 235, 0.14) !important;
    }
    .sc-dv-ctx-item:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }
    .sc-dv-ctx-shortcut {
      margin-left: 16px;
      font-size: 11px;
      opacity: 0.65;
      flex-shrink: 0;
    }
    ${buildDayViewNutrientsCss()}
  `;
}
