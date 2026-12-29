import { rover } from "./rover.js";
import { phones } from "./phones.js";
import { machine } from "./machine.js";
import { arm } from "./arm.js";
import { synth } from "./synth.js";

// Fade things in as they come into view.
const arrive = new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting) { e.target.classList.add("in"); arrive.unobserve(e.target); }
}, { rootMargin: "0px 0px -8% 0px" });
for (const el of document.querySelectorAll("[data-rise]")) arrive.observe(el);
clearTimeout(window.late);

rover(document.querySelector("#rover"));
for (const trio of document.querySelectorAll(".trio")) phones(trio);
machine(document.querySelector(".machine"));
arm(document.querySelector(".arm"));
synth(document.querySelector(".synth"));
