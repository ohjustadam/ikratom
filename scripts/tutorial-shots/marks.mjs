/**
 * Where the ring, the arrow and the number go for each thing a picture points
 * at. Plain geometry: the website draws it animated, shoot.mjs draws it onto
 * the copies people save.
 *
 * All numbers are in the picture's own pixels (the viewBox), so they scale
 * with it.
 */
const round = (n) => Math.round(n * 10) / 10;
const DIRS = { n: [0, -1], ne: [0.75, -0.66], e: [1, 0], se: [0.75, 0.66], s: [0, 1], sw: [-0.75, 0.66], w: [-1, 0], nw: [-0.75, -0.66] };

/** Badge size for a picture this wide: readable when shrunk to a phone. */
export const badgeRadius = (w) => round(Math.min(26, Math.max(15, w * 0.026)));

const hits = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/**
 * target: {x,y,w,h} inside a w×h picture. from: side the number sits on, or
 * [dx, dy] for an exact spot, or "in" to sit inside the ring at its right end
 * (inset moves it left), for an empty box with words on every side.
 */
export function placeMarks(targets, w, h) {
  const r = badgeRadius(w);
  const rings = targets.map((t) => {
    const pad = t.pad ?? 6;
    const x = Math.max(3, t.x - pad), y = Math.max(3, t.y - pad);
    const ring = { x: round(x), y: round(y), w: round(Math.min(w - 3, t.x + t.w + pad) - x), h: round(Math.min(h - 3, t.y + t.h + pad) - y) };
    ring.r = round(Math.min(14, ring.h / 2));
    return ring;
  });
  const taken = [];
  return rings.map((ring, i) => {
    if (targets[i].from === "in") {
      const badge = { x: round(ring.x + ring.w - r - (targets[i].inset ?? 9)), y: round(ring.h > 3 * r ? ring.y + ring.h - r - 5 : ring.y + ring.h / 2) };
      taken.push({ x: badge.x - r, y: badge.y - r, w: 2 * r, h: 2 * r });
      return { ring, badge, arrow: "", head: "" };
    }
    const order = [targets[i].from, "e", "w", "se", "ne", "sw", "nw", "s", "n"].filter(Boolean);
    let best = null;
    for (const dir of new Set(order)) {
      const [dx, dy] = DIRS[dir] ?? dir;
      for (const gap of [targets[i].gap ?? 2.6, 1.9, 3.6]) {
        const ex = ring.x + ring.w / 2 + (dx * ring.w) / 2, ey = ring.y + ring.h / 2 + (dy * ring.h) / 2;
        const b = { cx: ex + dx * r * gap, cy: ey + dy * r * gap };
        const box = { x: b.cx - r, y: b.cy - r, w: 2 * r, h: 2 * r };
        if (box.x < 2 || box.y < 2 || box.x + box.w > w - 2 || box.y + box.h > h - 2) continue;
        const bad = rings.filter((o) => hits(box, o)).length + taken.filter((o) => hits(box, o)).length * 3;
        const score = bad * 10 + order.indexOf(dir);
        if (!best || score < best.score) best = { score, b, box, end: { x: ex, y: ey }, dx, dy };
      }
    }
    if (!best) throw new Error(`no room for mark ${i + 1}: ${JSON.stringify(ring)} in ${w}x${h}`);
    taken.push(best.box);
    const { b, end, dx, dy } = best;
    // A gentle curve from the number to the ring, with a two-stroke head.
    const mx = (b.cx + end.x) / 2 + -dy * r * 0.7, my = (b.cy + end.y) / 2 + dx * r * 0.7;
    const sa = Math.atan2(my - b.cy, mx - b.cx), ea = Math.atan2(end.y - my, end.x - mx);
    const sx = b.cx + Math.cos(sa) * r, sy = b.cy + Math.sin(sa) * r;
    const tx = end.x - Math.cos(ea) * 3, ty = end.y - Math.sin(ea) * 3;
    const wing = (off) => `${round(tx - Math.cos(ea + off) * r * 0.55)} ${round(ty - Math.sin(ea + off) * r * 0.55)}`;
    return {
      ring,
      badge: { x: round(b.cx), y: round(b.cy) },
      arrow: `M${round(sx)} ${round(sy)} Q${round(mx)} ${round(my)} ${round(tx)} ${round(ty)}`,
      head: `M${wing(0.55)} L${round(tx)} ${round(ty)} L${wing(-0.55)}`,
    };
  });
}

/** The same marks as still SVG, for the copies people save. */
export function marksSvg(marks, w, h) {
  const r = badgeRadius(w), s = round(Math.max(2.5, r * 0.15));
  const line = (inner) => `<g fill="none" stroke-linecap="round" stroke-linejoin="round"><g stroke="#000" stroke-opacity=".65" stroke-width="${s + 3}">${inner}</g><g stroke="#fbbf24" stroke-width="${s}">${inner}</g></g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">${marks.map((m, i) =>
    line(`<rect x="${m.ring.x}" y="${m.ring.y}" width="${m.ring.w}" height="${m.ring.h}" rx="${m.ring.r}"/>${m.arrow ? `<path d="${m.arrow}"/><path d="${m.head}"/>` : ""}`) +
    `<circle cx="${m.badge.x}" cy="${m.badge.y}" r="${r}" fill="#fbbf24" stroke="#000" stroke-opacity=".65" stroke-width="2"/><text x="${m.badge.x}" y="${m.badge.y}" dy=".36em" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-weight="700" font-size="${round(r * 1.15)}" fill="#09090b">${i + 1}</text>`).join("")}</svg>`;
}
