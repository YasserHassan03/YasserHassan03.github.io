import { canvas, calm, clamp } from "./draw.js";

// A two-wheeled rover is an upside-down pendulum: left alone it falls over. This one stays up the way
// the real one did, by driving its wheels under itself whenever it starts to tip. To go somewhere it
// leans that way on purpose, then catches itself.

const SCALE = 118;      // pixels in a metre
const LENGTH = .46;     // metres from the axle to the middle of the weight
const GRAVITY = 9.81;
const WHEEL = 13;       // pixels, before it is drawn a little larger
const SIZE = 1.22;

export function rover(el) {
  let x = null, v = 0, lean = 0, spin = 0;       // where it is (m), how fast, its tilt (rad) and how fast that is changing
  let goal = null, pointer = null, down = 0, since = 0;
  const jitter = () => (Math.random() - .5) * .012; // its tilt sensor is not perfect

  function move(dt, width) {
    if (down) { // on its side, having a think
      down += dt; v *= Math.exp(-dt * 6); x += v * dt;
      if (down > 1.5) { lean *= Math.exp(-dt * 7); if (Math.abs(lean) < .02) { down = 0; spin = 0; } }
      return;
    }
    const home = width * .72 / SCALE, to = goal ?? home;
    // Lean towards where it wants to be, less as it gets there.
    const push = clamp(3.2 * (to - x) - 2.6 * v, -5.5, 5.5), want = Math.atan(push / GRAVITY);
    const tilt = lean + jitter();
    // Drive the wheels so the tilt settles on the lean it wants.
    const drive = clamp((GRAVITY * Math.sin(tilt) + LENGTH * (46 * (tilt - want) + 11 * spin)) / Math.cos(tilt), -16, 16);
    spin += (GRAVITY * Math.sin(lean) - drive * Math.cos(lean)) / LENGTH * dt;
    lean += spin * dt;
    v = clamp(v + drive * dt, -9, 9);
    x += v * dt;
    const edge = 30 / SCALE;
    if (x < edge || x > width / SCALE - edge) { x = clamp(x, edge, width / SCALE - edge); v = 0; }
    if (Math.abs(lean) > 1.25) { down = .001; lean = Math.sign(lean) * 1.47; spin = 0; }
  }

  function draw(ctx, w, h, dt, c) {
    if (x === null) x = w * .72 / SCALE;
    if (!calm) for (let i = 0; i < 4; i++) move(dt / 4, w);
    since += dt;

    const floor = h - 1.5, px = x * SCALE;
    ctx.clearRect(0, 0, w, h);
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.strokeStyle = c.ink; ctx.fillStyle = c.paper;

    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, floor + 1); ctx.lineTo(w, floor + 1); ctx.stroke();
    ctx.save();
    ctx.translate(px, floor); ctx.scale(SIZE, SIZE); ctx.translate(-px, 0);
    const cy = -WHEEL;

    // The body: three decks on two posts, with the battery on top.
    ctx.save();
    ctx.translate(px, cy); ctx.rotate(lean);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (const side of [-7, 7]) { ctx.moveTo(side, -4); ctx.lineTo(side, -70); }
    for (const deck of [-22, -46, -70]) { ctx.moveTo(-14, deck); ctx.lineTo(14, deck); }
    ctx.stroke();
    ctx.beginPath(); ctx.rect(-9, -82, 18, 12); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.rect(-5, -41, 10, 8); ctx.fill(); ctx.stroke();
    ctx.restore();

    // The wheel, with a mark on it so you can see it turn.
    const turn = px / (WHEEL * SIZE);
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(px, cy, WHEEL, 0, 7); ctx.fill(); ctx.stroke();
    ctx.beginPath();
    for (let k = 0; k < 3; k++) { const a = turn + k * 2.094; ctx.moveTo(px + Math.cos(a) * 3.5, cy + Math.sin(a) * 3.5); ctx.lineTo(px + Math.cos(a) * (WHEEL - 3), cy + Math.sin(a) * (WHEEL - 3)); }
    ctx.stroke();
    ctx.beginPath(); ctx.arc(px, cy, 2.2, 0, 7); ctx.fillStyle = c.ink; ctx.fill();
    ctx.restore();
  }

  const view = canvas(el, draw);

  // It comes to wherever you point, and a swipe across it is a shove.
  const at = (e) => { const box = el.getBoundingClientRect(); return { x: e.clientX - box.left, y: e.clientY - box.top, inside: e.clientY > box.top - 260 && e.clientY < box.bottom + 120 }; };
  addEventListener("pointermove", (e) => {
    const p = at(e), before = pointer;
    pointer = { ...p, t: e.timeStamp };
    goal = p.inside ? clamp(p.x, 30, view.width - 30) / SCALE : null;
    if (!before || down || since < .25) return;
    const px = x * SCALE, floor = view.height - 1.5, top = floor - 96 * SIZE;
    const crossed = (before.x - px) * (p.x - px) <= 0 && before.x !== p.x && p.y > top && p.y < floor;
    if (crossed) {
      const speed = (p.x - before.x) / Math.max(1, e.timeStamp - before.t) * 1000; // pixels a second
      const high = clamp((floor - WHEEL - p.y) / (70 * SIZE), .25, 1.2);
      spin += clamp(speed / 520, -4.2, 4.2) * high;
      since = 0;
    }
  });
  el.addEventListener("pointerdown", (e) => {
    const p = at(e), px = x * SCALE;
    if (Math.abs(p.x - px) < 26 && !down) { spin += (p.x < px ? 1 : -1) * 2.6 + (Math.random() - .5); since = 0; }
    else goal = clamp(p.x, 30, view.width - 30) / SCALE;
  });
  document.addEventListener("pointerleave", () => { goal = null; pointer = null; });
}
