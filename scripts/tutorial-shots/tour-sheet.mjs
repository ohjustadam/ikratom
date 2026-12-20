/**
 * Every step of the guided tour on two pictures, one for phones and one for
 * computers, so someone without an account can review it. Start serve.mjs
 * first. Saves to private/tour-review/ (never committed).
 *
 *   node scripts/tutorial-shots/tour-sheet.mjs [member|leader|shop|no-email]
 */
import fs from "node:fs";
import { openBrowser, openPage, SITE } from "./browser.mjs";

const role = process.argv[2] ?? "member";
const OUT = "private/tour-review";
fs.mkdirSync(OUT, { recursive: true });

const browser = await openBrowser();
try {
  for (const [size, where, cols, width] of [["phone", "on a phone", 4, 1600], ["desktop", "on a computer", 2, 2000]]) {
    const { page, ctx } = await openPage(browser, { size, role });
    await page.goto(`${SITE}/tutorials`, { waitUntil: "load", timeout: 180_000 });
    await page.waitForTimeout(3000);
    await page.getByRole("button", { name: /Take the tour/ }).or(page.getByRole("link", { name: /Take the tour/ })).first().click();
    await page.locator(".driver-popover-title").waitFor({ timeout: 120_000 });
    await page.addStyleTag({ content: "nextjs-portal{display:none}" });
    await page.waitForTimeout(1500);
    const steps = [];
    for (;;) {
      await page.waitForTimeout(900);
      steps.push((await page.screenshot({ type: "jpeg", quality: 82 })).toString("base64"));
      const [, at, of] = (await page.locator(".driver-popover-progress-text").innerText()).match(/(\d+) of (\d+)/);
      if (at === of) break;
      await page.locator(".driver-popover-next-btn").click({ timeout: 15_000 });
    }
    await ctx.close();

    const cell = (img, i) => `<div><b>${i + 1}</b><img src="data:image/jpeg;base64,${img}"></div>`;
    const sheet = await browser.newPage({ viewport: { width, height: 1000 } });
    await sheet.setContent(`<style>body{margin:0;padding:32px;background:#09090b;color:#fafafa;font:600 26px 'Segoe UI',sans-serif}h1{font-size:44px;margin:0 0 24px}main{display:grid;grid-template-columns:repeat(${cols},1fr);gap:28px}b{display:block;width:40px;height:40px;line-height:40px;margin-bottom:10px;border-radius:99px;background:#fbbf24;color:#09090b;text-align:center}img{width:100%;border:1px solid #3f3f46;border-radius:12px}</style><h1>The iKratom tour, ${where}</h1><main>${steps.map(cell).join("")}</main>`);
    await sheet.waitForTimeout(500);
    const file = `${OUT}/tour-${size}-${role}.jpg`;
    await sheet.screenshot({ path: file, quality: 84, fullPage: true });
    await sheet.close();
    console.log(`${steps.length} steps → ${file}`);
  }
} finally {
  await browser.close();
}
