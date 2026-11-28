import type { MediaAnswer } from "@/modules/link-box/media";
import { Note, Go } from "./notes";

/** What the link box says about a video or a podcast show (video library v2). */
export function MediaResult({ r }: { r: MediaAnswer }) {
  const thing = r.media === "video" ? "video" : "podcast";
  const name = r.title ? <p className="mt-1 text-base text-zinc-300">&ldquo;{r.title}&rdquo;</p> : null;
  switch (r.state) {
    case "have":
      return (
        <Note tone="ok" title={r.media === "video" ? "We already have this video, here it is:" : "We already follow this podcast."}>
          {r.href && <Go href={r.href}>{r.media === "video" ? (r.title ?? "Watch it on iKratom") : `New episodes of ${r.title ?? "it"} are on /videos`}</Go>}
        </Note>
      );
    case "pending":
      return <Note tone="ok" title={`Someone already shared this ${thing}.`}>{name}A moderator is checking it. Thank you for keeping watch!</Note>;
    case "seen":
      return <Note tone="ok" title={`We've already looked at this ${thing}.`}>{name}Thank you for keeping watch!</Note>;
    case "new":
      return (
        <Note tone="ok" title={`This ${thing} looks new to us.`}>
          {name}Press <strong>Share it</strong> to {r.media === "video" ? "suggest it for the video library" : "suggest the show"}.
        </Note>
      );
    case "live":
      return <Note tone="ok" title="Thanks! It's in the video library now.">{name}{r.href && <Go href={r.href}>Watch it on iKratom</Go>}</Note>;
    case "added":
      return (
        <Note tone="ok" title={r.media === "video" ? "Thanks! We'll look at it for the video library." : "Thanks! We'll look at this show."}>
          {name}A moderator checks every suggestion first.{r.media === "video" && " We'll tell you when they decide."}
        </Note>
      );
    case "not_kratom":
      return <Note tone="warn" title={`We couldn't find anything about kratom in this ${thing}.`}>{name}</Note>;
    default:
      return <Note tone="warn" title="We couldn't open that video. It may be private or removed." />;
  }
}
