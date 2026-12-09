'use strict';
// Compiler: AST -> JavaScript mit SPS-Semantik
const { parseUnit } = require('./parser');
const { StError } = require('./lexer');
const { createRuntime, INT_RANGE, TIME_TYPES, REAL_TYPES } = require('./runtime');
const STDLIB = require('./stdlib');

const ELEM = new Set([...Object.keys(INT_RANGE), 'BOOL', 'REAL', 'LREAL', 'TIME', 'LTIME', 'TOD', 'DATE', 'DT', 'BIT']);
const ALIAS = { TIME_OF_DAY: 'TOD', DATE_AND_TIME: 'DT', BIT: 'BOOL', LTOD: 'TOD', LDT: 'DT', LDATE: 'DATE' };
const T = (n) => ({ k: 'elem', n });
const T_BOOL = T('BOOL'), T_DINT = T('DINT'), T_REAL = T('REAL'), T_TIME = T('TIME'), T_ANYINT = T('ANY_INT');
const T_STRING = { k: 'string', len: 80 };
const T_ANY = { k: 'any' };

const isElem = (t, ...ns) => t && t.k === 'elem' && (ns.length === 0 || ns.includes(t.n));
const isInt = (t) => t && t.k === 'elem' && (INT_RANGE[t.n] !== undefined || t.n === 'ANY_INT');
const isReal = (t) => t && t.k === 'elem' && (REAL_TYPES.has(t.n) || t.n === 'ANY_REAL');
const isNum = (t) => isInt(t) || isReal(t);
const isTimeT = (t) => t && t.k === 'elem' && TIME_TYPES.has(t.n);
const isBool = (t) => isElem(t, 'BOOL');
const isStr = (t) => t && t.k === 'string';
const isObj = (t) => t && (t.k === 'struct' || t.k === 'array' || t.k === 'fb' || t.k === 'any');
// Speichergroesse wie auf der SPS (fuer SIZEOF)
const ESZ = { BOOL: 1, BYTE: 1, SINT: 1, USINT: 1, WORD: 2, INT: 2, UINT: 2, DWORD: 4, DINT: 4, UDINT: 4, REAL: 4, TIME: 4, TOD: 4, DATE: 4, DT: 4, LWORD: 8, LINT: 8, ULINT: 8, LREAL: 8 };
function sizeOfType(t) {
  if (!t) return 4;
  if (t.k === 'elem') return ESZ[t.n] || 4;
  if (t.k === 'string') return (t.len || 80) + 1;
  if (t.k === 'array') { let n = 1; for (const d of t.dims) n *= d.hi - d.lo + 1; return n * sizeOfType(t.elem); }
  if (t.k === 'struct') return t.fields.reduce((a, f) => a + sizeOfType(f.type), 0);
  if (t.k === 'enum') return 2;
  return 4;
}
const elemName = (t) => (t && t.k === 'elem' ? (t.n === 'ANY_INT' ? 'DINT' : t.n === 'ANY_REAL' ? 'REAL' : t.n) : t && t.k === 'string' ? 'STRING' : 'DWORD');
const intRank = (n) => (INT_RANGE[n] ? INT_RANGE[n][0] * 2 + (INT_RANGE[n][1] ? 0 : 1) : 0);
const typeName = (t) => !t ? '?' : t.k === 'elem' ? t.n : t.k === 'string' ? 'STRING' : t.k === 'array' ? `ARRAY OF ${typeName(t.elem)}` : t.k === 'pointer' ? `POINTER TO ${typeName(t.to)}` : t.name || t.k;
const J = JSON.stringify;

class CompileError extends Error {
  constructor(msg, loc, unit) { super(msg); this.line = loc && loc.line; this.col = loc && loc.col; this.unit = unit; }
}

class Library {
  constructor(opts = {}) {
    this.opts = opts;
    this.defines = new Map();
    for (const [k, v] of Object.entries(opts.defines || {})) this.defines.set(k.toUpperCase(), v);
    this.types = new Map();   // NAME -> {name, def, resolved}
    this.pous = new Map();    // NAME -> info
    this.gvls = new Map();    // NAME -> info
    this.globalsUnq = new Map();
    this.errors = [];
    this.warnings = [];
    this.order = [];
    this._built = false;
    this.add('__stdlib__', STDLIB, { system: true });
  }

  add(name, text, meta = {}) {
    let units;
    try { units = parseUnit(text, name); } catch (e) {
      this.errors.push({ unit: name, line: e.line, col: e.col, message: e.message, phase: 'parse' });
      return false;
    }
    const flat = [];
    for (const u of units) { if (u.kind === 'multi') flat.push(...u.units); else flat.push(u); }
    for (const u of flat) {
      u.source = name; u.system = !!meta.system; u.srcText = text; u.file = meta.file || null; u.vpath = meta.path || null; u.cfc = !!meta.cfc;
      if (u.kind === 'type') this.types.set(u.name.toUpperCase(), { name: u.name, def: u.def, ast: u, resolved: null });
      else if (u.kind === 'pou') {
        const up = u.name.toUpperCase();
        if (this.pous.has(up) && this.pous.get(up).ast.system && !meta.system) this.warnings.push({ unit: u.name, message: `${u.name} ersetzt den eingebauten Standardbaustein` });
        this.pous.set(up, { name: u.name, ast: u, kind: u.pouType });
      } else if (u.kind === 'globals') {
        const gname = meta.gvlName || name;
        u.name = gname;
        this.gvls.set(gname.toUpperCase(), { name: gname, ast: u });
      }
    }
    return true;
  }

  // ---------- Typen ----------
  resolveType(ta, scope, where) {
    if (!ta) return T_ANY;
    switch (ta.k) {
      case 'array': {
        const dims = ta.dims.map((d) => ({ lo: this.constEval(d.lo, scope, where), hi: this.constEval(d.hi, scope, where) }));
        return { k: 'array', dims, elem: this.resolveType(ta.elem, scope, where) };
      }
      case 'string': return { k: 'string', len: ta.len ? this.constEval(ta.len, scope, where) : 80 };
      case 'pointer': return { k: 'pointer', to: this.resolveType(ta.to, scope, where) };
      case 'reference': return this.resolveType(ta.to, scope, where);
      case 'named': return this.resolveNamed(ta.name, where);
    }
    return T_ANY;
  }

  resolveNamed(name, where) {
    let up = name.toUpperCase();
    if (ALIAS[up]) up = ALIAS[up];
    if (ELEM.has(up)) return T(up);
    const ty = this.types.get(up);
    if (ty) {
      if (ty.resolved) return ty.resolved;
      const d = ty.def;
      if (d.k === 'struct') {
        const st = { k: 'struct', name: ty.name, fields: [], fmap: new Map() };
        ty.resolved = st;
        for (const f of d.fields) {
          const fi = { name: f.name, type: this.resolveType(f.type, null, ty.name), init: f.init };
          st.fields.push(fi); st.fmap.set(f.name.toUpperCase(), fi);
        }
        return st;
      }
      if (d.k === 'enum') {
        const en = { k: 'enum', name: ty.name, values: new Map(), base: d.base ? this.resolveType(d.base) : T('INT') };
        let v = 0;
        for (const ev of d.values) { if (ev.init) v = this.constEval(ev.init, null, ty.name); en.values.set(ev.name.toUpperCase(), { name: ev.name, v }); v++; }
        ty.resolved = en;
        return en;
      }
      if (d.k === 'alias') { ty.resolved = this.resolveType(d.type, null, ty.name); return ty.resolved; }
    }
    const pou = this.pous.get(up);
    if (pou && pou.kind === 'FUNCTION_BLOCK') return { k: 'fb', name: pou.name, pou: this.sig(pou) };
    if (pou && pou.kind === 'FUNCTION') {
      this.warn(where, `Funktion ${pou.name} wird wie ein Funktionsbaustein instanziert; wird unterstuetzt, ist aber unueblich`);
      return { k: 'fb', name: pou.name, pou: this.sig(pou), fnAsFb: true };
    }
    this.warn(where, `Unbekannter Typ '${name}' (z. B. aus einer Herstellerbibliothek) wird als freies Objekt behandelt`);
    return { k: 'any', name };
  }

