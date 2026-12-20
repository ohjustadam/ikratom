import { describe, expect, it } from "vitest";
import { extractTalkingPoints } from "@/modules/campaigns/talking-points";

const LETTER = `Dear {{recipient_name}},

I'm writing about the recent kratom policy moves in Virginia. They worry me.

Age limits and lab tests protect people better than a ban. I have seen it work.

Short one.

Thank you for your time.

Sincerely,
Jordan`;

describe("points to say on a call", () => {
  it("says calling, not writing, and keeps one sentence a paragraph", () => {
    expect(extractTalkingPoints(LETTER, 5)).toEqual([
      "I'm calling about the recent kratom policy moves in Virginia.",
      "Age limits and lab tests protect people better than a ban.",
    ]);
  });

  it("handles the curly apostrophe and I am", () => {
    expect(extractTalkingPoints("I’m writing to ask for your no vote on this bill.", 5)).toEqual(["I’m calling to ask for your no vote on this bill."]);
    expect(extractTalkingPoints("I am writing to ask for your no vote on this bill.", 5)).toEqual(["I am calling to ask for your no vote on this bill."]);
  });

  it("stops at the limit and copes with nothing", () => {
    expect(extractTalkingPoints(LETTER, 1)).toHaveLength(1);
    expect(extractTalkingPoints("", 5)).toEqual([]);
  });
});
