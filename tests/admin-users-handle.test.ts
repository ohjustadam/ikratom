/**
 * /admin/users (owner, 2026-12-04): a member whose real name is on file
 * showed only that name, so the owner could not find them by @username.
 * Every row with a username now shows it, and the search still matches it.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const src = (p: string) => readFileSync(p, "utf8");

describe("the Users list shows every member's @username", () => {
  it("a row with a name on file still shows the @username", () => {
    const row = src("src/app/admin/users/UserRolesRow.tsx");
    expect(row).toMatch(/user\.full_name && user\.username && <div[^>]*>@\{user\.username\}<\/div>/);
  });

  it("the owner's search matches usernames, with or without the @", () => {
    const page = src("src/app/admin/users/page.tsx");
    expect(page).toMatch(/username\.ilike\.%\$\{term\}%/);
    expect(page).toMatch(/\.replace\(\/\^@\/, ""\)/);
  });
});
