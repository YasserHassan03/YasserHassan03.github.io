// A small C compiler. It knows ints, arithmetic, if, while, for and functions (recursion included),
// and it writes RISC-V assembly that the model processor in cpu.js runs directly.
// Every variable lives in a register, so the assembly stays short enough to read.

export class CompileError extends Error {
  constructor(message, line) { super(message); this.line = line; }
}

export const REG = ["zero", "ra", "sp", "gp", "tp", "t0", "t1", "t2", "s0", "s1", "a0", "a1", "a2", "a3", "a4", "a5", "a6", "a7",
  "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9", "s10", "s11", "t3", "t4", "t5", "t6"];
const R = Object.fromEntries(REG.map((name, i) => [name, i]));
const TEMPS = ["t0", "t1", "t2", "t3", "t4", "t5", "t6"].map((n) => R[n]);
const SAVED = ["s0", "s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9", "s10", "s11"].map((n) => R[n]);
const ARGS = ["a0", "a1", "a2", "a3", "a4", "a5", "a6", "a7"].map((n) => R[n]);

// Lexer ---------------------------------------------------------------------
const KEYWORDS = new Set(["int", "void", "if", "else", "while", "for", "return", "break", "continue"]);
const OTHER_TYPES = new Set(["char", "float", "double", "long", "short", "unsigned", "signed", "struct", "union", "enum", "const", "static"]);
const PUNCT = ["<<=", ">>=", "++", "--", "+=", "-=", "*=", "/=", "%=", "==", "!=", "<=", ">=", "&&", "||", "<<", ">>",
  "+", "-", "*", "/", "%", "<", ">", "=", "!", "~", "&", "|", "^", "(", ")", "{", "}", ",", ";", "[", "]", "?", ":"];

function lex(source) {
  const tokens = [];
  let i = 0, line = 1;
  while (i < source.length) {
    const c = source[i];
    if (c === "\n") { line++; i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (source.startsWith("//", i)) { while (i < source.length && source[i] !== "\n") i++; continue; }
    if (source.startsWith("/*", i)) {
      const end = source.indexOf("*/", i + 2);
      if (end < 0) throw new CompileError("This comment is never closed.", line);
      line += source.slice(i, end).split("\n").length - 1; i = end + 2; continue;
    }
    if (/[0-9]/.test(c)) {
      const m = /^(0[xX][0-9a-fA-F]+|[0-9]+)/.exec(source.slice(i));
      if (/[A-Za-z_.]/.test(source[i + m[0].length] || "")) throw new CompileError("Only whole numbers work here.", line);
      tokens.push({ type: "num", value: Number(m[0]) | 0, line }); i += m[0].length; continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z_0-9]*/.exec(source.slice(i))[0];
      tokens.push({ type: KEYWORDS.has(m) ? m : "name", value: m, line }); i += m.length; continue;
    }
    const p = PUNCT.find((p) => source.startsWith(p, i));
    if (!p) throw new CompileError(`I don't know what to do with "${c}".`, line);
    tokens.push({ type: p, value: p, line }); i += p.length;
  }
  tokens.push({ type: "end", value: "the end of the file", line });
  return tokens;
}