  warn(unit, message) {
    const key = unit + '|' + message;
    if (!this._warned) this._warned = new Set();
    if (this._warned.has(key)) return;
    this._warned.add(key);
    this.warnings.push({ unit, message });
  }

  // Konstantenauswertung fuer Arraygrenzen und Stringlaengen
  constEval(e, scope, where) {
    const ev = (x) => this.constEval(x, scope, where);
    switch (e.e) {
      case 'lit': return typeof e.v === 'boolean' ? (e.v ? 1 : 0) : e.v;
      case 'un': return e.op === 'NEG' ? -ev(e.a) : ~ev(e.a);
      case 'bin': {
        const a = ev(e.a), b = ev(e.b);
        switch (e.op) {
          case '+': return a + b; case '-': return a - b; case '*': return a * b;
          case '/': return Math.trunc(a / b); case 'MOD': return a % b;
        }
        break;
      }
      case 'id': {
        const up = e.name.toUpperCase();
        if (scope && scope.has(up)) { const d = scope.get(up); if (d.init) return ev(d.init); }
        if (this.defines.has(up)) return this.defines.get(up);
        for (const g of this.gvls.values()) {
          for (const b of g.ast.blocks) for (const v of b.vars) if (v.name.toUpperCase() === up && v.init) return ev(v.init);
        }
        throw new CompileError(`Konstante '${e.name}' ist nicht definiert. Sie stammt vermutlich aus einer anderen GVL und kann in den Bibliothekseinstellungen ergaenzt werden.`, e.loc, where);
      }
      case 'member': {
        const base = e.a.e === 'id' ? e.a.name.toUpperCase() : null;
        const g = base && this.gvls.get(base);
        if (g) for (const b of g.ast.blocks) for (const v of b.vars) if (v.name.toUpperCase() === e.name.toUpperCase() && v.init) return ev(v.init);
        break;
      }
    }
    throw new CompileError('Konstanter Ausdruck erwartet', e.loc, where);
  }

  // Signatur eines Bausteins (Variablen mit Typen), lazy
  sig(pou) {
    if (pou.vars) return pou;
    pou.vars = []; pou.vmap = new Map();
    const scope = new Map();
    for (const b of pou.ast.blocks) for (const v of b.vars) scope.set(v.name.toUpperCase(), v);
    for (const b of pou.ast.blocks) {
      for (const v of b.vars) {
        const vi = { name: v.name, section: b.section, constant: b.constant, retain: b.retain || b.persistent, init: v.init, loc: v.loc, typeAst: v.type, type: null };
        pou.vars.push(vi); pou.vmap.set(v.name.toUpperCase(), vi);
      }
    }
    for (const vi of pou.vars) vi.type = this.resolveType(vi.typeAst, scope, pou.name);
    pou.retType = pou.ast.retType ? this.resolveType(pou.ast.retType, scope, pou.name) : null;
    pou.params = pou.vars.filter((v) => ['VAR_INPUT', 'VAR_IN_OUT', 'VAR_OUTPUT'].includes(v.section));
    pou.scope = scope;
    return pou;
  }

  gvlSig(g) {
    if (g.vars) return g;
    g.vars = []; g.vmap = new Map();
    for (const b of g.ast.blocks) for (const v of b.vars) {
      const vi = { name: v.name, constant: b.constant, retain: b.retain || b.persistent, init: v.init, loc: v.loc, type: this.resolveType(v.type, null, g.name) };
      g.vars.push(vi); g.vmap.set(v.name.toUpperCase(), vi);
    }
    return g;
  }

  // ---------- Uebersetzen ----------
  build() {
    const parts = [];
    this.report = { pous: {}, types: {}, gvls: {} };
    const L = { F: {}, FB: {}, T: {}, G: {}, P: {}, meta: {} };
    // Strukturen
    for (const [up, ty] of this.types) {
      try {
        const t = this.resolveNamed(ty.name, ty.name);
        if (t.k === 'struct') parts.push({ name: ty.name, kind: 'TYPE', code: `L.T[${J(up)}] = function(){ const rt0 = rt; ${new Gen(this, null, ty.name).structFactory(t)} };` });
        this.report.types[ty.name] = { ok: true };
      } catch (e) { this.fail('types', ty.name, e, parts, `L.T[${J(up)}] = function(){ return {}; };`); }
    }
    // Bausteine
    for (const [up, pou] of this.pous) {
      try {
        this.sig(pou);
        const g = new Gen(this, pou, pou.name);
        const code = pou.kind === 'FUNCTION' ? g.genFunction() : g.genFB();
        let full = pou.kind === 'FUNCTION' ? `L.F[${J(up)}] = ${code};` : `L.FB[${J(up)}] = ${code};`;
        if (pou.kind === 'PROGRAM') full += `\nL.P[${J(up)}] = null;`;
        // Syntaxpruefung je Baustein, damit ein Fehler nicht die ganze Bibliothek blockiert
        new Function('L', 'rt', full); // eslint-disable-line no-new-func
        parts.push({ name: pou.name, kind: pou.kind, code: full });
        this.report.pous[pou.name] = { ok: true, kind: pou.kind, system: !!pou.ast.system };
      } catch (e) {
        const msg = J(`Baustein ${pou.name} konnte nicht uebersetzt werden: ${e.message}`);
        const stub = pou.kind === 'FUNCTION' ? `L.F[${J(up)}] = function(){ throw new Error(${msg}); };`
          : `L.FB[${J(up)}] = class { constructor(){ } __call(){ throw new Error(${msg}); } };`;
        this.fail('pous', pou.name, e, parts, stub);
      }
    }
    // Globale Variablen
    for (const [up, g] of this.gvls) {
      try {
        this.gvlSig(g);
        for (const v of g.vars) if (!g.ast.qualifiedOnly) this.globalsUnq.set(v.name.toUpperCase(), { gvl: g, v });
        parts.push({ name: g.name, kind: 'GVL', code: new Gen(this, null, g.name).gvlInit(g, up) });
        this.report.gvls[g.name] = { ok: true };
      } catch (e) { this.fail('gvls', g.name, e, parts, `L.G[${J(up)}] = {};`); }
    }
    this.code = parts.map((p) => p.code).join('\n');
    this.L = L;
    this.instantiate(L);
    this._built = true;
    return this;
  }

  fail(cat, name, e, parts, stub) {
    this.errors.push({ unit: e.unit || name, line: e.line, col: e.col, message: e.message, phase: 'compile' });
    this.report[cat][name] = { ok: false, error: e.message, line: e.line };
    parts.push({ name, kind: 'stub', code: stub });
  }

