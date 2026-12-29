// Three phones standing in a row, showing real screens from one of the apps. Pick one and it comes to the front.

import { calm, clamp } from "./draw.js";

export function phones(root) {
  const fan = root.querySelector(".fan"), all = [...root.querySelectorAll(".phone")], says = root.querySelector(".says");
  const place = (phone) => +phone.dataset.at;

  function label() {
    for (const phone of all) {
      const front = place(phone) === 0;
      phone.setAttribute("aria-label", front ? `${phone.dataset.says}, at the front` : `Bring ${phone.dataset.says.toLowerCase()} to the front`);
      phone.tabIndex = front ? -1 : 0;
      if (front) says.textContent = `${phone.dataset.says}.`;
    }
  }
  // Everything moves round by the same number of places, so the one that was picked ends up in the middle.
  function bring(picked) {
    const by = -place(picked);
    if (!by) return;
    for (const phone of all) phone.dataset.at = ((place(phone) + by + 4) % 3) - 1;
    label();
  }
  for (const phone of all) {
    phone.addEventListener("click", () => bring(phone));
    phone.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); bring(phone); } });
  }
  label();

  // They start as one phone and fan out as they come into view.
  if (calm) { root.classList.add("out"); return; }
  let seen = false, frame = 0, pointer = null;
  new IntersectionObserver(([e]) => {
    seen = e.isIntersecting;
    if (e.intersectionRatio > .45) root.classList.add("out");
    if (seen) turn();
  }, { threshold: [0, .45] }).observe(root.querySelector(".stage"));

  // The row turns a little towards the pointer, and a little as it goes up the screen.
  function turn() {
    frame = 0;
    const box = fan.getBoundingClientRect();
    const across = pointer === null ? 0 : clamp((pointer - (box.left + box.width / 2)) / innerWidth, -.5, .5);
    const up = clamp((box.top + box.height / 2) / innerHeight - .5, -.6, .6);
    fan.style.setProperty("--turn", `${(across * 14 + up * 9).toFixed(2)}deg`);
  }
  const ask = () => { if (seen && !frame) frame = requestAnimationFrame(turn); };
  addEventListener("scroll", ask, { passive: true });
  addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") { pointer = e.clientX; ask(); } }, { passive: true });
}
