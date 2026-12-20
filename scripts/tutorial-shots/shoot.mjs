/**
 * Takes the tutorial pictures listed in shots.mjs.
 *
 *   node scripts/tutorial-shots/serve.mjs              (leave it running)
 *   node scripts/tutorial-shots/shoot.mjs              (all of them)
 *   node scripts/tutorial-shots/shoot.mjs send- calls  (ids starting with these)
 *
 * Writes public/tutorials/<id>.webp (clean, the site animates the marks over
 * it), public/tutorials/save/<id>.jpg (marks and captions drawn on, to share)
 * and src/modules/tutorials/shots.json (sizes, alt text and marks).
 */
import fs from "node:fs";
import sharp from "sharp";
import { openBrowser, openPage, SITE } from "./browser.mjs";
import { marksSvg, placeMarks } from "./marks.mjs";
import { SHOTS } from "./shots.mjs";

const OUT = "public/tutorials", JSON_FILE = "src/modules/tutorials/shots.json";
const only = process.argv.slice(2);
const wanted = only.length ? SHOTS.filter((s) => only.some((o) => s.id.startsWith(o))) : SHOTS;
fs.mkdirSync(`${OUT}/save`, { recursive: true });
const done = only.length && fs.existsSync(JSON_FILE) ? JSON.parse(fs.readFileSync(JSON_FILE, "utf8")) : {};

/** Out of every picture: banners, the ticker, floating buttons, dev tools. */
async function tidy(page, keep = []) {
  await page.evaluate((keep) => {
    const hide = (e) => e.style.setProperty("display", "none", "important");
    const header = document.querySelector("body header");
    for (let e = header?.previousElementSibling; e; e = e.previousElementSibling) if (!["SCRIPT", "STYLE"].includes(e.tagName)) hide(e);
    document.querySelectorAll('nextjs-portal, [aria-label="Latest kratom policy intel"]').forEach(hide);
    if (!keep.includes("header")) hide(header);
    else header.style.setProperty("position", "static", "important");
    for (const e of document.querySelectorAll("body *")) {
      if (getComputedStyle(e).position === "fixed" && !e.closest(".driver-popover") && !(keep.includes("tabs") && e.matches('[data-tour="tabs"]')) && !(keep.includes("help") && e.closest("[data-help-panel]")) && !(keep.includes("menu") && e.closest('[aria-label="Site menu"]')) && !(keep.includes("chat") && e.closest("[aria-label=\"Lounge live chat\"]"))) hide(e);
    }
  }, keep);
}

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
/** The copy people save: picture, marks, and what each number means. */
async function saveCopy(browser, shot, png, w, h, marks) {
  const phone = shot.size === "phone";
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const legend = shot.marks.map((m, i) => `<li><b>${i + 1}</b><span>${esc(m.label)}</span></li>`).join("");
  await page.setContent(`<style>
    *{box-sizing:border-box;margin:0} body{background:#09090b;color:#f4f4f5;font-family:"Segoe UI",Arial,sans-serif;width:1200px}
    #card{padding:34px 40px 38px} header{display:flex;justify-content:space-between;align-items:baseline;gap:24px;margin-bottom:22px}
    h1{font-size:34px;line-height:1.2} .brand{font-size:24px;font-weight:700;white-space:nowrap} .brand i{color:#34d399;font-style:normal}
    .row{display:flex;gap:40px;align-items:flex-start;flex-direction:${phone ? "row" : "column"}}
    .pic{position:relative;border:1px solid #3f3f46;border-radius:14px;overflow:hidden;width:${phone ? 520 : 1120}px;flex:none} .pic img{display:block;width:100%} .pic svg{position:absolute;inset:0;width:100%;height:100%}
    ol{list-style:none;padding:0;display:grid;gap:14px 34px;grid-template-columns:${phone || shot.marks.length < 2 ? "1fr" : "1fr 1fr"};width:100%}
    li{display:flex;gap:14px;font-size:25px;line-height:1.35} li b{flex:none;width:38px;height:38px;border-radius:50%;background:#fbbf24;color:#09090b;text-align:center;line-height:38px;font-size:22px}
  </style><div id="card"><header><h1>${esc(shot.title)}</h1><div class="brand"><i>i</i>Kratom</div></header>
  <div class="row"><div class="pic"><img src="data:image/png;base64,${png.toString("base64")}">${marksSvg(marks, w, h)}</div><ol>${legend}</ol></div></div>`, { waitUntil: "load" });
  const buf = await page.locator("#card").screenshot({ type: "png" });
  await sharp(buf).jpeg({ quality: 84, mozjpeg: true }).toFile(`${OUT}/save/${shot.id}.jpg`);
  await ctx.close();
}

