import { compile, CompileError, REG } from "./compiler.js";
import { Machine } from "./cpu.js";
import { calm } from "./draw.js";

const programs = {
  fibonacci: `// Change anything in here.
// It recompiles as you type.

int main() {
  int a = 0;
  int b = 1;
  for (int i = 0; i < 10; i++) {
    int next = a + b;
    a = b;
    b = next;
  }
  return a;
}`,
  factorial: `// A function that calls itself, so it has
// to keep its place on the stack.

int factorial(int n) {
  if (n < 2) return 1;
  return n * factorial(n - 1);
}

int main() {
  return factorial(6);
}`,
  divisor: `// The biggest number that divides both.

int gcd(int a, int b) {
  while (b != 0) {
    int rest = a % b;
    a = b;
    b = rest;
  }
  return a;
}

int main() {
  return gcd(1071, 462);
}`,
  primes: `// How many primes are there below 30?

int main() {
  int count = 0;
  for (int n = 2; n < 30; n++) {
    int prime = 1;
    for (int d = 2; d * d <= n; d++) {
      if (n % d == 0) prime = 0;
    }
    count += prime;
  }
  return count;
}`,
};

const TAGS = ["fetch", "decode", "execute", "memory", "write"];
const STAGES = ["", "", "", "Memory", "Write back"];
const ORDER = ["a0", "a1", "a2", "a3", "a4", "a5", "a6", "a7", "t0", "t1", "t2", "t3", "t4", "t5", "t6",
  "s0", "s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9", "s10", "s11", "sp", "ra"].map((name) => REG.indexOf(name));
const LIMIT = 40000;

