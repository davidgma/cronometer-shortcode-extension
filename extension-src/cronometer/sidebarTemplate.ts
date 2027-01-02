// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Declarative HTML template builder for the Cronometer companion sidebar,
 * with responsive flex-wrap layouts so controls reflow cleanly at narrow panel widths,
 * Direct + Auto-refresh toggles, and normal-case selectable text.
 * Docs:
 * - CSS Flexible Box Layout: https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_flexible_box_layout
 */

/** Builds the complete inner HTML markup for the Cronometer companion sidebar. */
export function buildCronometerSidebarHtml(): string {
  return `
      <!-- Sidebar Title Header (Classic View) -->
      <div id="cronometer-sc-classic-header" style="padding: 12px 14px; border-bottom: 1px solid #334155; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 6px; background-color: #0f172a; flex-shrink: 0;">
        <h3 style="margin: 0; font-size: 14px; font-weight: 600; color: #4caf50; display: flex; align-items: center; gap: 6px; min-width: 0;">
          <span>⌨️</span><span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">Shortcode Input Sidebar</span>
        </h3>
        <div style="display: flex; align-items: center; gap: 6px; flex-shrink: 0;">
          <button id="cronometer-sc-position" type="button" style="background: none; border: none; display: flex; align-items: center; justify-content: center; padding: 4px; cursor: pointer; transition: background-color 0.2s; border-radius: 4px;" title="Toggle Sidebar Position" aria-label="Toggle Sidebar Position">
            <svg id="cronometer-sc-position-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 14px; height: 14px; color: #94a3b8; transition: transform 0.2s, color 0.2s;" aria-hidden="true">
              <line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline>
            </svg>
          </button>
          <button id="cronometer-sc-pin" type="button" style="background: none; border: none; display: flex; align-items: center; justify-content: center; padding: 4px; cursor: pointer; transition: background-color 0.2s; border-radius: 4px;" title="Pin Sidebar" aria-label="Pin Sidebar">
            <svg id="cronometer-sc-pin-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 14px; height: 14px; color: #94a3b8; transition: transform 0.2s, color 0.2s;" aria-hidden="true">
              <line x1="12" y1="17" x2="12" y2="22"></line>
              <path d="M5 17h14v-1.76a2 2 0 0 0-.44-1.24l-2.33-2.9A2 2 0 0 1 15.79 9.9V5a1 1 0 0 0-1-1H9.21a1 1 0 0 0-1 1v4.9a2 2 0 0 1-.44 1.21l-2.33 2.9a2 2 0 0 0-.44 1.24V17Z"></path>
            </svg>
          </button>
          <button id="cronometer-sc-close" type="button" style="background: none; border: none; color: #94a3b8; font-size: 20px; cursor: pointer; padding: 4px; line-height: 1; display: flex; align-items: center; justify-content: center;" title="Close Panel" aria-label="Close Panel">&times;</button>
        </div>
      </div>

      <!-- Compact Side Panel Title Header (Workbench View) -->
      <div id="cronometer-sc-workbench-panel-header" style="display: none; min-height: 36px; box-sizing: border-box; padding: 4px 12px; border-bottom: 1px solid #334155; justify-content: space-between; align-items: center; gap: 6px; background-color: #0f172a; flex-shrink: 0;">
        <span id="cronometer-sc-workbench-panel-title" style="font-size: 12px; font-weight: 600; color: #cbd5e1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0;">Log Food</span>
        <button id="cronometer-sc-workbench-collapse" type="button" title="Collapse side panel" aria-label="Collapse side panel" style="background: none; border: none; color: #94a3b8; font-size: 14px; cursor: pointer; padding: 2px 6px; border-radius: 4px; line-height: 1; flex-shrink: 0;">&laquo;</button>
      </div>

      <!-- Primary Icon Navigation (Classic View) -->
      <div id="cronometer-sc-primary-nav-wrap" style="display: flex; flex-direction: column; background-color: #0f172a; border-bottom: 1px solid #334155; flex-shrink: 0;">
        <div id="cronometer-sc-primary-nav-row" style="display: flex; flex-wrap: wrap; width: 100%;">
          <button id="cronometer-sc-tabbtn-log" type="button" title="Log Food" aria-label="Log Food" style="flex: 1 1 38px; min-width: 36px; padding: 10px 6px; background: none; border: none; cursor: pointer; transition: all 0.2s; border-bottom: 2px solid #4caf50; color: #4caf50; display: flex; align-items: center; justify-content: center;">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 18px; height: 18px;" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>
          </button>
          <button id="cronometer-sc-tabbtn-manage" type="button" title="Manage" aria-label="Manage" style="flex: 1 1 38px; min-width: 36px; padding: 10px 6px; background: none; border: none; cursor: pointer; transition: all 0.2s; border-bottom: 2px solid transparent; color: #94a3b8; display: flex; align-items: center; justify-content: center;">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 18px; height: 18px;" aria-hidden="true"><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg>
          </button>
          <button id="cronometer-sc-tabbtn-spreadsheet" type="button" title="Spreadsheet output" aria-label="Spreadsheet output" style="flex: 1 1 38px; min-width: 36px; padding: 10px 6px; background: none; border: none; cursor: pointer; transition: all 0.2s; border-bottom: 2px solid transparent; color: #94a3b8; display: flex; align-items: center; justify-content: center;">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 18px; height: 18px;" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2" ry="2" /><line x1="3" x2="21" y1="9" y2="9" /><line x1="3" x2="21" y1="15" y2="15" /><line x1="9" x2="9" y1="9" y2="21" /><line x1="15" x2="15" y1="9" y2="21" /></svg>
          </button>
          <button id="cronometer-sc-tabbtn-calendar" type="button" title="Calendar" aria-label="Calendar" style="flex: 1 1 38px; min-width: 36px; padding: 10px 6px; background: none; border: none; cursor: pointer; transition: all 0.2s; border-bottom: 2px solid transparent; color: #94a3b8; display: flex; align-items: center; justify-content: center;">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 18px; height: 18px;" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>
          </button>
        </div>
      </div>

      <!-- Dockable Pane Host (Left / Classic Sidebar) -->
      <div id="cronometer-sc-left-pane-host" style="display: flex; flex-direction: column; flex: 1; min-width: 0; min-height: 0; overflow: hidden;">

      <!-- TAB 1: Log Food Pane -->
      <div id="cronometer-sc-tab-log" style="display: flex; flex-direction: column; flex: 1; min-width: 0; overflow-y: auto; background-color: #1e293b;">
        <div style="padding: 12px; border-bottom: 1px solid #334155; background-color: rgba(15,23,42,0.15);">
          <label for="cronometer-sc-input" style="display: block; font-size: 10px; color: #94a3b8; margin-bottom: 6px; font-weight: 600;">Shortcode command</label>
          <div style="display: flex; flex-wrap: wrap; gap: 6px; min-width: 0;">
            <input type="text" id="cronometer-sc-input" placeholder="e.g. 2e 1.5b pb" autocomplete="off" style="flex: 1 1 120px; min-width: 0; width: 100%; box-sizing: border-box; padding: 8px 10px; border-radius: 6px; border: 1px solid #475569; background-color: #0f172a; color: white; font-family: 'JetBrains Mono', monospace; font-size: 13px;" />
            <button id="cronometer-sc-log-btn" type="button" style="flex: 0 1 auto; min-height: 34px; background-color: #4caf50; color: white; border: none; padding: 6px 14px; border-radius: 6px; font-weight: 600; cursor: pointer; font-size: 12px;">Log</button>
          </div>
          <p style="margin: 6px 0 0 0; font-size: 10px; color: #64748b; font-style: italic; line-height: 1.35;">
            Syntax: [qty][code] or [code][qty] separated by spaces. E.g. 2.5e or e2.5 (2.5 Eggs), pb (1 Peanut Butter).
          </p>
        </div>

        <div style="padding: 12px; flex: 1; min-width: 0; overflow-y: auto;">
          <!-- Automation active banner -->
          <div id="cronometer-sc-active-automation" style="display: none; background-color: #0c4a6e; border: 1px solid #0369a1; padding: 10px; border-radius: 6px; margin-bottom: 12px;">
            <h4 id="cronometer-sc-active-title" style="margin: 0 0 4px 0; font-size: 11px; font-weight: 600; color: #38bdf8;">⚙️ Auto Input Active</h4>
            <div id="cronometer-sc-step" style="font-size: 10px; color: #bae6fd; font-family: 'JetBrains Mono', monospace; word-break: break-word;">Ready</div>
          </div>

          <div id="cronometer-sc-list-heading" style="margin-bottom: 8px; font-size: 10px; color: #94a3b8; font-weight: 600; letter-spacing: 0.03em;">My Registered Shortcodes (0)</div>
          <div id="cronometer-sc-list" style="display: flex; flex-direction: column; gap: 6px; min-width: 0;"></div>
        </div>
      </div>

      <!-- TAB 2: Manage GUI Form Pane -->
      <div id="cronometer-sc-tab-manage" style="display: none; flex-direction: column; flex: 1; min-width: 0; overflow-y: auto; padding: 12px; background-color: #1e293b;">
        <div style="background-color: #0f172a; padding: 12px; border-radius: 6px; border: 1px solid #334155; margin-bottom: 12px;">
          <div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 4px; margin-bottom: 8px;">
            <h4 id="cronometer-sc-form-header" style="margin: 0; font-size: 11px; font-weight: 600; color: #94a3b8;">Add New Shortcode</h4>
            <span id="cronometer-sc-form-badge" style="display: none; font-size: 9px; color: #60a5fa; background-color: rgba(59,130,246,0.14); padding: 2px 5px; border-radius: 4px; border: 1px solid rgba(59,130,246,0.3); font-weight: 600;">Editing</span>
          </div>

          <div style="margin-bottom: 8px;">
            <label for="cronometer-sc-form-code" style="display: block; font-size: 9px; color: #64748b; margin-bottom: 2px; font-weight: 600;">Shortcode</label>
            <input type="text" id="cronometer-sc-form-code" placeholder="e.g. e" autocomplete="off" style="width: 100%; min-width: 0; box-sizing: border-box; padding: 5px 8px; font-size: 12px; font-family: 'JetBrains Mono', monospace; background-color: #1e293b; color: white; border: 1px solid #475569; border-radius: 4px;" />
            <div id="cronometer-sc-form-code-error" role="alert" style="display: none; color: #ef4444; font-size: 9px; margin-top: 2px;">Shortcode must be alphabetic.</div>
          </div>

          <div style="margin-bottom: 8px;">
            <label for="cronometer-sc-form-name" style="display: block; font-size: 9px; color: #64748b; margin-bottom: 2px; font-weight: 600;">Food Name Query</label>
            <input type="text" id="cronometer-sc-form-name" placeholder="e.g. Eggs, Whole" autocomplete="off" style="width: 100%; min-width: 0; box-sizing: border-box; padding: 5px 8px; font-size: 11px; background-color: #1e293b; color: white; border: 1px solid #475569; border-radius: 4px;" />
          </div>

          <div style="display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 8px;">
            <div style="flex: 1 1 84px; min-width: 0;">
              <label for="cronometer-sc-form-qty" style="display: block; font-size: 9px; color: #64748b; margin-bottom: 2px; font-weight: 600;">Default Quantity</label>
              <input type="number" id="cronometer-sc-form-qty" value="1" step="any" style="width: 100%; min-width: 0; box-sizing: border-box; padding: 5px 8px; font-size: 11px; background-color: #1e293b; color: white; border: 1px solid #475569; border-radius: 4px; font-family: 'JetBrains Mono', monospace;" />
            </div>
            <div style="flex: 1 1 84px; min-width: 0;">
              <label for="cronometer-sc-form-unit" style="display: block; font-size: 9px; color: #64748b; margin-bottom: 2px; font-weight: 600;">Unit</label>
              <input type="text" id="cronometer-sc-form-unit" placeholder="g" value="g" style="width: 100%; min-width: 0; box-sizing: border-box; padding: 5px 8px; font-size: 11px; background-color: #1e293b; color: white; border: 1px solid #475569; border-radius: 4px; font-family: 'JetBrains Mono', monospace;" />
            </div>
          </div>

          <div style="display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px;">
            <button id="cronometer-sc-form-cancel" type="button" style="display: none; background: none; border: 1px solid #475569; color: #94a3b8; font-size: 11px; font-weight: 500; cursor: pointer; padding: 6px 10px; border-radius: 4px; flex: 1 1 70px;">Cancel</button>
            <button id="cronometer-sc-form-save" type="button" style="background-color: #4caf50; color: white; border: none; font-size: 11px; font-weight: 600; cursor: pointer; padding: 6px 12px; border-radius: 4px; flex: 2 1 110px;">Create Shortcode</button>
          </div>
        </div>

        <div style="margin-bottom: 6px; font-size: 10px; color: #94a3b8; font-weight: 600;">Edit or Delete entries</div>
        <div id="cronometer-sc-manage-list" style="display: flex; flex-direction: column; gap: 5px; min-width: 0;"></div>
      </div>

      <!-- PRIMARY TAB: Spreadsheet Output Group (Secondary Nav + 5 Sub-Panes) -->
      <div id="cronometer-sc-pane-spreadsheet" style="display: none; flex-direction: column; flex: 1; min-width: 0; min-height: 0; overflow: hidden;">
        <div id="cronometer-sc-secondary-nav" style="display: flex; flex-wrap: wrap; width: 100%; background-color: rgba(15,23,42,0.5); border-bottom: 1px solid #334155; flex-shrink: 0;">
          <button id="cronometer-sc-tabbtn-mappings" type="button" title="Mappings" aria-label="Mappings" style="flex: 1 1 36px; min-width: 34px; padding: 8px 4px; background: none; border: none; cursor: pointer; transition: all 0.2s; border-bottom: 2px solid transparent; color: #94a3b8; display: flex; align-items: center; justify-content: center;">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 16px; height: 16px;" aria-hidden="true"><polyline points="16 3 21 3 21 8"></polyline><line x1="4" y1="20" x2="21" y2="3"></line><polyline points="21 16 21 21 16 21"></polyline><line x1="15" y1="15" x2="21" y2="21"></line><line x1="4" y1="4" x2="9" y2="9"></line></svg>
          </button>
          <button id="cronometer-sc-tabbtn-drinks" type="button" title="Drinks Excluded" aria-label="Drinks Excluded" style="flex: 1 1 36px; min-width: 34px; padding: 8px 4px; background: none; border: none; cursor: pointer; transition: all 0.2s; border-bottom: 2px solid transparent; color: #94a3b8; display: flex; align-items: center; justify-content: center;">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 16px; height: 16px;" aria-hidden="true"><path d="M17 8h1a4 4 0 1 1 0 8h-1"></path><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"></path><line x1="6" x2="6" y1="2" y2="4"></line><line x1="10" x2="10" y1="2" y2="4"></line><line x1="14" x2="14" y1="2" y2="4"></line></svg>
          </button>
          <button id="cronometer-sc-tabbtn-endings" type="button" title="Trim Endings" aria-label="Trim Endings" style="flex: 1 1 36px; min-width: 34px; padding: 8px 4px; background: none; border: none; cursor: pointer; transition: all 0.2s; border-bottom: 2px solid transparent; color: #94a3b8; display: flex; align-items: center; justify-content: center;">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 16px; height: 16px;" aria-hidden="true"><circle cx="6" cy="6" r="3"></circle><path d="M8.12 8.12 12 12"></path><path d="M20 4 8.12 15.88"></path><circle cx="6" cy="18" r="3"></circle><path d="M14.8 14.8 20 20"></path></svg>
          </button>
          <button id="cronometer-sc-tabbtn-water" type="button" title="Water Adjustment Calculation" aria-label="Water Adjustment Calculation" style="flex: 1 1 36px; min-width: 34px; padding: 8px 4px; background: none; border: none; cursor: pointer; transition: all 0.2s; border-bottom: 2px solid transparent; color: #94a3b8; display: flex; align-items: center; justify-content: center;">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 16px; height: 16px;" aria-hidden="true"><path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"></path></svg>
          </button>
          <button id="cronometer-sc-tabbtn-summary" type="button" title="Generate summary" aria-label="Generate summary" style="flex: 1 1 36px; min-width: 34px; padding: 8px 4px; background: none; border: none; cursor: pointer; transition: all 0.2s; border-bottom: 2px solid transparent; color: #94a3b8; display: flex; align-items: center; justify-content: center;">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width: 16px; height: 16px;" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>
          </button>
        </div>

      <!-- SECONDARY TAB: Mappings Pane -->
      <div id="cronometer-sc-tab-mappings" style="display: none; flex-direction: column; flex: 1; min-width: 0; overflow-y: auto; padding: 12px; background-color: #1e293b;">
        <div style="background-color: #0f172a; padding: 12px; border-radius: 6px; border: 1px solid #334155; margin-bottom: 12px;">
          <div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 4px; margin-bottom: 8px;">
            <h4 id="cronometer-sc-mapping-header" style="margin: 0; font-size: 11px; font-weight: 600; color: #94a3b8;">Add New Mapping</h4>
            <span id="cronometer-sc-mapping-badge" style="display: none; font-size: 9px; color: #60a5fa; background-color: rgba(59,130,246,0.14); padding: 2px 5px; border-radius: 4px; border: 1px solid rgba(59,130,246,0.3); font-weight: 600;">Editing</span>
          </div>

          <div style="margin-bottom: 8px;">
            <label for="cronometer-sc-mapping-source" style="display: block; font-size: 9px; color: #64748b; margin-bottom: 2px; font-weight: 600;">Cronometer Food Name (Source)</label>
            <input type="text" id="cronometer-sc-mapping-source" placeholder="e.g. Mung Beans, Mature Seeds" autocomplete="off" style="width: 100%; min-width: 0; box-sizing: border-box; padding: 5px 8px; font-size: 11px; background-color: #1e293b; color: white; border: 1px solid #475569; border-radius: 4px;" />
          </div>

          <div style="margin-bottom: 8px;">
            <label for="cronometer-sc-mapping-target" style="display: block; font-size: 9px; color: #64748b; margin-bottom: 2px; font-weight: 600;">Preferred Food Name (Target)</label>
            <input type="text" id="cronometer-sc-mapping-target" placeholder="e.g. Mung Beans" autocomplete="off" style="width: 100%; min-width: 0; box-sizing: border-box; padding: 5px 8px; font-size: 11px; background-color: #1e293b; color: white; border: 1px solid #475569; border-radius: 4px;" />
          </div>

          <div style="display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px;">
            <button id="cronometer-sc-mapping-cancel" type="button" style="display: none; background: none; border: 1px solid #475569; color: #94a3b8; font-size: 11px; font-weight: 500; cursor: pointer; padding: 6px 10px; border-radius: 4px; flex: 1 1 70px;">Cancel</button>
            <button id="cronometer-sc-mapping-save" type="button" style="background-color: #4caf50; color: white; border: none; font-size: 11px; font-weight: 600; cursor: pointer; padding: 6px 12px; border-radius: 4px; flex: 2 1 110px;">Create Mapping</button>
          </div>
        </div>

        <div style="margin-bottom: 6px; font-size: 10px; color: #94a3b8; font-weight: 600;">Edit or Delete existing mappings</div>
        <div id="cronometer-sc-mapping-list" style="display: flex; flex-direction: column; gap: 5px; min-width: 0;"></div>
      </div>

      <!-- SECONDARY TAB: Drinks Excluded Pane -->
      <div id="cronometer-sc-tab-drinks" style="display: none; flex-direction: column; flex: 1; min-width: 0; overflow-y: auto; padding: 12px; background-color: #1e293b;">
        <div style="background-color: #0f172a; padding: 12px; border-radius: 6px; border: 1px solid #334155; margin-bottom: 12px;">
          <div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 4px; margin-bottom: 8px;">
            <h4 id="cronometer-sc-drink-header" style="margin: 0; font-size: 11px; font-weight: 600; color: #94a3b8;">Add New Drink Filter</h4>
            <span id="cronometer-sc-drink-badge" style="display: none; font-size: 9px; color: #60a5fa; background-color: rgba(59,130,246,0.14); padding: 2px 5px; border-radius: 4px; border: 1px solid rgba(59,130,246,0.3); font-weight: 600;">Editing</span>
          </div>
          <div style="margin-bottom: 8px;">
            <label for="cronometer-sc-drink-name" style="display: block; font-size: 9px; color: #64748b; margin-bottom: 2px; font-weight: 600;">Drink / Liquid Name</label>
            <input type="text" id="cronometer-sc-drink-name" placeholder="e.g. Coffee" autocomplete="off" style="width: 100%; min-width: 0; box-sizing: border-box; padding: 5px 8px; font-size: 11px; background-color: #1e293b; color: white; border: 1px solid #475569; border-radius: 4px;" />
          </div>
          <div style="display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px;">
            <button id="cronometer-sc-drink-save" type="button" style="flex: 2 1 100px; background-color: #4caf50; color: white; border: none; font-size: 11px; font-weight: 600; cursor: pointer; padding: 6px 12px; border-radius: 4px;">Add Drink</button>
            <button id="cronometer-sc-drink-cancel" type="button" style="display: none; flex: 1 1 70px; background-color: transparent; border: 1px solid #475569; color: #94a3b8; font-size: 11px; font-weight: 600; cursor: pointer; padding: 6px 12px; border-radius: 4px;">Cancel</button>
          </div>
        </div>
        <div style="margin-bottom: 6px; font-size: 10px; color: #94a3b8; font-weight: 600;">Drinks Excluded From Weight</div>
        <div id="cronometer-sc-drink-list" style="display: flex; flex-direction: column; gap: 5px; min-width: 0;"></div>
      </div>

      <!-- SECONDARY TAB: Trim Endings Pane -->
      <div id="cronometer-sc-tab-endings" style="display: none; flex-direction: column; flex: 1; min-width: 0; overflow-y: auto; padding: 12px; background-color: #1e293b;">
        <div style="background-color: #0f172a; padding: 12px; border-radius: 6px; border: 1px solid #334155; margin-bottom: 12px;">
          <div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 4px; margin-bottom: 8px;">
            <h4 id="cronometer-sc-ending-header" style="margin: 0; font-size: 11px; font-weight: 600; color: #94a3b8;">Add Endings To Trim</h4>
            <span id="cronometer-sc-ending-badge" style="display: none; font-size: 9px; color: #60a5fa; background-color: rgba(59,130,246,0.14); padding: 2px 5px; border-radius: 4px; border: 1px solid rgba(59,130,246,0.3); font-weight: 600;">Editing</span>
          </div>
          <div style="margin-bottom: 8px;">
            <label for="cronometer-sc-ending-name" style="display: block; font-size: 9px; color: #64748b; margin-bottom: 2px; font-weight: 600;">Ending String</label>
            <input type="text" id="cronometer-sc-ending-name" placeholder="e.g. , raw" autocomplete="off" style="width: 100%; min-width: 0; box-sizing: border-box; padding: 5px 8px; font-size: 11px; background-color: #1e293b; color: white; border: 1px solid #475569; border-radius: 4px;" />
          </div>
          <div style="display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px;">
            <button id="cronometer-sc-ending-save" type="button" style="flex: 2 1 100px; background-color: #4caf50; color: white; border: none; font-size: 11px; font-weight: 600; cursor: pointer; padding: 6px 12px; border-radius: 4px;">Add Ending</button>
            <button id="cronometer-sc-ending-cancel" type="button" style="display: none; flex: 1 1 70px; background-color: transparent; border: 1px solid #475569; color: #94a3b8; font-size: 11px; font-weight: 600; cursor: pointer; padding: 6px 12px; border-radius: 4px;">Cancel</button>
          </div>
        </div>
        <div style="margin-bottom: 6px; font-size: 10px; color: #94a3b8; font-weight: 600;">Endings Trimmed From Names</div>
        <div id="cronometer-sc-ending-list" style="display: flex; flex-direction: column; gap: 5px; min-width: 0;"></div>
      </div>

      <!-- SECONDARY TAB: Water Adjustment Pane -->
      <div id="cronometer-sc-tab-water" style="display: none; flex-direction: column; flex: 1; min-width: 0; padding: 12px; background-color: #1e293b; overflow-y: auto;">
        <h4 style="margin: 0 0 10px 0; font-size: 11px; font-weight: 600; color: #94a3b8;">Water Adjustment Calculation</h4>
        <button id="cronometer-sc-btn-generate-water" type="button" style="background-color: #4caf50; color: white; border: none; padding: 10px 12px; border-radius: 6px; font-weight: 600; cursor: pointer; font-size: 11px; margin-bottom: 12px;">Generate Summary</button>

        <div id="cronometer-sc-water-result-container" style="display: none; flex-direction: column; flex: 1; background-color: #0f172a; border: 1px solid #334155; border-radius: 6px; padding: 10px;">
          <div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 6px; margin-bottom: 8px;">
            <span style="font-size: 9px; color: #94a3b8; font-weight: 600;">Summary Output</span>
            <button id="cronometer-sc-btn-copy-water" type="button" style="background-color: #1e293b; color: #4caf50; border: 1px solid #334155; padding: 4px 8px; border-radius: 4px; font-size: 9px; font-weight: 600; cursor: pointer;">Copy</button>
          </div>
          <textarea id="cronometer-sc-water-textarea" readonly aria-label="Water adjustment summary output" style="width: 100%; flex: 1; min-height: 100px; box-sizing: border-box; background: transparent; color: #cbd5e1; border: none; font-family: 'JetBrains Mono', monospace; font-size: 10px; resize: none; line-height: 1.4; margin-bottom: 10px;"></textarea>

          <label for="cronometer-sc-water-input" style="font-size: 10px; color: #94a3b8; font-weight: 600; margin-bottom: 4px;">Actual finished weight (g):</label>
          <input type="number" id="cronometer-sc-water-input" step="any" placeholder="e.g. 500" style="width: 100%; min-width: 0; box-sizing: border-box; padding: 6px 8px; border-radius: 4px; border: 1px solid #475569; background-color: #1e293b; color: white; font-family: 'JetBrains Mono', monospace; font-size: 11px; margin-bottom: 8px;" />

          <div style="display: flex; flex-wrap: wrap; justify-content: flex-start; align-items: center; gap: 10px;">
            <div id="cronometer-sc-water-diff" style="font-size: 11px; color: #4caf50; font-weight: bold;"></div>
            <button id="cronometer-sc-btn-log-water" type="button" style="display: none; background-color: #3b82f6; color: white; border: none; padding: 6px 12px; border-radius: 4px; font-weight: 600; cursor: pointer; font-size: 10px;">Log</button>
          </div>
        </div>
      </div>

      <!-- SECONDARY TAB: Generate Summary Pane -->
      <div id="cronometer-sc-tab-summary" style="display: none; flex-direction: column; flex: 1; min-width: 0; padding: 12px; background-color: #1e293b; overflow-y: auto;">
        <h4 style="margin: 0 0 10px 0; font-size: 11px; font-weight: 600; color: #94a3b8;">Generate Summary</h4>
        <div style="display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px;">
          <button id="cronometer-sc-btn-generate-summary" type="button" style="flex: 1 1 78px; min-width: 72px; background-color: #4caf50; color: white; border: none; padding: 8px 6px; border-radius: 6px; font-weight: 600; cursor: pointer; font-size: 11px;">Generate</button>
          <button id="cronometer-sc-btn-folder-summary" type="button" style="flex: 1 1 78px; min-width: 72px; background-color: #334155; color: white; border: 1px solid #475569; padding: 8px 6px; border-radius: 6px; font-weight: 600; cursor: pointer; font-size: 11px;">Folder</button>
          <button id="cronometer-sc-btn-write-summary" type="button" style="flex: 1 1 78px; min-width: 72px; background-color: #3b82f6; color: white; border: none; padding: 8px 6px; border-radius: 6px; font-weight: 600; cursor: pointer; font-size: 11px;">Write</button>
        </div>
        <div style="display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: 10px; background: rgba(15,23,42,0.5); padding: 6px 8px; border-radius: 4px; border: 1px solid #334155;">
          <span style="font-size: 10px; color: #94a3b8; font-weight: 600;">Detail Format:</span>
          <div style="display: flex; gap: 4px; background: #0f172a; padding: 2px; border-radius: 4px; border: 1px solid #334155;">
            <button id="cronometer-sc-fmt-html" type="button" style="padding: 3px 10px; border: none; border-radius: 3px; font-size: 10px; font-weight: 600; cursor: pointer; transition: all 0.2s;">HTML</button>
            <button id="cronometer-sc-fmt-pdf" type="button" style="padding: 3px 10px; border: none; border-radius: 3px; font-size: 10px; font-weight: 600; cursor: pointer; transition: all 0.2s;">PDF</button>
          </div>
        </div>
        <button id="cronometer-sc-summary-folder-info" type="button" title="Click to edit or set folder path string" aria-label="Edit summary folder path" style="display: block; width: 100%; box-sizing: border-box; text-align: left; font-size: 10px; color: #94a3b8; font-family: 'JetBrains Mono', monospace; word-break: break-all; margin-bottom: 8px; background: rgba(15,23,42,0.5); padding: 6px 8px; border-radius: 4px; border: 1px solid #334155; cursor: pointer;">
          Folder: <span id="cronometer-sc-summary-folder-name" style="color: #38bdf8;">No folder selected</span>
        </button>

        <!-- Inline folder path editor (replaces native window.prompt) -->
        <div id="cronometer-sc-summary-path-editor" style="display: none; flex-wrap: wrap; gap: 6px; align-items: center; margin-bottom: 10px;">
          <input id="cronometer-sc-summary-path-input" type="text" aria-label="Folder path string" placeholder="Specify folder path string (optional)" style="flex: 1 1 110px; min-width: 0; background: #0f172a; border: 1px solid #475569; color: #f8fafc; padding: 5px 8px; border-radius: 4px; font-size: 10px; font-family: 'JetBrains Mono', monospace;" />
          <button id="cronometer-sc-summary-path-save" type="button" style="flex: 0 1 auto; background: #4caf50; border: none; color: #ffffff; padding: 5px 8px; border-radius: 4px; font-size: 10px; font-weight: 600; cursor: pointer;">Save</button>
          <button id="cronometer-sc-summary-path-cancel" type="button" style="flex: 0 1 auto; background: #334155; border: none; color: #cbd5e1; padding: 5px 8px; border-radius: 4px; font-size: 10px; cursor: pointer;">Cancel</button>
        </div>

        <div id="cronometer-sc-summary-result-container" style="display: none; flex-direction: column; flex: 1; background-color: #0f172a; border: 1px solid #334155; border-radius: 6px; padding: 10px;">
          <div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 6px; margin-bottom: 8px;">
            <span style="font-size: 9px; color: #94a3b8; font-weight: 600;">Summary Output</span>
            <button id="cronometer-sc-btn-copy-summary" type="button" style="background-color: #1e293b; color: #4caf50; border: 1px solid #334155; padding: 4px 8px; border-radius: 4px; font-size: 9px; font-weight: 600; cursor: pointer;">Copy</button>
          </div>
          <textarea id="cronometer-sc-summary-textarea" readonly aria-label="Diary summary output" style="width: 100%; flex: 1; min-height: 150px; box-sizing: border-box; background: transparent; color: #cbd5e1; border: none; font-family: 'JetBrains Mono', monospace; font-size: 10px; resize: none; line-height: 1.4;"></textarea>
        </div>
      </div>

      </div>

      <!-- PRIMARY TAB: Calendar Pane -->
      <div id="cronometer-sc-tab-calendar" style="display: none; flex-direction: column; flex: 1; min-width: 0; overflow-y: auto; overflow-x: hidden;"></div>

      </div>

      <!-- Footer (Classic View) -->
      <div id="cronometer-sc-classic-footer" style="padding: 10px 12px; border-top: 1px solid #334155; background-color: #0f172a; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 4px; font-size: 10px; color: #94a3b8; flex-shrink: 0;">
        <span>Configure shortcuts in real-time</span>
        <span style="color: #4caf50; font-weight: bold;">Live sidebar</span>
      </div>
      <div id="cronometer-sc-resizer" style="position: absolute; top: 0; bottom: 0; left: -4px; width: 8px; cursor: col-resize; z-index: 999999; background: transparent;"></div>
  `;
}