  instantiate(L) {
    const rt = createRuntime(this.opts.runtime);
    this.rt = rt;
    const fn = new Function('L', 'rt', this.code + '\nreturn L;'); // eslint-disable-line no-new-func
    fn(L, rt);
    for (const [up, p] of this.pous) if (p.kind === 'PROGRAM') L.P[up] = new L.FB[up]();
    return L;
  }

  // Neuer Startwert eines Typs zur Laufzeit (z. B. um eine Eingangsstruktur zurueckzusetzen)
  makeDefault(t) {
    const code = new Gen(this, null, 'default').defaultOf(t);
    return new Function('L', 'rt', `const rt0 = rt; return ${code};`)(this.L, this.rt); // eslint-disable-line no-new-func
  }

  // GVL-Objekte mit Originalnamen (fuer Node-RED global context)
  globals() {
    const out = {};
    if (!this.L) return out;
    for (const [up, g] of this.gvls) if (!g.ast.system) out[g.name] = this.L.G[up];
    return out;
  }

  // Ein Benutzerprogramm (z. B. aus dem Node-RED-Baustein) gegen die Bibliothek uebersetzen
  compileProgram(text, name = 'NodeProgram') {
    if (!this._built) this.build();
    // Eigene Datentypen im Node: TYPE ... END_TYPE vor dem Programm
    const tm = /^(\s*(?:\(\*[\s\S]*?\*\)\s*)*)((?:TYPE\b[\s\S]*?\bEND_TYPE\s*;?\s*)+)/i.exec(text);
    let typeLines = 0;
    if (tm) {
      const tsrc = tm[2];
      let tunits;
      try { tunits = parseUnit(tm[1] + tsrc, name); } catch (e) { throw e; }
      const flat = [];
      for (const u of tunits) { if (u.kind === 'multi') flat.push(...u.units); else flat.push(u); }
      for (const u of flat) {
        if (u.kind !== 'type') continue;
        const up = u.name.toUpperCase();
        const old = this.types.get(up);
        if (old && old.ast.source !== name && !old.ast.nodeLocal) throw new CompileError(`Typ ${u.name} gibt es schon in der Bibliothek`, u.loc, name);
        u.source = name; u.nodeLocal = true;
        this.types.set(up, { name: u.name, def: u.def, ast: u, resolved: null });
      }
      // Fabriken fuer die neuen Strukturen erzeugen (wie in build)
      for (const u of flat) {
        if (u.kind !== 'type') continue;
        const up = u.name.toUpperCase();
        const t = this.resolveNamed(u.name, name);
        if (t.k === 'struct') {
          const code = `L.T[${JSON.stringify(up)}] = function(){ const rt0 = rt; ${new Gen(this, null, u.name).structFactory(t)} };`;
          new Function('L', 'rt', code)(this.L, this.rt); // eslint-disable-line no-new-func
        }
      }
      typeLines = (tm[1] + tsrc).split('\n').length - 1;
      text = tm[1].replace(/[^\n]/g, ' ') + tsrc.replace(/[^\n]/g, ' ') + text.slice(tm[0].length);   // Zeilennummern erhalten
    }
    let src = text;
    if (!/^\s*(\{[^}]*\}\s*)*(FUNCTION_BLOCK|PROGRAM)\b/i.test(text)) src = `FUNCTION_BLOCK ${name}\n${text}\nEND_FUNCTION_BLOCK`;
    const lineOffset = src === text ? 0 : 1;
    let units;
    try { units = parseUnit(src, name); } catch (e) { throw shiftErr(e, lineOffset); }
    const pouAst = units.find((u) => u.kind === 'pou');
    if (!pouAst) throw new CompileError('Kein Programm gefunden', { line: 1, col: 1 }, name);
    if (units.length > 1) throw new CompileError('Im Node bitte nur ein Programm definieren', { line: 1, col: 1 }, name);
    const pou = { name: pouAst.name, ast: pouAst, kind: 'FUNCTION_BLOCK' };
    try {
      this.sig(pou);
      const code = new Gen(this, pou, pou.name).genFB();
      const Cls = new Function('L', 'rt', `return ${code};`)(this.L, this.rt); // eslint-disable-line no-new-func
      return { Class: Cls, pou, inputs: pou.vars.filter((v) => v.section === 'VAR_INPUT'), outputs: pou.vars.filter((v) => v.section === 'VAR_OUTPUT'), code };
    } catch (e) { throw shiftErr(e, lineOffset); }
  }
}

function shiftErr(e, off) { if (e.line) e.line -= off; return e; }

// ---------- Codegenerator je Baustein ----------
class Gen {
  constructor(lib, pou, unitName) {
    this.lib = lib; this.pou = pou; this.unit = unitName;
    this.tmp = 0;
    this.scope = new Map(); // NAME -> {name, type, get, set, refScalar, obj}
    this.isFn = pou && pou.kind === 'FUNCTION';
  }
  err(msg, loc) { throw new CompileError(msg, loc, this.unit); }
  t(prefix = '_t') { return `${prefix}${++this.tmp}`; }

  // Variablen im Gueltigkeitsbereich registrieren
  bindVar(vi, mode) {
    const refScalar = vi.section === 'VAR_IN_OUT' && !isObj(vi.type);
    let base;
    if (mode === 'self') base = `this.${vi.name}`;
    else base = `v_${vi.name}`;
    const e = { name: vi.name, type: vi.type, vi, refScalar };
    if (refScalar) { e.get = `${base}.get()`; e.set = (v) => `${base}.set(${v})`; e.ref = base; }
    else { e.get = base; e.set = (v) => `${base} = ${v}`; }
    if (vi.section === 'VAR_TEMP' && mode === 'self') { e.get = `v_${vi.name}`; e.set = (v) => `v_${vi.name} = ${v}`; }
    this.scope.set(vi.name.toUpperCase(), e);
  }

  defaultOf(t) {
    switch (t.k) {
      case 'elem': return t.n === 'BOOL' ? 'false' : '0';
      case 'string': return "''";
      case 'array': return `rt.makeArray(${J(t.dims)}, () => ${this.defaultOf(t.elem)})`;
      case 'struct': return `L.T[${J(t.name.toUpperCase())}]()`;
      case 'fb':
        if (t.fnAsFb) {
          const ps = t.pou.params.map((p) => ({ n: p.name, s: p.section }));
          const init = '{' + t.pou.params.map((p) => `${J(p.name)}: ${this.defaultOf(p.type)}`).join(', ') + '}';
          return `rt0.fnInst(() => L.F[${J(t.name.toUpperCase())}], ${J(ps)}, ${init})`;
        }
        return `new L.FB[${J(t.name.toUpperCase())}]()`;
      case 'enum': return String(t.values.size ? [...t.values.values()][0].v : 0);
      case 'pointer': return 'null';
      default: return '{}';
    }
  }

