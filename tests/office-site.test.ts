import { describe, expect, it } from "vitest";
import { officeCheck, givenNameSet, namesAfterTitle } from "../scripts/lib/office-site.mjs";

const given = givenNameSet(["Andy Thompson", "Dave Brown", "Gentner Drummond", "Mike DeWine", "Jon Husted", "Shirley Weber"]);

// Shaped like ohioattorneygeneral.gov in November 2026: the new holder once,
// in an alt text, plus a link, and "Ohio Attorney General" everywhere.
const OHIO = `<title>Ohio Attorney General Home Page</title>
<img alt="Attorney General Andy Wilson" src="/Images/Backgrounds/AG.jpg">
<a href="/Media/Wilson-Bio">About</a> <p>The Ohio Attorney General Office is committed to service.</p>
<p>Attorney General Opinions</p><img src="/img/wilson-sig.png">`;

describe("office-site check", () => {
  it("names the new holder when the roster's is gone from the page", () => {
    expect(officeCheck({ rosterName: "Dave Yost", html: OHIO, role: "attorney_general", givenNames: given }))
      .toEqual({ verdict: "names-other", name: "Andy Wilson" });
  });

  it("agrees when the roster's holder is anywhere on the page", () => {
    expect(officeCheck({ rosterName: "Andy Wilson", html: OHIO, role: "attorney_general", givenNames: given }).verdict).toBe("agrees");
    const withLink = OHIO + `<a href="/archive/yost-farewell">Farewell</a>`;
    expect(officeCheck({ rosterName: "Dave Yost", html: withLink, role: "attorney_general", givenNames: given }).verdict).toBe("agrees");
  });

  it("does nothing without a real given name after the title", () => {
    const noise = `<p>Ohio Attorney General Administration Public Safety</p><p>Attorney General Office</p>`;
    expect(namesAfterTitle(noise, "attorney_general", given)).toEqual([]);
    expect(officeCheck({ rosterName: "Dave Yost", html: noise, role: "attorney_general", givenNames: given }).verdict).toBe("unknown");
  });

  it("does nothing without a given-name set, or with two rival names", () => {
    expect(officeCheck({ rosterName: "Dave Yost", html: OHIO, role: "attorney_general" }).verdict).toBe("unknown");
    const two = `<p>Attorney General Andy Wilson</p><p>Attorney General Dave Brown</p><p>Wilson Brown Wilson Brown</p>`;
    expect(officeCheck({ rosterName: "Dave Yost", html: two, role: "attorney_general", givenNames: given }).verdict).toBe("unknown");
  });

  it("keeps the governor apart from the lieutenant governor", () => {
    const page = `<p>Lieutenant Governor Jon Husted</p><p>Lt. Governor Jon Husted</p>`;
    expect(namesAfterTitle(page, "governor", given)).toEqual([]);
    expect(namesAfterTitle(page, "lt_governor", given)[0]).toEqual({ name: "Jon Husted", n: 2 });
  });

  it("a former holder named on the page is not the holder", () => {
    const page = `<p>Former Attorney General Andy Wilson spoke.</p><p>Wilson Wilson</p>`;
    expect(namesAfterTitle(page, "attorney_general", given)).toEqual([]);
  });
});
