// What the drawings share: a sharp canvas that only works while it is on screen, and the page's colours.

export const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

let ink = null;
const forget = () => { ink = null; };
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", forget);
new MutationObserver(forget).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
export function colours() {
  if (!ink) {
    const s = getComputedStyle(document.documentElement), get = (name) => s.getPropertyValue(name).trim();
    ink = { paper: get("--paper"), ink: get("--ink"), soft: get("--soft"), line: get("--line"), edge: get("--edge"), tint: get("--tint"), live: get("--live") };
  }
  return ink;
}

// Calls draw(ctx, width, height, seconds since the last frame, colours) on every frame the canvas can be seen.
export function canvas(el, draw) {
  const ctx = el.getContext("2d");
  let w = 0, h = 0, seen = false, frame = 0, last = 0;
  const size = () => {
    const box = el.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    w = box.width; h = box.height;
    el.width = Math.round(w * dpr); el.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!seen || calm) draw(ctx, w, h, 0, colours());
  };
  const tick = (ms) => {
    frame = 0;
    const dt = Math.min((ms - last) / 1000 || 0, 1 / 20); last = ms;
    if (w) draw(ctx, w, h, dt, colours());
    if (seen && !calm) frame = requestAnimationFrame(tick);
  };
  new ResizeObserver(size).observe(el);
  new IntersectionObserver(([e]) => {
    seen = e.isIntersecting;
    if (seen && !frame) { last = performance.now(); frame = requestAnimationFrame(tick); }
  }, { rootMargin: "120px" }).observe(el);
  return { get width() { return w; }, get height() { return h; } };
}

export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
