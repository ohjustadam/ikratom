/**
 * State HQ "Votes coming up" (Before the Vote). Renders the section to HTML:
 * a date only from an APPROVED meeting or a quoted vote date, the story link,
 * and nothing at all when the state has no open watch.
 */
import { describe, it, expect, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/components/Link", () => ({
  default: ({ href, children, className }: { href: string; children: unknown; className?: string }) =>
    createElement("a", { href, className }, children as never),
}));

import { VotesComing, type VoteWatchRow } from "@/app/states/[code]/VotesComing";

const watch = (over: Partial<VoteWatchRow> = {}): VoteWatchRow => ({
  id: "w1", place: "Whatcom County", stage: "hearing", next_vote_date: null,
  first_alert_id: "a1", last_alert_id: "a2", meeting_id: null, last_seen_at: "2026-11-25T12:00:00Z",
  ...over,
});
const render = (votes: VoteWatchRow[], meetings: Array<{ id: string; meeting_at: string }> = []) =>
  renderToStaticMarkup(createElement(VotesComing, { votes, meetings, stateName: "Washington" }));

describe("VotesComing", () => {
  it("renders nothing without an open watch", () => {
    expect(render([])).toBe("");
  });

  it("shows the approved meeting's date and links to it and the latest story", () => {
    const html = render([watch({ meeting_id: "m1" })], [{ id: "m1", meeting_at: "2099-12-01T18:00:00Z" }]);
    expect(html).toContain("Whatcom County");
    expect(html).toContain("Public hearing");
    expect(html).toContain("Vote Dec 1");
    expect(html).toContain('href="/meetings/m1"');
    expect(html).toContain('href="/alerts/a2"');
  });

  it("never shows a date from a meeting that is not approved (not in the list)", () => {
    const html = render([watch({ meeting_id: "held" })]);
    expect(html).toContain("Date not set yet");
    expect(html).not.toContain("/meetings/held");
  });

  it("uses a date quoted in the story when there is no meeting", () => {
    expect(render([watch({ next_vote_date: "2099-12-09", stage: "final_vote" })])).toContain("Vote Dec 9");
  });

  it("never presents a passed date as upcoming (Ulster County, set for Nov 17)", () => {
    const html = render([watch({ next_vote_date: "2026-11-17" })]);
    expect(html).toContain("Was set for Nov 17");
    expect(html).not.toContain("Vote Nov 17");
  });
});