export function machine(root) {
  const $ = (q) => root.querySelector(q);
  const code = $("textarea"), at = $(".at"), error = $(".error"), listing = $(".listing"), say = $(".say"), answer = $(".answer"),
    cycle = $(".cycle"), registers = $(".registers"), run = $("#run"), speed = $("#speed");
  const slots = [...root.querySelectorAll(".stages li")], texts = slots.map((li) => li.querySelector(".ins"));
  const row = parseFloat(getComputedStyle(root).getPropertyValue("--row"));

  let program = null, cpu = null, lines = [], cells = new Map(), shown = [];
  let playing = !calm, visible = false, timer = 0, finished = false, typing = 0;

  const period = () => 1000 / (1.2 * 50 ** (speed.value / 100)); // 1.2 to 60 cycles a second

  function build() {
    listing.textContent = ""; lines = [];
    for (const entry of program.listing) {
      const li = document.createElement("li");
      if (entry.label !== undefined) { li.className = "label"; li.textContent = entry.label + ":"; }
      else {
        const tag = document.createElement("span"), text = document.createElement("span");
        tag.className = "tag"; text.textContent = program.code[entry.index].text;
        li.append(tag, text); lines[entry.index] = { li, tag };
      }
      listing.append(li);
    }
    // Only show the registers this program touches.
    const used = new Set();
    for (const x of program.code) for (const r of [x.rd, x.rs1, x.rs2]) if (r) used.add(r);
    registers.textContent = ""; cells = new Map();
    for (const r of ORDER) if (used.has(r)) {
      const div = document.createElement("div"), dt = document.createElement("dt"), dd = document.createElement("dd");
      dt.textContent = REG[r]; div.append(dt, dd); registers.append(div); cells.set(r, { div, dd });
    }
  }

  // Shows one clock cycle: which instruction is in which stage, and what happened.
  function paint(stages, seen) {
    const quick = period() < 90;
    stages.forEach((index, s) => {
      const text = index === null ? "" : program.code[index].text.replace(/\s+/, " ");
      if (shown[s] !== index && !quick && !calm && index !== null) texts[s].animate([{ transform: `translateY(-${row}px)`, opacity: 0 }, { transform: "none", opacity: 1 }], { duration: Math.min(220, period() * .7), easing: "cubic-bezier(.2,.7,.2,1)" });
      texts[s].textContent = text;
      slots[s].classList.toggle("gone", !!seen && seen.flushed.includes(index) && s < 2);
    });
    shown = stages;
    for (const l of lines) { l.tag.textContent = ""; l.li.classList.remove("now"); }
    stages.forEach((index, s) => { if (index !== null) lines[index].tag.textContent = TAGS[s]; });
    const focus = stages[2] ?? stages[3] ?? stages[1] ?? stages[0] ?? stages[4];
    if (focus !== null && focus !== undefined) {
      const { li } = lines[focus];
      li.classList.add("now");
      // Keep the line being executed in sight, without moving the page.
      const top = li.offsetTop - listing.offsetTop, room = listing.clientHeight;
      if (top < listing.scrollTop + row || top > listing.scrollTop + room - row * 2) listing.scrollTop = top - room / 2;
      at.hidden = false; at.classList.remove("wrong"); at.style.setProperty("--n", program.code[focus].line - 1);
    }
    for (const [r, cell] of cells) {
      cell.dd.textContent = r <= 2 ? "0x" + cpu.regs[r].toString(16) : cpu.regs[r];
      cell.div.classList.toggle("hit", !!seen && seen.wrote === r);
    }
    cycle.textContent = cpu.cycles;
    if (!seen) say.textContent = "";
    else if (seen.taken) say.textContent = "It jumped, so the two instructions behind it were the wrong ones. They are thrown away.";
    else if (seen.stalled) say.textContent = "Waiting a cycle for a value to come back from memory.";
    else if (seen.forwards.length) {
      const f = seen.forwards[0];
      say.textContent = `${REG[f.reg]} hasn’t been written back yet, so Execute takes it straight from ${STAGES[f.from]}.`;
    } else say.textContent = "";
  }

  function finish() {
    finished = true; stop();
    paint([null, null, null, null, null], null);
    at.hidden = true;
    const each = (cpu.cycles / cpu.retired).toFixed(2);
    answer.textContent = `main returned ${cpu.result}.`;
    const small = document.createElement("small");
    small.textContent = `${cpu.cycles} cycles for ${cpu.retired} instructions, so ${each} cycles each.`;
    answer.append(small);
    run.textContent = "Run it again";
  }

  function tick() {
    if (cpu.done) return finish();
    const stages = cpu.stages;
    let seen;
    try { seen = cpu.step(); } catch (e) { return halt(e.message); }
    paint(stages, seen);
    if (cpu.cycles >= LIMIT) halt(`Stopped after ${LIMIT.toLocaleString("en")} cycles. Is there a loop that never ends?`);
  }
  function halt(message) { stop(); finished = true; answer.textContent = message; run.textContent = "Run it again"; }

  function loop() { timer = 0; if (!playing || !visible || finished) return; tick(); if (!finished) timer = setTimeout(loop, period()); }
  function start() { if (!timer && playing && visible && !finished) timer = setTimeout(loop, period()); }
  function stop() { clearTimeout(timer); timer = 0; }

  function restart() {
    stop();
    cpu = new Machine(program); finished = false; shown = [];
    answer.textContent = ""; run.textContent = playing ? "Pause" : "Run";
    paint(cpu.stages, null);
    start();
  }

  function load() {
    const lineCount = code.value.split("\n").length;
    code.rows = Math.max(lineCount, 8);
    try { program = compile(code.value); }
    catch (e) {
      if (!(e instanceof CompileError)) throw e;
      stop();
      error.textContent = `Line ${e.line}: ${e.message}`;
      at.hidden = false; at.classList.add("wrong"); at.style.setProperty("--n", e.line - 1);
      root.classList.add("stale");
      return;
    }
    error.textContent = ""; root.classList.remove("stale");
    build(); restart();
  }

  code.addEventListener("input", () => { clearTimeout(typing); code.rows = Math.max(code.value.split("\n").length, 8); typing = setTimeout(load, 350); });
  code.addEventListener("keydown", (e) => {
    if (e.key !== "Tab" || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    code.setRangeText("  ", code.selectionStart, code.selectionEnd, "end");
    code.dispatchEvent(new Event("input"));
  });
  run.addEventListener("click", () => {
    if (finished) { playing = true; if (program && !root.classList.contains("stale")) restart(); return; }
    playing = !playing; run.textContent = playing ? "Pause" : "Run";
    playing ? start() : stop();
  });
  $("#step").addEventListener("click", () => {
    if (!program || root.classList.contains("stale")) return;
    if (finished) { playing = false; restart(); return; }
    playing = false; stop(); run.textContent = "Run"; tick();
  });
  $("#again").addEventListener("click", () => { if (program && !root.classList.contains("stale")) { playing = !calm; restart(); } });
  for (const b of root.querySelectorAll("[data-program]")) b.addEventListener("click", () => { code.value = programs[b.dataset.program]; playing = !calm; load(); });

  new IntersectionObserver(([e]) => { visible = e.isIntersecting; visible ? start() : stop(); }, { threshold: .25 }).observe(root.querySelector(".panes"));

  code.value = programs.fibonacci;
  load();
}