// Parser --------------------------------------------------------------------
function parse(tokens) {
  let at = 0;
  const peek = (k = 0) => tokens[Math.min(at + k, tokens.length - 1)];
  const is = (type) => peek().type === type;
  const take = (type) => (is(type) ? tokens[at++] : null);
  const need = (type, where) => {
    if (is(type)) return tokens[at++];
    const prev = tokens[Math.max(0, at - 1)];
    throw new CompileError(`Expected "${type}" ${where}, but found "${peek().value}".`, type === ";" ? prev.line : peek().line);
  };
  const onlyInts = (t) => {
    if (t.type === "name" && OTHER_TYPES.has(t.value)) throw new CompileError(`This small compiler only knows int, not ${t.value}.`, t.line);
    if (t.type === "[") throw new CompileError("No arrays here, only ints.", t.line);
  };

  function program() {
    const functions = [];
    while (!is("end")) functions.push(func());
    return functions;
  }
  function func() {
    onlyInts(peek());
    const type = take("int") || take("void");
    if (!type) throw new CompileError(`Expected a function, like "int main() { ... }", but found "${peek().value}".`, peek().line);
    if (is("*")) throw new CompileError("No pointers here, only ints.", peek().line);
    const name = need("name", "for the function's name");
    need("(", "after the function's name");
    const params = [];
    if (!is(")") && !(is("void") && peek(1).type === ")")) {
      do {
        onlyInts(peek()); need("int", "before each parameter");
        if (is("*") || is("[")) throw new CompileError("No arrays or pointers here, only ints.", peek().line);
        params.push(need("name", "for the parameter's name"));
      } while (take(","));
    } else take("void");
    need(")", "after the parameters");
    if (params.length > 8) throw new CompileError("A function can take at most eight parameters.", name.line);
    return { name: name.value, line: name.line, params, returns: type.type, body: block() };
  }
  function block() {
    const open = need("{", "to start a block"), body = [];
    while (!is("}")) {
      if (is("end")) throw new CompileError('This "{" is never closed.', open.line);
      body.push(statement());
    }
    const close = need("}", "to end the block");
    return { kind: "block", body, line: open.line, end: close.line };
  }
  function declaration() {
    const first = need("int", "to declare a variable"), list = [];
    do {
      if (is("*")) throw new CompileError("No pointers here, only ints.", peek().line);
      const name = need("name", "for the variable's name");
      if (is("[")) throw new CompileError("No arrays here, only ints.", peek().line);
      list.push({ name: name.value, line: name.line, init: take("=") ? assignment() : null });
    } while (take(","));
    need(";", "after the declaration");
    return { kind: "declare", list, line: first.line };
  }
  function statement() {
    const t = peek();
    onlyInts(t);
    if (is("{")) return block();
    if (is("int")) return declaration();
    if (take(";")) return { kind: "block", body: [], line: t.line };
    if (take("if")) {
      need("(", 'after "if"'); const test = expression(); need(")", "after the condition");
      const then = statement(), otherwise = take("else") ? statement() : null;
      return { kind: "if", test, then, otherwise, line: t.line };
    }
    if (take("while")) {
      need("(", 'after "while"'); const test = expression(); need(")", "after the condition");
      return { kind: "loop", test, body: statement(), line: t.line };
    }
    if (take("for")) {
      need("(", 'after "for"');
      const init = is("int") ? declaration() : is(";") ? (take(";"), null) : (() => { const e = { kind: "do", expr: expression(), line: t.line }; need(";", "after the first part of the for"); return e; })();
      const test = is(";") ? null : expression(); need(";", "after the condition");
      const step = is(")") ? null : expression(); need(")", "to close the for");
      return { kind: "block", line: t.line, body: [...(init ? [init] : []), { kind: "loop", test, step, body: statement(), line: t.line }] };
    }
    if (take("return")) {
      const value = is(";") ? null : expression(); need(";", 'after "return"');
      return { kind: "return", value, line: t.line };
    }
    if (take("break")) { need(";", 'after "break"'); return { kind: "break", line: t.line }; }
    if (take("continue")) { need(";", 'after "continue"'); return { kind: "continue", line: t.line }; }
    const expr = expression(); need(";", "at the end of the statement");
    return { kind: "do", expr, line: t.line };
  }

  const expression = () => assignment();
  const ASSIGN = { "=": null, "+=": "+", "-=": "-", "*=": "*", "/=": "/", "%=": "%", "<<=": "<<", ">>=": ">>" };
  function assignment() {
    if (is("name") && peek(1).type in ASSIGN) {
      const name = tokens[at++], op = tokens[at++], value = assignment();
      const target = { kind: "var", name: name.value, line: name.line };
      return { kind: "assign", name: name.value, line: name.line, value: ASSIGN[op.type] ? { kind: "binary", op: ASSIGN[op.type], left: target, right: value, line: name.line } : value };
    }
    const left = ternary();
    if (peek().type in ASSIGN) throw new CompileError("Only a variable can be assigned to.", peek().line);
    return left;
  }
  function ternary() {
    const test = binary(0);
    if (!take("?")) return test;
    const yes = expression(); need(":", "in the middle of the ?: expression");
    return { kind: "pick", test, yes, no: ternary(), line: test.line };
  }
  const LEVELS = [["||"], ["&&"], ["|"], ["^"], ["&"], ["==", "!="], ["<", "<=", ">", ">="], ["<<", ">>"], ["+", "-"], ["*", "/", "%"]];
  function binary(level) {
    if (level === LEVELS.length) return unary();
    let left = binary(level + 1);
    while (LEVELS[level].includes(peek().type)) {
      const op = tokens[at++];
      left = { kind: "binary", op: op.type, left, right: binary(level + 1), line: op.line };
    }
    return left;
  }
  function unary() {
    const t = peek();
    if (take("-")) { const e = unary(); return e.kind === "num" ? { kind: "num", value: -e.value | 0, line: t.line } : { kind: "unary", op: "-", expr: e, line: t.line }; }
    if (take("+")) return unary();
    if (take("!")) return { kind: "unary", op: "!", expr: unary(), line: t.line };
    if (take("~")) return { kind: "unary", op: "~", expr: unary(), line: t.line };
    if (is("*") || is("&")) throw new CompileError("No pointers here, only ints.", t.line);
    if (is("++") || is("--")) {
      const op = tokens[at++], name = need("name", `after "${op.type}"`);
      return { kind: "bump", name: name.value, by: op.type === "++" ? 1 : -1, before: true, line: t.line };
    }
    return primary();
  }
  function primary() {
    const t = peek();
    onlyInts(t);
    if (take("num")) return { kind: "num", value: t.value, line: t.line };
    if (take("(")) { const e = expression(); need(")", "to close the bracket"); return e; }
    if (take("name")) {
      if (take("(")) {
        const args = [];
        if (!is(")")) do args.push(assignment()); while (take(","));
        need(")", "after the arguments");
        return { kind: "call", name: t.value, args, line: t.line };
      }
      if (is("[")) throw new CompileError("No arrays here, only ints.", t.line);
      if (is("++") || is("--")) return { kind: "bump", name: t.value, by: tokens[at++].type === "++" ? 1 : -1, before: false, line: t.line };
      return { kind: "var", name: t.value, line: t.line };
    }
    throw new CompileError(`Expected a value, but found "${t.value}".`, t.line);
  }
  return program();
}