  initOf(t, init) {
    if (!init) return this.defaultOf(t);
    if (init.k === 'arrayinit') {
      if (t.k !== 'array') this.err('Array-Initialisierung fuer Nicht-Array', null);
      const vals = [];
      for (const it of init.items) {
        const c = it.value ? this.initOf(this.leafType(t), it.value) : this.defaultOf(this.leafType(t));
        for (let i = 0; i < it.repeat; i++) vals.push(c);
      }
      return `rt.fillArray(${this.defaultOf(t)}, [${vals.join(', ')}])`;
    }
    if (init.k === 'structinit') {
      const v = this.t('_o');
      const sets = init.fields.map((f) => {
        let ft = T_ANY, nm = f.name;
        if (t.k === 'struct') { const fi = t.fmap.get(f.name.toUpperCase()); if (!fi) this.err(`Unbekanntes Feld ${f.name}`, null); ft = fi.type; nm = fi.name; }
        else if (t.k === 'fb') { const vi = t.pou.vmap.get(f.name.toUpperCase()); if (vi) { ft = vi.type; nm = vi.name; } }
        return isObj(ft) ? `rt.copyInto(${v}.${nm}, ${this.initOf(ft, f.value)});` : `${v}.${nm} = ${this.initOf(ft, f.value)};`;
      });
      return `(() => { const ${v} = ${this.defaultOf(t)}; ${sets.join(' ')} return ${v}; })()`;
    }
    const x = this.expr(init);
    return this.coerce(t, x);
  }
  leafType(t) { while (t.k === 'array') t = t.elem; return t; }

  structFactory(st) {
    // Felder koennen sich auf vorherige Felder beziehen; daher sequentiell
    const lines = ['const o = {};'];
    for (const f of st.fields) lines.push(`o.${f.name} = ${this.initOf(f.type, f.init)};`);
    lines.push('return o;');
    return lines.join(' ');
  }

  gvlInit(g, up) {
    const lines = [`L.G[${J(up)}] = {}; (function(g){ const rt0 = rt;`];
    for (const vi of g.vars) {
      const e = { name: vi.name, type: vi.type, get: `g.${vi.name}`, set: (v) => `g.${vi.name} = ${v}` };
      lines.push(`g.${vi.name} = ${this.initOf(vi.type, vi.init)};`);
      this.scope.set(vi.name.toUpperCase(), e);
    }
    lines.push(`})(L.G[${J(up)}]);`);
    return lines.join('\n');
  }

  genFunction() {
    const pou = this.pou;
    const params = pou.params.map((v) => `p_${v.name}`);
    const lines = [];
    for (const vi of pou.vars) {
      if (vi.section === 'VAR_INPUT') {
        this.bindVar(vi, 'local');
        const cp = isObj(vi.type) ? `rt.copyInto(${this.defaultOf(vi.type)}, p_${vi.name})` : `p_${vi.name}`;
        lines.push(`let v_${vi.name} = p_${vi.name} === undefined ? ${this.initOf(vi.type, vi.init)} : ${cp};`);
      } else if (vi.section === 'VAR_IN_OUT') {
        this.bindVar(vi, 'local');
        lines.push(`let v_${vi.name} = p_${vi.name};`);
      } else {
        this.bindVar(vi, 'local');
        lines.push(`let v_${vi.name} = ${this.initOf(vi.type, vi.init)};`);
      }
    }
    const rt = pou.retType || T_ANY;
    const isStrRet = rt.k === 'string';
    this.scope.set(pou.name.toUpperCase(), { name: pou.name, type: rt, get: 'v__ret', set: (v) => `v__ret = ${v}`, isRet: true });
    lines.push(`let v__ret = ${this.defaultOf(rt)};`);
    lines.push('__body: {');
    lines.push(this.stmts(pou.ast.body));
    lines.push('}');
    for (const vi of pou.vars) if (vi.section === 'VAR_OUTPUT') lines.push(`if (p_${vi.name}) p_${vi.name}.set(v_${vi.name});`);
    lines.push(isStrRet ? 'return rt.strNul(v__ret);' : 'return v__ret;');
    return `function ${'F_' + pou.name}(rt, ${params.join(', ')}) { const rt0 = rt;\n${lines.join('\n')}\n}`;
  }

  genFB() {
    const pou = this.pou;
    const ctor = [];
    const temps = [];
    for (const vi of pou.vars) {
      this.bindVar(vi, 'self');
      if (vi.section === 'VAR_TEMP') { temps.push(vi); continue; }
      if (vi.section === 'VAR_IN_OUT') { ctor.push(`this.${vi.name} = ${isObj(vi.type) ? this.defaultOf(vi.type) : `rt0.ref(() => ${this.defaultOf(vi.type)}, () => {})`};`); continue; }
      ctor.push(`this.${vi.name} = ${this.initOf(vi.type, vi.init)};`);
    }
    const body = [];
    for (const vi of temps) body.push(`let v_${vi.name} = ${this.initOf(vi.type, vi.init)};`);
    body.push('__body: {');
    body.push(this.stmts(pou.ast.body));
    body.push('}');
    const meta = pou.vars.filter((v) => v.section !== 'VAR_TEMP').map((v) => ({ n: v.name, s: v.section, r: v.retain || undefined }));
    return `class FB_${pou.name} {\nconstructor() { const rt0 = rt; void rt0;\n${ctor.join('\n')}\n}\n__call(rt) {\n${body.join('\n')}\n}\n static get __meta() { return ${J(meta)}; }\n}`;
  }

  // ---------- Anweisungen ----------
  stmts(list) { return list.map((s) => this.stmt(s)).join('\n'); }

  stmt(s) {
    switch (s.s) {
      case 'assign': return this.assign(s.target, s.value, s.loc);
      case 'block': return this.stmts(s.body);
      case 'call': return this.callStmt(s.call);
      case 'if': {
        let out = '';
        s.branches.forEach((b, i) => {
          out += `${i ? ' else ' : ''}if (${this.cond(b.cond)}) {\n${this.stmts(b.body)}\n}`;
        });
        if (s.elseBody) out += ` else {\n${this.stmts(s.elseBody)}\n}`;
        return out;
      }
      case 'case': {
        const sel = this.expr(s.sel);
        const v = this.t('_s');
        let out = `{ const ${v} = ${sel.c};\n`;
        s.cases.forEach((c, i) => {
          const conds = c.labels.map((l) => (l.v ? `${v} === ${this.expr(l.v).c}` : `(${v} >= ${this.expr(l.lo).c} && ${v} <= ${this.expr(l.hi).c})`));
          out += `${i ? ' else ' : ''}if (${conds.join(' || ')}) {\n${this.stmts(c.body)}\n}`;
        });
        if (s.elseBody) out += s.cases.length ? ` else {\n${this.stmts(s.elseBody)}\n}` : `{\n${this.stmts(s.elseBody)}\n}`;
        return out + '\n}';
      }
      case 'for': {
        const lv = this.lval(s.v);
        const by = s.by ? this.expr(s.by).c : '1';
        const step = this.t('_b'), g = this.t('_g');
        const to = this.expr(s.to);
        return `{ const ${step} = ${by}; let ${g} = 0;\nfor (${lv.set(this.coerce(lv.t, this.expr(s.from)))}; ${step} >= 0 ? ${lv.get} <= ${to.c} : ${lv.get} >= ${to.c}; ${lv.set(`${lv.get} + ${step}`)}) {\nif (++${g} > rt.maxLoop) rt.loopErr(${J(this.unit)});\nif ((${g} & 4095) === 0 && rt.deadline) rt.wdCheck(${J(this.unit)});\n${this.stmts(s.body)}\n} }`;
      }
      case 'while': {
        const g = this.t('_g');
        return `{ let ${g} = 0;\nwhile (${this.cond(s.cond)}) {\nif (++${g} > rt.maxLoop) rt.loopErr(${J(this.unit)});\nif ((${g} & 4095) === 0 && rt.deadline) rt.wdCheck(${J(this.unit)});\n${this.stmts(s.body)}\n} }`;
      }
      case 'repeat': {
        const g = this.t('_g');
        return `{ let ${g} = 0;\ndo {\nif (++${g} > rt.maxLoop) rt.loopErr(${J(this.unit)});\nif ((${g} & 4095) === 0 && rt.deadline) rt.wdCheck(${J(this.unit)});\n${this.stmts(s.body)}\n} while (!(${this.cond(s.cond)})); }`;
      }
      case 'exit': return 'break;';
      case 'continue': return 'continue;';
      case 'return': return 'break __body;';
    }
    this.err('Unbekannte Anweisung', s.loc);
  }

