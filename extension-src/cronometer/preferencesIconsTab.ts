// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Modular two-pane Preferences -> Icons sub-tab controller handling
 * Layer 1 entry-type defaults (Food, Exercise, Note) at the top of the left pane,
 * Layer 2 specific regex icon rules below, and the right-pane editor with Lucide
 * (colours + searchable grid + manual CDN refresh), Unicode Emoji, and URL pickers.
 * Docs:
 * - Lucide Icons: https://lucide.dev/icons/
 * - MDN Input color: https://developer.mozilla.org/en-US/docs/Web/HTML/Element/input/color
 */

import { escapeHtml } from '../shared/validation.ts';
import { IconCatalogServicePort } from './iconCatalogService.ts';
import {
  cloneDayViewIcons,
  createIconRuleId,
  DayEntryIconKind,
  DEFAULT_ENTRY_TYPE_ICONS,
  escapeRegexLiteral,
  getLucideSpecColor,
  isValidLucideIconName,
  LUCIDE_COLOR_PRESETS,
  renderIconSpecHtml,
  sanitizeIconUrl,
  testIconRegexMatch,
  validateIconRegexPattern,
} from './iconEngine.ts';
import { normalizeHexColor } from './preferencesSchema.ts';
import {
  DayViewColorPreferences,
  DayViewIconPreferences,
  EntryIconRule,
  IconKind,
  IconRuleTarget,
  IconSpec,
  ThemeMode,
} from './types.ts';

export interface IconsTabPalette {
  surface: string;
  headerBg: string;
  cardBg: string;
  codeBg: string;
  border: string;
  textPrimary: string;
  textMuted: string;
  accentGreen: string;
  accentBlue: string;
  accentRed: string;
  btnSecondaryBg: string;
  btnSecondaryText: string;
  toggleBg: string;
  toggleBorder: string;
}

export interface IconsTabRenderContext {
  theme: ThemeMode;
  colors: DayViewColorPreferences;
  icons: DayViewIconPreferences;
  palette: IconsTabPalette;
}

export interface IconsTabCallbacks {
  onCommitIcons(nextIcons: DayViewIconPreferences, message: string): void;
  onStatusBanner(text: string, tone: 'success' | 'error' | 'info'): void;
  onRequestRerender(): void;
}

type SelectionTarget =
  | { mode: 'default'; entryKind: DayEntryIconKind }
  | { mode: 'rule'; ruleId: string }
  | { mode: 'newRule' };

interface EditorDraft {
  name: string;
  target: IconRuleTarget;
  pattern: string;
  icon: IconSpec;
}

const ENTRY_TYPE_META: Array<{ kind: DayEntryIconKind; label: string; description: string }> = [
  { kind: 'food', label: 'Food', description: 'Default icon for food rows without a specific rule' },
  {
    kind: 'exercise',
    label: 'Exercise',
    description: 'Default icon for exercise rows without a specific rule',
  },
  {
    kind: 'biometric',
    label: 'Biometric',
    description: 'Default icon for biometric rows without a specific rule',
  },
  { kind: 'note', label: 'Note', description: 'Default icon for note rows without a specific rule' },
];

const TARGET_LABELS: Record<IconRuleTarget, string> = {
  any: 'Any',
  food: 'Food',
  exercise: 'Exercise',
  biometric: 'Biometric',
  note: 'Note',
};

export class PreferencesIconsTab {
  private readonly catalog: IconCatalogServicePort;
  private selection: SelectionTarget = { mode: 'default', entryKind: 'food' };
  private editorDraft: EditorDraft | null = null;
  private activePickerKind: IconKind = 'lucide';
  private lucideSearchQuery = '';
  private lucideVisibleLimit = 120;
  private emojiSearchQuery = '';
  private emojiVisibleLimit = 160;
  private testSampleText = '';
  private formError: string | null = null;

  constructor(catalog: IconCatalogServicePort) {
    this.catalog = catalog;
  }

  public syncFromIcons(icons: DayViewIconPreferences): void {
    if (this.selection.mode === 'rule') {
      const targetRuleId = this.selection.ruleId;
      const stillExists = icons.rules.some((r) => r.id === targetRuleId);
      if (!stillExists) {
        this.selection = { mode: 'default', entryKind: 'food' };
        this.editorDraft = null;
      }
    }
    if (!this.editorDraft) {
      this.loadDraftForSelection(icons);
    }
  }

  /**
   * Opens an existing icon rule matching `entryName` (case-insensitive by setting name),
   * or pre-fills a new rule draft with `name`, escaped regex `pattern`, and `target: 'any'`.
   */
  public openOrCreateRuleForEntry(
    entryName: string,
    icons: DayViewIconPreferences
  ): { mode: 'existing' | 'new'; ruleName: string; pattern: string; target: IconRuleTarget } {
    const cleanName = String(entryName ?? '').trim().slice(0, 120);
    const needle = cleanName.toLowerCase();
    const existing = icons.rules.find((r) => r.name.trim().toLowerCase() === needle);

    this.formError = null;
    this.testSampleText = cleanName;

    if (existing) {
      this.selection = { mode: 'rule', ruleId: existing.id };
      this.loadDraftForSelection(icons);
      return {
        mode: 'existing',
        ruleName: existing.name,
        pattern: existing.pattern,
        target: existing.target,
      };
    }

    const escapedPattern = escapeRegexLiteral(cleanName);
    this.selection = { mode: 'newRule' };
    this.editorDraft = {
      name: cleanName,
      target: 'any',
      pattern: escapedPattern,
      icon: { ...icons.defaults.food },
    };
    this.activePickerKind = icons.defaults.food.kind;
    return {
      mode: 'new',
      ruleName: cleanName,
      pattern: escapedPattern,
      target: 'any',
    };
  }

