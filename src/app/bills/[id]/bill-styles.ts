import type { Stance, SubstanceTargeting } from "./bill-types";

export const SUBSTANCE_LABEL: Record<keyof SubstanceTargeting, { name: string; abbrev?: string; tooltip: string }> = {
  natural_leaf: { name: "Natural leaf", tooltip: "Whole-leaf or traditional preparation (heating, water/ethanol extraction)" },
  mitragynine: { name: "Mitragynine", abbrev: "MGM", tooltip: "Dominant natural alkaloid (~1-2% of leaf weight)" },
  seven_oh: { name: "7-OH", tooltip: "7-hydroxymitragynine — natural trace alkaloid (~0.04% in fresh leaf)" },
  pseudoindoxyl: { name: "Pseudoindoxyl", abbrev: "Pseudo", tooltip: "Mitragynine pseudoindoxyl — oxidation metabolite, often semi-synthetic" },
  synthetic: { name: "Synthetic", tooltip: "Lab-synthesized or biosynthesized alkaloids (recombinant, fermentation, etc.)" },
};

export const STANCE_STYLE: Record<Stance, { label: string; cls: string; emoji: string }> = {
  bans:        { label: "Bans",        cls: "border-red-700/50 bg-red-950/30 text-red-300",         emoji: "🚫" },
  restricts:   { label: "Restricts",   cls: "border-amber-700/50 bg-amber-950/30 text-amber-300",   emoji: "⚠" },
  schedules:   { label: "Schedules",   cls: "border-red-700/50 bg-red-950/30 text-red-300",         emoji: "🚫" },
  preserves:   { label: "Preserves",   cls: "border-emerald-700/50 bg-emerald-950/30 text-emerald-300", emoji: "✓" },
  neutral:     { label: "Neutral",     cls: "border-zinc-700 bg-zinc-950/40 text-zinc-400",         emoji: "·" },
  unaddressed: { label: "Unaddressed", cls: "border-zinc-800 bg-zinc-950/20 text-zinc-500",         emoji: "—" },
};

export const RELEVANCE_STYLE: Record<string, { label: string; cls: string }> = {
  pro: { label: "Pro-kratom", cls: "bg-emerald-950/40 text-emerald-300 border-emerald-700/40" },
  anti: { label: "Anti-kratom", cls: "bg-red-950/40 text-red-300 border-red-700/40" },
  neutral: { label: "Neutral", cls: "bg-zinc-900 text-zinc-400 border-zinc-700" },
};