  cond(e) {
    const x = this.expr(e);
    return isBool(x.t) ? x.c : `!!(${x.c})`;
  }

  assign(target, value, loc) {
    const lv = this.lval(target);
    const v = this.expr(value);
    if (lv.t.k === 'pointer' && v.t.k === 'pointer') return lv.set(v.c) + ';';
    if (lv.t.k === 'pointer') return lv.set(`rt.ptrFromNum(${v.c})`) + ';';   // Zahl -> Zeiger (Codesys V2)
    if (isObj(lv.t) && lv.t.k !== 'any') return `rt.copyInto(${lv.get}, ${v.c});`;
    if (lv.t.k === 'any' && isObj(v.t)) return `rt.copyInto(${lv.get}, ${v.c});`;
    return lv.set(this.coerce(lv.t, v, loc)) + ';';
  }

  // Wert an Zieltyp anpassen (Ueberlauf, REAL-Genauigkeit, Stringlaenge)
  coerce(t, x) {
    let c = x.c;
    if (!t || t.k === 'any') return c;
    if (x.t && x.t.k === 'pointer' && t.k === 'elem') { c = `rt.ptrNum(${c})`; x = { c, t: T('DWORD') }; }
    if (t.k === 'elem') {
      const n = t.n;
      if (n === 'BOOL') return isBool(x.t) ? c : `!!(${c})`;
      if (n === 'REAL') return isReal(x.t) && /^-?[\d.e+-]+$/i.test(c) ? String(Math.fround(Number(c))) : `Math.fround(+(${c}))`;
      if (n === 'LREAL') return isBool(x.t) ? `(+(${c}))` : c;
      if (INT_RANGE[n] || TIME_TYPES.has(n)) {
        if (x.t && x.t.k === 'elem' && x.t.n === n && x.pure) return c;
        if (/^-?\d+$/.test(c)) return String(require('./runtime').wrapInt(Number(c), n));
        return `rt.wrapInt(${c}, ${J(n)})`;
      }
      return c;
    }
    if (t.k === 'string') return isStr(x.t) ? (t.len && t.len < 255 ? `rt.strCut(${c}, ${t.len})` : c) : `String(${c})`;
    if (t.k === 'enum') return c;
    return c;
  }

  // ---------- L-Werte ----------
  lval(e) {
    switch (e.e) {
      case 'id': {
        const r = this.resolveId(e);
        if (!r.set) this.err(`'${e.name}' kann nicht beschrieben werden`, e.loc);
        return r;
      }
      case 'member': return this.member(e, true);
      case 'index': return this.index(e);
      case 'bit': {
        const b = this.lval(e.a);
        const n = elemName(b.t);
        return { t: T_BOOL, get: `rt.getBit(${b.get}, ${e.bit})`, set: (v) => b.set(`rt.setBit(${b.get}, ${e.bit}, ${v}, ${J(n)})`) };
      }
      case 'deref': {
        const p = this.expr(e.a);
        const to = p.t.k === 'pointer' ? p.t.to : T('BYTE');
        if (to.k === 'array') { let el = to.elem; while (el.k === 'array') el = el.elem; return { t: to, get: `rt.derefView(${p.c}, ${J(elemName(el))})` }; }
        if (to.k === 'struct' || to.k === 'fb') return { t: to, get: `rt.derefObj(${p.c})`, set: (v) => `rt.copyInto(rt.derefObj(${p.c}), ${v})` };
        const tn = elemName(to);
        return { t: to, get: `rt.deref(${p.c}, ${J(tn)})`, set: (v) => `rt.derefSet(${p.c}, ${J(tn)}, ${v})` };
      }
    }
    this.err('Ausdruck kann nicht beschrieben werden', e.loc);
  }

  resolveId(e) {
    const up = e.name.toUpperCase();
    const loc = this.scope.get(up);
    if (loc) return { t: loc.type, get: loc.get, set: loc.set, entry: loc, pure: true };
    const gl = this.lib.globalsUnq.get(up);
    if (gl) {
      const base = `L.G[${J(gl.gvl.name.toUpperCase())}].${gl.v.name}`;
      return { t: gl.v.type, get: base, set: gl.v.constant ? null : (v) => `${base} = ${v}`, pure: true };
    }
    // GVL ohne qualified_only, aber noch nicht registriert (Reihenfolge): direkt suchen
    for (const g of this.lib.gvls.values()) {
      this.lib.gvlSig(g);
      if (g.ast.qualifiedOnly) continue;
      const v = g.vmap.get(up);
      if (v) { const base = `L.G[${J(g.name.toUpperCase())}].${v.name}`; return { t: v.type, get: base, set: v.constant ? null : (x) => `${base} = ${x}`, pure: true }; }
    }
    const g = this.lib.gvls.get(up);
    if (g) { this.lib.gvlSig(g); return { t: { k: 'gvl', g }, get: `L.G[${J(up)}]` }; }
    const pou = this.lib.pous.get(up);
    if (pou && pou.kind === 'PROGRAM') { this.lib.sig(pou); return { t: { k: 'fb', name: pou.name, pou }, get: `L.P[${J(up)}]` }; }
    const ty = this.lib.types.get(up);
    if (ty) { const rt = this.lib.resolveNamed(ty.name, this.unit); if (rt.k === 'enum') return { t: { k: 'enumtype', en: rt }, get: 'null' }; }
    // Enum-Wert ohne Typnamen
    for (const ty2 of this.lib.types.values()) {
      if (ty2.def.k !== 'enum') continue;
      const en = this.lib.resolveNamed(ty2.name, this.unit);
      if (en.values.has(up)) return { t: en, get: String(en.values.get(up).v), pure: true };
    }
    if (this.lib.defines.has(up)) return { t: T_ANYINT, get: J(this.lib.defines.get(up)), pure: true };
    this.err(`Unbekannter Bezeichner '${e.name}'`, e.loc);
  }

