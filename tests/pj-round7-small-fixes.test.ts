/** PJ round 7, the small fixes: one test per fault that reached members. */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { findUseAdmissions, rewordUseAdmissions } from "../src/lib/use-admission";
import { renderTemplate } from "../src/modules/campaigns/templates";

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []);

describe("use-admission: 'my lifeline' and friends", () => {
  it("flags and rewords the lines a banned-state letter went out with", () => {
    expect(rewordUseAdmissions("Kratom has been my lifeline.")).toBe("Kratom was my lifeline.");
    expect(rewordUseAdmissions("Kratom has given me my life back.")).toBe("Kratom gave me my life back.");
    for (const s of ["Kratom is my only relief.", "Without kratom I can't work.", "Thanks to plain leaf kratom, I can walk."])
      expect(findUseAdmissions(s), s).not.toEqual([]);
  });
  it("a reworded line is no longer flagged", () => {
    for (const s of ["Kratom has been my lifeline.", "Kratom has helped me sleep."])
      expect(findUseAdmissions(rewordUseAdmissions(s)), s).toEqual([]);
  });
  it("leaves other people's stories and plain past tense alone", () => {
    for (const s of ["That's when I turned to kratom.", "Kratom saved my life.", "Kratom has been a lifeline for many veterans.", "Without kratom rules, stores can sell anything."])
      expect(findUseAdmissions(s), s).toEqual([]);
  });
});

describe("renderTemplate", () => {
  const vars = { recipient_title: "Representative", recipient_last_name: "Roy" };
  it("puts a space between two fields typed with none", () => {
    expect(renderTemplate("Dear {{recipient_title}}{{recipient_last_name}},", vars)).toBe("Dear Representative Roy,");
  });
  it("leaves a properly spaced greeting, and an empty field, tidy", () => {
    expect(renderTemplate("Dear {{recipient_title}} {{recipient_last_name}},", vars)).toBe("Dear Representative Roy,");
    expect(renderTemplate("Dear {{recipient_title}}{{recipient_last_name}},", { ...vars, recipient_last_name: "" })).toBe("Dear Representative,");
  });
});

describe("Supabase calls that are never sent", () => {
  // A query builder is lazy: `void supabase.rpc(…)` sends nothing at all.
  const LAZY = /void\s+(?:createClient\(\)|\w+)\s*\.(?:rpc|from)\((?:(?!\.then\()[^;])*;/;
  it("the pattern catches the bug it exists for", () => {
    expect(LAZY.test('void createClient().rpc("mark_lounge_seen");')).toBe(true);
    expect(LAZY.test('void supabase.rpc("x").then(() => {});')).toBe(false);
  });
  it("nothing in src does it", () => {
    const files = sources("src");
    expect(files.length).toBeGreaterThan(500);
    expect(files.filter((f) => LAZY.test(readFileSync(f, "utf8")))).toEqual([]);
  });
});
