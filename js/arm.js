import { canvas, calm, clamp } from "./draw.js";

// A two-jointed arm with a pen. Given where the pen should be, the two angles follow from the
// triangle the arm makes with it. Whatever you draw is queued up, and the arm traces it in ink.

const SPEED = 2.1;   // arm lengths a second, with the pen down
const TRAVEL = 4.2;  // and with it lifted

export function arm(root) {
  const el = root.querySelector("canvas");
  // Everything is measured in arm lengths from the shoulder, so the drawing survives a resize.
  let strokes = [];            // what has been asked for: { points, done (how many points are inked) }
  let pen = { x: -.55, y: 1.0 }, drawing = null, inking = false, demo = !calm, rest = 0, fade = 1, hint = true;
  let base = { x: 0, y: 0 }, unit = 1;

  const reachable = (p) => {
    const y = Math.max(p.y, .12), d = Math.hypot(p.x, y), k = clamp(d, .32, 1.94) / (d || 1);
    return { x: p.x * k, y: y * k };
  };

  // Things it draws by itself until you take over: a square, a triangle and a circle.
  function shapes() {
    const square = [[-1.32, .72], [-.72, .72], [-.72, 1.32], [-1.32, 1.32], [-1.32, .72]];
    const triangle = [[-.34, .74], [.34, .74], [0, 1.36], [-.34, .74]];
    const circle = [...Array(49)].map((_, i) => [1.02 + Math.cos(i / 48 * 2 * Math.PI - Math.PI / 2) * .32, 1.02 + Math.sin(i / 48 * 2 * Math.PI - Math.PI / 2) * .32]);
    return [square, triangle, circle].map((s) => ({ points: s.map(([x, y]) => ({ x, y })), done: 1, own: true }));
  }

  function step(dt) {
    const next = strokes.find((s) => s.done < s.points.length);
    if (!next) {
      inking = false;
      if (demo) {
        rest += dt;
        if (rest > 2.6) fade = Math.max(0, fade - dt * 1.6);
        if (!strokes.length || fade === 0) { strokes = shapes(); fade = 1; rest = 0; }
      }
      return;
    }
    rest = 0;
    let room = (next.done === 1 && !next.started ? TRAVEL : SPEED) * dt;
    while (room > 0 && next.done < next.points.length) {
      // Reach the start of a line with the pen up, then put it down.
      const to = next.started ? next.points[next.done] : next.points[0];
      const dx = to.x - pen.x, dy = to.y - pen.y, d = Math.hypot(dx, dy);
      if (d <= room) {
        pen = { ...to }; room -= d;
        if (next.started) next.done++; else { next.started = true; room = 0; }
      } else { pen = { x: pen.x + dx / d * room, y: pen.y + dy / d * room }; room = 0; }
    }
    inking = !!next.started;
    next.tip = next.started && next.done < next.points.length ? { ...pen } : null;
  }

  function draw(ctx, w, h, dt, c) {
    unit = Math.min(h * .5, w * .245); base = { x: w / 2, y: h - Math.max(22, h * .07) };
    const X = (p) => base.x + p.x * unit, Y = (p) => base.y - p.y * unit;
    if (!calm) step(dt); else if (!strokes.length) { strokes = shapes(); for (const s of strokes) s.done = s.points.length; }

    ctx.clearRect(0, 0, w, h);
    ctx.lineCap = ctx.lineJoin = "round";

    // Your line in pencil, then the arm's in ink.
    for (const s of strokes) {
      if (!s.own && s.done < s.points.length) {
        ctx.strokeStyle = c.edge; ctx.lineWidth = 1; ctx.setLineDash([2, 5]);
        ctx.beginPath(); s.points.forEach((p, i) => (i ? ctx.lineTo(X(p), Y(p)) : ctx.moveTo(X(p), Y(p)))); ctx.stroke();
        ctx.setLineDash([]);
      }
      if (!s.started) continue;
      ctx.globalAlpha = s.own ? fade : 1;
      ctx.strokeStyle = c.ink; ctx.lineWidth = 1.7;
      ctx.beginPath();
      for (let i = 0; i < s.done; i++) i ? ctx.lineTo(X(s.points[i]), Y(s.points[i])) : ctx.moveTo(X(s.points[i]), Y(s.points[i]));
      if (s.tip) ctx.lineTo(X(s.tip), Y(s.tip));
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    if (hint) {
      ctx.fillStyle = c.soft; ctx.font = '13px "Plex Mono", ui-monospace, monospace'; ctx.textBaseline = "top";
      ctx.fillText("Draw in here", 16, 14);
    }

    // The arm. The elbow angle comes from the law of cosines, the shoulder from what is left over.
    const d = Math.hypot(pen.x, pen.y), bend = Math.acos(clamp((d * d - 2) / 2, -1, 1));
    const shoulder = Math.atan2(pen.y, pen.x) + Math.atan2(Math.sin(bend), 1 + Math.cos(bend));
    const elbow = { x: Math.cos(shoulder), y: Math.sin(shoulder) };
    const limb = (a, b, width) => {
      const ax = X(a), ay = Y(a), bx = X(b), by = Y(b), t = Math.atan2(by - ay, bx - ax);
      ctx.beginPath();
      ctx.arc(ax, ay, width, t + Math.PI / 2, t - Math.PI / 2); ctx.arc(bx, by, width, t - Math.PI / 2, t + Math.PI / 2);
      ctx.closePath(); ctx.fill(); ctx.stroke();
    };
    ctx.strokeStyle = c.ink; ctx.fillStyle = c.paper; ctx.lineWidth = 1.4;
    const origin = { x: 0, y: 0 }, thick = clamp(unit * .05, 6, 11);
    ctx.beginPath(); ctx.moveTo(base.x - thick * 3.2, base.y + thick * 1.9); ctx.lineTo(base.x + thick * 3.2, base.y + thick * 1.9); ctx.stroke();
    ctx.beginPath(); ctx.rect(base.x - thick * 1.7, base.y, thick * 3.4, thick * 1.9); ctx.fill(); ctx.stroke();
    limb(origin, elbow, thick);
    limb(elbow, pen, thick * .78);
    for (const [p, r] of [[origin, thick * .45], [elbow, thick * .38]]) { ctx.beginPath(); ctx.arc(X(p), Y(p), r, 0, 7); ctx.fill(); ctx.stroke(); }
    // The pen: filled while it is touching the paper.
    ctx.beginPath(); ctx.arc(X(pen), Y(pen), 3, 0, 7); ctx.fillStyle = inking ? c.ink : c.paper; ctx.fill(); ctx.stroke();
  }

  canvas(el, draw);

  const point = (e) => {
    const box = el.getBoundingClientRect();
    return reachable({ x: (e.clientX - box.left - base.x) / unit, y: (base.y - (e.clientY - box.top)) / unit });
  };
  el.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    el.setPointerCapture(e.pointerId);
    if (demo) { demo = false; strokes = []; fade = 1; }
    hint = false;
    drawing = { points: [point(e)], done: 1 };
    strokes.push(drawing);
  });
  el.addEventListener("pointermove", (e) => {
    if (!drawing) return;
    const p = point(e), last = drawing.points[drawing.points.length - 1];
    if (Math.hypot(p.x - last.x, p.y - last.y) > .012) drawing.points.push(p);
  });
  const lift = () => { if (drawing && drawing.points.length === 1) drawing.points.push({ ...drawing.points[0] }); drawing = null; };
  el.addEventListener("pointerup", lift);
  el.addEventListener("pointercancel", lift);
  root.querySelector("#clear").addEventListener("click", () => { strokes = []; drawing = null; });
}