  member(e, forWrite) {
    const b = this.lvalOrExpr(e.a);
    const up = e.name.toUpperCase();
    const t = b.t;
    if (t.k === 'struct') {
      const f = t.fmap.get(up);
      if (!f) this.err(`Struktur ${t.name} hat kein Feld '${e.name}'`, e.loc);
      const g = `${b.get}.${f.name}`;
      return { t: f.type, get: g, set: (v) => `${g} = ${v}`, pure: true };
    }
    if (t.k === 'fb') {
      const vi = t.pou.vmap.get(up);
      if (!vi) this.err(`Baustein ${t.name} hat keine Variable '${e.name}'`, e.loc);
      const g = `${b.get}.${vi.name}`;
      if (vi.section === 'VAR_IN_OUT' && !isObj(vi.type)) return { t: vi.type, get: `${g}.get()`, set: (v) => `${g}.set(${v})` };
      return { t: vi.type, get: g, set: (v) => `${g} = ${v}`, pure: true };
    }
    if (t.k === 'gvl') {
      const vi = t.g.vmap.get(up);
      if (!vi) this.err(`GVL ${t.g.name} hat keine Variable '${e.name}'`, e.loc);
      const g = `${b.get}.${vi.name}`;
      return { t: vi.type, get: g, set: vi.constant ? null : (v) => `${g} = ${v}`, pure: true };
    }
    if (t.k === 'enumtype') {
      const v = t.en.values.get(up);
      if (!v) this.err(`Enum ${t.en.name} hat keinen Wert '${e.name}'`, e.loc);
      return { t: t.en, get: String(v.v), pure: true };
    }
    if (t.k === 'any') {
      const g = `${b.get}[${J(e.name)}]`;
      return { t: T_ANY, get: g, set: (v) => `${g} = ${v}` };
    }
    void forWrite;
    this.err(`'.${e.name}' ist auf Typ ${typeName(t)} nicht moeglich`, e.loc);
  }

  lvalOrExpr(e) {
    if (e.e === 'id' || e.e === 'member' || e.e === 'index' || e.e === 'deref') return e.e === 'id' ? this.resolveId(e) : this.lval(e);
    return this.expr(e);
  }

  index(e) {
    const b = this.lvalOrExpr(e.a);
    let t = b.t, code = b.get;
    let k = 0;
    while (k < e.idx.length) {
      if (t.k === 'string') {
        const i = this.expr(e.idx[k]).c;
        return { t: T('BYTE'), get: `(${code}).charCodeAt(${i})` };
      }
      if (t.k !== 'array') this.err(`Index auf Nicht-Array (${typeName(t)})`, e.loc);
      for (const d of t.dims) {
        if (k >= e.idx.length) this.err('Zu wenige Indizes', e.loc);
        const i = this.expr(e.idx[k++]).c;
        code = `${code}[rt.idx(${i}, ${d.lo}, ${d.hi}, ${J(this.unit)})]`;
      }
      t = t.elem;
    }
    return { t, get: code, set: (v) => `${code} = ${v}`, pure: true };
  }

  // ---------- Ausdruecke ----------
  expr(e) {
    switch (e.e) {
      case 'lit': {
        if (typeof e.v === 'string') return { c: J(e.v), t: T_STRING, pure: true };
        if (typeof e.v === 'boolean') return { c: String(e.v), t: T_BOOL, pure: true };
        let t;
        if (e.t === 'ANY_INT') t = T_ANYINT;
        else if (e.t === 'ANY_REAL') t = T('ANY_REAL');
        else if (ELEM.has(e.t) || ALIAS[e.t]) t = T(ALIAS[e.t] || e.t);
        else t = T_ANYINT;
        let v = e.v;
        if (INT_RANGE[t.n] || TIME_TYPES.has(t.n)) v = require('./runtime').wrapInt(v, t.n);
        if (t.n === 'REAL') v = Math.fround(v);
        return { c: v < 0 ? `(${v})` : String(v), t, pure: true, lit: v };
      }
      case 'id': case 'member': case 'index': case 'bit': case 'deref': {
        const r = e.e === 'id' ? this.resolveId(e) : this.lval(e);
        return { c: r.get, t: r.t, pure: r.pure };
      }
      case 'un': {
        const a = this.expr(e.a);
        if (e.op === 'NEG') return { c: `(-(${a.c}))`, t: a.t.n === 'ANY_INT' ? T_DINT : a.t };
        if (isBool(a.t)) return { c: `(!(${a.c}))`, t: T_BOOL };
        if (isInt(a.t)) { const n = elemName(a.t); return { c: `rt.wrapInt(~(${a.c}), ${J(n)})`, t: a.t }; }
        return { c: `(!(${a.c}))`, t: T_BOOL };
      }
      case 'bin': return this.binary(e);
      case 'call': return this.callExpr(e);
    }
    this.err('Unbekannter Ausdruck', e.loc);
  }

  binary(e) {
    let a = this.expr(e.a), b = this.expr(e.b);
    const op = e.op;
    // Zeiger als Adresse (DWORD), ausser Zeiger +/- Zahl
    const pa = a.t.k === 'pointer', pb = b.t.k === 'pointer';
    if ((pa || pb) && !(pa && !pb && (op === '+' || op === '-'))) {
      if (pa) a = { c: `rt.ptrNum(${a.c})`, t: T('DWORD') };
      if (pb) b = { c: `rt.ptrNum(${b.c})`, t: T('DWORD') };
    }
    const at = a.t, bt = b.t;
    if (op === 'AND' || op === 'OR' || op === 'XOR') {
      if (isBool(at) && isBool(bt) || (isBool(at) && bt.k === 'any') || (at.k === 'any' && isBool(bt))) {
        if (op === 'XOR') return { c: `(!!(${a.c}) !== !!(${b.c}))`, t: T_BOOL };
        return { c: `(!!((${a.c}) ${op === 'AND' ? '&' : '|'} (${b.c})))`, t: T_BOOL };
      }
      const rt = this.intResult(at, bt);
      const jop = op === 'AND' ? '&' : op === 'OR' ? '|' : '^';
      return { c: `rt.wrapInt((${a.c}) ${jop} (${b.c}), ${J(elemName(rt))})`, t: rt };
    }
    if (['=', '<>', '<', '>', '<=', '>='].includes(op)) {
      const jop = op === '=' ? '===' : op === '<>' ? '!==' : op;
      let ac = a.c, bc = b.c;
      if (isBool(at) !== isBool(bt)) { ac = `(+(${ac}))`; bc = `(+(${bc}))`; }
      return { c: `((${ac}) ${jop} (${bc}))`, t: T_BOOL };
    }
    if (at.k === 'pointer' && (op === '+' || op === '-')) return { c: `rt.ptrAdd(${a.c}, ${op === '-' ? '-' : ''}(${b.c}))`, t: at };
    if (op === '**') return { c: `Math.pow(${a.c}, ${b.c})`, t: T_REAL };
    if (op === 'MOD') return { c: `rt.mod(${a.c}, ${b.c})`, t: this.intResult(at, bt) };
    // Zeitarithmetik
    if (isTimeT(at) || isTimeT(bt)) {
      if (op === '+' || op === '-') {
        const fn = op === '+' ? 'rt.tAdd' : 'rt.tSub';
        let rtT = isTimeT(at) ? at : bt;
        if (op === '-' && isTimeT(at) && isTimeT(bt) && at.n === bt.n && at.n !== 'TIME') rtT = T_TIME;
        if (op === '-' && isElem(at, 'DT') && isElem(bt, 'DATE')) rtT = T_TIME;
        return { c: `rt.wrapInt(${fn}(${a.c}, ${J(elemName(at))}, ${b.c}, ${J(elemName(bt))}), ${J(elemName(rtT))})`, t: rtT };
      }
      if (op === '*') return { c: `((${a.c}) * (${b.c}))`, t: isTimeT(at) ? at : bt };
      if (op === '/') {
        if (isTimeT(at) && isTimeT(bt)) return { c: `rt.idiv(${a.c}, ${b.c})`, t: T('UDINT') };
        return { c: `rt.idiv(${a.c}, ${b.c})`, t: at };
      }
    }
    if (isStr(at) || isStr(bt)) {
      if (op === '+') return { c: `((${a.c}) + (${b.c}))`, t: T_STRING };
    }
    let rtT;
    if (isReal(at) || isReal(bt)) rtT = (isElem(at, 'LREAL') || isElem(bt, 'LREAL')) ? T('LREAL') : T_REAL;
    else if (isInt(at) && isInt(bt)) rtT = this.intResult(at, bt);
    else if (at.k === 'any' || bt.k === 'any') rtT = T_ANY;
    else if (isBool(at) || isBool(bt)) rtT = T_DINT;
    else rtT = T_ANY;
    if (rtT.n === 'ANY_REAL') rtT = T_REAL;
    if (op === '/') {
      if (isInt(rtT)) return { c: `rt.idiv(${a.c}, ${b.c})`, t: rtT };
      if (rtT.k === 'any') return { c: `((${a.c}) / (${b.c}))`, t: T_ANY };
      return { c: `((${a.c}) / (${b.c}))`, t: rtT };
    }
    // 32-Bit-Ganzzahlen laufen wie auf der SPS schon im Ausdruck ueber (z. B. DWORD-Differenzen bei Zeitstempeln)
    if (isInt(rtT) && ['DINT', 'UDINT', 'DWORD'].includes(rtT.n)) return { c: `rt.wrapInt((${a.c}) ${op} (${b.c}), ${J(rtT.n)})`, t: rtT };
    return { c: `((${a.c}) ${op} (${b.c}))`, t: rtT };
  }