const browser = await openBrowser();
let failed = 0;
for (const shot of wanted) {
  const { page, ctx } = await openPage(browser, { size: shot.size, role: shot.role, prefs: shot.prefs });
  try {
    // A drawn screen (drawn.mjs) instead of one of our pages.
    if (shot.html) await page.setContent(shot.html, { waitUntil: "load" });
    else {
      await page.goto(SITE + shot.path, { waitUntil: "load", timeout: 150_000 });
      await page.waitForTimeout(2500);
    }
    if (shot.prep) { await shot.prep(page); await page.waitForTimeout(700); }
    if (!shot.html) await tidy(page, shot.keep);
    if (shot.after) { await shot.after(page); await page.waitForTimeout(300); }
    // Lazy pictures (officials' portraits) load only when scrolled to.
    await page.evaluate(async () => { for (let y = 0; y < Math.min(document.body.scrollHeight, 6000); y += 600) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); } scrollTo(0, 0); });
    await page.waitForTimeout(500);
    const box = async (loc, what) => {
      const b = await loc.first().boundingBox({ timeout: 8000 });
      if (!b) throw new Error(`${what} is not on the page`);
      return b;
    };
    const edges = await Promise.all(shot.frame(page).map((l, i) => box(l, `frame ${i + 1}`)));
    const [pt, pr, pb, pl] = shot.pad ?? [24, 24, 24, 24];
    const view = page.viewportSize();
    const x = Math.max(0, Math.min(...edges.map((b) => b.x)) - pl), y = Math.max(0, Math.min(...edges.map((b) => b.y)) - pt);
    const right = Math.min(view.width, Math.max(...edges.map((b) => b.x + b.width)) + pr);
    const bottom = Math.max(...edges.map((b) => b.y + b.height)) + pb;
    const clip = { x, y, width: Math.round(right - x), height: Math.round(Math.min(bottom - y, shot.maxHeight ?? 1400)) };
    const targets = [];
    for (const m of shot.marks) {
      // Several elements: one ring around them all.
      const all = await Promise.all([m.at(page)].flat().map((l) => box(l, `"${m.label}"`)));
      const bx = Math.min(...all.map((a) => a.x)), by = Math.min(...all.map((a) => a.y));
      const b = { x: bx, y: by, width: Math.max(...all.map((a) => a.x + a.width)) - bx, height: Math.max(...all.map((a) => a.y + a.height)) - by };
      targets.push({ x: b.x - x, y: b.y - y, w: b.width, h: b.height, from: m.from, pad: m.pad, gap: m.gap, inset: m.inset });
    }
    const marks = placeMarks(targets, clip.width, clip.height);
    const png = await page.screenshot({ clip, fullPage: true, type: "png" });
    await sharp(png).webp({ quality: 82 }).toFile(`${OUT}/${shot.id}.webp`);
    await saveCopy(browser, shot, png, clip.width, clip.height, marks);
    done[shot.id] = { title: shot.title, w: clip.width, h: clip.height, alt: shot.alt, marks: marks.map((m, i) => ({ label: shot.marks[i].label, ...m })) };
    console.log(`ok   ${shot.id} ${clip.width}x${clip.height}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${shot.id}: ${String(e.message).split("\n")[0]}`);
  }
  await ctx.close();
}
await browser.close();
const ordered = Object.fromEntries(SHOTS.filter((s) => done[s.id]).map((s) => [s.id, done[s.id]]));
fs.writeFileSync(JSON_FILE, JSON.stringify(ordered, null, 1) + "\n");
console.log(`${wanted.length - failed} of ${wanted.length} pictures taken`);
process.exit(failed ? 1 : 0);
