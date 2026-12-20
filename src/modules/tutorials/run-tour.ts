import type { Driver } from "driver.js";
import { readAppearance, setAccentPreset, setTheme } from "@/modules/ui/theme-runtime";
import { ACCENTS } from "@/modules/ui/accents";
import type { TourStep } from "./tour-steps";

/**
 * Runs a guided tour with driver.js, loaded only when a tour starts.
 *
 * - A step whose button isn't on this screen (phones hide some) is shown in
 *   the middle instead of being skipped, so nobody misses it.
 * - Closing early jumps to the last step once, because that step says where to
 *   find the tour again. Closing that one ends it.
 *
 * Returns a function that takes the tour down without counting it as seen.
 */
export async function runTour(steps: TourStep[], opts: { doneLabel?: string; onEnd: () => void }): Promise<() => void> {
  const { driver } = await import("driver.js");
  await import("driver.js/dist/driver.css");

  let torndown = false;
  let toldWhere = false;
  const d: Driver = driver({
    showProgress: true,
    animate: !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    allowClose: true,
    overlayClickBehavior: () => {}, // a stray tap must not end the tour
    overlayOpacity: 0.65,
    stagePadding: 6,
    stageRadius: 10,
    nextBtnText: "Next →",
    prevBtnText: "← Back",
    doneBtnText: opts.doneLabel ?? "Finish",
    // driver.js calls a card "in view" even when the sticky top bar covers it.
    onHighlightStarted: (el) => {
      const bar = document.querySelector("body header")?.getBoundingClientRect().bottom ?? 0;
      if (el && !el.closest("header, .fixed") && el.getBoundingClientRect().top < bar) el.scrollIntoView({ block: "start", behavior: "instant" });
    },
    onDestroyStarted: () => {
      if (!d.isLastStep() && !toldWhere) {
        toldWhere = true;
        d.moveTo(steps.length - 1);
        return;
      }
      d.destroy();
    },
    onDestroyed: () => { if (!torndown) opts.onEnd(); },
    steps: steps.map((s) => {
      const el = firstOnScreen(s.targets);
      return {
        ...(el ? { element: el } : {}),
        popover: {
          title: s.title,
          description: el?.matches('[data-tour="menu"]') ? `${s.body} <b>On your phone, open this menu first.</b>` : s.body,
          side: s.side,
          ...(s.colors ? { onPopoverRender: (p: { description: HTMLElement }) => p.description.append(colorButtons()) } : {}),
        },
      };
    }),
  });
  d.drive();
  return () => { torndown = true; d.destroy(); };
}

/** The first matching element that is actually drawn on this screen size. */
function firstOnScreen(targets: string[] = []): Element | null {
  for (const sel of targets) {
    for (const el of document.querySelectorAll(sel)) {
      if (el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden") return el;
    }
  }
  return null;
}

/** Working color and light/dark buttons inside the tour box. */
function colorButtons(): HTMLElement {
  const row = document.createElement("div");
  row.className = "ik-tour-colors";
  const paint = () => {
    const now = readAppearance();
    for (const b of row.querySelectorAll("button")) {
      b.setAttribute("aria-pressed", String(b.dataset.pick === now.accent || b.dataset.pick === now.theme));
    }
  };
  const add = (pick: string, label: string, run: () => void, swatch?: string) => {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.pick = pick;
    b.setAttribute("aria-label", label);
    if (swatch) b.style.background = swatch;
    else b.textContent = label;
    b.addEventListener("click", () => { run(); paint(); });
    row.append(b);
  };
  for (const { id, label, swatch } of ACCENTS) add(id, label, () => setAccentPreset(id), swatch);
  add("light", "☀️ Light", () => setTheme("light"));
  add("dark", "🌙 Dark", () => setTheme("dark"));
  paint();
  return row;
}
