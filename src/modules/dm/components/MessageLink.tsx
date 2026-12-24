import Link from "@/components/Link";

/**
 * "Message" beside a member's name in the Lounge, the forum and groups. Render
 * it only for people message_targets returned (see message-targets.ts): that is
 * what hides it for yourself, across a block, and for closed profiles.
 */
export function MessageLink({ to, name, className = "", iconOnly = false }: {
  to: string;
  /** "@paul_e", as shown beside the button. */
  name: string;
  className?: string;
  iconOnly?: boolean;
}) {
  return (
    <Link
      href={`/messages/new?to=${to}`}
      aria-label={`Message ${name}`}
      title={`Message ${name}`}
      className={`whitespace-nowrap ${className || "text-[11px] text-zinc-500 hover:text-emerald-400"}`}
    >
      <span aria-hidden>✉</span>
      {!iconOnly && <span aria-hidden> Message</span>}
    </Link>
  );
}
