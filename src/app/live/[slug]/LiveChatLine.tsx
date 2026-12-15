"use client";

import { RoleTag } from "@/components/RoleTag";
import { ReportButton } from "@/modules/reports/components/ReportButton";
import { chatOffset } from "@/lib/live-events";
import type { PublicRole } from "@/lib/public-handle";
import type { LiveChatMessage } from "@/modules/live/chat-actions";

/**
 * One line of the watch-party chat. Flowing text, so the message wraps under
 * the name on a phone. Lines posted during the hearing carry how far in they
 * came ("1:02:33"), like a YouTube replay; the rest carry the clock time.
 */
export function LiveChatLine({ m, startsAt, name, tag, mine, canDelete, canReport, onDelete }: {
  m: LiveChatMessage;
  startsAt: string;
  name: string;
  tag?: PublicRole;
  mine: boolean;
  canDelete: boolean;
  canReport: boolean;
  onDelete: (id: string) => void;
}) {
  const offset = chatOffset(m.created_at, startsAt);
  const clock = new Date(m.created_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return (
    <div id={`m-${m.id}`} className="group wrap-anywhere">
      <span className={`font-semibold ${mine ? "text-amber-300" : "text-emerald-300"}`}>
        {name}
        <RoleTag role={tag} />
      </span>{" "}
      <span className="whitespace-pre-wrap text-zinc-200">{m.body}</span>
      <span className="ml-2 whitespace-nowrap text-[10px] text-zinc-600" title={offset ? `${clock}, ${offset} into the hearing` : clock}>
        {offset ?? clock}
      </span>
      {canDelete && (
        <button type="button" onClick={() => onDelete(m.id)} aria-label="Delete message"
          className="ml-2 text-[11px] text-zinc-600 hover:text-red-400">✕</button>
      )}
      {canReport && (
        <ReportButton targetType="live_chat_message" targetId={m.id} label="⚑"
          className="ml-2 text-[11px] text-zinc-600 hover:text-red-400" />
      )}
    </div>
  );
}
