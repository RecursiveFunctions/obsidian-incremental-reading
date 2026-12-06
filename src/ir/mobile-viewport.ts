/**
 * Mobile WebView layout helpers. Obsidian's Android shell often ignores
 * `env(safe-area-inset-*)` for plugin UI; `visualViewport` plus fixed
 * offsets for Obsidian's bottom nav are more reliable.
 */

export interface MobileViewportInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
  layoutHeight: number;
  layoutWidth: number;
  visibleTop: number;
  visibleLeft: number;
  visibleWidth: number;
  visibleHeight: number;
}

/** Obsidian mobile floating bottom toolbar (back/search/tabs). */
export const OBSIDIAN_MOBILE_NAV_PX = 80;
/** Android 3-button / gesture bar clearance below Obsidian nav. */
export const ANDROID_SYS_NAV_PX = 28;
export const MOBILE_EDGE_MARGIN_PX = 12;
export const FAB_SIZE_PX = 52;

export function readMobileViewportInsets(): MobileViewportInsets {
  const vv = window.visualViewport;
  const layoutHeight = window.innerHeight;
  const layoutWidth = window.innerWidth;
  if (!vv) {
    return {
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      layoutHeight,
      layoutWidth,
      visibleTop: 0,
      visibleLeft: 0,
      visibleWidth: layoutWidth,
      visibleHeight: layoutHeight,
    };
  }
  const visibleTop = vv.offsetTop;
  const visibleLeft = vv.offsetLeft;
  const visibleHeight = vv.height;
  const visibleWidth = vv.width;
  return {
    top: visibleTop,
    left: visibleLeft,
    right: layoutWidth - (visibleLeft + visibleWidth),
    bottom: layoutHeight - (visibleTop + visibleHeight),
    layoutHeight,
    layoutWidth,
    visibleTop,
    visibleLeft,
    visibleWidth,
    visibleHeight,
  };
}

/** Fallback when `env(safe-area-inset-top)` is 0 in the Android WebView. */
export const MOBILE_STATUS_BAR_FALLBACK_PX = 32;

/** Tracks the tallest visualViewport seen (keyboard dismissed). */
let keyboardBaselineHeight = 0;

export function mobileTopInsetPx(
  insets: MobileViewportInsets = readMobileViewportInsets(),
): number {
  return Math.max(insets.top, insets.visibleTop, MOBILE_STATUS_BAR_FALLBACK_PX);
}

export function resetMobileKeyboardBaseline(): void {
  keyboardBaselineHeight = 0;
}

/**
 * Pure helper: keyboard likely open when visible height drops sharply vs baseline.
 * Exported for unit tests.
 */
export function keyboardShrinkLikelyOpen(
  baselineHeight: number,
  currentHeight: number,
): boolean {
  if (baselineHeight <= 0) return false;
  const shrink = baselineHeight - currentHeight;
  if (shrink >= 180) return true;
  return shrink / baselineHeight >= 0.22;
}

/**
 * True when the soft keyboard is likely open. Uses a running baseline of
 * `visualViewport.height` — do **not** compare to `window.innerHeight`,
 * which on Android/Obsidian is often 120–200px taller than the visible
 * viewport even with the keyboard closed (status bar + bottom nav).
 */
export function isMobileKeyboardLikelyOpen(): boolean {
  const vv = window.visualViewport;
  if (!vv) return false;
  if (vv.height > keyboardBaselineHeight) {
    keyboardBaselineHeight = vv.height;
  }
  return keyboardShrinkLikelyOpen(keyboardBaselineHeight, vv.height);
}

/** Extra lift when the IR review dock is visible above Obsidian nav. */
export const REVIEW_DOCK_CLEARANCE_PORTRAIT_PX = 120;
export const REVIEW_DOCK_CLEARANCE_LANDSCAPE_PX = 96;

/** Bottom of usable plugin area (min of visualViewport and layout root). */
export function readEffectiveVisibleBottom(layoutRoot?: HTMLElement): number {
  const insets = readMobileViewportInsets();
  const vvBottom = insets.visibleTop + insets.visibleHeight;
  if (!layoutRoot) return vvBottom;
  return Math.min(vvBottom, layoutRoot.getBoundingClientRect().bottom);
}

/** Pixels covered from the layout bottom (keyboard overlay or leaf shrink). */
export function keyboardCoverInsetPx(layoutRoot?: HTMLElement): number {
  const insets = readMobileViewportInsets();
  const visibleBottom = readEffectiveVisibleBottom(layoutRoot);
  return Math.max(0, insets.layoutHeight - visibleBottom);
}

export function workspaceFabBottomGapPx(
  insets: MobileViewportInsets,
  opts?: { reviewDock?: boolean },
): number {
  const landscape = insets.layoutWidth > insets.layoutHeight;
  const dockClearance =
    opts?.reviewDock === true
      ? landscape
        ? REVIEW_DOCK_CLEARANCE_LANDSCAPE_PX
        : REVIEW_DOCK_CLEARANCE_PORTRAIT_PX
      : 0;
  return (
    insets.bottom +
    OBSIDIAN_MOBILE_NAV_PX +
    ANDROID_SYS_NAV_PX +
    MOBILE_EDGE_MARGIN_PX +
    dockClearance
  );
}