// Code generation -------------------------------------------------------------
const calls = (node) => !!node && typeof node === "object" && (node.kind === "call" || Object.values(node).some((v) => Array.isArray(v) ? v.some(calls) : calls(v)));
const fits = (n) => n >= -2048 && n <= 2047;
const pad = (s) => s.padEnd(6);

export function compile(source) {
  const functions = parse(lex(source));
  const known = new Map();
  for (const f of functions) {
    if (known.has(f.name)) throw new CompileError(`There are two functions called ${f.name}.`, f.line);
    known.set(f.name, f);
  }
  if (!known.has("main")) throw new CompileError("There is no main() to run.", 1);
  if (known.get("main").params.length) throw new CompileError("main() takes no parameters here.", known.get("main").line);

  const out = []; // labels ({ label }) and instructions, in order
  let labels = 0, line = 1;

  for (const f of functions) {
    const leaf = !calls(f.body);
    const code = [];
    const emit = (text, sim) => code.push({ text, line, ...sim });
    const mark = (label) => code.push({ label });
    const fresh = () => `.L${++labels}`;

    // Registers. A leaf function can use anything it likes; one that calls others keeps its
    // variables in saved registers, so they are still there after the call.
    const free = leaf ? [...TEMPS, ...ARGS.slice(f.params.length).reverse()] : [...TEMPS];
    const saved = [...SAVED]; let most = 0; const temps = new Set();
    const temp = () => {
      if (!free.length) throw new CompileError("That expression is too big for this small compiler. Split it up.", line);
      const r = free.shift(); temps.add(r); return r;
    };
    const drop = (r) => { if (temps.delete(r)) free.unshift(r); };
    const isTemp = (r) => temps.has(r);
    const home = () => { // a register for a variable
      if (leaf) { const r = temp(); temps.delete(r); return r; }
      if (!saved.length) throw new CompileError("Too many variables: this small compiler keeps each one in a register and has run out.", line);
      const r = saved.shift(); most = Math.max(most, SAVED.length - saved.length); return r;
    };
    const release = (r) => { if (leaf) free.unshift(r); else saved.unshift(r); };

    const scopes = [new Map()];
    const declare = (name, reg, at) => {
      if (scopes[0].has(name)) throw new CompileError(`${name} is already declared here.`, at);
      scopes[0].set(name, reg);
    };
    const find = (name, at) => {
      for (const s of scopes) if (s.has(name)) return s.get(name);
      throw new CompileError(known.has(name) ? `${name} is a function, not a variable.` : `${name} hasn't been declared.`, at);
    };

    const n = (r) => REG[r];
    const op3 = (name, fn, rd, a, b) => emit(`${pad(name)}${n(rd)}, ${n(a)}, ${n(b)}`, { type: "alu", fn, rd, rs1: a, rs2: b });
    const opi = (name, fn, rd, a, imm) => emit(`${pad(name)}${n(rd)}, ${n(a)}, ${imm}`, { type: "alu", fn, rd, rs1: a, imm });
    const li = (rd, imm) => emit(`${pad("li")}${n(rd)}, ${imm}`, { type: "alu", fn: "add", rd, rs1: 0, imm });
    const mv = (rd, rs) => { if (rd !== rs) emit(`${pad("mv")}${n(rd)}, ${n(rs)}`, { type: "alu", fn: "add", rd, rs1: rs, imm: 0 }); };
    const branch = (name, fn, a, b, target) => emit(b === null ? `${pad(name)}${n(a)}, ${target}` : `${pad(name)}${n(a)}, ${n(b)}, ${target}`, { type: "branch", fn, rs1: a, rs2: b ?? 0, target });
    const jump = (target) => emit(`${pad("j")}${target}`, { type: "jump", rd: 0, target });
    const load = (rd, off) => emit(`${pad("lw")}${n(rd)}, ${off}(sp)`, { type: "load", rd, rs1: R.sp, imm: off });
    const store = (rs, off) => emit(`${pad("sw")}${n(rs)}, ${off}(sp)`, { type: "store", rs2: rs, rs1: R.sp, imm: off });

    const ARITH = { "+": "add", "-": "sub", "*": "mul", "/": "div", "%": "rem", "&": "and", "|": "or", "^": "xor", "<<": "sll", ">>": "sra" };
    const IMMEDIATE = { "+": ["addi", "add"], "&": ["andi", "and"], "|": ["ori", "or"], "^": ["xori", "xor"], "<<": ["slli", "sll"], ">>": ["srai", "sra"] };
    const COMPARE = new Set(["<", "<=", ">", ">=", "==", "!="]);

    // Puts the value of an expression in a register and says which one. With `into`, that is where it goes.
    function value(e, into) {
      line = e.line;
      const result = (other) => into ?? (other !== undefined && isTemp(other) ? other : temp());
      switch (e.kind) {
        case "num": {
          if (e.value === 0 && into === undefined) return R.zero;
          const rd = result(); li(rd, e.value); return rd;
        }
        case "var": {
          const r = find(e.name, e.line);
          if (into !== undefined) { mv(into, r); return into; }
          return r;
        }
        case "assign": {
          const r = find(e.name, e.line);
          value(e.value, r); line = e.line;
          if (into !== undefined) { mv(into, r); return into; }
          return r;
        }
        case "bump": {
          const r = find(e.name, e.line);
          if (e.before || into === undefined && e.discard) { opi("addi", "add", r, r, e.by); if (into !== undefined) mv(into, r); return into ?? r; }
          const rd = result(); mv(rd, r); opi("addi", "add", r, r, e.by); return rd;
        }
        case "unary": {
          const a = value(e.expr); line = e.line;
          const rd = result(a);
          if (e.op === "-") emit(`${pad("neg")}${n(rd)}, ${n(a)}`, { type: "alu", fn: "sub", rd, rs1: 0, rs2: a });
          else if (e.op === "~") emit(`${pad("not")}${n(rd)}, ${n(a)}`, { type: "alu", fn: "xor", rd, rs1: a, imm: -1 });
          else emit(`${pad("seqz")}${n(rd)}, ${n(a)}`, { type: "alu", fn: "sltu", rd, rs1: a, imm: 1 });
          if (a !== rd) drop(a);
          return rd;
        }
        case "binary": {
          if (e.op === "&&" || e.op === "||" ) return truth(e, into);
          let { left, right } = e;
          if (left.kind === "num" && right.kind !== "num" && "+*&|^".includes(e.op)) [left, right] = [right, left];
          if (right.kind === "num" && (e.op in IMMEDIATE || e.op === "-") && fits(e.op === "-" ? -right.value : right.value)) {
            const a = value(left); line = e.line;
            const rd = result(a), [name, fn] = IMMEDIATE[e.op === "-" ? "+" : e.op];
            opi(name, fn, rd, a, e.op === "-" ? -right.value : right.value);
            if (a !== rd) drop(a);
            return rd;
          }
          const a = value(left), b = value(right); line = e.line;
          const rd = into ?? (isTemp(a) ? a : isTemp(b) ? b : temp());
          if (e.op in ARITH) op3(ARITH[e.op], ARITH[e.op], rd, a, b);
          else if (e.op === "<") op3("slt", "slt", rd, a, b);
          else if (e.op === ">") op3("slt", "slt", rd, b, a);
          else if (e.op === "<=") { op3("slt", "slt", rd, b, a); opi("xori", "xor", rd, rd, 1); }
          else if (e.op === ">=") { op3("slt", "slt", rd, a, b); opi("xori", "xor", rd, rd, 1); }
          else {
            let from = b === R.zero ? a : a === R.zero ? b : rd;
            if (from === rd) op3("xor", "xor", rd, a, b);
            if (e.op === "==") emit(`${pad("seqz")}${n(rd)}, ${n(from)}`, { type: "alu", fn: "sltu", rd, rs1: from, imm: 1 });
            else emit(`${pad("snez")}${n(rd)}, ${n(from)}`, { type: "alu", fn: "sltu", rd, rs1: 0, rs2: from });
          }
          if (a !== rd) drop(a);
          if (b !== rd) drop(b);
          return rd;
        }
        case "pick": {
          const no = fresh(), end = fresh(), rd = result();
          unless(e.test, no); value(e.yes, rd); jump(end); mark(no); value(e.no, rd); mark(end);
          return rd;
        }
        case "call": {
          const target = known.get(e.name);
          if (!target) throw new CompileError(`There is no function called ${e.name}.`, e.line);
          if (target.params.length !== e.args.length) throw new CompileError(`${e.name} takes ${target.params.length} argument${target.params.length === 1 ? "" : "s"}, not ${e.args.length}.`, e.line);
          // An argument can go straight into its register unless a later argument makes a call of its own,
          // which would overwrite it. Those wait in a temporary first.
          const direct = e.args.length - [...e.args].reverse().findIndex(calls);
          const first = e.args.findIndex(calls) < 0 ? 0 : direct;
          const args = e.args.map((a, i) => i < first ? value(a) : null);
          line = e.line;
          // Temporaries that are still needed after the call have to wait on the stack.
          const keep = [...temps].filter((r) => !args.includes(r));
          if (keep.length) {
            opi("addi", "add", R.sp, R.sp, -4 * keep.length);
            keep.forEach((r, i) => store(r, 4 * i));
          }
          e.args.forEach((a, i) => { if (i >= first) value(a, ARGS[i]); });
          line = e.line;
          args.forEach((r, i) => { if (r !== null) { r === R.zero ? li(ARGS[i], 0) : mv(ARGS[i], r); drop(r); } });
          emit(`${pad("call")}${e.name}`, { type: "jump", rd: R.ra, target: e.name });
          const rd = result(); mv(rd, R.a0);
          if (keep.length) {
            keep.forEach((r, i) => load(r, 4 * i));
            opi("addi", "add", R.sp, R.sp, 4 * keep.length);
          }
          return rd;
        }
      }
      throw new CompileError("I can't compile that.", e.line);
    }

    // && and || as values: 1 or 0.
    function truth(e, into) {
      const rd = into ?? temp(), no = fresh(), end = fresh();
      unless(e, no); line = e.line; li(rd, 1); jump(end); mark(no); li(rd, 0); mark(end);
      return rd;
    }

    // Branches to `target` when the condition is false (unless) or true (when), and carries on otherwise.
    const OPPOSITE = { "<": ">=", ">=": "<", ">": "<=", "<=": ">", "==": "!=", "!=": "==" };
    function unless(e, target) { test(e, target, false); }
    function when(e, target) { test(e, target, true); }
    function test(e, target, sense) {
      line = e.line;
      if (e.kind === "num") { if (!!e.value === sense) jump(target); return; }
      if (e.kind === "unary" && e.op === "!") return test(e.expr, target, !sense);
      if (e.kind === "binary" && (e.op === "&&" || e.op === "||")) {
        // a && b is false as soon as either is; a || b is true as soon as either is.
        if ((e.op === "&&") !== sense) { test(e.left, target, sense); test(e.right, target, sense); }
        else { const skip = fresh(); test(e.left, skip, !sense); test(e.right, target, sense); mark(skip); }
        return;
      }
      if (e.kind === "binary" && COMPARE.has(e.op)) {
        const op = sense ? e.op : OPPOSITE[e.op];
        const a = value(e.left), b = value(e.right); line = e.line;
        if (op === "==") b === R.zero ? branch("beqz", "eq", a, null, target) : a === R.zero ? branch("beqz", "eq", b, null, target) : branch("beq", "eq", a, b, target);
        else if (op === "!=") b === R.zero ? branch("bnez", "ne", a, null, target) : a === R.zero ? branch("bnez", "ne", b, null, target) : branch("bne", "ne", a, b, target);
        else if (op === "<") branch("blt", "lt", a, b, target);
        else if (op === ">=") branch("bge", "ge", a, b, target);
        else if (op === ">") emit(`${pad("bgt")}${n(a)}, ${n(b)}, ${target}`, { type: "branch", fn: "lt", rs1: b, rs2: a, target });
        else emit(`${pad("ble")}${n(a)}, ${n(b)}, ${target}`, { type: "branch", fn: "ge", rs1: b, rs2: a, target });
        drop(a); drop(b);
        return;
      }
      const r = value(e); line = e.line;
      branch(sense ? "bnez" : "beqz", sense ? "ne" : "eq", r, null, target);
      drop(r);
    }

    const loops = [], leave = fresh();
    function run(s, last) {
      line = s.line;
      switch (s.kind) {
        case "block": {
          scopes.unshift(new Map());
          s.body.forEach((child, i) => run(child, last && i === s.body.length - 1));
          for (const r of scopes.shift().values()) release(r);
          return;
        }
        case "declare":
          for (const d of s.list) {
            line = d.line;
            const r = home();
            if (d.init) value(d.init, r);
            declare(d.name, r, d.line);
          }
          return;
        case "do": {
          if (s.expr.kind === "bump") s.expr.discard = true;
          drop(value(s.expr));
          return;
        }
        case "if": {
          const no = fresh(), end = s.otherwise ? fresh() : no;
          unless(s.test, no);
          run(s.then, last);
          if (s.otherwise) { if (!ends(s.then)) jump(end); mark(no); run(s.otherwise, last); }
          mark(end);
          return;
        }
        case "loop": {
          // The test sits at the bottom, so each time round costs one branch, not two.
          const body = fresh(), next = fresh(), check = fresh(), end = fresh();
          line = s.line;
          if (s.test) jump(check);
          mark(body);
          loops.unshift({ next, end });
          run(s.body, false);
          loops.shift();
          mark(next);
          if (s.step) { line = s.line; if (s.step.kind === "bump") s.step.discard = true; drop(value(s.step)); }
          mark(check);
          line = s.line;
          if (s.test) when(s.test, body); else jump(body);
          mark(end);
          return;
        }
        case "return":
          if (s.value) { if (f.returns === "void") throw new CompileError(`${f.name} is void, so it can't return a value.`, s.line); value(s.value, R.a0); }
          line = s.line;
          if (leaf) emit("ret", { type: "return", rs1: R.ra });
          else if (!last) jump(leave);
          return;
        case "break": case "continue":
          if (!loops.length) throw new CompileError(`"${s.kind}" only makes sense inside a loop.`, s.line);
          jump(s.kind === "break" ? loops[0].end : loops[0].next);
          return;
      }
    }
    const ends = (s) => s.kind === "return" || s.kind === "break" || s.kind === "continue"
      || s.kind === "block" && s.body.length > 0 && ends(s.body[s.body.length - 1])
      || s.kind === "if" && !!s.otherwise && ends(s.then) && ends(s.otherwise);

    // Parameters arrive in a0, a1, ... A leaf leaves them there.
    scopes.unshift(new Map());
    const params = f.params.map((p, i) => { const r = leaf ? ARGS[i] : home(); declare(p.value, r, p.line); return r; });
    run(f.body, true);
    line = f.body.end;
    const fell = !ends(f.body);
    if (fell && f.name === "main") li(R.a0, 0);

    out.push({ label: f.name });
    line = f.line;
    if (leaf) {
      out.push(...code);
      if (fell) out.push({ text: "ret", line: f.body.end, type: "return", rs1: R.ra });
    } else {
      const used = SAVED.slice(0, most), frame = Math.ceil((used.length + 1) * 4 / 16) * 16;
      const body = code.splice(0);
      opi("addi", "add", R.sp, R.sp, -frame);
      emit(`${pad("sw")}ra, ${frame - 4}(sp)`, { type: "store", rs2: R.ra, rs1: R.sp, imm: frame - 4 });
      used.forEach((r, i) => store(r, frame - 8 - 4 * i));
      params.forEach((r, i) => mv(r, ARGS[i]));
      const head = code.splice(0);
      line = f.body.end;
      mark(leave);
      emit(`${pad("lw")}ra, ${frame - 4}(sp)`, { type: "load", rd: R.ra, rs1: R.sp, imm: frame - 4 });
      used.forEach((r, i) => load(r, frame - 8 - 4 * i));
      opi("addi", "add", R.sp, R.sp, frame);
      emit("ret", { type: "return", rs1: R.ra });
      out.push(...head, ...body, ...code);
    }
  }

  // Tidy up: drop jumps to the very next line and labels nobody uses, then number what is left.
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < out.length; i++) {
      const x = out[i];
      if (x.type === "jump" && x.rd === 0) {
        let j = i + 1;
        while (j < out.length && out[j].label !== undefined && out[j].label !== x.target) j++;
        if (j < out.length && out[j].label === x.target) { out.splice(i, 1); changed = true; break; }
      }
    }
  }
  const wanted = new Set(out.filter((x) => x.target).map((x) => x.target));
  const kept = out.filter((x) => x.label === undefined || wanted.has(x.label) || known.has(x.label));
  const names = new Map(); let count = 0;
  for (const x of kept) if (x.label !== undefined && !known.has(x.label)) names.set(x.label, `.L${++count}`);
  const rename = (s) => names.get(s) ?? s;

  const code = [], where = new Map(), listing = [];
  for (const x of kept) {
    if (x.label !== undefined) { where.set(rename(x.label), code.length); listing.push({ label: rename(x.label) }); continue; }
    const target = x.target && rename(x.target);
    const text = x.target && names.has(x.target) ? x.text.replace(x.target, target) : x.text;
    listing.push({ index: code.length });
    code.push({ ...x, text, target });
  }
  for (const x of code) if (x.target) x.to = where.get(x.target);
  return { code, listing, entry: where.get("main") };
}
