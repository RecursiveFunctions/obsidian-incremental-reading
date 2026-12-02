/**
 * Render an image occlusion spec into a host element: the image plus
 * absolutely-positioned rect masks and SVG polygon masks (`THitEditor`).
 */

import {
  maskPlan,
  occlusionShapeNumbers,
  polygonCentroid,
  polygonMaskPlan,
  type OcclusionSpec,
} from "./occlusion";

export interface RenderOcclusionOptions {
  revealed: boolean;
  /** Clicking an active mask toggles reveal (plain note preview or click-reveal pre-reveal). */
  interactive?: boolean;
  onToggle?: () => void;
  /** Per-shape revealed `n` set for `click-reveal` mode. */
  revealedNs?: ReadonlySet<number>;
  /** Called with shape `n` when a mask is clicked or activated via keyboard. */
  onToggleShape?: (n: number) => void;
}

export const OCCLUSION_REVEALED_CLASS = "ir-occlusion--revealed";

export function renderOcclusion(
  host: HTMLElement,
  spec: OcclusionSpec,
  imageUrl: string,
  opts: RenderOcclusionOptions,
): HTMLElement {
  host.empty();
  const root = host.createDiv({ cls: "ir-occlusion" });
  const isClickReveal = spec.mode === "click-reveal";
  const allNs = occlusionShapeNumbers(spec);
  const allShapesRevealed =
    opts.revealed ||
    (isClickReveal &&
      allNs.length > 0 &&
      allNs.every((n) => opts.revealedNs?.has(n) ?? false));
  if (allShapesRevealed) root.addClass(OCCLUSION_REVEALED_CLASS);
  root.setAttr("data-ir-occlusion-active", String(spec.active));
  root.setAttr("data-ir-occlusion-mode", spec.mode);
  const img = root.createEl("img", { cls: "ir-occlusion-img" });
  img.setAttr("src", imageUrl);
  img.setAttr("alt", "");
  img.setAttr("draggable", "false");

  const triggerShape = (n: number) => {
    if (opts.onToggleShape) {
      opts.onToggleShape(n);
    } else {
      opts.onToggle?.();
    }
  };

  for (const m of maskPlan(spec, opts.revealed, opts.revealedNs)) {
    const mask = root.createDiv({ cls: "ir-occlusion-mask" });
    mask.setAttr("data-ir-occlusion-n", String(m.rect.n));
    mask.style.left = `${m.rect.x * 100}%`;
    mask.style.top = `${m.rect.y * 100}%`;
    mask.style.width = `${m.rect.w * 100}%`;
    mask.style.height = `${m.rect.h * 100}%`;
    if (m.active) mask.addClass("ir-occlusion-mask--active");
    mask.addClass(
      m.masked ? "ir-occlusion-mask--masked" : "ir-occlusion-mask--open",
    );
    if (isClickReveal) {
      const badgeText = m.masked
        ? m.rect.label
          ? `${m.rect.n} · ${m.rect.label}`
          : String(m.rect.n)
        : (m.rect.label ?? "");
      if (badgeText) {
        mask.createSpan({ cls: "ir-occlusion-label", text: badgeText });
      }
      mask.setAttr(
        "aria-label",
        m.rect.label ? `Mask ${m.rect.n}: ${m.rect.label}` : `Mask ${m.rect.n}`,
      );
    } else if (m.active && m.rect.label) {
      mask.createSpan({ cls: "ir-occlusion-label", text: m.rect.label });
      mask.setAttr("aria-label", m.rect.label);
    }
    if (opts.interactive && m.active) {
      mask.addClass("ir-occlusion-mask--clickable");
      mask.setAttr("role", "button");
      mask.setAttr("tabindex", "0");
      mask.addEventListener("click", (evt) => {
        evt.preventDefault();
        evt.stopPropagation();
        triggerShape(m.rect.n);
      });
      mask.addEventListener("keydown", (evt) => {
        if (evt.key === "Enter" || evt.key === " ") {
          evt.preventDefault();
          evt.stopPropagation();
          triggerShape(m.rect.n);
        }
      });
    }
  }

  const polyPlan = polygonMaskPlan(spec, opts.revealed, opts.revealedNs);
  if (polyPlan.length > 0) {
    const svg = root.createSvg("svg", {
      cls: "ir-occlusion-poly-layer",
      attr: { viewBox: "0 0 100 100", preserveAspectRatio: "none" },
    });
    svg.style.position = "absolute";
    svg.style.inset = "0";
    svg.style.width = "100%";
    svg.style.height = "100%";
    svg.style.pointerEvents = opts.interactive ? "auto" : "none";

    for (const pm of polyPlan) {
      const pts = pm.polygon.points
        .map(([x, y]) => `${(x * 100).toFixed(2)},${(y * 100).toFixed(2)}`)
        .join(" ");
      const polyEl = svg.createSvg("polygon", {
        cls: `ir-occlusion-poly${pm.active ? " ir-occlusion-mask--active" : ""}`,
        attr: {
          points: pts,
          "data-ir-occlusion-n": String(pm.polygon.n),
          fill: pm.masked
            ? pm.active
              ? "var(--interactive-accent)"
              : "var(--background-secondary-alt)"
            : "transparent",
          stroke: pm.active ? "var(--interactive-accent)" : "var(--background-modifier-border)",
          "stroke-width": "0.8",
        },
      });
      const labelText = isClickReveal
        ? pm.masked
          ? pm.polygon.label
            ? `${pm.polygon.n} · ${pm.polygon.label}`
            : String(pm.polygon.n)
          : (pm.polygon.label ?? "")
        : pm.active
          ? (pm.polygon.label ?? "")
          : "";
      if (labelText) {
        const [cx, cy] = polygonCentroid(pm.polygon.points);
        const textEl = svg.createSvg("text", {
          cls: "ir-occlusion-poly-label",
          attr: {
            x: (cx * 100).toFixed(2),
            y: (cy * 100).toFixed(2),
            "text-anchor": "middle",
            "dominant-baseline": "central",
            "font-size": "3.2",
            fill: pm.masked ? "var(--text-on-accent)" : "var(--interactive-accent)",
          },
        });
        textEl.textContent = labelText;
        textEl.style.pointerEvents = "none";
      }
      if (opts.interactive && pm.active) {
        polyEl.style.cursor = "pointer";
        polyEl.setAttr("role", "button");
        polyEl.setAttr("tabindex", "0");
        polyEl.setAttr(
          "aria-label",
          pm.polygon.label
            ? `Mask ${pm.polygon.n}: ${pm.polygon.label}`
            : `Mask ${pm.polygon.n}`,
        );
        polyEl.addEventListener("click", (evt) => {
          evt.preventDefault();
          evt.stopPropagation();
          triggerShape(pm.polygon.n);
        });
        polyEl.addEventListener("keydown", (evt) => {
          if (evt.key === "Enter" || evt.key === " ") {
            evt.preventDefault();
            evt.stopPropagation();
            triggerShape(pm.polygon.n);
          }
        });
      }
    }
  }

  return root;
}