/** Builds the inner HTML markup for the Workbench right-hand dockable side panel. */
export function buildCronometerRightSidebarHtml(): string {
  return `
      <!-- Compact Right Side Panel Title Header (Workbench View) -->
      <div id="cronometer-sc-right-workbench-panel-header" style="display: flex; min-height: 36px; box-sizing: border-box; padding: 4px 12px; border-bottom: 1px solid #334155; justify-content: space-between; align-items: center; gap: 6px; background-color: #0f172a; flex-shrink: 0;">
        <span id="cronometer-sc-right-workbench-panel-title" style="font-size: 12px; font-weight: 600; color: #cbd5e1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0;">Calendar</span>
        <button id="cronometer-sc-right-workbench-collapse" type="button" title="Collapse right side panel" aria-label="Collapse right side panel" style="background: none; border: none; color: #94a3b8; font-size: 14px; cursor: pointer; padding: 2px 6px; border-radius: 4px; line-height: 1; flex-shrink: 0;">&raquo;</button>
      </div>
      <!-- Dockable Pane Host (Right Sidebar) -->
      <div id="cronometer-sc-right-pane-host" style="display: flex; flex-direction: column; flex: 1; min-width: 0; min-height: 0; overflow: hidden;"></div>
      <div id="cronometer-sc-right-resizer" style="position: absolute; top: 0; bottom: 0; left: -4px; width: 8px; cursor: col-resize; z-index: 999999; background: transparent;"></div>
  `;
}
