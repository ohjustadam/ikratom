import Link from "@/components/Link";
import { splitMentions } from "@/lib/mentions";
import { ForumLinkCard } from "./ForumLinkCard";

/**
 * Plain text with its tags shown: names highlighted (yours brighter), a group
 * tag as a link to the group, a forum link as a card. Built from React elements
 * only, never raw HTML. The group link is written from the tag itself, with no
 * lookup, so a private group's tag looks the same as one that doesn't exist.
 */
export function TagText({ body, me }: { body: string; me: string | null }) {
  return (
    <>
      {splitMentions(body).map((p, i) => {
        if (p.mention) {
          return (
            <span key={i} className={p.mention === me ? "rounded bg-emerald-500/20 px-0.5 font-semibold text-emerald-200" : "font-semibold text-emerald-300"}>
              {p.text}
            </span>
          );
        }
        if (p.group) {
          return <Link key={i} href={`/coalitions/${p.group}`} className="font-semibold text-emerald-300 underline decoration-dotted">{p.text}</Link>;
        }
        if (p.forum) return <ForumLinkCard key={i} to={p.forum} text={p.text} />;
        return <span key={i}>{p.text}</span>;
      })}
    </>
  );
}