  public buildHtml(ctx: IconsTabRenderContext): string {
    this.syncFromIcons(ctx.icons);
    const draft = this.editorDraft ?? this.createFallbackDraft(ctx.icons);
    const { palette, theme, icons } = ctx;
    const resolveSvg = (name: string) => this.catalog.getLucideInnerSvg(name);

    const defaultsListHtml = ENTRY_TYPE_META.map((item) => {
      const spec = icons.defaults[item.kind];
      const active = this.selection.mode === 'default' && this.selection.entryKind === item.kind;
      const iconHtml = renderIconSpecHtml(spec, {
        theme,
        size: 16,
        resolveLucideSvg: resolveSvg,
      });
      const detailLabel =
        spec.kind === 'lucide'
          ? spec.value
          : spec.kind === 'emoji'
            ? 'Emoji'
            : 'Image URL';
      return `
        <button type="button" data-icon-select-default="${item.kind}" style="
          width: 100%;
          display: flex;
          align-items: center;
          gap: 9px;
          padding: 7px 10px;
          border-radius: 6px;
          border: 1px solid ${active ? palette.accentBlue : 'transparent'};
          background: ${active ? (theme === 'dark' ? 'rgba(59,130,246,0.18)' : '#eff6ff') : 'transparent'};
          color: ${palette.textPrimary};
          cursor: pointer;
          text-align: left;
          box-sizing: border-box;
        ">
          <span style="display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;">${iconHtml}</span>
          <span style="flex: 1; min-width: 0;">
            <span style="display: block; font-size: 12.5px; font-weight: 600; color: ${palette.textPrimary};">${escapeHtml(item.label)}</span>
            <span style="display: block; font-size: 11px; color: ${palette.textMuted}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(detailLabel)}</span>
          </span>
        </button>
      `;
    }).join('');

    const rulesListHtml =
      icons.rules.length === 0
        ? `<div style="padding: 12px 10px; font-size: 11.5px; color: ${palette.textMuted}; line-height: 1.45; border: 1px dashed ${palette.border}; border-radius: 6px;">No specific rules yet. Click <strong>+ Add rule</strong> to match foods, exercises, or notes by regular expression.</div>`
        : icons.rules
            .map((rule, index) => {
              const active = this.selection.mode === 'rule' && this.selection.ruleId === rule.id;
              const fallbackSpec =
                rule.target === 'any' ? icons.defaults.food : icons.defaults[rule.target];
              const iconHtml = renderIconSpecHtml(rule.icon, {
                theme,
                size: 16,
                resolveLucideSvg: resolveSvg,
                fallbackSpec,
              });
              return `
                <div style="
                  display: flex;
                  align-items: center;
                  gap: 4px;
                  padding: 4px 6px;
                  border-radius: 6px;
                  border: 1px solid ${active ? palette.accentBlue : 'transparent'};
                  background: ${active ? (theme === 'dark' ? 'rgba(59,130,246,0.18)' : '#eff6ff') : 'transparent'};
                ">
                  <button type="button" data-icon-select-rule="${escapeHtml(rule.id)}" style="
                    flex: 1;
                    min-width: 0;
                    display: flex;
                    align-items: center;
                    gap: 8px;
                    padding: 3px 4px;
                    border: none;
                    background: transparent;
                    color: ${palette.textPrimary};
                    cursor: pointer;
                    text-align: left;
                  ">
                    <span style="display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;">${iconHtml}</span>
                    <span style="flex: 1; min-width: 0;">
                      <span style="display: block; font-size: 12.5px; font-weight: 600; color: ${palette.textPrimary}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(rule.name)}</span>
                      <span style="display: block; font-size: 10.5px; color: ${palette.textMuted}; font-family: 'JetBrains Mono', ui-monospace, monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(TARGET_LABELS[rule.target])} · /${escapeHtml(rule.pattern)}/i</span>
                    </span>
                  </button>
                  <div style="display: inline-flex; flex-direction: column; gap: 2px; flex-shrink: 0;">
                    <button type="button" data-icon-move-rule="${escapeHtml(rule.id)}" data-icon-move-dir="-1" aria-label="Move ${escapeHtml(rule.name)} up" title="Move rule up (higher priority)" ${index === 0 ? 'disabled' : ''} style="background: ${palette.surface}; color: ${palette.textMuted}; border: 1px solid ${palette.border}; border-radius: 3px; width: 20px; height: 15px; font-size: 9px; line-height: 1; padding: 0; cursor: ${index === 0 ? 'not-allowed' : 'pointer'}; opacity: ${index === 0 ? '0.4' : '1'};">▲</button>
                    <button type="button" data-icon-move-rule="${escapeHtml(rule.id)}" data-icon-move-dir="1" aria-label="Move ${escapeHtml(rule.name)} down" title="Move rule down (lower priority)" ${index === icons.rules.length - 1 ? 'disabled' : ''} style="background: ${palette.surface}; color: ${palette.textMuted}; border: 1px solid ${palette.border}; border-radius: 3px; width: 20px; height: 15px; font-size: 9px; line-height: 1; padding: 0; cursor: ${index === icons.rules.length - 1 ? 'not-allowed' : 'pointer'}; opacity: ${index === icons.rules.length - 1 ? '0.4' : '1'};">▼</button>
                  </div>
                </div>
              `;
            })
            .join('');

    const rightPaneHtml = this.buildEditorPaneHtml(draft, ctx);

    return `
      <div style="max-width: 1040px; width: 100%; flex: 1; min-height: 0; display: flex; flex-wrap: wrap; gap: 16px; align-items: stretch;">
        <aside style="
          width: 274px;
          flex: 0 0 274px;
          background: ${palette.cardBg};
          border: 1px solid ${palette.border};
          border-radius: 8px;
          padding: 12px;
          display: flex;
          flex-direction: column;
          gap: 12px;
          box-sizing: border-box;
          max-height: calc(100vh - 190px);
          overflow-y: auto;
        ">
          <div>
            <div style="font-size: 11.5px; font-weight: 600; color: ${palette.textMuted}; margin-bottom: 6px;">Entry-type defaults</div>
            <div style="display: flex; flex-direction: column; gap: 4px;">
              ${defaultsListHtml}
            </div>
          </div>

          <div style="border-top: 1px solid ${palette.border}; padding-top: 12px; display: flex; flex-direction: column; gap: 8px; flex: 1;">
            <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
              <span style="font-size: 11.5px; font-weight: 600; color: ${palette.textMuted};">Specific rules (${icons.rules.length})</span>
              <button type="button" id="sc-icons-add-rule" style="background: ${palette.accentBlue}; color: #ffffff; border: none; border-radius: 5px; padding: 4px 9px; font-size: 11px; font-weight: 600; cursor: pointer;">+ Add rule</button>
            </div>
            <div style="font-size: 11px; color: ${palette.textMuted}; line-height: 1.4;">Matched top to bottom (first match wins).</div>
            <div style="display: flex; flex-direction: column; gap: 4px;">
              ${rulesListHtml}
            </div>
          </div>
        </aside>

        <section style="
          flex: 1 1 380px;
          min-width: 0;
          background: ${palette.cardBg};
          border: 1px solid ${palette.border};
          border-radius: 8px;
          padding: 14px 16px;
          display: flex;
          flex-direction: column;
          gap: 12px;
          box-sizing: border-box;
        ">
          ${rightPaneHtml}
        </section>
      </div>
    `;
  }

