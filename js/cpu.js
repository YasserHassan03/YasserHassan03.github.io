// A model of a five-stage RISC-V pipeline: fetch, decode, execute, memory, write back.
// It forwards results to the instructions behind, stalls for one cycle when a value is still
// being loaded from memory, and throws away the two instructions behind a taken branch.

export class MachineError extends Error {}

const WORDS = 4096;          // 16 KB of memory, used as the stack
const BASE = 0x400;          // where the program sits; main returns to address 0, which stops everything

const alu = {
  add: (a, b) => (a + b) | 0, sub: (a, b) => (a - b) | 0, mul: (a, b) => Math.imul(a, b),
  div: (a, b) => (b === 0 ? -1 : (a / b) | 0), rem: (a, b) => (b === 0 ? a : (a % b) | 0),
  and: (a, b) => a & b, or: (a, b) => a | b, xor: (a, b) => a ^ b,
  sll: (a, b) => a << (b & 31), sra: (a, b) => a >> (b & 31),
  slt: (a, b) => (a < b ? 1 : 0), sltu: (a, b) => ((a >>> 0) < (b >>> 0) ? 1 : 0),
};
const compare = { eq: (a, b) => a === b, ne: (a, b) => a !== b, lt: (a, b) => a < b, ge: (a, b) => a >= b };

export class Machine {
  constructor(program) { this.program = program; this.reset(); }

  reset() {
    this.regs = new Int32Array(32);
    this.memory = new Int32Array(WORDS);
    this.regs[2] = WORDS * 4;      // sp
    this.pc = this.program.entry;
    this.fd = this.de = this.em = this.mw = null; // what sits in decode, execute, memory and write back
    this.cycles = this.retired = this.flushes = this.stalls = 0;
    this.result = null;
  }

  get fetching() { return this.pc >= 0 && this.pc < this.program.code.length ? this.pc : null; }
  get done() { return this.fetching === null && !this.fd && !this.de && !this.em && !this.mw; }
  // Which instruction is in each stage right now.
  get stages() { return [this.fetching, this.fd?.i ?? null, this.de?.i ?? null, this.em?.i ?? null, this.mw?.i ?? null]; }

  word(address) {
    if (address & 3 || address < 0 || address >= WORDS * 4) throw new MachineError(address < 0 ? "The stack ran out. That is a lot of recursion." : "That reached outside the memory.");
    return address >> 2;
  }

  // Runs one clock cycle and reports what happened in it.
  step() {
    const { code } = this.program, { regs, fd, de, em, mw } = this;
    const seen = { forwards: [], flushed: [], stalled: false, taken: false, wrote: null };

    // Write back.
    if (mw) {
      if (mw.rd) { regs[mw.rd] = mw.value; seen.wrote = mw.rd; }
      this.retired++;
    }

    // Memory.
    let toWrite = null;
    if (em) {
      const ins = code[em.i];
      let value = em.value;
      if (ins.type === "load") value = this.memory[this.word(em.value)];
      if (ins.type === "store") this.memory[this.word(em.value)] = em.data;
      toWrite = { i: em.i, rd: em.rd, value };
    }

    // Execute. A register this instruction needs may not have been written yet,
    // so take the value from the instruction that is about to write it.
    let toMemory = null, redirect = null;
    if (de) {
      const ins = code[de.i];
      const read = (reg, was) => {
        if (reg === undefined) return 0;
        if (reg === 0) return 0;
        if (em && em.rd === reg) { seen.forwards.push({ from: 3, reg }); return em.value; }
        if (mw && mw.rd === reg) { seen.forwards.push({ from: 4, reg }); return mw.value; }
        return was;
      };
      const a = read(ins.rs1, de.a), b = ins.imm !== undefined ? ins.imm : read(ins.rs2, de.b);
      let rd = 0, value = 0, data = 0;
      if (ins.type === "alu") { rd = ins.rd; value = alu[ins.fn](a, b); }
      else if (ins.type === "load") { rd = ins.rd; value = (a + ins.imm) | 0; }
      else if (ins.type === "store") { value = (a + ins.imm) | 0; data = read(ins.rs2, de.b); }
      else if (ins.type === "branch") { if (compare[ins.fn](a, read(ins.rs2, de.b))) redirect = ins.to; }
      else if (ins.type === "jump") { rd = ins.rd; value = BASE + (de.i + 1) * 4; redirect = ins.to; }
      else if (ins.type === "return") { redirect = (a - BASE) >> 2; if (a === 0) this.result = read(10, regs[10]); }
      toMemory = { i: de.i, rd, value, data };
    }

    // Decode, and fetch the next instruction.
    let toExecute = null, toDecode = null;
    if (redirect !== null) {
      // The two instructions behind a taken branch were the wrong ones.
      if (fd) seen.flushed.push(fd.i);
      if (this.fetching !== null) seen.flushed.push(this.fetching);
      seen.taken = true;
      this.pc = redirect; this.flushes++;
    } else {
      const next = fd && code[fd.i], loading = de && code[de.i].type === "load" ? code[de.i].rd : 0;
      const needs = (reg) => reg !== undefined && reg !== 0 && reg === loading;
      if (next && (needs(next.rs1) || needs(next.rs2))) {
        // The value is still on its way out of memory: wait a cycle.
        seen.stalled = true; this.stalls++;
        toDecode = fd;
      } else {
        if (next) toExecute = { i: fd.i, a: regs[next.rs1 ?? 0], b: regs[next.rs2 ?? 0] };
        const pc = this.fetching;
        if (pc !== null) { toDecode = { i: pc }; this.pc++; }
      }
    }

    this.fd = toDecode; this.de = toExecute; this.em = toMemory; this.mw = toWrite;
    this.cycles++;
    return seen;
  }
}
