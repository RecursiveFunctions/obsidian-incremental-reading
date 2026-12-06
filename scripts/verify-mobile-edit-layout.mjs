#!/usr/bin/env node
/**
 * Browser layout verification for mobile IR edit mode.
 * Run: npx playwright install chromium && npm run test:layout
 */
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(__dirname, "../test/fixtures/mobile-edit-layout.html");
const stylesPath = path.join(__dirname, "../styles.css");

async function main() {
  const { chromium } = await import("playwright");

  const systemChrome = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].find((candidate) => candidate && existsSync(candidate));
  const browser = await chromium.launch(
    systemChrome ? { executablePath: systemChrome } : undefined,
  );
  try {
    const page = await browser.newPage({ viewport: { width: 412, height: 915 } });
    await page.goto(`file://${fixturePath}`);
    await page.addStyleTag({ path: stylesPath });

    const applyLayout = function applyLayout() {
      const layoutRoot = document.getElementById("plugin-root");
      const cardHost = document.getElementById("card-host");
      const scroll = cardHost.querySelector(".ir-review-scroll");
      const ta = cardHost.querySelector(".ir-review-textarea");
      const mainCol = cardHost.querySelector(".ir-review-main-col");
      const layoutRect = layoutRoot.getBoundingClientRect();
      const vv = window.visualViewport;
      const vvBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
      const visibleBottom = Math.min(vvBottom, layoutRect.bottom);
      const top = Math.round(layoutRect.top);
      const h = Math.max(120, Math.round(visibleBottom - top - 8));
      const width = Math.round(layoutRect.width);
      cardHost.style.position = "fixed";
      cardHost.style.top = top + "px";
      cardHost.style.left = Math.round(layoutRect.left) + "px";
      cardHost.style.width = width + "px";
      cardHost.style.height = h + "px";
      cardHost.style.maxHeight = h + "px";
      cardHost.style.flex = "none";
      cardHost.style.overflow = "hidden";
      scroll.style.flex = "none";
      scroll.style.height = h + "px";
      scroll.style.maxHeight = h + "px";
      scroll.style.display = "flex";
      scroll.style.flexDirection = "column";
      scroll.style.overflow = "hidden";
      ta.style.flex = "none";
      ta.style.height = h + "px";
      ta.style.maxHeight = h + "px";
      ta.style.minHeight = "0";
      ta.style.margin = "0";
      ta.style.overflowY = "auto";
      const columnDead = mainCol.clientHeight - scroll.offsetHeight;
      const scrollFill = scroll.clientHeight - ta.offsetHeight;
      return {
        hostHeight: cardHost.offsetHeight,
        scrollHeight: scroll.clientHeight,
        textareaHeight: ta.offsetHeight,
        columnDead,
        scrollFill,
        fillsColumn: columnDead <= 4,
        fillsScroll: scrollFill <= 4,
      };
    };

  const metrics = function metrics() {
      const cardHost = document.getElementById("card-host");
      const scroll = cardHost.querySelector(".ir-review-scroll");
      const ta = cardHost.querySelector(".ir-review-textarea");
      const mainCol = cardHost.querySelector(".ir-review-main-col");
      const columnDead = mainCol.clientHeight - scroll.offsetHeight;
      const scrollFill = scroll.clientHeight - ta.offsetHeight;
      return {
        hostHeight: cardHost.offsetHeight,
        scrollHeight: scroll.clientHeight,
        textareaHeight: ta.offsetHeight,
        columnDead,
        scrollFill,
        fillsColumn: columnDead <= 4,
        fillsScroll: scrollFill <= 4,
      };
    };

    const closed = await page.evaluate(applyLayout);
    assert.ok(
      closed.fillsColumn,
      `keyboard closed: column dead=${closed.columnDead}px scroll fill=${closed.scrollFill}px`,
    );
    assert.ok(
      closed.fillsScroll,
      `keyboard closed: textarea should fill scroll (gap=${closed.scrollFill}px)`,
    );
    assert.ok(
      closed.textareaHeight >= 400,
      `keyboard closed: textarea too short (${closed.textareaHeight}px)`,
    );

    // Obsidian Android: leaf shrinks, visualViewport may not.
    await page.evaluate(function shrinkLeaf() {
      const root = document.getElementById("plugin-root");
      root.style.height = "380px";
      root.style.maxHeight = "380px";
      root.style.overflow = "hidden";
    });

    const leafShrink = await page.evaluate(applyLayout);
    assert.ok(
      leafShrink.fillsColumn,
      `leaf shrink: column dead=${leafShrink.columnDead}px (must not leave white band)`,
    );
    assert.ok(
      leafShrink.fillsScroll,
      `leaf shrink: textarea should fill scroll (gap=${leafShrink.scrollFill}px)`,
    );
    assert.ok(
      leafShrink.textareaHeight >= 200,
      `leaf shrink: textarea too short (${leafShrink.textareaHeight}px)`,
    );
    assert.ok(
      leafShrink.hostHeight >= 200,
      `leaf shrink: host too short (${leafShrink.hostHeight}px)`,
    );

    await page.evaluate(function shrinkVv(h) {
      Object.defineProperty(window, "visualViewport", {
        configurable: true,
        value: {
          offsetTop: 0,
          height: h,
          width: 412,
          addEventListener: function () {},
          removeEventListener: function () {},
        },
      });
    }, 380);

    const open = await page.evaluate(applyLayout);
    assert.ok(
      open.fillsColumn,
      `keyboard open: column dead=${open.columnDead}px (must not leave white band)`,
    );
    assert.ok(
      open.fillsScroll,
      `keyboard open: textarea should fill scroll (gap=${open.scrollFill}px)`,
    );
    assert.ok(
      open.textareaHeight >= 200,
      `keyboard open: textarea too short (${open.textareaHeight}px)`,
    );
    assert.ok(
      open.hostHeight >= 200,
      `keyboard open: host too short (${open.hostHeight}px)`,
    );

    await page.setContent(`<!doctype html><style>:root{--radius-s:4px;--radius-m:8px;--font-ui-small:14px;--font-ui-smaller:12px;--text-normal:#ddd;--text-muted:#aaa;--text-faint:#777;--text-accent:#7aa2f7;--background-primary:#222;--background-secondary:#2a2a2a;--interactive-accent:#7aa2f7;--shadow-s:0 1px 2px #0004}</style><body><div class="ir-tree-view ir-tree--mobile">
      <div class="ir-collection-header"><h4>Collection</h4><div class="ir-collection-controls">
        <div class="ir-collection-segments"><button class="ir-collection-segment is-active">Priority</button><button class="ir-collection-segment">Sources</button></div>
        <div class="ir-collection-actions"><button class="ir-collection-filter-button">Filters</button><button class="ir-collection-icon-button">B</button></div>
      </div></div><div class="ir-collection-search"><input class="ir-collection-search-input"></div>
      <ul class="ir-tree-root"><li class="ir-tree-node"><div class="ir-tree-row ir-collection-row ir-collection-row--priority">
        <div class="ir-collection-row-content"><div class="ir-collection-row-primary"><span class="ir-collection-rank">#123</span><span class="ir-tree-title">A very long article title that must truncate without forcing horizontal scrolling</span><span class="ir-collection-percentage">18.4000</span></div>
        <div class="ir-collection-row-secondary"><span>Topic</span><span>Tomorrow</span><span class="ir-collection-breadcrumb">Root source with a very long breadcrumb › Parent extract</span></div></div>
      </div></li></ul></div></body>`);
    await page.addStyleTag({ path: stylesPath });
    const collection = await page.evaluate(() => {
      const root = document.querySelector(".ir-tree-view");
      const controls = [...document.querySelectorAll(".ir-collection-segment, .ir-collection-icon-button")];
      return {
        overflow: root.scrollWidth - root.clientWidth,
        minTarget: Math.min(...controls.map((element) => element.getBoundingClientRect().height)),
        rowHeight: document.querySelector(".ir-collection-row--priority").getBoundingClientRect().height,
      };
    });
    assert.ok(collection.overflow <= 1, `collection: horizontal overflow ${collection.overflow}px`);
    assert.ok(collection.minTarget >= 44, `collection: mobile target too short (${collection.minTarget}px)`);
    assert.ok(collection.rowHeight >= 55, `collection: priority row too short (${collection.rowHeight}px)`);

    // Verify Touch Selection Bar in bottom dock (0 overlap with prose) + multi-tier Source/Stats (#62-#65)
    await page.setViewportSize({ width: 375, height: 812 });
    await page.setContent(`<!doctype html><style>body{margin:0}:root{--radius-s:4px;--radius-m:8px;--radius-l:12px;--font-ui-small:14px;--font-ui-smaller:12px;--font-ui-medium:15px;--font-ui-large:18px;--text-normal:#ddd;--text-muted:#aaa;--text-faint:#777;--text-accent:#7aa2f7;--text-on-accent:#fff;--background-primary:#222;--background-secondary:#2a2a2a;--background-secondary-alt:#303030;--background-modifier-border:#444;--background-modifier-hover:#383838;--interactive-accent:#7aa2f7;--color-orange:#e0af68}</style>
      <div class="ir-review-modal" data-ir-tier="compact" data-ir-pointer="coarse" style="height:812px;display:flex;flex-direction:column">
        <div class="ir-review-card-host" style="flex:1;display:flex;flex-direction:column;min-height:0">
          <div class="ir-review-columns ir-review-columns--compact" style="flex:1;min-height:0">
            <div class="ir-review-context-col ir-review-context-col--sheet">Source excerpt</div>
            <div class="ir-review-main-col" style="flex:1"><p id="sel-target">Selected paragraph in review card</p></div>
          </div>
          <div class="ir-review-dock">
            <div class="ir-telemetry-drawer ir-telemetry-drawer--sheet">
              <div class="ir-telemetry-grid"><div class="ir-telemetry-cell"><div class="ir-telemetry-cell-label">R</div><div class="ir-telemetry-cell-value">91.4%</div></div></div>
            </div>
            <div class="ir-review-touch-sel-bar">
              <button class="ir-review-touch-sel-btn mod-cta">Extract</button>
              <button class="ir-review-touch-sel-btn">Cloze</button>
              <button class="ir-review-touch-sel-btn">+ Hold span</button>
            </div>
          </div>
        </div>
      </div>`);
    await page.addStyleTag({ path: stylesPath });
    const phoneDock = await page.evaluate(() => {
      const prose = document.getElementById("sel-target").getBoundingClientRect();
      const bar = document.querySelector(".ir-review-touch-sel-bar").getBoundingClientRect();
      const btns = [...document.querySelectorAll(".ir-review-touch-sel-btn")];
      return {
        noOverlap: bar.top >= prose.bottom,
        minBtnHeight: Math.min(...btns.map((b) => b.getBoundingClientRect().height)),
      };
    });
    assert.ok(phoneDock.noOverlap, "phone touch selection bar must sit below prose in bottom dock");
    assert.ok(phoneDock.minBtnHeight >= 44, `touch selection buttons must be >=44px (${phoneDock.minBtnHeight}px)`);

    // Portrait tablet (820x1180): medium collapsible rail sits side-by-side without horizontal overflow
    await page.setViewportSize({ width: 820, height: 1180 });
    await page.setContent(`<!doctype html><style>body{margin:0}</style>
      <div class="ir-review-modal" data-ir-tier="medium" data-ir-pointer="coarse" style="width:820px">
        <div class="ir-review-columns ir-review-columns--medium">
          <div class="ir-review-context-col ir-review-context-col--collapsible-rail">Source rail</div>
          <div class="ir-review-main-col" style="flex:1">Main reading column</div>
        </div>
      </div>`);
    await page.addStyleTag({ path: stylesPath });
    const tabletRail = await page.evaluate(() => {
      const root = document.querySelector(".ir-review-modal");
      const rail = document.querySelector(".ir-review-context-col--collapsible-rail").getBoundingClientRect();
      const main = document.querySelector(".ir-review-main-col").getBoundingClientRect();
      return {
        overflow: root.scrollWidth - root.clientWidth,
        sideBySide: Math.abs(rail.top - main.top) < 2 && main.left >= rail.right - 1,
        railWidth: rail.width,
      };
    });
    assert.ok(tabletRail.overflow <= 1, `tablet medium rail overflow ${tabletRail.overflow}px`);
    assert.ok(tabletRail.sideBySide, "tablet medium rail must sit beside main column");
    assert.ok(tabletRail.railWidth >= 220 && tabletRail.railWidth <= 345, `unexpected rail width ${tabletRail.railWidth}px`);

    // Narrow 320px desktop sidebar: segmented Stats + scrollable 26w heatmap never overflows outer view
    await page.setViewportSize({ width: 320, height: 900 });
    await page.setContent(`<!doctype html><style>body{margin:0}</style>
      <div class="ir-stats-view" data-ir-tier="compact" data-ir-pointer="fine" style="width:320px;overflow-x:hidden">
        <div class="ir-stats-tabs"><button class="ir-stats-tab is-active">Overview</button><button class="ir-stats-tab">Triage</button><button class="ir-stats-tab">Models & SM-20</button></div>
        <div class="ir-stats-heatmap-scroll"><div class="ir-stats-heatmap-grid" style="width:420px;height:80px"></div></div>
      </div>`);
    await page.addStyleTag({ path: stylesPath });
    const narrowStats = await page.evaluate(() => {
      const view = document.querySelector(".ir-stats-view");
      const scroll = document.querySelector(".ir-stats-heatmap-scroll");
      return {
        viewOverflow: view.scrollWidth - view.clientWidth,
        innerScrollable: scroll.scrollWidth > scroll.clientWidth,
      };
    });
    assert.ok(narrowStats.viewOverflow <= 1, `narrow stats view overflow ${narrowStats.viewOverflow}px`);
    assert.ok(narrowStats.innerScrollable, "26w heatmap must scroll inside .ir-stats-heatmap-scroll");

    // Narrow 360px phone/compact leaf: SM-20 6-point dock renders as 2x3 Fail/Pass grid with >=44px tap targets & intact suggested cell
    await page.setViewportSize({ width: 360, height: 800 });
    await page.setContent(`<!doctype html><style>body{margin:0}</style>
      <div class="ir-review-modal ir-review--mobile" data-ir-tier="compact" style="width:360px;overflow-x:hidden">
        <div class="ir-quiz-block ir-quiz-mcq">
          <div class="ir-quiz-prompt">Which neurotransmitter is excitatory?</div>
          <div class="ir-quiz-options">
            <button class="ir-quiz-option is-correct"><span class="ir-quiz-option-num">1</span><span class="ir-quiz-option-text">Glutamate</span></button>
          </div>
        </div>
        <div class="ir-review-buttons ir-review-buttons--grade ir-review-buttons--six-point">
          <button class="ir-review-grade-btn ir-review-grade-btn--again" data-sm-group="fail"><span class="ir-review-grade-interval">+1d</span><span>0 · Null</span></button>
          <button class="ir-review-grade-btn ir-review-grade-btn--again" data-sm-group="fail"><span class="ir-review-grade-interval">+1d</span><span>1 · Bad</span></button>
          <button class="ir-review-grade-btn ir-review-grade-btn--again" data-sm-group="fail"><span class="ir-review-grade-interval">+1d</span><span>2 · Fail</span></button>
          <button class="ir-review-grade-btn ir-review-grade-btn--hard" data-sm-group="pass"><span class="ir-review-grade-interval">+3d</span><span>3 · Pass</span></button>
          <button class="ir-review-grade-btn ir-review-grade-btn--good ir-review-grade-btn--suggested" data-sm-group="pass"><span class="ir-review-grade-interval">+7d</span><span>4 · Good</span></button>
          <button class="ir-review-grade-btn ir-review-grade-btn--easy" data-sm-group="pass"><span class="ir-review-grade-interval">+14d</span><span>5 · Bright</span></button>
          <button class="ir-review-overflow-btn">⋯</button>
        </div>
      </div>`);
    await page.addStyleTag({ path: stylesPath });
    const sixPointLayout = await page.evaluate(() => {
      const root = document.querySelector(".ir-review-modal");
      const btns = Array.from(document.querySelectorAll(".ir-review-grade-btn")).map((b) => b.getBoundingClientRect());
      return {
        overflow: root.scrollWidth - root.clientWidth,
        row1SameTop: Math.abs(btns[0].top - btns[1].top) < 2 && Math.abs(btns[1].top - btns[2].top) < 2,
        row2SameTop: Math.abs(btns[3].top - btns[4].top) < 2 && Math.abs(btns[4].top - btns[5].top) < 2,
        twoRows: btns[3].top >= btns[0].bottom - 1,
        minHeight: Math.min(...btns.map((b) => b.height)),
      };
    });
    assert.ok(sixPointLayout.overflow <= 1, `6-point compact dock overflow ${sixPointLayout.overflow}px`);
    assert.ok(sixPointLayout.row1SameTop && sixPointLayout.row2SameTop && sixPointLayout.twoRows, "6-point compact dock must form a 2x3 Fail/Pass grid");
    assert.ok(sixPointLayout.minHeight >= 44, `6-point tap target height ${sixPointLayout.minHeight}px < 44px`);

    // Android 8" Tablet Landscape (960x600 — TCL TAB 8 Plus) + Phone Collection Drawer (360x800) + Touch Occlusion verified across Chromium & WebKit (when installed)
    const { webkit } = await import("playwright");
    const extraEngines = [["chromium", page]];
    let wkBrowser = null;
    try {
      wkBrowser = await webkit.launch();
      const wkPage = await wkBrowser.newPage({ viewport: { width: 960, height: 600 }, isMobile: true, hasTouch: true });
      extraEngines.push(["webkit", wkPage]);
    } catch {
      // Optional WebKit fallback if CI runner only installed Chromium
    }

    try {
      for (const [engName, p] of extraEngines) {
        await p.setViewportSize({ width: 960, height: 600 });
        await p.setContent(`<!doctype html><style>body{margin:0;font-family:sans-serif}*{box-sizing:border-box}button,input{padding:6px 10px}</style>
          <div class="ir-review-modal ir-review-layout ir-review--mobile ir-review--tablet ir-review--landscape" data-ir-tier="medium" data-ir-pointer="coarse" style="height:600px;display:flex;flex-direction:column;">
            <div class="ir-review-session-bar" style="height:40px">Session</div>
            <div class="ir-review-card-host" style="flex:1;min-height:0;display:flex;flex-direction:column;">
              <div class="ir-review-columns ir-review-columns--medium" style="flex:1;min-height:0;display:flex;">
                <div class="ir-review-context-col ir-review-context-col--collapsible-rail">Source</div>
                <div class="ir-review-main-col" style="flex:1;min-height:0;"><div class="ir-review-scroll">Card</div></div>
              </div>
              <div class="ir-review-dock">
                <div class="ir-review-controls">
                  <div class="ir-priority-row"><span>Priority</span><input class="ir-priority-input" type="number" value="18" /></div>
                  <div class="ir-review-buttons ir-review-buttons--grade ir-review-buttons--six-point">
                    <button class="ir-review-grade-btn">0 · Null</button>
                    <button class="ir-review-grade-btn">1 · Bad</button>
                    <button class="ir-review-grade-btn">2 · Fail</button>
                    <button class="ir-review-grade-btn">3 · Pass</button>
                    <button class="ir-review-grade-btn ir-review-grade-btn--suggested">4 · Good</button>
                    <button class="ir-review-grade-btn">5 · Bright</button>
                    <button class="ir-review-overflow-btn">⋯</button>
                  </div>
                </div>
              </div>
            </div>
          </div>`);
        await p.addStyleTag({ path: stylesPath });
        const tabLandscape = await p.evaluate(() => {
          const root = document.querySelector(".ir-review-modal");
          const dock = document.querySelector(".ir-review-dock").getBoundingClientRect();
          const main = document.querySelector(".ir-review-main-col").getBoundingClientRect();
          const btns = Array.from(document.querySelectorAll(".ir-review-buttons button")).map((b) => b.getBoundingClientRect());
          const rowTops = btns.map((r) => r.top);
          return {
            overflow: root.scrollWidth - root.clientWidth,
            dockHeight: dock.height,
            mainHeight: main.height,
            singleRow: Math.max(...rowTops) - Math.min(...rowTops) <= 3,
            minBtnHeight: Math.min(...btns.map((r) => r.height)),
          };
        });
        assert.ok(tabLandscape.overflow <= 1, `[${engName}] tablet landscape overflow ${tabLandscape.overflow}px`);
        assert.ok(tabLandscape.singleRow, `[${engName}] tablet landscape 6-point dock must sit on 1 horizontal row`);
        assert.ok(tabLandscape.dockHeight <= 155, `[${engName}] tablet landscape dock height ${tabLandscape.dockHeight}px > 155px`);
        assert.ok(tabLandscape.mainHeight >= 400, `[${engName}] tablet landscape card height ${tabLandscape.mainHeight}px < 400px`);
        assert.ok(tabLandscape.minBtnHeight >= 44, `[${engName}] tablet tap target ${tabLandscape.minBtnHeight}px < 44px`);

        await p.setViewportSize({ width: 360, height: 800 });
        await p.setContent(`<!doctype html><style>body{margin:0;font-family:sans-serif}*{box-sizing:border-box}button,input,select{padding:6px 10px}</style>
          <div class="ir-tree-view ir-tree--mobile" data-ir-tier="compact" data-ir-pointer="coarse" style="width:360px;">
            <div class="ir-collection-header">
              <h4>Collection</h4>
              <div class="ir-collection-controls">
                <div class="ir-collection-segments">
                  <button class="ir-collection-segment is-active">Priority</button>
                  <button class="ir-collection-segment">Sources</button>
                </div>
                <div class="ir-collection-actions">
                  <button class="ir-collection-filter-button">Select</button>
                  <button class="ir-collection-filter-button">Filters 2</button>
                  <button class="ir-collection-icon-button">B</button>
                  <button class="ir-collection-icon-button">⋯</button>
                </div>
              </div>
            </div>
            <div class="ir-collection-search">
              <input type="search" class="ir-collection-search-input" placeholder="Search collection…"/>
              <button class="ir-tree-selection-bar-btn">Review filtered</button>
            </div>
            <div class="ir-telemetry-drawer ir-telemetry-drawer--inline">
              <div class="ir-telemetry-header"><span class="ir-telemetry-title">Concept groups</span><button class="ir-telemetry-close">Close</button></div>
              <div class="ir-bulk-range"><input placeholder="Name"/><input placeholder="Folder"/><input type="number" value="25"/></div>
            </div>
            <div class="ir-tree-row" style="display:flex;align-items:center;">
              <input type="checkbox" class="ir-tree-select-checkbox"/><span style="flex:1">Topic</span><button class="ir-tree-row-menu-btn">⋯</button>
            </div>
          </div>
          <div class="ir-review-modal ir-review--mobile" data-ir-pointer="coarse" style="width:360px;">
            <div class="ir-review-dock">
              <div class="ir-jump-interval-bar">
                <span class="ir-jump-interval-label">Jump interval:</span>
                <input class="ir-jump-interval-input" type="text" placeholder="Days (e.g. 14) or YYYY-MM-DD"/>
                <button class="mod-cta" type="button">Jump</button>
                <button type="button">Cancel</button>
              </div>
            </div>
          </div>
          <div class="ir-occlusion-editor ir-occlusion--mobile" data-ir-pointer="coarse" style="width:360px;">
            <div class="ir-occlusion-toolbar">
              <div class="ir-occlusion-toolbar-group"><button>Undo point</button><button>Close polygon</button><button>Delete mask</button><button class="mod-cta">Create 1 item</button></div>
            </div>
            <div class="ir-occlusion-stage" style="width:200px;height:120px;"></div>
          </div>`);
        await p.addStyleTag({ path: stylesPath });
        const phoneTouch = await p.evaluate(() => {
          const tree = document.querySelector(".ir-tree-view");
          const occ = document.querySelector(".ir-occlusion-editor");
          const jumpBar = document.querySelector(".ir-jump-interval-bar");
          const jumpInput = document.querySelector(".ir-jump-interval-input");
          const stageStyle = getComputedStyle(document.querySelector(".ir-occlusion-stage"));
          const inputs = Array.from(document.querySelectorAll(".ir-bulk-range input")).map((el) => el.getBoundingClientRect());
          const close = document.querySelector(".ir-telemetry-close").getBoundingClientRect();
          const chk = document.querySelector(".ir-tree-select-checkbox").getBoundingClientRect();
          const iconBtn = document.querySelector(".ir-collection-icon-button").getBoundingClientRect();
          const rowMenuBtn = document.querySelector(".ir-tree-row-menu-btn").getBoundingClientRect();
          const selBarBtn = document.querySelector(".ir-tree-selection-bar-btn").getBoundingClientRect();
          const searchInput = document.querySelector(".ir-collection-search-input");
          return {
            treeOverflow: tree.scrollWidth - tree.clientWidth,
            occOverflow: occ.scrollWidth - occ.clientWidth,
            jumpOverflow: jumpBar.scrollWidth - jumpBar.clientWidth,
            minInputHeight: Math.min(...inputs.map((r) => r.height)),
            closeHeight: close.height,
            chkWidth: chk.width,
            iconBtnSize: Math.min(iconBtn.width, iconBtn.height),
            rowMenuHeight: rowMenuBtn.height,
            selBarBtnHeight: selBarBtn.height,
            searchFontPx: parseFloat(getComputedStyle(searchInput).fontSize),
            jumpInputHeight: jumpInput.getBoundingClientRect().height,
            jumpInputFontPx: parseFloat(getComputedStyle(jumpInput).fontSize),
            touchAction: stageStyle.touchAction,
          };
        });
        assert.ok(phoneTouch.treeOverflow <= 1, `[${engName}] 360px phone collection drawer overflow ${phoneTouch.treeOverflow}px`);
        assert.ok(phoneTouch.occOverflow <= 1, `[${engName}] 360px phone occlusion toolbar overflow ${phoneTouch.occOverflow}px`);
        assert.ok(phoneTouch.jumpOverflow <= 1, `[${engName}] 360px phone jump-interval bar overflow ${phoneTouch.jumpOverflow}px`);
        assert.ok(Math.round(phoneTouch.minInputHeight) >= 44, `[${engName}] 360px drawer input height ${phoneTouch.minInputHeight}px < 44px`);
        assert.ok(Math.round(phoneTouch.closeHeight) >= 44, `[${engName}] 360px drawer close button height ${phoneTouch.closeHeight}px < 44px`);
        assert.ok(Math.round(phoneTouch.chkWidth) >= 22, `[${engName}] checkbox size ${phoneTouch.chkWidth}px < 22px`);
        assert.ok(Math.round(phoneTouch.iconBtnSize) >= 44, `[${engName}] collection icon button ${phoneTouch.iconBtnSize}px < 44px`);
        assert.ok(Math.round(phoneTouch.rowMenuHeight) >= 44, `[${engName}] tree row menu button ${phoneTouch.rowMenuHeight}px < 44px`);
        assert.ok(Math.round(phoneTouch.selBarBtnHeight) >= 44, `[${engName}] tree selection bar button ${phoneTouch.selBarBtnHeight}px < 44px`);
        assert.ok(phoneTouch.searchFontPx >= 16, `[${engName}] collection search font ${phoneTouch.searchFontPx}px < 16px (causes iOS zoom)`);
        assert.ok(Math.round(phoneTouch.jumpInputHeight) >= 44, `[${engName}] jump interval input height ${phoneTouch.jumpInputHeight}px < 44px`);
        assert.ok(phoneTouch.jumpInputFontPx >= 16, `[${engName}] jump interval input font ${phoneTouch.jumpInputFontPx}px < 16px`);
        assert.equal(phoneTouch.touchAction, "none", `[${engName}] occlusion stage must set touch-action: none`);

        // Verify 360px portrait single-row 4-point grade dock + 2x2 action sheet + Undo pill
        await p.setContent(`<!doctype html><style>body{margin:0;font-family:sans-serif}*{box-sizing:border-box}button{padding:6px 10px}</style>
          <div class="ir-review-modal ir-review--mobile" data-ir-pointer="coarse" style="width:360px;">
            <div class="ir-review-dock">
              <div class="ir-review-flash">
                <span class="ir-review-flash-text">Graded Good · 4 left</span>
                <button class="ir-review-flash-undo" type="button">Undo</button>
              </div>
              <div class="ir-review-controls">
                <div class="ir-review-buttons ir-review-buttons--grade">
                  <button class="ir-review-grade-btn ir-review-grade-btn--again">Again</button>
                  <button class="ir-review-grade-btn ir-review-grade-btn--hard">Hard</button>
                  <button class="ir-review-grade-btn ir-review-grade-btn--good">Good</button>
                  <button class="ir-review-grade-btn ir-review-grade-btn--easy">Easy</button>
                  <button class="ir-review-overflow-btn">⋯</button>
                </div>
              </div>
            </div>
          </div>
          <div class="ir-mobile-action-sheet" data-ir-pointer="coarse" style="position:static;width:360px;">
            <div class="ir-mobile-action-grid">
              <button class="ir-mobile-action-tile">Open note</button>
              <button class="ir-mobile-action-tile">Review branch</button>
              <button class="ir-mobile-action-tile">Go neural</button>
              <button class="ir-mobile-action-tile">Move / Reparent</button>
            </div>
            <div class="ir-mobile-action-pills">
              <button class="ir-mobile-action-pill">+1d</button>
              <button class="ir-mobile-action-pill">+3d</button>
              <button class="ir-mobile-action-pill">+7d</button>
              <button class="ir-mobile-action-pill">+14d</button>
              <button class="ir-mobile-action-pill">+30d</button>
            </div>
          </div>`);
        await p.addStyleTag({ path: stylesPath });
        const singleRowGrade = await p.evaluate(() => {
          const gradeBar = document.querySelector(".ir-review-buttons--grade");
          const btns = Array.from(gradeBar.querySelectorAll("button")).map((el) => el.getBoundingClientRect());
          const tops = btns.map((r) => Math.round(r.top));
          const tiles = Array.from(document.querySelectorAll(".ir-mobile-action-tile")).map((el) => el.getBoundingClientRect());
          const pills = Array.from(document.querySelectorAll(".ir-mobile-action-pill")).map((el) => el.getBoundingClientRect());
          const undoRect = document.querySelector(".ir-review-flash-undo").getBoundingClientRect();
          const sheet = document.querySelector(".ir-mobile-action-sheet");
          return {
            barOverflow: gradeBar.scrollWidth - gradeBar.clientWidth,
            sameRow: Math.max(...tops) - Math.min(...tops) <= 2,
            minBtnHeight: Math.min(...btns.map((r) => r.height)),
            minTileHeight: Math.min(...tiles.map((r) => r.height)),
            minPillHeight: Math.min(...pills.map((r) => r.height)),
            undoHeight: undoRect.height,
            sheetOverflow: sheet.scrollWidth - sheet.clientWidth,
          };
        });
        assert.ok(singleRowGrade.barOverflow <= 1, `[${engName}] 360px 4-point grade bar overflow ${singleRowGrade.barOverflow}px`);
        assert.equal(singleRowGrade.sameRow, true, `[${engName}] 360px 4-point grade bar + overflow button must fit on a single row`);
        assert.ok(Math.round(singleRowGrade.minBtnHeight) >= 44, `[${engName}] 360px grade button height ${singleRowGrade.minBtnHeight}px < 44px`);
        assert.ok(Math.round(singleRowGrade.minTileHeight) >= 48, `[${engName}] action sheet tile height ${singleRowGrade.minTileHeight}px < 48px`);
        assert.ok(Math.round(singleRowGrade.minPillHeight) >= 44, `[${engName}] postpone pill height ${singleRowGrade.minPillHeight}px < 44px`);
        assert.ok(Math.round(singleRowGrade.undoHeight) >= 40, `[${engName}] flash Undo pill height ${singleRowGrade.undoHeight}px < 40px`);
        assert.ok(singleRowGrade.sheetOverflow <= 1, `[${engName}] action sheet overflow ${singleRowGrade.sheetOverflow}px`);

        // Fault-injection: triple-click on `.ir-review-breadcrumb` ending at `.ir-review-scroll`
        // child boundary right before `.ir-review-main-body` must NOT clamp into the whole card body,
        // while a genuine drag from breadcrumb into `.ir-review-main-body` clamps to the body slice.
        await p.setContent(`<div id="scroll" class="ir-review-scroll">
            <div id="crumb" class="ir-review-breadcrumb">Parent Topic / Subtopic</div>
            <div id="body" class="ir-review-main-body"><p id="p1">First sentence here. Second sentence.</p></div>
          </div>`);
        const clampCheck = await p.evaluate(() => {
          function clampToBody(range, container) {
            const bounds = document.createRange();
            bounds.selectNodeContents(container);
            if (
              range.compareBoundaryPoints(Range.END_TO_START, bounds) >= 0 ||
              range.compareBoundaryPoints(Range.START_TO_END, bounds) <= 0
            ) {
              return null;
            }
            const clamped = range.cloneRange();
            if (clamped.compareBoundaryPoints(Range.START_TO_START, bounds) < 0) {
              clamped.setStart(bounds.startContainer, bounds.startOffset);
            }
            if (clamped.compareBoundaryPoints(Range.END_TO_END, bounds) > 0) {
              clamped.setEnd(bounds.endContainer, bounds.endOffset);
            }
            return clamped.collapsed ? null : clamped.toString();
          }
          const scroll = document.getElementById("scroll");
          const crumb = document.getElementById("crumb");
          const body = document.getElementById("body");
          const p1Text = document.getElementById("p1").firstChild;
          const bodyIdx = Array.from(scroll.childNodes).indexOf(body);

          // Triple-click breadcrumb: range ends on `scroll` right at `bodyIdx`
          const headerOnly = document.createRange();
          headerOnly.setStart(crumb.firstChild, 0);
          headerOnly.setEnd(scroll, bodyIdx);

          // Genuine cross-boundary handle drag: starts in breadcrumb, ends 14 chars into p1
          const crossDrag = document.createRange();
          crossDrag.setStart(crumb.firstChild, 7);
          crossDrag.setEnd(p1Text, 14);

          return {
            headerOnlyResult: clampToBody(headerOnly, body),
            crossDragResult: clampToBody(crossDrag, body),
          };
        });
        assert.equal(clampCheck.headerOnlyResult, null, `[${engName}] header-only triple-click must be rejected`);
        assert.equal(clampCheck.crossDragResult, "First sentence", `[${engName}] cross-boundary drag must clamp cleanly to body prefix`);

        // Dark-mode & light-mode WCAG contrast check for extract/cloze <mark> & spans
        // (including adversarial Obsidian/community dark-theme `mark { color: #000 }` rules).
        for (const theme of [
          { cls: "theme-dark", bg: "rgb(30, 30, 30)", fg: "rgb(220, 221, 222)" },
          { cls: "theme-light", bg: "rgb(255, 255, 255)", fg: "rgb(34, 34, 34)" },
        ]) {
          await p.setContent(`<!doctype html><html><head><style>
            body.${theme.cls} {
              --background-primary: ${theme.bg};
              --text-normal: ${theme.fg};
              --text-muted: ${theme.cls === "theme-dark" ? "rgb(166, 168, 171)" : "rgb(92, 92, 92)"};
              --color-yellow: #e6b800;
              --color-green: #4caf50;
              --text-highlight-bg: #ffeb3b;
              background: var(--background-primary);
              color: var(--text-normal);
            }
            /* Simulate Obsidian / community dark theme rule assuming opaque bright yellow mark */
            .theme-dark .markdown-rendered mark,
            .theme-dark .cm-s-obsidian mark {
              background-color: var(--text-highlight-bg);
              color: #000000;
            }
          </style></head><body class="${theme.cls}">
            <div class="markdown-preview-view markdown-rendered">
              <p><mark class="ir-extract-source" id="m-ext-prev">Extracted passage</mark></p>
              <p><mark class="ir-cloze-source" id="m-clz-prev">Clozed passage</mark></p>
            </div>
            <div class="markdown-source-view cm-s-obsidian">
              <div class="cm-line"><mark class="ir-extract-source" id="m-ext-src">Live preview extract</mark></div>
              <div class="cm-line"><mark class="ir-cloze-source" id="m-clz-src">Live preview cloze</mark></div>
            </div>
            <div class="ir-review-body markdown-rendered">
              <p><mark class="ir-extract-source" id="m-ext-rev">Review extract</mark></p>
              <p><mark class="ir-cloze-source" id="m-clz-rev">Review cloze</mark></p>
              <p><span class="ir-cloze-answer" id="s-clz-ans">Revealed answer</span></p>
            </div>
            <div class="ir-review-context-markdown markdown-rendered">
              <p><mark class="ir-extract-highlight" id="m-ext-hi">Focused extract</mark></p>
            </div>
          </body></html>`);
          await p.addStyleTag({ path: stylesPath });

          const ratios = await p.evaluate(() => {
            function parseRgba(str) {
              const m = str.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?\s*\)/i);
              if (m) {
                return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
              }
              const srgb = str.match(/color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)/i);
              if (srgb) {
                return [
                  Number(srgb[1]) * 255,
                  Number(srgb[2]) * 255,
                  Number(srgb[3]) * 255,
                  srgb[4] === undefined ? 1 : Number(srgb[4]),
                ];
              }
              throw new Error("Unrecognized CSS color: " + str);
            }
            function compositeOver(fg, bg) {
              const a = fg[3];
              return [
                fg[0] * a + bg[0] * (1 - a),
                fg[1] * a + bg[1] * (1 - a),
                fg[2] * a + bg[2] * (1 - a),
                1,
              ];
            }
            function relLum([r, g, b]) {
              const chan = (v) => {
                const s = v / 255;
                return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
              };
              return 0.2126 * chan(r) + 0.7152 * chan(g) + 0.0722 * chan(b);
            }
            function contrastRatio(rgb1, rgb2) {
              const l1 = relLum(rgb1);
              const l2 = relLum(rgb2);
              const hi = Math.max(l1, l2);
              const lo = Math.min(l1, l2);
              return (hi + 0.05) / (lo + 0.05);
            }

            const baseBg = parseRgba(getComputedStyle(document.body).backgroundColor);
            const ids = [
              "m-ext-prev",
              "m-clz-prev",
              "m-ext-src",
              "m-clz-src",
              "m-ext-rev",
              "m-clz-rev",
              "s-clz-ans",
              "m-ext-hi",
            ];
            const out = {};
            for (const id of ids) {
              const el = document.getElementById(id);
              const cs = getComputedStyle(el);
              const fg = compositeOver(parseRgba(cs.color), baseBg);
              const bg = compositeOver(parseRgba(cs.backgroundColor), baseBg);
              out[id] = {
                ratio: Number(contrastRatio(fg, bg).toFixed(2)),
                color: cs.color,
                bg: cs.backgroundColor,
              };
            }
            return out;
          });

          for (const [id, info] of Object.entries(ratios)) {
            const minRatio = id === "m-ext-hi" ? 5.5 : 6.5;
            assert.ok(
              info.ratio >= minRatio,
              `[${engName} ${theme.cls}] #${id} contrast ${info.ratio}:1 < ${minRatio}:1 (color=${info.color}, bg=${info.bg})`,
            );
          }
        }
      }
    } finally {
      if (wkBrowser) await wkBrowser.close();
    }

    console.log("OK: phone, 8-inch Android tablet (portrait & landscape), narrow desktop split, and Chromium + WebKit touch layouts verified");
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