  intResult(a, b) {
    if (!isInt(a)) return isInt(b) ? (b.n === 'ANY_INT' ? T_DINT : b) : T_DINT;
    if (!isInt(b)) return a.n === 'ANY_INT' ? T_DINT : a;
    if (a.n === 'ANY_INT' && b.n === 'ANY_INT') return T_DINT;
    if (a.n === 'ANY_INT') return b;
    if (b.n === 'ANY_INT') return a;
    return intRank(a.n) >= intRank(b.n) ? a : b;
  }

  // ---------- Aufrufe ----------
  calleeInfo(e) {
    const c = e.callee;
    if (c.e === 'id') {
      const up = c.name.toUpperCase();
      const loc = this.scope.get(up);
      if (loc && !loc.isRet && loc.type.k === 'fb') return { kind: 'fbinst', inst: { get: loc.get }, t: loc.type };
      if (loc && !loc.isRet && loc.type.k === 'any') return { kind: 'anyinst', inst: { get: loc.get } };
      const pou = this.lib.pous.get(up);
      if (pou && pou.kind === 'FUNCTION') return { kind: 'func', pou: this.lib.sig(pou) };
      if (pou && pou.kind === 'PROGRAM') { this.lib.sig(pou); return { kind: 'fbinst', inst: { get: `L.P[${J(up)}]` }, t: { k: 'fb', name: pou.name, pou } }; }
      const gl = this.lib.globalsUnq.get(up);
      if (gl && gl.v.type.k === 'fb') return { kind: 'fbinst', inst: { get: `L.G[${J(gl.gvl.name.toUpperCase())}].${gl.v.name}` }, t: gl.v.type };
      return { kind: 'builtin', name: up };
    }
    const r = this.lval(c);
    if (r.t.k === 'fb') return { kind: 'fbinst', inst: r, t: r.t };
    if (r.t.k === 'any') return { kind: 'anyinst', inst: r };
    this.err('Aufruf auf Nicht-Baustein', e.loc);
  }

  callStmt(e) {
    const ci = this.calleeInfo(e);
    if (ci.kind === 'fbinst') return this.fbCall(ci, e);
    if (ci.kind === 'anyinst') return `${ci.inst.get}.__call ? ${ci.inst.get}.__call(rt) : undefined; /* unbekannter Typ */`;
    return this.callExpr(e).c + ';';
  }

  fbCall(ci, e) {
    const pou = ci.t.pou;
    const f = this.t('_f');
    const lines = [`{ const ${f} = ${ci.inst.get};`];
    const posParams = pou.vars.filter((v) => v.section === 'VAR_INPUT' || v.section === 'VAR_IN_OUT');
    const after = [];
    e.args.forEach((a, i) => {
      let vi;
      if (a.name) { vi = pou.vmap.get(a.name.toUpperCase()); if (!vi) this.err(`${pou.name} hat keinen Parameter '${a.name}'`, e.loc); }
      else { vi = posParams[i]; if (!vi) this.err(`Zu viele Parameter fuer ${pou.name}`, e.loc); }
      if (a.out) {
        if (!a.value) return;
        const tgt = this.lval(a.value);
        let src = { c: `${f}.${vi.name}`, t: vi.type };
        if (a.negate) src = { c: `!${f}.${vi.name}`, t: T_BOOL };
        after.push(isObj(tgt.t) ? `rt.copyInto(${tgt.get}, ${src.c});` : tgt.set(this.coerce(tgt.t, src)) + ';');
        return;
      }
      if (vi.section === 'VAR_IN_OUT') {
        if (isObj(vi.type)) lines.push(`${f}.${vi.name} = ${this.lvalOrExpr(a.value).get};`);
        else lines.push(`${f}.${vi.name} = ${this.mkRef(a.value, vi.type)};`);
        return;
      }
      const v = this.expr(a.value);
      if (isObj(vi.type)) lines.push(`rt.copyInto(${f}.${vi.name}, ${v.c});`);
      else lines.push(`${f}.${vi.name} = ${this.coerce(vi.type, v)};`);
    });
    lines.push(`${f}.__call(rt);`);
    lines.push(...after);
    lines.push('}');
    return lines.join('\n');
  }

  mkRef(e, t) {
    if (e.e === 'id') {
      const loc = this.scope.get(e.name.toUpperCase());
      if (loc && loc.refScalar) return loc.ref;
    }
    let lv;
    try { lv = this.lval(e); } catch (err) {
      // Ausdruck statt Variable: schreibgeschuetzte Referenz
      const x = this.expr(e);
      return `rt.ref(() => (${x.c}), () => {}, ${J(elemName(t))})`;
    }
    return `rt.ref(() => ${lv.get}, (_v) => { ${lv.set('_v')}; }, ${J(elemName(lv.t))})`;
  }

  callExpr(e) {
    const ci = this.calleeInfo(e);
    if (ci.kind === 'fbinst' || ci.kind === 'anyinst') this.err('Funktionsbaustein-Aufruf ist kein Ausdruck', e.loc);
    if (ci.kind === 'func') {
      const pou = ci.pou;
      const args = new Array(pou.params.length).fill('undefined');
      let pos = 0;
      for (const a of e.args) {
        let k;
        if (a.name) { k = pou.params.findIndex((p) => p.name.toUpperCase() === a.name.toUpperCase()); if (k < 0) this.err(`${pou.name} hat keinen Parameter '${a.name}'`, e.loc); }
        else {
          // positionell: nur Ein- und Durchgangsparameter
          while (pos < pou.params.length && pou.params[pos].section === 'VAR_OUTPUT') pos++;
          k = pos++;
          if (k >= pou.params.length) this.err(`Zu viele Parameter fuer ${pou.name}`, e.loc);
        }
        const p = pou.params[k];
        if (p.section === 'VAR_OUTPUT') { if (a.value) args[k] = this.mkRef(a.value, p.type); continue; }
        if (p.section === 'VAR_IN_OUT') { args[k] = isObj(p.type) ? this.lvalOrExpr(a.value).get : this.mkRef(a.value, p.type); continue; }
        const v = this.expr(a.value);
        args[k] = isObj(p.type) ? v.c : this.coerce(p.type, v);
      }
      while (args.length && args[args.length - 1] === 'undefined') args.pop();
      return { c: `L.F[${J(pou.name.toUpperCase())}](rt${args.length ? ', ' + args.join(', ') : ''})`, t: pou.retType || T_ANY };
    }
    return this.builtin(ci.name, e);
  }

