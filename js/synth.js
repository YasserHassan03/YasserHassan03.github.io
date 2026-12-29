import { canvas, clamp } from "./draw.js";

// Thirteen keys, one oscillator per key held down, and a trace of the wave they add up to.

const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B", "C"];
const TYPED = ["a", "w", "s", "e", "d", "f", "t", "g", "y", "h", "u", "j", "k"];
const BLACK = new Set([1, 3, 6, 8, 10]);
const shape = {
  sawtooth: (p) => 2 * (p - Math.floor(p + .5)),
  square: (p) => (p - Math.floor(p) < .5 ? 1 : -1),
  triangle: (p) => 1 - 4 * Math.abs(p - Math.floor(p + .5)),
  sine: (p) => Math.sin(p * 2 * Math.PI),
};

export function synth(root) {
  const keys = root.querySelector(".keys"), label = root.querySelector("#octave");
  let octave = 4, wave = "sawtooth", audio = null, out = null, seen = false;
  const held = new Map();   // semitone -> the oscillator playing it
  const level = new Map();  // semitone -> how loud it looks on the trace, which fades in and out

  // The keys. White ones share the width; each black one sits on the line between two whites.
  const buttons = NAMES.map((name, i) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = BLACK.has(i) ? "black" : "white"; b.dataset.note = i;
    b.setAttribute("aria-label", name); b.textContent = TYPED[i].toUpperCase();
    return b;
  });
  let whites = 0;
  for (const b of buttons) {
    if (b.className === "white") { whites++; keys.append(b); }
    else { b.style.left = `${whites / 8 * 100}%`; keys.append(b); }
  }

  const pitch = (note) => 440 * 2 ** ((note - 9) / 12 + octave - 4);
  function press(note) {
    if (held.has(note)) return;
    if (!audio) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (Audio) { audio = new Audio(); out = audio.createGain(); out.gain.value = .16; out.connect(audio.destination); }
    }
    let voice = null;
    if (audio) {
      audio.resume();
      const osc = audio.createOscillator(), gain = audio.createGain(), now = audio.currentTime;
      osc.type = wave; osc.frequency.value = pitch(note);
      gain.gain.setValueAtTime(0, now); gain.gain.linearRampToValueAtTime(1, now + .008);
      osc.connect(gain).connect(out); osc.start();
      voice = { osc, gain };
    }
    held.set(note, voice);
    buttons[note].classList.add("on");
  }
  function release(note) {
    if (!held.has(note)) return;
    const voice = held.get(note);
    if (voice) {
      const now = audio.currentTime;
      voice.gain.gain.cancelScheduledValues(now); voice.gain.gain.setValueAtTime(voice.gain.gain.value, now);
      voice.gain.gain.linearRampToValueAtTime(0, now + .09); voice.osc.stop(now + .1);
    }
    held.delete(note);
    buttons[note].classList.remove("on");
  }
  const releaseAll = () => { for (const note of [...held.keys()]) release(note); };

  // Mouse and touch: slide across the keys and each one plays as you reach it.
  const fingers = new Map();
  const under = (e) => { const b = document.elementFromPoint(e.clientX, e.clientY); return b && b.parentNode === keys ? +b.dataset.note : null; };
  keys.addEventListener("pointerdown", (e) => {
    e.preventDefault(); keys.setPointerCapture(e.pointerId);
    const note = under(e); fingers.set(e.pointerId, note);
    if (note !== null) press(note);
  });
  keys.addEventListener("pointermove", (e) => {
    if (!fingers.has(e.pointerId)) return;
    const note = under(e), was = fingers.get(e.pointerId);
    if (note === was) return;
    if (was !== null) release(was);
    if (note !== null) press(note);
    fingers.set(e.pointerId, note);
  });
  const lift = (e) => { const was = fingers.get(e.pointerId); if (was !== null && was !== undefined) release(was); fingers.delete(e.pointerId); };
  keys.addEventListener("pointerup", lift);
  keys.addEventListener("pointercancel", lift);
  // A key reached with Tab plays while Space or Enter is down.
  keys.addEventListener("keydown", (e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat && e.target.dataset.note) { e.preventDefault(); press(+e.target.dataset.note); } });
  keys.addEventListener("keyup", (e) => { if ((e.key === " " || e.key === "Enter") && e.target.dataset.note) release(+e.target.dataset.note); });

  // The computer keyboard, while the synth is on screen and you are not typing somewhere else.
  const typingElsewhere = (e) => e.target.closest("textarea, input, [contenteditable]") || e.metaKey || e.ctrlKey || e.altKey;
  addEventListener("keydown", (e) => {
    const note = TYPED.indexOf(e.key.toLowerCase());
    if (note < 0 || e.repeat || !seen || typingElsewhere(e)) return;
    press(note);
  });
  addEventListener("keyup", (e) => { const note = TYPED.indexOf(e.key.toLowerCase()); if (note >= 0) release(note); });
  addEventListener("blur", releaseAll);
  new IntersectionObserver(([e]) => { seen = e.isIntersecting; if (!seen) releaseAll(); }, { threshold: .4 }).observe(root.querySelector(".deck"));

  for (const input of root.querySelectorAll("input[name=wave]")) input.addEventListener("change", () => {
    wave = input.value;
    for (const voice of held.values()) if (voice) voice.osc.type = wave;
  });
  const shift = (by) => { releaseAll(); octave = clamp(octave + by, 2, 6); label.textContent = `Octave ${octave}`; };
  root.querySelector("#lower").addEventListener("click", () => shift(-1));
  root.querySelector("#higher").addEventListener("click", () => shift(1));

  // The trace: a hundredth of a second of whatever is being played.
  canvas(root.querySelector(".scope"), (ctx, w, h, dt, c) => {
    for (let note = 0; note < 13; note++) {
      const now = level.get(note) || 0, to = held.has(note) ? 1 : 0;
      level.set(note, Math.abs(to - now) < .01 ? to : now + (to - now) * Math.min(1, dt * 14));
    }
    const sounding = [...level].filter(([, a]) => a > 0);
    const loud = Math.max(1, sounding.reduce((sum, [, a]) => sum + a, 0) * .62);
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = c.line; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, h / 2 + .5); ctx.lineTo(w, h / 2 + .5); ctx.stroke();
    ctx.strokeStyle = sounding.length ? c.live : c.soft; ctx.lineWidth = 1.5; ctx.lineJoin = "round";
    ctx.beginPath();
    const f = shape[wave];
    for (let px = 0; px <= w; px += .5) {
      const t = px / w * .012;
      let y = 0;
      for (const [note, a] of sounding) y += a * f(t * pitch(note));
      const at = h / 2 - y / loud * h * .36;
      px ? ctx.lineTo(px, at) : ctx.moveTo(px, at);
    }
    ctx.stroke();
  });
}