  private buildEditorPaneHtml(draft: EditorDraft, ctx: IconsTabRenderContext): string {
    const { palette, theme, colors } = ctx;
    const isDefaultMode = this.selection.mode === 'default';
    const isExistingRule = this.selection.mode === 'rule';
    const resolveSvg = (name: string) => this.catalog.getLucideInnerSvg(name);

    const headingTitle = isDefaultMode
      ? `${ENTRY_TYPE_META.find((m) => m.kind === (this.selection as { mode: 'default'; entryKind: DayEntryIconKind }).entryKind)?.label ?? 'Food'} default icon`
      : isExistingRule
        ? 'Edit icon rule'
        : 'New icon rule';

    const headingDesc = isDefaultMode
      ? ENTRY_TYPE_META.find((m) => m.kind === (this.selection as { mode: 'default'; entryKind: DayEntryIconKind }).entryKind)?.description ?? ''
      : 'Assign a custom icon whenever a food, exercise, or note name matches this regular expression (case-insensitive).';

    const previewRowKind: DayEntryIconKind = isDefaultMode
      ? (this.selection as { mode: 'default'; entryKind: DayEntryIconKind }).entryKind
      : draft.target === 'any'
        ? 'food'
        : draft.target;
    const lightRowBg = normalizeHexColor(
      previewRowKind === 'note'
        ? colors.light.noteRowBg
        : previewRowKind === 'exercise'
          ? colors.light.exerciseRowBg
          : previewRowKind === 'biometric'
            ? '#eff6ff'
            : '#ffffff',
      '#ffffff'
    );
    const darkRowBg = normalizeHexColor(
      previewRowKind === 'note'
        ? colors.dark.noteRowBg
        : previewRowKind === 'exercise'
          ? colors.dark.exerciseRowBg
          : previewRowKind === 'biometric'
            ? '#0c1f3f'
            : '#0f172a',
      '#0f172a'
    );

    const lightPreviewIcon = renderIconSpecHtml(draft.icon, {
      theme: 'light',
      size: 16,
      resolveLucideSvg: resolveSvg,
    });
    const darkPreviewIcon = renderIconSpecHtml(draft.icon, {
      theme: 'dark',
      size: 16,
      resolveLucideSvg: resolveSvg,
    });
    const previewLabel = isDefaultMode
      ? previewRowKind === 'exercise'
        ? 'General Walking, Light'
        : previewRowKind === 'biometric'
          ? 'Weight'
          : previewRowKind === 'note'
            ? 'Wednesday'
            : 'Organic Honeycrisp Apple'
      : draft.name.trim() || 'Sample entry name';

    const inputStyle = `
      width: 100%;
      box-sizing: border-box;
      background: ${palette.surface};
      color: ${palette.textPrimary};
      border: 1px solid ${palette.border};
      border-radius: 6px;
      padding: 6px 9px;
      font-size: 12.5px;
      font-family: inherit;
    `;

    const regexCheck = !isDefaultMode ? validateIconRegexPattern(draft.pattern) : null;
    const regexHintHtml = !isDefaultMode
      ? !draft.pattern.trim()
        ? `<span id="sc-icons-regex-status" style="font-size: 11px; color: ${palette.textMuted};">Enter a JavaScript regular expression, e.g. <code>coffee|espresso|latte</code></span>`
        : regexCheck?.valid
          ? `<span id="sc-icons-regex-status" style="font-size: 11px; color: ${palette.accentGreen}; font-weight: 500;">Valid regular expression (case-insensitive)</span>`
          : `<span id="sc-icons-regex-status" style="font-size: 11px; color: ${palette.accentRed}; font-weight: 500;">${escapeHtml(regexCheck?.error || 'Invalid regular expression')}</span>`
      : '';

    const testMatchResult =
      !isDefaultMode && this.testSampleText.trim() && regexCheck?.valid
        ? testIconRegexMatch(draft.pattern, this.testSampleText)
        : null;

    const ruleFieldsHtml = !isDefaultMode
      ? `
        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px;">
          <div>
            <label for="sc-icons-rule-name" style="display: block; font-size: 12px; font-weight: 600; color: ${palette.textPrimary}; margin-bottom: 4px;">Setting name</label>
            <input type="text" id="sc-icons-rule-name" value="${escapeHtml(draft.name)}" placeholder="e.g. Coffee, Banana, Running" maxlength="120" style="${inputStyle}" />
          </div>
          <div>
            <div style="font-size: 12px; font-weight: 600; color: ${palette.textPrimary}; margin-bottom: 4px;">Applies to</div>
            <div role="radiogroup" aria-label="Applies to" style="display: inline-flex; background: ${palette.toggleBg}; border: 1px solid ${palette.toggleBorder}; border-radius: 6px; padding: 2px; gap: 2px;">
              {TARGET_BUTTONS}
            </div>
          </div>
        </div>

        <div style="display: grid; grid-template-columns: minmax(220px, 1.4fr) minmax(170px, 1fr); gap: 10px; align-items: start;">
          <div>
            <label for="sc-icons-rule-pattern" style="display: block; font-size: 12px; font-weight: 600; color: ${palette.textPrimary}; margin-bottom: 4px;">Regular expression (JS)</label>
            <input type="text" id="sc-icons-rule-pattern" value="${escapeHtml(draft.pattern)}" placeholder="e.g. \\b(coffee|espresso|latte)\\b" spellcheck="false" style="${inputStyle} font-family: 'JetBrains Mono', ui-monospace, monospace; font-size: 12px;" />
            <div style="margin-top: 4px;">${regexHintHtml}</div>
          </div>
          <div>
            <label for="sc-icons-rule-test" style="display: block; font-size: 12px; font-weight: 600; color: ${palette.textPrimary}; margin-bottom: 4px;">Test name (optional)</label>
            <input type="text" id="sc-icons-rule-test" value="${escapeHtml(this.testSampleText)}" placeholder="Type a food/note/exercise…" style="${inputStyle}" />
            <div id="sc-icons-test-status" style="margin-top: 4px; font-size: 11px; font-weight: 600; color: ${
              testMatchResult === true
                ? palette.accentGreen
                : testMatchResult === false
                  ? palette.textMuted
                  : palette.textMuted
            };">${
              testMatchResult === true
                ? 'Matches this rule'
                : testMatchResult === false
                  ? 'Does not match'
                  : 'Live regex check'
            }</div>
          </div>
        </div>
      `.replace(
          '{TARGET_BUTTONS}',
          (['any', 'food', 'exercise', 'biometric', 'note'] as IconRuleTarget[])
            .map((t) => {
              const active = draft.target === t;
              return `
                <button type="button" role="radio" aria-checked="${active ? 'true' : 'false'}" data-icon-rule-target="${t}" style="
                  padding: 4px 9px;
                  border: none;
                  border-radius: 4px;
                  font-size: 11.5px;
                  font-weight: 600;
                  cursor: pointer;
                  background: ${active ? palette.accentBlue : 'transparent'};
                  color: ${active ? '#ffffff' : palette.textMuted};
                ">${TARGET_LABELS[t]}</button>
              `;
            })
            .join('')
        )
      : '';

    const kindTabsHtml = (
      [
        { id: 'lucide', label: 'Lucide icon' },
        { id: 'emoji', label: 'Emoji' },
        { id: 'url', label: 'Image URL' },
      ] as Array<{ id: IconKind; label: string }>
    )
      .map((tab) => {
        const active = this.activePickerKind === tab.id;
        return `
          <button type="button" aria-pressed="${active ? 'true' : 'false'}" data-icon-picker-kind="${tab.id}" style="
            padding: 5px 12px;
            border: none;
            border-radius: 5px;
            font-size: 12px;
            font-weight: 600;
            cursor: pointer;
            background: ${active ? palette.accentGreen : 'transparent'};
            color: ${active ? '#ffffff' : palette.textMuted};
          ">${tab.label}</button>
        `;
      })
      .join('');

    let pickerAreaHtml = '';
    if (this.activePickerKind === 'lucide') {
      pickerAreaHtml = this.buildLucidePickerHtml(draft.icon, theme, palette);
    } else if (this.activePickerKind === 'emoji') {
      pickerAreaHtml = this.buildEmojiPickerHtml(draft.icon, palette);
    } else {
      pickerAreaHtml = this.buildUrlPickerHtml(draft.icon, palette);
    }

    const errorHtml = this.formError
      ? `<div role="alert" style="font-size: 12px; color: ${palette.accentRed}; background: rgba(220, 38, 38, 0.08); border: 1px solid rgba(220, 38, 38, 0.3); padding: 7px 10px; border-radius: 6px;">${escapeHtml(this.formError)}</div>`
      : '';

    return `
      <div style="display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 10px; padding-bottom: 10px; border-bottom: 1px solid ${palette.border};">
        <div style="flex: 1 1 240px; min-width: 0;">
          <div style="font-size: 14px; font-weight: 600; color: ${palette.textPrimary};">${escapeHtml(headingTitle)}</div>
          <div style="font-size: 12px; color: ${palette.textMuted}; margin-top: 2px; line-height: 1.4;">${escapeHtml(headingDesc)}</div>
        </div>
        ${
          isDefaultMode
            ? `<button type="button" id="sc-icons-reset-default" style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 5px 10px; font-size: 11.5px; font-weight: 500; cursor: pointer;">Reset default</button>`
            : ''
        }
      </div>

      ${errorHtml}
      ${ruleFieldsHtml}

      <div style="display: flex; flex-wrap: wrap; gap: 10px; align-items: center;">
        <div style="font-size: 11.5px; font-weight: 600; color: ${palette.textMuted};">Preview:</div>
        <div data-sc-icon-preview="light" style="display: inline-flex; align-items: center; gap: 7px; padding: 5px 10px; border-radius: 6px; border: 1px solid #cbd5e1; background: ${escapeHtml(lightRowBg)}; color: #0f172a; font-size: 12px; font-weight: 500;">
          <span data-sc-icon-preview-glyph="light" style="display: inline-flex; align-items: center;">${lightPreviewIcon}</span>
          <span>${escapeHtml(previewLabel)}</span>
          <span style="font-size: 10px; color: #64748b;">(Light)</span>
        </div>
        <div data-sc-icon-preview="dark" style="display: inline-flex; align-items: center; gap: 7px; padding: 5px 10px; border-radius: 6px; border: 1px solid #334155; background: ${escapeHtml(darkRowBg)}; color: #f8fafc; font-size: 12px; font-weight: 500;">
          <span data-sc-icon-preview-glyph="dark" style="display: inline-flex; align-items: center;">${darkPreviewIcon}</span>
          <span>${escapeHtml(previewLabel)}</span>
          <span style="font-size: 10px; color: #94a3b8;">(Dark)</span>
        </div>
      </div>

