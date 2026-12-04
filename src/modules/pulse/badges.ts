/** Pulse alert labels and severity dots, shared by /pulse and /start. */
export const KIND_BADGE: Record<string, { label: string; cls: string }> = {
  bill_event:        { label: "Legislation", cls: "bg-emerald-950/40 text-emerald-300 border-emerald-700/40" },
  bop_hearing:       { label: "BoP",         cls: "bg-purple-950/40 text-purple-300 border-purple-700/40" },
  ag_enforcement:    { label: "AG Action",   cls: "bg-amber-950/40 text-amber-300 border-amber-700/40" },
  fda_action:        { label: "FDA",         cls: "bg-amber-950/40 text-amber-300 border-amber-700/40" },
  dea_action:        { label: "DEA",         cls: "bg-red-950/40 text-red-300 border-red-700/40" },
  court_ruling:      { label: "Court",       cls: "bg-blue-950/40 text-blue-300 border-blue-700/40" },
  news_break:        { label: "News",        cls: "bg-zinc-900 text-zinc-300 border-zinc-700" },
  intel_tip:         { label: "Intel tip",   cls: "bg-pink-950/40 text-pink-300 border-pink-700/40" },
  scraper_stale:     { label: "Pipeline",    cls: "bg-zinc-900 text-zinc-500 border-zinc-800" },
  briefing_published: { label: "Briefing",   cls: "bg-emerald-950/40 text-emerald-300 border-emerald-700/40" },
};

export const SEV_DOT: Record<string, string> = {
  critical: "bg-red-500 animate-pulse",
  alert: "bg-amber-400",
  watch: "bg-emerald-400",
  routine: "bg-zinc-600",
};

