import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * The letter windows open inside whatever holds their button. On the officials
 * list that is a `truncate` line, so the window inherited "never wrap" and its
 * text ran off the right edge (seen live 2026-12-21). The window has to set
 * wrapping itself.
 */
describe("letter windows wrap their text wherever they are opened", () => {
  it.each(["ComposeModal", "GroupComposeModal"])("%s", (name) => {
    const src = readFileSync(`src/modules/compose/${name}.tsx`, "utf8");
    const backdrops = src.match(/className="fixed inset-0[^"]*"/g) ?? [];
    expect(backdrops).toHaveLength(1);
    expect(backdrops[0]).toContain("whitespace-normal");
  });
});