/** Pin the workspace FAB above Obsidian + system nav; left in landscape. */
export function layoutWorkspaceFab(
  fab: HTMLElement,
  opts?: { reviewDock?: boolean; layoutRoot?: HTMLElement },
): void {
  const insets = readMobileViewportInsets();
  const landscape = insets.layoutWidth > insets.layoutHeight;
  const keyboardInset = keyboardCoverInsetPx(opts?.layoutRoot);
  const bottomGap =
    keyboardInset >= 100
      ? keyboardInset + MOBILE_EDGE_MARGIN_PX
      : workspaceFabBottomGapPx(insets, opts);

  fab.style.setProperty("bottom", `${bottomGap}px`);
  fab.style.setProperty("top", "auto");

  if (landscape) {
    fab.style.setProperty("left", `${insets.left + MOBILE_EDGE_MARGIN_PX}px`);
    fab.style.setProperty("right", "auto");
  } else {
    fab.style.setProperty("left", "auto");
    fab.style.setProperty(
      "right",
      `${insets.right + MOBILE_EDGE_MARGIN_PX}px`,
    );
  }
}

export function radialAnchorCenterBottom(
  insets: MobileViewportInsets = readMobileViewportInsets(),
): { cx: number; cy: number } {
  return clampRadialOrigin(
    {
      cx: insets.visibleLeft + insets.visibleWidth / 2,
      cy:
        insets.visibleTop +
        insets.visibleHeight -
        (OBSIDIAN_MOBILE_NAV_PX + ANDROID_SYS_NAV_PX + 56),
    },
    insets,
  );
}

export function clampRadialOrigin(
  origin: { cx: number; cy: number },
  insets: MobileViewportInsets = readMobileViewportInsets(),
  diskRadius = 160,
): { cx: number; cy: number } {
  const minX = insets.visibleLeft + diskRadius + MOBILE_EDGE_MARGIN_PX;
  const maxX =
    insets.visibleLeft + insets.visibleWidth - diskRadius - MOBILE_EDGE_MARGIN_PX;
  const minY = insets.visibleTop + diskRadius + MOBILE_EDGE_MARGIN_PX;
  const maxY =
    insets.visibleTop +
    insets.visibleHeight -
    OBSIDIAN_MOBILE_NAV_PX -
    diskRadius -
    MOBILE_EDGE_MARGIN_PX;
  return {
    cx: Math.min(maxX, Math.max(minX, origin.cx)),
    cy: Math.min(maxY, Math.max(minY, origin.cy)),
  };
}

/** Petal diameter in `styles.css`, plus the gap we want between petals. */
const PETAL_PITCH_PX = 76;

export type MobileReviewKeyboardFocus =
  | "edit"
  | "hint"
  | "priority"
  | "telemetry"
  | "card-input";

export function resolveMobileReviewKeyboardFocus(probe: {
  editing: boolean;
  inHintOrInlinePrompt: boolean;
  inPriorityInput: boolean;
  inTelemetryDrawer: boolean;
  inCardBodyInput: boolean;
}): MobileReviewKeyboardFocus | null {
  if (probe.editing) return "edit";
  if (probe.inHintOrInlinePrompt) return "hint";
  if (probe.inPriorityInput) return "priority";
  if (probe.inTelemetryDrawer) return "telemetry";
  if (probe.inCardBodyInput) return "card-input";
  return null;
}

export function computeKeyboardAwareSheetMetrics(
  insets: MobileViewportInsets,
  topMarginPx = 12,
  minHeightPx = 180,
): { bottomPx: number; maxHeightPx: number } {
  const bottomPx = Math.max(0, Math.round(insets.bottom));
  const maxHeightPx = Math.max(
    minHeightPx,
    Math.round(insets.visibleHeight - topMarginPx),
  );
  return { bottomPx, maxHeightPx };
}

export function applyKeyboardAwareBottomSheet(
  sheet: HTMLElement,
  topMarginPx = 12,
): () => void {
  const sync = () => {
    const { bottomPx, maxHeightPx } = computeKeyboardAwareSheetMetrics(
      readMobileViewportInsets(),
      topMarginPx,
    );
    sheet.style.setProperty("position", "fixed");
    sheet.style.setProperty("left", "0");
    sheet.style.setProperty("right", "0");
    sheet.style.setProperty("bottom", `${bottomPx}px`);
    sheet.style.setProperty("max-height", `${maxHeightPx}px`);
    sheet.toggleClass("is-keyboard-open", bottomPx >= 80);
  };
  const vv = window.visualViewport;
  if (vv) {
    vv.addEventListener("resize", sync);
    vv.addEventListener("scroll", sync);
  }
  window.addEventListener("resize", sync);
  sync();
  return () => {
    if (vv) {
      vv.removeEventListener("resize", sync);
      vv.removeEventListener("scroll", sync);
    }
    window.removeEventListener("resize", sync);
  };
}

/**
 * Ring radius for `n` radial petals.
 *
 * A fixed radius overlapped once the ring got busy: petals sit on the
 * circumference, so past roughly a dozen entries they collided and their
 * labels became unreadable. Grow the circle to fit instead, keeping the old
 * radius as the floor so small rings look exactly as they always did.
 */
export function radialRadius(n: number, isMobile: boolean): number {
  const base = isMobile ? 100 : 122;
  if (n <= 1) return base;
  return Math.max(base, Math.ceil((n * PETAL_PITCH_PX) / (2 * Math.PI)));
}