      <div style="display: flex; flex-direction: column; gap: 10px; padding-top: 4px; border-top: 1px solid ${palette.border};">
        <div style="display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;">
          <div style="display: inline-flex; background: ${palette.toggleBg}; border: 1px solid ${palette.toggleBorder}; border-radius: 6px; padding: 2px; gap: 2px;">
            ${kindTabsHtml}
          </div>
          <span style="font-size: 11.5px; color: ${palette.textMuted};">Selected: <strong style="color: ${palette.textPrimary};">${escapeHtml(draft.icon.kind === 'lucide' ? draft.icon.value : draft.icon.kind === 'emoji' ? draft.icon.value : 'Image URL')}</strong></span>
        </div>

        ${pickerAreaHtml}
      </div>

      <div style="display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding-top: 10px; border-top: 1px solid ${palette.border};">
        <div>
          ${
            isExistingRule
              ? `<button type="button" id="sc-icons-delete-rule" style="background: transparent; color: ${palette.accentRed}; border: 1px solid ${palette.accentRed}; border-radius: 6px; padding: 6px 13px; font-size: 12px; font-weight: 600; cursor: pointer;">Delete</button>`
              : this.selection.mode === 'newRule'
                ? `<button type="button" id="sc-icons-cancel-rule" style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 6px 12px; font-size: 12px; font-weight: 500; cursor: pointer;">Cancel</button>`
                : ''
          }
        </div>
        <button type="button" id="sc-icons-save-btn" style="background: ${palette.accentGreen}; color: #ffffff; border: none; border-radius: 6px; padding: 6px 16px; font-size: 12px; font-weight: 600; cursor: pointer;">Save</button>
      </div>
    `;
  }

  private buildLucidePickerHtml(
    icon: IconSpec,
    theme: ThemeMode,
    palette: IconsTabPalette
  ): string {
    const status = this.catalog.getStatus();
    const lightColor = normalizeHexColor(
      icon.kind === 'lucide' ? icon.lightColor : undefined,
      '#16a34a'
    );
    const darkColor = normalizeHexColor(
      icon.kind === 'lucide' ? icon.darkColor : undefined,
      '#4ade80'
    );

    const swatchesHtml = LUCIDE_COLOR_PRESETS.map((preset) => {
      const selected =
        lightColor.toLowerCase() === preset.light.toLowerCase() &&
        darkColor.toLowerCase() === preset.dark.toLowerCase();
      return `
        <button
          type="button"
          data-lucide-color-preset="${preset.light}:${preset.dark}"
          aria-label="${escapeHtml(preset.label)} colour preset"
          aria-pressed="${selected ? 'true' : 'false'}"
          title="${escapeHtml(preset.label)} (Light ${preset.light} / Dark ${preset.dark})"
          style="
            width: 22px;
            height: 22px;
            border-radius: 5px;
            border: 2px solid ${selected ? palette.textPrimary : palette.border};
            background: ${theme === 'dark' ? preset.dark : preset.light};
            cursor: pointer;
            padding: 0;
          "
        ></button>
      `;
    }).join('');

    const catalogInfoText = status.lucideLoaded
      ? `${status.totalLucideCount.toLocaleString('en-GB')} icons · v${status.bundledVersion}${
          status.extraCdnCount > 0 ? ` (+${status.extraCdnCount} from CDN)` : ''
        }`
      : status.lucideError
        ? 'Lucide catalog unavailable'
        : 'Loading Lucide catalog…';

    return `
      <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; padding: 8px 10px; background: ${palette.surface}; border: 1px solid ${palette.border}; border-radius: 6px;">
        <div style="display: inline-flex; align-items: center; gap: 5px; flex-wrap: wrap;">
          <span style="font-size: 11.5px; font-weight: 600; color: ${palette.textMuted}; margin-right: 2px;">Colour:</span>
          ${swatchesHtml}
        </div>
        <div style="display: inline-flex; align-items: center; gap: 10px; flex-wrap: wrap;">
          <label style="display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; color: ${palette.textMuted};">
            Light
            <input type="color" id="sc-lucide-color-light" value="${escapeHtml(lightColor)}" style="width: 26px; height: 24px; padding: 1px; border: 1px solid ${palette.border}; border-radius: 4px; background: ${palette.surface}; cursor: pointer;" />
            <input type="text" id="sc-lucide-hex-light" aria-label="Light mode icon hex colour" value="${escapeHtml(lightColor)}" maxlength="7" spellcheck="false" style="width: 68px; padding: 3px 6px; font-size: 11px; font-family: 'JetBrains Mono', ui-monospace, monospace; background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 4px;" />
          </label>
          <label style="display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; color: ${palette.textMuted};">
            Dark
            <input type="color" id="sc-lucide-color-dark" value="${escapeHtml(darkColor)}" style="width: 26px; height: 24px; padding: 1px; border: 1px solid ${palette.border}; border-radius: 4px; background: ${palette.surface}; cursor: pointer;" />
            <input type="text" id="sc-lucide-hex-dark" aria-label="Dark mode icon hex colour" value="${escapeHtml(darkColor)}" maxlength="7" spellcheck="false" style="width: 68px; padding: 3px 6px; font-size: 11px; font-family: 'JetBrains Mono', ui-monospace, monospace; background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 4px;" />
          </label>
        </div>
      </div>

      <div style="display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;">
        <input
          type="text"
          id="sc-lucide-search-input"
          aria-label="Filter Lucide icons"
          value="${escapeHtml(this.lucideSearchQuery)}"
          placeholder="Filter Lucide icons (e.g. vegan, coffee, walk) — click a tile or press Enter…"
          style="flex: 1 1 240px; min-width: 180px; background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 6px 10px; font-size: 12px;"
        />
        <div style="display: inline-flex; align-items: center; gap: 8px;">
          <span style="font-size: 11px; color: ${status.lucideError ? palette.accentRed : palette.textMuted};">${escapeHtml(catalogInfoText)}</span>
          <button type="button" id="sc-lucide-refresh-cdn" ${status.refreshingCdn ? 'disabled' : ''} style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 5px 9px; font-size: 11px; font-weight: 500; cursor: ${status.refreshingCdn ? 'not-allowed' : 'pointer'}; opacity: ${status.refreshingCdn ? '0.6' : '1'};">${status.refreshingCdn ? 'Refreshing…' : 'Refresh Lucide catalog'}</button>
        </div>
      </div>