  builtin(name, e) {
    const args = e.args.map((a) => a.value);
    const X = (i) => this.expr(args[i]);
    const need = (n) => { if (args.length < n) this.err(`${name} braucht ${n} Parameter`, e.loc); };
    let m = /^([A-Z_]+?)_TO_([A-Z_]+)$/.exec(name);
    if (m) {
      let from = ALIAS[m[1]] || m[1], to = ALIAS[m[2]] || m[2];
      if ((ELEM.has(from) || from === 'STRING' || from === 'WSTRING') && (ELEM.has(to) || to === 'STRING' || to === 'WSTRING')) {
        need(1);
        const x = X(0);
        const tt = to === 'STRING' || to === 'WSTRING' ? T_STRING : T(to);
        return { c: `rt.convert(${x.c}, ${J(from)}, ${J(to)})`, t: tt };
      }
    }
    m = /^TO_([A-Z_]+)$/.exec(name);
    if (m && (ELEM.has(ALIAS[m[1]] || m[1]) || m[1] === 'STRING')) {
      const to = ALIAS[m[1]] || m[1];
      const x = X(0);
      return { c: `rt.convert(${x.c}, ${J(elemName(x.t))}, ${J(to)})`, t: to === 'STRING' ? T_STRING : T(to) };
    }
    const realFn = { SQRT: 'Math.sqrt', LN: 'Math.log', LOG: 'Math.log10', EXP: 'Math.exp', SIN: 'Math.sin', COS: 'Math.cos', TAN: 'Math.tan', ASIN: 'Math.asin', ACOS: 'Math.acos', ATAN: 'Math.atan' };
    if (realFn[name]) { need(1); const x = X(0); return { c: `${realFn[name]}(${x.c})`, t: isElem(x.t, 'LREAL') ? x.t : T_REAL }; }
    switch (name) {
      case 'ABS': { need(1); const x = X(0); return { c: `Math.abs(${x.c})`, t: x.t }; }
      case 'EXPT': { need(2); return { c: `Math.pow(${X(0).c}, ${X(1).c})`, t: T_REAL }; }
      case 'TRUNC': case 'TRUNC_INT': { need(1); return { c: `Math.trunc(${X(0).c})`, t: name === 'TRUNC' ? T_DINT : T('INT') }; }
      case 'MAX': case 'MIN': {
        need(2);
        const xs = args.map((a) => this.expr(a));
        let t = xs.find((x) => !(x.t.n === 'ANY_INT' || x.t.n === 'ANY_REAL'));
        t = t ? t.t : (xs.some((x) => x.t.n === 'ANY_REAL') ? T_REAL : T_DINT);
        return { c: `Math.${name.toLowerCase()}(${xs.map((x) => x.c).join(', ')})`, t };
      }
      case 'LIMIT': { need(3); const mn = X(0), x = X(1), mx = X(2); const t = x.t.n === 'ANY_INT' ? (mn.t.n !== 'ANY_INT' ? mn.t : T_DINT) : x.t; return { c: `Math.min(Math.max(${x.c}, ${mn.c}), ${mx.c})`, t }; }
      case 'SEL': { need(3); const a = X(1), b = X(2); return { c: `((${X(0).c}) ? (${b.c}) : (${a.c}))`, t: a.t.n === 'ANY_INT' ? b.t : a.t }; }
      case 'MUX': { need(2); const xs = args.slice(1).map((a) => this.expr(a)); return { c: `([${xs.map((x) => x.c).join(', ')}][${X(0).c}])`, t: xs[0].t }; }
      case 'MOVE': { need(1); return X(0); }
      case 'SHL': case 'SHR': case 'ROL': case 'ROR': {
        need(2); const x = X(0); const t = x.t.n === 'ANY_INT' ? T('DWORD') : x.t;
        return { c: `rt.${name.toLowerCase()}(${x.c}, ${X(1).c}, ${J(elemName(t))})`, t };
      }
      case 'TIME': if (args.length === 0) return { c: 'rt.now()', t: T_TIME }; break;
      // Erweiterungen: Systemzeit (lokal) und Wochentag (1 = Montag ... 7 = Sonntag)
      case 'NOW': return { c: 'rt.nowDT()', t: T('DT') };
      case 'WEEKDAY': need(1); return { c: `rt.weekday(${X(0).c})`, t: T('INT') };
      case 'ADR': {
        need(1);
        const lv = this.lval(args[0]);
        let tn;
        if (lv.t.k === 'string') tn = 'STRING';
        else if (lv.t.k === 'array') { let el = lv.t.elem; while (el.k === 'array') el = el.elem; tn = 'ARRAY:' + elemName(el); }
        else if (lv.t.k === 'elem') tn = elemName(lv.t);
        else tn = 'STRUCT';
        const owner = /^this\./.test(lv.get) ? 'this' : 'null';
        return { c: `rt.adr(() => ${lv.get}, (_v) => { ${lv.set ? lv.set('_v') : ''}; }, ${J(tn)}, ${owner}, ${J(this.unit + ':' + lv.get)})`, t: { k: 'pointer', to: lv.t } };
      }
      case 'SIZEOF': {
        need(1);
        let st; try { st = this.lvalOrExpr(args[0]).t; } catch (e) { st = this.resolveTypeExpr ? null : null; }
        if (!st && args[0].e === 'id') { const ty = this.lib.types.get(args[0].name.toUpperCase()); if (ty) st = this.lib.resolveNamed(ty.name, this.unit); }
        return { c: String(sizeOfType(st)), t: T('UDINT') };
      }
      case 'LEN': need(1); return { c: `rt.strf.LEN(${X(0).c})`, t: T('INT') };
      case 'LEFT': case 'RIGHT': need(2); return { c: `rt.strf.${name}(${X(0).c}, ${X(1).c})`, t: T_STRING };
      case 'MID': need(3); return { c: `rt.strf.MID(${X(0).c}, ${X(1).c}, ${X(2).c})`, t: T_STRING };
      case 'CONCAT': need(2); return { c: `rt.strf.CONCAT(${args.map((a) => this.expr(a).c).join(', ')})`, t: T_STRING };
      case 'INSERT': need(3); return { c: `rt.strf.INSERT(${X(0).c}, ${X(1).c}, ${X(2).c})`, t: T_STRING };
      case 'DELETE': need(3); return { c: `rt.strf.DELETE(${X(0).c}, ${X(1).c}, ${X(2).c})`, t: T_STRING };
      case 'REPLACE': need(4); return { c: `rt.strf.REPLACE(${X(0).c}, ${X(1).c}, ${X(2).c}, ${X(3).c})`, t: T_STRING };
      case 'FIND': need(2); return { c: `rt.strf.FIND(${X(0).c}, ${X(1).c})`, t: T('INT') };
    }
    this.err(`Unbekannte Funktion oder Baustein '${e.callee.name || name}'`, e.loc);
  }
}

module.exports = { Library, CompileError, StError };
