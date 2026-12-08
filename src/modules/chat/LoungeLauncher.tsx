"use client";

/**
 * The closed state of the floating Lounge: one button with a new-message
 * badge. The "Groups" button and its "Groups and friends" pop-up that sat
 * beside it (owner ask 2026-10-28) are gone: Groups is a tab in the phone's
 * bottom bar now (PJ round 5 idea 2, owner call 2026-12-06), and the desktop
 * header lists it under Community.
 */
export function LoungeLauncher({
  anchor,
  unread,
  onOpenLounge,
}: {
  anchor: string;
  unread: number;
  onOpenLounge: () => void;
}) {
  return (
    <div className={`${anchor} z-40 flex items-end gap-2`}>
      <button
        onClick={onOpenLounge}
        aria-label={unread > 0 ? `Open the Lounge live chat, ${unread} new messages` : "Open the Lounge live chat"}
        className="relative flex items-center gap-1.5 rounded-full border border-emerald-700/40 bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-emerald-950/40 transition hover:bg-emerald-500"
      >
        <span aria-hidden>💬</span>
        <span className="hidden sm:inline">Lounge</span>
        {unread > 0 && (
          <span className="absolute -right-1.5 -top-1.5 min-w-[1.25rem] rounded-full border-2 border-zinc-950 bg-red-500 px-1 text-center text-[11px] font-bold leading-[1.1rem] text-white">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>
    </div>
  );
}