      <div id="sc-lucide-grid-wrap" style="max-height: 270px; overflow-y: auto; border: 1px solid ${palette.border}; border-radius: 6px; background: ${palette.surface}; padding: 8px;">
        ${this.buildLucideGridInnerHtml(icon, theme, palette)}
      </div>
    `;
  }

  private buildLucideGridInnerHtml(
    icon: IconSpec,
    theme: ThemeMode,
    palette: IconsTabPalette
  ): string {
    const status = this.catalog.getStatus();
    if (!status.lucideLoaded) {
      if (status.lucideError) {
        return `
          <div style="padding: 18px 14px; text-align: center; display: flex; flex-direction: column; align-items: center; gap: 8px;">
            <div style="font-size: 12px; color: ${palette.accentRed};">${escapeHtml(status.lucideError)}</div>
            <button type="button" id="sc-lucide-retry-load" style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 5px 12px; font-size: 11.5px; font-weight: 500; cursor: pointer;">Retry loading</button>
          </div>
        `;
      }
      return `<div style="padding: 20px; text-align: center; font-size: 12px; color: ${palette.textMuted};">Loading Lucide icon library…</div>`;
    }

    const { items, totalMatches } = this.catalog.searchLucide(
      this.lucideSearchQuery,
      this.lucideVisibleLimit
    );
    if (items.length === 0) {
      return `<div style="padding: 20px; text-align: center; font-size: 12px; color: ${palette.textMuted};">No Lucide icons match “${escapeHtml(this.lucideSearchQuery)}”.</div>`;
    }

    const selectedName = icon.kind === 'lucide' ? icon.value : '';
    const strokeColor = getLucideSpecColor(
      icon.kind === 'lucide' ? icon : { kind: 'lucide', value: 'apple', lightColor: '#16a34a', darkColor: '#4ade80' },
      theme
    );

    const cardsHtml = items
      .map((entry) => {
        const isSelected = selectedName === entry.name;
        const innerSvg = this.catalog.getLucideInnerSvg(entry.name);
        const glyphHtml = innerSvg
          ? `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="${escapeHtml(strokeColor)}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${innerSvg}</svg>`
          : `<span style="font-size: 10px; color: ${palette.accentBlue};">CDN</span>`;
        return `
          <button
            type="button"
            data-pick-lucide="${escapeHtml(entry.name)}"
            title="${escapeHtml(entry.name)}${entry.tags ? ` — ${escapeHtml(entry.tags.slice(0, 120))}` : ''}"
            style="
              display: flex;
              flex-direction: column;
              align-items: center;
              justify-content: center;
              gap: 4px;
              padding: 7px 4px;
              border-radius: 6px;
              border: 1px solid ${isSelected ? palette.accentBlue : palette.border};
              background: ${isSelected ? (theme === 'dark' ? 'rgba(59,130,246,0.22)' : '#eff6ff') : 'transparent'};
              color: ${palette.textPrimary};
              cursor: pointer;
              min-width: 0;
            "
          >
            ${glyphHtml}
            <span style="font-size: 10px; color: ${palette.textMuted}; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(entry.name)}</span>
          </button>
        `;
      })
      .join('');

    const showMoreHtml =
      totalMatches > items.length
        ? `<div style="margin-top: 8px; text-align: center;"><button type="button" id="sc-lucide-show-more" style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 5px 12px; font-size: 11.5px; cursor: pointer;">Show more (${items.length} of ${totalMatches})</button></div>`
        : '';

    return `
      <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); gap: 6px;">
        ${cardsHtml}
      </div>
      ${showMoreHtml}
    `;
  }

  private buildEmojiPickerHtml(icon: IconSpec, palette: IconsTabPalette): string {
    const status = this.catalog.getStatus();
    const countText = status.emojiLoaded
      ? `${status.totalEmojiCount.toLocaleString('en-GB')} Unicode emojis`
      : status.emojiError
        ? 'Emoji catalog unavailable'
        : 'Loading Unicode emoji catalog…';

    return `
      <div style="display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;">
        <input
          type="text"
          id="sc-emoji-search-input"
          aria-label="Filter emojis"
          value="${escapeHtml(this.emojiSearchQuery)}"
          placeholder="Filter emojis (e.g. tea, coffee, walk, salad) — click a tile or press Enter…"
          style="flex: 1 1 240px; min-width: 180px; background: ${palette.surface}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 6px 10px; font-size: 12px;"
        />
        <span style="font-size: 11px; color: ${status.emojiError ? palette.accentRed : palette.textMuted};">${escapeHtml(countText)}</span>
      </div>

      <div id="sc-emoji-grid-wrap" style="max-height: 290px; overflow-y: auto; border: 1px solid ${palette.border}; border-radius: 6px; background: ${palette.surface}; padding: 8px;">
        ${this.buildEmojiGridInnerHtml(icon, palette)}
      </div>
    `;
  }

  private buildEmojiGridInnerHtml(icon: IconSpec, palette: IconsTabPalette): string {
    const status = this.catalog.getStatus();
    if (!status.emojiLoaded) {
      if (status.emojiError) {
        return `
          <div style="padding: 18px 14px; text-align: center; display: flex; flex-direction: column; align-items: center; gap: 8px;">
            <div style="font-size: 12px; color: ${palette.accentRed};">${escapeHtml(status.emojiError)}</div>
            <button type="button" id="sc-emoji-retry-load" style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 5px 12px; font-size: 11.5px; font-weight: 500; cursor: pointer;">Retry loading</button>
          </div>
        `;
      }
      return `<div style="padding: 20px; text-align: center; font-size: 12px; color: ${palette.textMuted};">Loading Unicode emoji catalog…</div>`;
    }

    const { items, totalMatches } = this.catalog.searchEmoji(
      this.emojiSearchQuery,
      this.emojiVisibleLimit
    );
    if (items.length === 0) {
      return `<div style="padding: 20px; text-align: center; font-size: 12px; color: ${palette.textMuted};">No emojis match “${escapeHtml(this.emojiSearchQuery)}”.</div>`;
    }

    const selectedEmoji = icon.kind === 'emoji' ? icon.value : '';
    const cardsHtml = items
      .map((entry) => {
        const isSelected = selectedEmoji === entry.unicode;
        return `
          <button
            type="button"
            data-pick-emoji="${escapeHtml(entry.unicode)}"
            title="${escapeHtml(entry.label)}${entry.tags ? ` — ${escapeHtml(entry.tags.slice(0, 120))}` : ''}"
            style="
              display: flex;
              flex-direction: column;
              align-items: center;
              justify-content: center;
              gap: 3px;
              padding: 6px 4px;
              border-radius: 6px;
              border: 1px solid ${isSelected ? palette.accentBlue : palette.border};
              background: ${isSelected ? 'rgba(37,99,235,0.14)' : 'transparent'};
              cursor: pointer;
              min-width: 0;
            "
          >
            <span style="font-size: 20px; line-height: 1.15;">${escapeHtml(entry.unicode)}</span>
            <span style="font-size: 9.5px; color: ${palette.textMuted}; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(entry.label)}</span>
          </button>
        `;
      })
      .join('');

    const showMoreHtml =
      totalMatches > items.length
        ? `<div style="margin-top: 8px; text-align: center;"><button type="button" id="sc-emoji-show-more" style="background: ${palette.btnSecondaryBg}; color: ${palette.btnSecondaryText}; border: 1px solid ${palette.border}; border-radius: 5px; padding: 5px 12px; font-size: 11.5px; cursor: pointer;">Show more (${items.length} of ${totalMatches})</button></div>`
        : '';

    return `
      <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(84px, 1fr)); gap: 6px;">
        ${cardsHtml}
      </div>
      ${showMoreHtml}
    `;
  }

  private buildUrlPickerHtml(icon: IconSpec, palette: IconsTabPalette): string {
    const rawVal = icon.kind === 'url' ? icon.value : '';
    const validUrl = rawVal ? sanitizeIconUrl(rawVal) : null;
    const statusText = !rawVal
      ? 'Enter an https:// image URL or base64 data:image/* URI (PNG, JPEG, WebP, GIF).'
      : validUrl
        ? 'Valid image URL (loaded with referrerpolicy="no-referrer").'
        : 'URL must start with https:// or a safe raster data:image/* base64 URI.';

    return `
      <div style="display: flex; flex-direction: column; gap: 8px; padding: 10px; background: ${palette.surface}; border: 1px solid ${palette.border}; border-radius: 6px;">
        <label for="sc-icon-url-input" style="font-size: 12px; font-weight: 600; color: ${palette.textPrimary};">Icon image URL</label>
        <input
          type="url"
          id="sc-icon-url-input"
          value="${escapeHtml(rawVal)}"
          placeholder="https://example.com/icon.png"
          spellcheck="false"
          style="width: 100%; box-sizing: border-box; background: ${palette.cardBg}; color: ${palette.textPrimary}; border: 1px solid ${palette.border}; border-radius: 6px; padding: 6px 10px; font-size: 12px; font-family: 'JetBrains Mono', ui-monospace, monospace;"
        />
        <div id="sc-icon-url-status" style="font-size: 11.5px; color: ${
          !rawVal ? palette.textMuted : validUrl ? palette.accentGreen : palette.accentRed
        };">${escapeHtml(statusText)}</div>
      </div>
    `;
  }

  public bindEvents(
    root: HTMLElement,
    ctx: IconsTabRenderContext,
    callbacks: IconsTabCallbacks
  ): void {
    // Ensure relevant catalog is loaded lazily when this tab is rendered (avoid auto-retrying after an error)
    const status = this.catalog.getStatus();
    if (this.activePickerKind === 'lucide' && !status.lucideLoaded && !status.lucideError) {
      void this.catalog.ensureLucideLoaded();
    } else if (this.activePickerKind === 'emoji' && !status.emojiLoaded && !status.emojiError) {
      void this.catalog.ensureEmojiLoaded();
    }

    // Left pane: select entry-type default
    for (const btn of Array.from(root.querySelectorAll<HTMLButtonElement>('[data-icon-select-default]'))) {
      btn.addEventListener('click', () => {
        const entryKind = btn.dataset.iconSelectDefault as DayEntryIconKind | undefined;
        if (!entryKind) return;
        this.selection = { mode: 'default', entryKind };
        this.formError = null;
        this.loadDraftForSelection(ctx.icons);
        callbacks.onRequestRerender();
      });
    }

    // Left pane: select specific rule
    for (const btn of Array.from(root.querySelectorAll<HTMLButtonElement>('[data-icon-select-rule]'))) {
      btn.addEventListener('click', () => {
        const ruleId = btn.dataset.iconSelectRule;
        if (!ruleId) return;
        this.selection = { mode: 'rule', ruleId };
        this.formError = null;
        this.loadDraftForSelection(ctx.icons);
        callbacks.onRequestRerender();
      });
    }

    // Left pane: move rule priority up/down
    for (const btn of Array.from(root.querySelectorAll<HTMLButtonElement>('[data-icon-move-rule]'))) {
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        const ruleId = btn.dataset.iconMoveRule;
        const dir = Number.parseInt(btn.dataset.iconMoveDir ?? '0', 10);
        if (!ruleId || (dir !== -1 && dir !== 1)) return;
        const nextIcons = cloneDayViewIcons(ctx.icons);
        const idx = nextIcons.rules.findIndex((r) => r.id === ruleId);
        const targetIdx = idx + dir;
        if (idx < 0 || targetIdx < 0 || targetIdx >= nextIcons.rules.length) return;
        const [moved] = nextIcons.rules.splice(idx, 1);
        nextIcons.rules.splice(targetIdx, 0, moved);
        callbacks.onCommitIcons(nextIcons, `Updated priority order for "${moved.name}".`);
      });
    }

    // Left pane: + Add rule
    root.querySelector('#sc-icons-add-rule')?.addEventListener('click', () => {
      this.selection = { mode: 'newRule' };
      this.formError = null;
      this.testSampleText = '';
      this.editorDraft = {
        name: '',
        target: 'food',
        pattern: '',
        icon: { ...DEFAULT_ENTRY_TYPE_ICONS.food },
      };
      this.activePickerKind = 'lucide';
      callbacks.onRequestRerender();
    });

    // Right pane: reset built-in default icon
    root.querySelector('#sc-icons-reset-default')?.addEventListener('click', () => {
      if (this.selection.mode !== 'default') return;
      const entryKind = this.selection.entryKind;
      const nextIcons = cloneDayViewIcons(ctx.icons);
      nextIcons.defaults[entryKind] = { ...DEFAULT_ENTRY_TYPE_ICONS[entryKind] };
      this.editorDraft = {
        name: '',
        target: entryKind,
        pattern: '',
        icon: { ...DEFAULT_ENTRY_TYPE_ICONS[entryKind] },
      };
      this.activePickerKind = 'lucide';
      this.formError = null;
      callbacks.onCommitIcons(nextIcons, `Reset ${entryKind} default icon.`);
    });

    // Rule fields: live updates without wiping focus
    root.querySelector<HTMLInputElement>('#sc-icons-rule-name')?.addEventListener('input', (ev) => {
      if (!this.editorDraft) return;
      this.editorDraft.name = (ev.target as HTMLInputElement).value;
    });

    root.querySelector<HTMLInputElement>('#sc-icons-rule-pattern')?.addEventListener('input', (ev) => {
      if (!this.editorDraft) return;
      this.editorDraft.pattern = (ev.target as HTMLInputElement).value;
      this.updateRegexLiveIndicators(root, ctx.palette);
    });

    root.querySelector<HTMLInputElement>('#sc-icons-rule-test')?.addEventListener('input', (ev) => {
      this.testSampleText = (ev.target as HTMLInputElement).value;
      this.updateRegexLiveIndicators(root, ctx.palette);
    });

    for (const btn of Array.from(root.querySelectorAll<HTMLButtonElement>('[data-icon-rule-target]'))) {
      btn.addEventListener('click', () => {
        if (!this.editorDraft) return;
        const target = btn.dataset.iconRuleTarget as IconRuleTarget | undefined;
        if (!target) return;
        this.editorDraft.target = target;
        callbacks.onRequestRerender();
      });
    }

    // Picker kind tabs (Lucide / Emoji / URL)
    for (const btn of Array.from(root.querySelectorAll<HTMLButtonElement>('[data-icon-picker-kind]'))) {
      btn.addEventListener('click', () => {
        const nextKind = btn.dataset.iconPickerKind as IconKind | undefined;
        if (!nextKind || !this.editorDraft) return;
        this.activePickerKind = nextKind;
        this.formError = null;
        if (nextKind === 'lucide' && !this.catalog.getStatus().lucideLoaded) {
          void this.catalog.ensureLucideLoaded();
        } else if (nextKind === 'emoji' && !this.catalog.getStatus().emojiLoaded) {
          void this.catalog.ensureEmojiLoaded();
        }
        callbacks.onRequestRerender();
      });
    }

    // Lucide colour presets & pickers
    for (const swatch of Array.from(root.querySelectorAll<HTMLButtonElement>('[data-lucide-color-preset]'))) {
      swatch.addEventListener('click', () => {
        if (!this.editorDraft) return;
        const [light, dark] = (swatch.dataset.lucideColorPreset || '').split(':');
        if (!light || !dark) return;
        const curName = this.editorDraft.icon.kind === 'lucide' ? this.editorDraft.icon.value : 'apple';
        this.editorDraft.icon = {
          kind: 'lucide',
          value: curName,
          lightColor: light,
          darkColor: dark,
        };
        callbacks.onRequestRerender();
      });
    }

    this.bindLucideColorPair(root, 'light', ctx, callbacks);
    this.bindLucideColorPair(root, 'dark', ctx, callbacks);

    // Lucide live search (updates only grid container so input focus stays intact; Enter selects top/exact match)
    const lucideSearchInput = root.querySelector<HTMLInputElement>('#sc-lucide-search-input');
    lucideSearchInput?.addEventListener('input', (ev) => {
      this.lucideSearchQuery = (ev.target as HTMLInputElement).value;
      this.lucideVisibleLimit = 120;
      const gridWrap = root.querySelector<HTMLElement>('#sc-lucide-grid-wrap');
      if (gridWrap && this.editorDraft) {
        gridWrap.innerHTML = this.buildLucideGridInnerHtml(this.editorDraft.icon, ctx.theme, ctx.palette);
      }
    });
    lucideSearchInput?.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter') return;
      ev.preventDefault();
      if (!this.catalog.getStatus().lucideLoaded) return;
      const { items } = this.catalog.searchLucide(this.lucideSearchQuery, 1);
      if (items.length > 0) {
        this.selectLucideIcon(items[0].name, callbacks);
      }
    });

    const lucideGridWrap = root.querySelector<HTMLElement>('#sc-lucide-grid-wrap');
    if (lucideGridWrap) {
      this.bindLucideGridClicks(lucideGridWrap, ctx, callbacks);
    }

    // Manual Lucide CDN refresh
    root.querySelector('#sc-lucide-refresh-cdn')?.addEventListener('click', () => {
      void this.catalog
        .refreshLucideFromCdn()
        .then((res) => {
          callbacks.onStatusBanner(
            `Lucide catalog refreshed (${res.totalCount.toLocaleString('en-GB')} icons${
              res.addedCount > 0 ? `, +${res.addedCount} newer from CDN` : ''
            }).`,
            'success'
          );
        })
        .catch((err) => {
          callbacks.onStatusBanner(
            err instanceof Error ? err.message : 'Failed to refresh Lucide catalog.',
            'error'
          );
        });
    });

    // Emoji live search (updates only grid container so input focus stays intact; Enter selects top match)
    const emojiSearchInput = root.querySelector<HTMLInputElement>('#sc-emoji-search-input');
    emojiSearchInput?.addEventListener('input', (ev) => {
      this.emojiSearchQuery = (ev.target as HTMLInputElement).value;
      this.emojiVisibleLimit = 160;
      const gridWrap = root.querySelector<HTMLElement>('#sc-emoji-grid-wrap');
      if (gridWrap && this.editorDraft) {
        gridWrap.innerHTML = this.buildEmojiGridInnerHtml(this.editorDraft.icon, ctx.palette);
      }
    });
    emojiSearchInput?.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter') return;
      ev.preventDefault();
      if (!this.catalog.getStatus().emojiLoaded) return;
      const { items } = this.catalog.searchEmoji(this.emojiSearchQuery, 1);
      if (items.length > 0) {
        this.selectEmojiIcon(items[0].unicode, callbacks);
      }
    });

    const emojiGridWrap = root.querySelector<HTMLElement>('#sc-emoji-grid-wrap');
    if (emojiGridWrap) {
      this.bindEmojiGridClicks(emojiGridWrap, ctx, callbacks);
    }

    // Image URL input
    root.querySelector<HTMLInputElement>('#sc-icon-url-input')?.addEventListener('input', (ev) => {
      if (!this.editorDraft) return;
      const rawUrl = (ev.target as HTMLInputElement).value.trim();
      this.editorDraft.icon = { kind: 'url', value: rawUrl };
      const statusEl = root.querySelector<HTMLElement>('#sc-icon-url-status');
      const valid = rawUrl ? sanitizeIconUrl(rawUrl) : null;
      if (statusEl) {
        if (!rawUrl) {
          statusEl.textContent =
            'Enter an https:// image URL or base64 data:image/* URI (PNG, JPEG, WebP, GIF).';
          statusEl.style.color = ctx.palette.textMuted;
        } else if (valid) {
          statusEl.textContent = 'Valid image URL (loaded with referrerpolicy="no-referrer").';
          statusEl.style.color = ctx.palette.accentGreen;
        } else {
          statusEl.textContent =
            'URL must start with https:// or a safe raster data:image/* base64 URI.';
          statusEl.style.color = ctx.palette.accentRed;
        }
      }
      this.updatePreviewGlyphsInPlace(root);
    });

    // Cancel new rule
    root.querySelector('#sc-icons-cancel-rule')?.addEventListener('click', () => {
      this.selection = { mode: 'default', entryKind: 'food' };
      this.formError = null;
      this.loadDraftForSelection(ctx.icons);
      callbacks.onRequestRerender();
    });

    // Delete existing rule
    root.querySelector('#sc-icons-delete-rule')?.addEventListener('click', () => {
      if (this.selection.mode !== 'rule') return;
      const ruleId = this.selection.ruleId;
      const nextIcons = cloneDayViewIcons(ctx.icons);
      const removed = nextIcons.rules.find((r) => r.id === ruleId);
      nextIcons.rules = nextIcons.rules.filter((r) => r.id !== ruleId);
      this.selection = { mode: 'default', entryKind: 'food' };
      this.formError = null;
      this.loadDraftForSelection(nextIcons);
      callbacks.onCommitIcons(
        nextIcons,
        removed ? `Deleted icon rule "${removed.name}".` : 'Deleted icon rule.'
      );
    });

    // Save button (commits Entry-Type Default or Specific Rule immediately)
    root.querySelector('#sc-icons-save-btn')?.addEventListener('click', () => {
      this.handleSave(ctx, callbacks);
    });
  }

  private bindLucideColorPair(
    root: HTMLElement,
    mode: ThemeMode,
    ctx: IconsTabRenderContext,
    callbacks: IconsTabCallbacks
  ): void {
    const pickerEl = root.querySelector<HTMLInputElement>(`#sc-lucide-color-${mode}`);
    const hexEl = root.querySelector<HTMLInputElement>(`#sc-lucide-hex-${mode}`);

    pickerEl?.addEventListener('input', () => {
      if (!this.editorDraft) return;
      const curName = this.editorDraft.icon.kind === 'lucide' ? this.editorDraft.icon.value : 'apple';
      const curLight = this.editorDraft.icon.lightColor || '#16a34a';
      const curDark = this.editorDraft.icon.darkColor || '#4ade80';
      const nextHex = normalizeHexColor(pickerEl.value, mode === 'dark' ? curDark : curLight);
      this.editorDraft.icon = {
        kind: 'lucide',
        value: curName,
        lightColor: mode === 'light' ? nextHex : curLight,
        darkColor: mode === 'dark' ? nextHex : curDark,
      };
      if (hexEl) hexEl.value = nextHex;
      this.updatePreviewGlyphsInPlace(root);
    });

    pickerEl?.addEventListener('change', () => {
      callbacks.onRequestRerender();
    });

    hexEl?.addEventListener('change', () => {
      if (!this.editorDraft) return;
      const curName = this.editorDraft.icon.kind === 'lucide' ? this.editorDraft.icon.value : 'apple';
      const curLight = this.editorDraft.icon.lightColor || '#16a34a';
      const curDark = this.editorDraft.icon.darkColor || '#4ade80';
      const nextHex = normalizeHexColor(hexEl.value, mode === 'dark' ? curDark : curLight);
      this.editorDraft.icon = {
        kind: 'lucide',
        value: curName,
        lightColor: mode === 'light' ? nextHex : curLight,
        darkColor: mode === 'dark' ? nextHex : curDark,
      };
      callbacks.onRequestRerender();
    });
  }

  private selectLucideIcon(name: string, callbacks: IconsTabCallbacks): void {
    if (!isValidLucideIconName(name) || !this.editorDraft) return;
    const curLight = this.editorDraft.icon.lightColor || '#16a34a';
    const curDark = this.editorDraft.icon.darkColor || '#4ade80';
    this.editorDraft.icon = {
      kind: 'lucide',
      value: name,
      lightColor: curLight,
      darkColor: curDark,
    };
    this.formError = null;
    if (!this.catalog.getLucideInnerSvg(name)) {
      void this.catalog.ensureLucideSvg(name);
    }
    callbacks.onRequestRerender();
  }

  private selectEmojiIcon(unicode: string, callbacks: IconsTabCallbacks): void {
    if (!unicode || !this.editorDraft) return;
    this.editorDraft.icon = { kind: 'emoji', value: unicode };
    this.formError = null;
    callbacks.onRequestRerender();
  }

  private bindLucideGridClicks(
    gridWrap: HTMLElement,
    ctx: IconsTabRenderContext,
    callbacks: IconsTabCallbacks
  ): void {
    // Delegate all Lucide tile, retry, and show-more clicks so search typing never rebinds listeners
    gridWrap.addEventListener('click', (ev) => {
      const target = ev.target as Element | null;
      if (!target) return;

      if (target.closest('#sc-lucide-retry-load')) {
        void this.catalog.ensureLucideLoaded();
        callbacks.onRequestRerender();
        return;
      }

      if (target.closest('#sc-lucide-show-more')) {
        this.lucideVisibleLimit += 120;
        if (this.editorDraft) {
          gridWrap.innerHTML = this.buildLucideGridInnerHtml(
            this.editorDraft.icon,
            ctx.theme,
            ctx.palette
          );
        }
        return;
      }

      const tile = target.closest<HTMLButtonElement>('[data-pick-lucide]');
      const name = tile?.dataset.pickLucide;
      if (name) {
        this.selectLucideIcon(name, callbacks);
      }
    });
  }

  private bindEmojiGridClicks(
    gridWrap: HTMLElement,
    ctx: IconsTabRenderContext,
    callbacks: IconsTabCallbacks
  ): void {
    // Delegate all Emoji tile, retry, and show-more clicks so search typing never rebinds listeners
    gridWrap.addEventListener('click', (ev) => {
      const target = ev.target as Element | null;
      if (!target) return;

      if (target.closest('#sc-emoji-retry-load')) {
        void this.catalog.ensureEmojiLoaded();
        callbacks.onRequestRerender();
        return;
      }

      if (target.closest('#sc-emoji-show-more')) {
        this.emojiVisibleLimit += 160;
        if (this.editorDraft) {
          gridWrap.innerHTML = this.buildEmojiGridInnerHtml(this.editorDraft.icon, ctx.palette);
        }
        return;
      }

      const tile = target.closest<HTMLButtonElement>('[data-pick-emoji]');
      const unicode = tile?.dataset.pickEmoji;
      if (unicode) {
        this.selectEmojiIcon(unicode, callbacks);
      }
    });
  }

  private updateRegexLiveIndicators(root: HTMLElement, palette: IconsTabPalette): void {
    if (!this.editorDraft) return;
    const statusEl = root.querySelector<HTMLElement>('#sc-icons-regex-status');
    const testEl = root.querySelector<HTMLElement>('#sc-icons-test-status');
    const pattern = this.editorDraft.pattern;
    const check = validateIconRegexPattern(pattern);

    if (statusEl) {
      if (!pattern.trim()) {
        statusEl.textContent = 'Enter a JavaScript regular expression, e.g. coffee|espresso|latte';
        statusEl.style.color = palette.textMuted;
      } else if (check.valid) {
        statusEl.textContent = 'Valid regular expression (case-insensitive)';
        statusEl.style.color = palette.accentGreen;
      } else {
        statusEl.textContent = check.error || 'Invalid regular expression';
        statusEl.style.color = palette.accentRed;
      }
    }

    if (testEl) {
      if (!this.testSampleText.trim() || !check.valid) {
        testEl.textContent = 'Live regex check';
        testEl.style.color = palette.textMuted;
      } else if (testIconRegexMatch(pattern, this.testSampleText)) {
        testEl.textContent = 'Matches this rule';
        testEl.style.color = palette.accentGreen;
      } else {
        testEl.textContent = 'Does not match';
        testEl.style.color = palette.textMuted;
      }
    }
  }

  private updatePreviewGlyphsInPlace(root: HTMLElement): void {
    if (!this.editorDraft) return;
    const resolveSvg = (name: string) => this.catalog.getLucideInnerSvg(name);
    for (const mode of ['light', 'dark'] as const) {
      const slot = root.querySelector<HTMLElement>(`[data-sc-icon-preview-glyph="${mode}"]`);
      if (slot) {
        slot.innerHTML = renderIconSpecHtml(this.editorDraft.icon, {
          theme: mode,
          size: 16,
          resolveLucideSvg: resolveSvg,
        });
      }
    }
  }

  private handleSave(ctx: IconsTabRenderContext, callbacks: IconsTabCallbacks): void {
    if (!this.editorDraft) return;

    const validatedIcon = this.validateDraftIcon(this.editorDraft.icon);
    if (!validatedIcon) {
      callbacks.onRequestRerender();
      return;
    }

    const nextIcons = cloneDayViewIcons(ctx.icons);

    if (this.selection.mode === 'default') {
      const entryKind = this.selection.entryKind;
      nextIcons.defaults[entryKind] = validatedIcon;
      this.formError = null;
      callbacks.onCommitIcons(nextIcons, `Saved ${entryKind} default icon.`);
      return;
    }

    const cleanName = this.editorDraft.name.trim();
    if (!cleanName) {
      this.formError = 'Please enter a name for this icon setting.';
      callbacks.onRequestRerender();
      return;
    }

    const cleanPattern = this.editorDraft.pattern.trim();
    const regexCheck = validateIconRegexPattern(cleanPattern);
    if (!regexCheck.valid) {
      this.formError = regexCheck.error || 'Please enter a valid JavaScript regular expression.';
      callbacks.onRequestRerender();
      return;
    }

    if (this.selection.mode === 'newRule') {
      const newRule: EntryIconRule = {
        id: createIconRuleId(),
        name: cleanName.slice(0, 120),
        target: this.editorDraft.target,
        pattern: cleanPattern,
        icon: validatedIcon,
      };
      nextIcons.rules.push(newRule);
      this.selection = { mode: 'rule', ruleId: newRule.id };
      this.editorDraft = {
        name: newRule.name,
        target: newRule.target,
        pattern: newRule.pattern,
        icon: { ...newRule.icon },
      };
      this.formError = null;
      callbacks.onCommitIcons(nextIcons, `Added icon rule "${newRule.name}".`);
      return;
    }

    const ruleId = this.selection.ruleId;
    const idx = nextIcons.rules.findIndex((r) => r.id === ruleId);
    if (idx < 0) {
      this.formError = 'This rule no longer exists.';
      callbacks.onRequestRerender();
      return;
    }

    nextIcons.rules[idx] = {
      id: ruleId,
      name: cleanName.slice(0, 120),
      target: this.editorDraft.target,
      pattern: cleanPattern,
      icon: validatedIcon,
    };
    this.formError = null;
    callbacks.onCommitIcons(nextIcons, `Saved icon rule "${cleanName}".`);
  }

  private validateDraftIcon(icon: IconSpec): IconSpec | null {
    if (icon.kind === 'lucide') {
      if (!isValidLucideIconName(icon.value)) {
        this.formError = 'Please select a valid Lucide icon.';
        return null;
      }
      return {
        kind: 'lucide',
        value: icon.value,
        lightColor: normalizeHexColor(icon.lightColor, '#16a34a'),
        darkColor: normalizeHexColor(icon.darkColor, '#4ade80'),
      };
    }

    if (icon.kind === 'emoji') {
      const val = icon.value.trim();
      if (!val) {
        this.formError = 'Please select an emoji.';
        return null;
      }
      return { kind: 'emoji', value: val };
    }

    const safeUrl = sanitizeIconUrl(icon.value);
    if (!safeUrl) {
      this.formError =
        'Image URL must start with https:// or be a valid raster base64 data:image/* URI.';
      return null;
    }
    return { kind: 'url', value: safeUrl };
  }

  private loadDraftForSelection(icons: DayViewIconPreferences): void {
    if (this.selection.mode === 'default') {
      const spec = icons.defaults[this.selection.entryKind];
      this.editorDraft = {
        name: '',
        target: this.selection.entryKind,
        pattern: '',
        icon: { ...spec },
      };
      this.activePickerKind = spec.kind;
      return;
    }

    if (this.selection.mode === 'rule') {
      const targetRuleId = this.selection.ruleId;
      const found = icons.rules.find((r) => r.id === targetRuleId);
      if (found) {
        this.editorDraft = {
          name: found.name,
          target: found.target,
          pattern: found.pattern,
          icon: { ...found.icon },
        };
        this.activePickerKind = found.icon.kind;
        return;
      }
    }

    this.editorDraft = this.createFallbackDraft(icons);
    this.activePickerKind = this.editorDraft.icon.kind;
  }

  private createFallbackDraft(icons: DayViewIconPreferences): EditorDraft {
    return {
      name: '',
      target: 'food',
      pattern: '',
      icon: { ...icons.defaults.food },
    };
  }
}
