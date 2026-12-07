'use strict';
// CFC (Continuous Function Chart) -> Structured Text
//
// Ein CFC-Plan ist ein JSON-Objekt:
// {
//   format: 'st-cfc/1',
//   pou: { name: 'FB_Pumpe', kind: 'FUNCTION_BLOCK' | 'FUNCTION' | 'PROGRAM', returnType: 'REAL' },
//   decl: 'VAR_INPUT ... END_VAR ...',              // Deklaration wie in einem ST-Baustein
//   elements: [ { id, type, x, y, ... } ],
//   links: [ { from: [id, pin], to: [id, pin], negate } ]
// }
// Elementtypen: input (expr), output (expr), box (call, instance, order, params, inputs, type),
// mark-source / mark-sink (name), comment (text).
// Der Generator erzeugt einen normalen ST-Baustein und eine Zuordnung Zeile -> Element.

const { parseUnit } = require('./parser');

const UP = (s) => String(s).toUpperCase();
const named = (n) => ({ k: 'named', name: n });
const ID_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SIMPLE_RE = /^[A-Za-z0-9_.#]+$/;
const paren = (s) => (SIMPLE_RE.test(s) ? s : `(${s})`);
const TEMP = (id) => `_cfc_${id}`;

const CMP = { GT: '>', GE: '>=', LT: '<', LE: '<=', EQ: '=', NE: '<>' };
const INFIX_N = { AND: 'AND', OR: 'OR', XOR: 'XOR', ADD: '+', MUL: '*' };
const INFIX_2 = { SUB: '-', DIV: '/', MOD: 'MOD' };
const REAL_FN = new Set(['SQRT', 'LN', 'LOG', 'EXP', 'SIN', 'COS', 'TAN', 'ASIN', 'ACOS', 'ATAN']);
const ELEM_NAMES = new Set(['BOOL', 'BYTE', 'WORD', 'DWORD', 'LWORD', 'SINT', 'USINT', 'INT', 'UINT', 'DINT', 'UDINT', 'LINT', 'ULINT',
  'REAL', 'LREAL', 'TIME', 'LTIME', 'TOD', 'TIME_OF_DAY', 'DATE', 'DT', 'DATE_AND_TIME', 'STRING', 'WSTRING']);
const OP_NAMES = ['AND', 'OR', 'XOR', 'NOT', 'ADD', 'SUB', 'MUL', 'DIV', 'MOD', 'GT', 'GE', 'LT', 'LE', 'EQ', 'NE',
  'SEL', 'MUX', 'LIMIT', 'MAX', 'MIN', 'MOVE', 'ABS', 'TRUNC', 'EXPT', ...REAL_FN];

// Erster bekannter Typ; reine Literale werden zu DINT bzw. REAL
function firstType(types) {
  let anyReal = false, anyInt = false;
  for (const t of types) {
    if (!t) continue;
    if (t.k === 'named' && t.name === 'ANY_REAL') { anyReal = true; continue; }
    if (t.k === 'named' && t.name === 'ANY_INT') { anyInt = true; continue; }
    return t;
  }
  if (anyReal) return named('REAL');
  if (anyInt) return named('DINT');
  return null;
}

// Operatoren und eingebaute Funktionen: Pins, Code und Ergebnistyp
function opInfo(call, el) {
  const c = UP(call);
  const n = Math.max(2, Number(el && el.inputs) || 2);
  const range = (pre, from, cnt) => Array.from({ length: cnt }, (_, i) => `${pre}${from + i}`);
  if (INFIX_N[c]) return { inputs: range('IN', 1, n), gen: (a) => a.map(paren).join(` ${INFIX_N[c]} `), result: (t) => firstType(t) };
  if (INFIX_2[c]) return { inputs: ['IN1', 'IN2'], gen: (a) => `${paren(a[0])} ${INFIX_2[c]} ${paren(a[1])}`, result: (t) => firstType(t) };
  if (CMP[c]) return { inputs: ['IN1', 'IN2'], gen: (a) => `${paren(a[0])} ${CMP[c]} ${paren(a[1])}`, result: () => named('BOOL') };
  switch (c) {
    case 'NOT': return { inputs: ['IN'], gen: (a) => `NOT ${paren(a[0])}`, result: (t) => firstType(t) };
    case 'MOVE': return { inputs: ['IN'], gen: (a) => a[0], result: (t) => firstType(t) };
    case 'ABS': return { inputs: ['IN'], gen: (a) => `ABS(${a[0]})`, result: (t) => firstType(t) };
    case 'TRUNC': return { inputs: ['IN'], gen: (a) => `TRUNC(${a[0]})`, result: () => named('DINT') };
    case 'EXPT': return { inputs: ['IN1', 'IN2'], gen: (a) => `EXPT(${a[0]}, ${a[1]})`, result: () => named('REAL') };
    case 'SEL': return { inputs: ['G', 'IN0', 'IN1'], gen: (a) => `SEL(${a.join(', ')})`, result: (t) => firstType(t.slice(1)) };
    case 'MUX': return { inputs: ['K', ...range('IN', 0, n)], gen: (a) => `MUX(${a.join(', ')})`, result: (t) => firstType(t.slice(1)) };
    case 'LIMIT': return { inputs: ['MN', 'IN', 'MX'], gen: (a) => `LIMIT(${a.join(', ')})`, result: (t) => firstType([t[1], t[0], t[2]]) };
    case 'MAX': case 'MIN': return { inputs: range('IN', 1, n), gen: (a) => `${c}(${a.join(', ')})`, result: (t) => firstType(t) };
  }
  if (REAL_FN.has(c)) return { inputs: ['IN'], gen: (a) => `${c}(${a[0]})`, result: (t) => (t[0] && t[0].name === 'LREAL' ? named('LREAL') : named('REAL')) };
  const m = /^(?:[A-Z_]+?_)?TO_([A-Z_]+)$/.exec(c);
  if (m && ELEM_NAMES.has(m[1])) return { inputs: ['IN'], gen: (a) => `${c}(${a[0]})`, result: () => (m[1] === 'STRING' ? { k: 'string' } : named(m[1])) };
  return null;
}

// Typ-AST als ST-Text (fuer die Deklaration versteckter Variablen)
function typeText(t) {
  if (!t) return null;
  if (t.k === 'named') return t.name === 'ANY_INT' ? 'DINT' : t.name === 'ANY_REAL' ? 'REAL' : t.name;
  if (t.k === 'string') return (t.wide ? 'WSTRING' : 'STRING') + (t.len && t.len.e === 'lit' ? `(${t.len.v})` : '');
  if (t.k === 'pointer') { const s = typeText(t.to); return s && `POINTER TO ${s}`; }
  if (t.k === 'array') {
    const dims = t.dims.map((d) => (d.lo.e === 'lit' && d.hi.e === 'lit' ? `${d.lo.v}..${d.hi.v}` : null));
    const el = typeText(t.elem);
    return dims.every(Boolean) && el ? `ARRAY[${dims.join(', ')}] OF ${el}` : null;
  }
  return null;
}

function parseDeclUnit(kind, name, returnType, decl) {
  const header = kind === 'FUNCTION' ? `FUNCTION ${name} : ${returnType}` : `${kind} ${name}`;
  const units = parseUnit(`${header}\n${decl || ''}\nEND_${kind}`, name);
  const u = units.find((x) => x.kind === 'pou');
  if (!u) throw new Error('Keine Deklaration gefunden');
  if (u.body && u.body.length) throw new Error('Die Deklaration darf keine Anweisungen enthalten');
  return u;
}

// Schnittstelle aus einem POU-AST
function ifaceOf(ast) {
  const f = { name: ast.name, kind: ast.pouType, inputs: [], outputs: [], inouts: [], vars: new Map(), ret: ast.retType || null };
  for (const b of ast.blocks) for (const v of b.vars) {
    const vi = { name: v.name, type: v.type, init: v.init, section: b.section };
    f.vars.set(UP(v.name), vi);
    if (b.section === 'VAR_INPUT') f.inputs.push(vi);
    else if (b.section === 'VAR_OUTPUT') f.outputs.push(vi);
    else if (b.section === 'VAR_IN_OUT') f.inouts.push(vi);
  }
  return f;
}

// Zugriff auf Bausteine, Typen und GVLs der Bibliothek sowie auf andere CFC-Plaene
function makeResolver(lib, plans) {
  const planIfaces = new Map();
  for (const p of plans || []) {
    const pou = p && p.pou;
    if (!pou || !pou.name) continue;
    try { planIfaces.set(UP(pou.name), ifaceOf(parseDeclUnit(pou.kind || 'FUNCTION_BLOCK', pou.name, pou.returnType, p.decl))); } catch (e) { /* Fehler meldet der Generator dieses Plans */ }
  }
  const globals = new Map();
  const gvls = new Map();
  if (lib) for (const g of lib.gvls.values()) {
    const vars = new Map();
    for (const b of g.ast.blocks) for (const v of b.vars) vars.set(UP(v.name), v.type);
    gvls.set(UP(g.name), vars);
    if (!g.ast.qualifiedOnly) for (const [k, t] of vars) if (!globals.has(k)) globals.set(k, t);
  }
  return {
    iface(name) {
      const up = UP(name);
      if (planIfaces.has(up)) return planIfaces.get(up);
      const p = lib && lib.pous.get(up);
      return p ? ifaceOf(p.ast) : null;
    },
    typeDef(name) { const t = lib && lib.types.get(UP(name)); return t ? t.def : null; },
    global(name) { return globals.get(UP(name)) || null; },
    gvl(name) { return gvls.get(UP(name)) || null; },
  };
}

// Typ eines ST-Ausdrucks, soweit statisch bestimmbar
function typeOfExpr(e, scope, R) {
  if (!e) return null;
  const deref = (t) => {
    let guard = 0;
    while (t && t.k === 'named' && guard++ < 20) {
      const d = R.typeDef(t.name);
      if (d && d.k === 'alias') { t = d.type; continue; }
      break;
    }
    return t;
  };
  switch (e.e) {
    case 'lit': {
      if (typeof e.v === 'boolean') return named('BOOL');
      if (e.t === 'STRING') return { k: 'string' };
      return e.t ? named(e.t) : null;
    }
    case 'id': {
      const v = scope.get(UP(e.name));
      if (v) return deref(v.type);
      return deref(R.global(e.name));
    }
    case 'member': {
      if (e.a.e === 'id' && !scope.has(UP(e.a.name))) {
        const g = R.gvl(e.a.name);
        if (g) return deref(g.get(UP(e.name)) || null);
      }
      const base = typeOfExpr(e.a, scope, R);
      if (!base || base.k !== 'named') return null;
      const d = R.typeDef(base.name);
      if (d && d.k === 'struct') { const f = d.fields.find((x) => UP(x.name) === UP(e.name)); return f ? deref(f.type) : null; }
      const fi = R.iface(base.name);
      if (fi) { const v = fi.vars.get(UP(e.name)); return v ? deref(v.type) : null; }
      return null;
    }
    case 'index': {
      const base = typeOfExpr(e.a, scope, R);
      return base && base.k === 'array' ? deref(base.elem) : null;
    }
    case 'un': return e.op === 'NOT' || e.op === 'NEG' ? typeOfExpr(e.a, scope, R) : null;
    case 'bin': {
      if (['=', '<>', '<', '>', '<=', '>='].includes(e.op)) return named('BOOL');
      return firstType([typeOfExpr(e.a, scope, R), typeOfExpr(e.b, scope, R)]);
    }
    case 'call': {
      const name = e.callee && e.callee.e === 'id' ? e.callee.name : null;
      if (!name) return null;
      const op = opInfo(name);
      if (op) return op.result((e.args || []).map((a) => typeOfExpr(a.value, scope, R)));
      const fi = R.iface(name);
      return fi && fi.kind === 'FUNCTION' ? deref(fi.ret) : null;
    }
  }
  return null;
}

function parseExpr(text, unit) {
  const u = parseUnit(`FUNCTION_BLOCK __CFC_E\n__cfc_e := ${text};\nEND_FUNCTION_BLOCK`, unit);
  const s = u[0] && u[0].body && u[0].body[0];
  if (!s || s.s !== 'assign' || u[0].body.length !== 1) throw new Error('Ausdruck erwartet');
  return s.value;
}
function parseTarget(text, unit) {
  const u = parseUnit(`FUNCTION_BLOCK __CFC_E\n${text} := 0;\nEND_FUNCTION_BLOCK`, unit);
  const s = u[0] && u[0].body && u[0].body[0];
  if (!s || s.s !== 'assign' || u[0].body.length !== 1 || !['id', 'member', 'index', 'deref'].includes(s.target.e)) throw new Error('Variable erwartet');
  return s.target;
}

const byPos = (a, b) => (a.y || 0) - (b.y || 0) || (a.x || 0) - (b.x || 0);

// Verbindungen aufloesen: Ziel-Pin -> Quelle, Verbindungsmarken ersetzt
function resolveLinks(plan, onError) {
  const err = onError || (() => {});
  const els = new Map((plan.elements || []).map((e) => [e.id, e]));
  const drivers = new Map();
  for (const l of plan.links || []) {
    if (!l || !Array.isArray(l.from) || !Array.isArray(l.to)) { err('Ungueltige Verbindung', null); continue; }
    const key = `${l.to[0]}|${UP(l.to[1])}`;
    if (drivers.has(key)) { err(`Eingang ${l.to[1]} hat mehr als eine Verbindung`, l.to[0], l.to[1]); continue; }
    drivers.set(key, { id: l.from[0], pin: UP(l.from[1]), negate: !!l.negate });
  }
  const sources = new Map();
  for (const e of els.values()) {
    if (e.type !== 'mark-source') continue;
    const nm = UP(e.name || '');
    if (!nm) { err('Verbindungsmarke ohne Namen', e.id); continue; }
    if (sources.has(nm)) { err(`Verbindungsmarke ${e.name} gibt es mehrfach als Quelle`, e.id); continue; }
    sources.set(nm, e.id);
  }
  const follow = (d, depth = 0) => {
    const src = els.get(d.id);
    if (!src || src.type !== 'mark-sink') return d;
    const sid = sources.get(UP(src.name || ''));
    if (!sid) { err(`Zur Verbindungsmarke ${src.name} fehlt die Quelle`, src.id); return null; }
    const inner = drivers.get(`${sid}|IN`);
    if (!inner) { err(`Verbindungsmarke ${src.name} hat keinen Eingang`, sid); return null; }
    if (depth > 50) { err(`Verbindungsmarke ${src.name} verweist auf sich selbst`, src.id); return null; }
    const r = follow(inner, depth + 1);
    return r && { id: r.id, pin: r.pin, negate: r.negate !== d.negate };
  };
  const out = new Map();
  for (const [k, d] of drivers) {
    const t = els.get(k.split('|')[0]);
    if (t && t.type === 'mark-source') continue;
    const r = follow(d);
    if (r) out.set(k, r);
  }
  return out;
}

// Abarbeitungsnummern neu setzen: 'position' (oben links zuerst) oder 'dataflow' (nach Datenfluss)
function renumber(plan, mode = 'dataflow') {
  const p = JSON.parse(JSON.stringify(plan));
  const boxes = (p.elements || []).filter((e) => e.type === 'box');
  const cur = (e) => (Number.isFinite(e.order) ? e.order : Infinity);
  const prio = (a, b) => cur(a) - cur(b) || byPos(a, b);
  let seq;
  if (mode === 'position') seq = boxes.slice().sort(byPos);
  else {
    const drivers = resolveLinks(p);
    const ids = new Set(boxes.map((b) => b.id));
    const deps = new Map(boxes.map((b) => [b.id, new Set()]));
    for (const [k, d] of drivers) {
      const to = k.split('|')[0];
      if (ids.has(to) && ids.has(d.id) && to !== d.id) deps.get(to).add(d.id);
    }
    seq = [];
    const done = new Set();
    const rest = boxes.slice().sort(prio);
    while (rest.length) {
      // naechster Baustein ohne offene Abhaengigkeiten; bei Rueckkopplung der mit der kleinsten Nummer
      let i = rest.findIndex((b) => [...deps.get(b.id)].every((d) => done.has(d)));
      if (i < 0) i = 0;
      const b = rest.splice(i, 1)[0];
      seq.push(b); done.add(b.id);
    }
  }
  seq.forEach((b, i) => { b.order = i + 1; });
  return p;
}

function nextOrder(plan) {
  return (plan.elements || []).reduce((m, e) => (e.type === 'box' && Number.isFinite(e.order) ? Math.max(m, e.order) : m), 0) + 1;
}

// ---------- Generator ----------
function generate(plan, opts = {}) {
  const errors = [], warnings = [];
  const E = (message, element, pin) => errors.push({ message, element: element || null, pin: pin || null });
  const W = (message, element, pin) => warnings.push({ message, element: element || null, pin: pin || null });
  const R = opts.resolver || makeResolver(opts.library, opts.plans);
  const pou = (plan && plan.pou) || {};
  const name = pou.name;
  const kind = UP(pou.kind || 'FUNCTION_BLOCK');
  const result = { ok: false, name, kind, st: null, map: {}, errors, warnings, order: [] };
  if (!plan || typeof plan !== 'object') { E('Kein CFC-Plan'); return result; }
  if (plan.format && plan.format !== 'st-cfc/1') E(`Unbekanntes Format ${plan.format}`);
  if (!name || !ID_RE.test(name)) { E('Ungueltiger Bausteinname'); return result; }
  if (!['FUNCTION_BLOCK', 'FUNCTION', 'PROGRAM'].includes(kind)) { E(`Unbekannte Bausteinart ${pou.kind}`); return result; }
  if (kind === 'FUNCTION' && !pou.returnType) { E('Funktion ohne Rueckgabetyp'); return result; }

  // Deklaration
  const decl = String(plan.decl || '').replace(/\s+$/, '');
  let own;
  try { own = ifaceOf(parseDeclUnit(kind, name, pou.returnType, decl)); } catch (e) {
    errors.push({ message: `Deklaration: ${e.message}`, element: 'decl', pin: null, line: e.line ? e.line - 1 : undefined });
    return result;
  }
  const scope = new Map(own.vars);
  if (kind === 'FUNCTION') scope.set(UP(name), { name, type: own.ret, section: 'RETURN' });

  // Elemente pruefen
  const els = new Map();
  for (const e of plan.elements || []) {
    if (!e || e.id == null) { E('Element ohne ID'); continue; }
    const id = String(e.id);
    if (!/^[A-Za-z0-9_-]+$/.test(id)) { E(`Ungueltige Element-ID ${id}`, id); continue; }
    if (els.has(id)) { E(`Element-ID ${id} ist doppelt`, id); continue; }
    els.set(id, Object.assign({}, e, { id }));
  }
  const sid = (id) => id.replace(/[^A-Za-z0-9_]/g, '_');

  // Pins und Bedeutung je Element
  const info = new Map();
  const autoVars = [];
  const usedInst = new Map();
  for (const e of els.values()) {
    switch (e.type) {
      case 'input': {
        let ast = null;
        try { ast = parseExpr(String(e.expr || '').trim(), name); } catch (x) { E(`Eingang: ${x.message}`, e.id); }
        info.set(e.id, { inputs: [], outputs: ['OUT'], expr: String(e.expr || '').trim(), ast });
        break;
      }
      case 'output':
        try { parseTarget(String(e.expr || '').trim(), name); } catch (x) { E(`Ausgang: ${x.message}`, e.id); }
        info.set(e.id, { inputs: ['IN'], outputs: [] });
        break;
      case 'mark-source': info.set(e.id, { inputs: ['IN'], outputs: [] }); break;
      case 'mark-sink': info.set(e.id, { inputs: [], outputs: ['OUT'] }); break;
      case 'comment': info.set(e.id, { inputs: [], outputs: [] }); break;
      case 'box': {
        const call = String(e.call || '').trim();
        if (!call) { E('Box ohne Typ', e.id); info.set(e.id, { inputs: [], outputs: [], bad: true }); break; }
        const op = opInfo(call, e);
        if (op && !R.iface(call)) { info.set(e.id, { kind: 'op', op, inputs: op.inputs, outputs: ['OUT'], temp: TEMP(sid(e.id)) }); break; }
        const fi = R.iface(call);
        if (!fi) { E(`Unbekannter Baustein ${call}`, e.id); info.set(e.id, { inputs: [], outputs: [], bad: true }); break; }
        if (UP(fi.name) === UP(name)) { E(`${name} kann sich nicht selbst aufrufen`, e.id); info.set(e.id, { inputs: [], outputs: [], bad: true }); break; }
        if (fi.kind === 'FUNCTION') {
          info.set(e.id, { kind: 'fn', fi, inputs: [...fi.inputs, ...fi.inouts].map((v) => v.name), outputs: ['OUT'], temp: TEMP(sid(e.id)) });
          break;
        }
        if (fi.kind !== 'FUNCTION_BLOCK') { E(`${fi.name} ist ein Programm und kann nicht als Box verwendet werden`, e.id); info.set(e.id, { inputs: [], outputs: [], bad: true }); break; }
        let inst = e.instance && String(e.instance).trim();
        if (inst) {
          const v = scope.get(UP(inst));
          if (!v) E(`Instanz ${inst} ist nicht deklariert`, e.id);
          else if (!(v.type && v.type.k === 'named' && UP(v.type.name) === UP(fi.name))) E(`Instanz ${inst} hat nicht den Typ ${fi.name}`, e.id);
          else if (!['VAR', 'VAR_STAT'].includes(v.section)) E(`Instanz ${inst} muss unter VAR deklariert sein`, e.id);
          if (kind === 'FUNCTION') W(`Instanz ${inst} in einer Funktion behaelt ihren Zustand nicht`, e.id);
        } else {
          inst = TEMP(sid(e.id));
          autoVars.push({ name: inst, type: fi.name });
          scope.set(UP(inst), { name: inst, type: named(fi.name), section: 'VAR' });
        }
        if (usedInst.has(UP(inst))) E(`Instanz ${inst} wird von mehreren Boxen verwendet`, e.id);
        usedInst.set(UP(inst), e.id);
        info.set(e.id, { kind: 'fb', fi, inst, inputs: [...fi.inputs, ...fi.inouts].map((v) => v.name), outputs: fi.outputs.map((v) => v.name) });
        break;
      }
      default: E(`Unbekannter Elementtyp ${e.type}`, e.id); info.set(e.id, { inputs: [], outputs: [], bad: true });
    }
  }
  // EN/ENO: Box wird nur ausgefuehrt, wenn EN TRUE ist; ENO meldet die Ausfuehrung
  for (const e of els.values()) {
    const i = info.get(e.id);
    if (e.type !== 'box' || !e.enEno || !i || i.bad) continue;
    if (i.inputs.some((p) => UP(p) === 'EN') || i.outputs.some((p) => UP(p) === 'ENO')) { E(`${e.call} hat bereits einen Pin EN oder ENO`, e.id); continue; }
    i.eno = TEMP(sid(e.id)) + '_ENO';
    i.inputs = ['EN', ...i.inputs];
    i.outputs = ['ENO', ...i.outputs];
  }
  const pinOf = (list, pin) => list.find((p) => UP(p) === UP(pin));

  // Verbindungen pruefen
  for (const l of plan.links || []) {
    if (!l || !Array.isArray(l.from) || !Array.isArray(l.to)) continue;
    const [fid, fpin] = [String(l.from[0]), l.from[1]];
    const [tid, tpin] = [String(l.to[0]), l.to[1]];
    const fi = info.get(fid), ti = info.get(tid);
    if (!fi) E(`Verbindung von unbekanntem Element ${fid}`, tid, tpin);
    else if (!fi.bad && !pinOf(fi.outputs, fpin)) E(`Ausgang ${fpin} gibt es nicht`, fid, fpin);
    if (!ti) E(`Verbindung zu unbekanntem Element ${tid}`, fid, fpin);
    else if (!ti.bad && !pinOf(ti.inputs, tpin)) E(`Eingang ${tpin} gibt es nicht`, tid, tpin);
    if (l.negate && fi && ti && !fi.bad && !ti.bad) {
      // Negation nur fuer BOOL sinnvoll; genaue Pruefung macht der Compiler
    }
  }
  const drivers = resolveLinks({ elements: [...els.values()], links: (plan.links || []).map((l) => l && Array.isArray(l.from) && Array.isArray(l.to) ? { from: [String(l.from[0]), l.from[1]], to: [String(l.to[0]), l.to[1]], negate: l.negate } : l) }, E);
  const driverOf = (id, pin) => drivers.get(`${id}|${UP(pin)}`);

  // Quellausdruck und Quelltyp
  const types = new Map();
  const srcExpr = (d) => {
    const s = els.get(d.id), i = info.get(d.id);
    if (!s || !i || i.bad) return null;
    let x;
    if (s.type === 'input') x = paren(i.expr);
    else if (i.eno && UP(d.pin) === 'ENO') x = i.eno;
    else if (i.kind === 'fb') x = `${i.inst}.${pinOf(i.outputs, d.pin) || d.pin}`;
    else if (i.kind === 'op' || i.kind === 'fn') x = i.temp;
    else return null;
    return d.negate ? `NOT ${x}` : x;
  };
  const srcType = (d) => {
    const s = els.get(d.id), i = info.get(d.id);
    if (!s || !i || i.bad) return null;
    if (s.type === 'input') return i.ast ? typeOfExpr(i.ast, scope, R) : null;
    if (i.eno && UP(d.pin) === 'ENO') return named('BOOL');
    if (i.kind === 'fb') { const v = i.fi.vars.get(UP(d.pin)); return v ? v.type : null; }
    return types.get(d.id) || null;
  };
  const argExpr = (e, pin) => {
    const d = driverOf(e.id, pin);
    if (d) return srcExpr(d);
    const params = e.params || {};
    const k = Object.keys(params).find((x) => UP(x) === UP(pin));
    if (k !== undefined && String(params[k]).trim() !== '') {
      try { parseExpr(String(params[k]).trim(), name); } catch (x) { E(`Wert an ${pin}: ${x.message}`, e.id, pin); return null; }
      return String(params[k]).trim();
    }
    return undefined;
  };
  const argType = (e, pin) => {
    const d = driverOf(e.id, pin);
    if (d) return srcType(d);
    const params = e.params || {};
    const k = Object.keys(params).find((x) => UP(x) === UP(pin));
    if (k === undefined) return null;
    try { return typeOfExpr(parseExpr(String(params[k]).trim(), name), scope, R); } catch (x) { return null; }
  };

  // Ergebnistypen der Operator- und Funktionsboxen (iterativ wegen Rueckkopplungen)
  const opBoxes = [...els.values()].filter((e) => e.type === 'box' && info.get(e.id) && ['op', 'fn'].includes(info.get(e.id).kind));
  for (const e of opBoxes) {
    const i = info.get(e.id);
    if (typeof e.resultType === 'string' && e.resultType.trim()) types.set(e.id, named(e.resultType.trim()));
    else if (i.kind === 'fn') types.set(e.id, i.fi.ret);
  }
  for (let pass = 0; pass <= opBoxes.length; pass++) {
    let changed = false;
    for (const e of opBoxes) {
      if (types.get(e.id)) continue;
      const i = info.get(e.id);
      const t = i.op.result(i.op.inputs.map((p) => argType(e, p)));
      if (t) { types.set(e.id, t); changed = true; }
    }
    if (!changed) break;
  }

  // Reihenfolge: feste Nummern, Boxen ohne Nummer danach nach Position
  const boxes = [...els.values()].filter((e) => e.type === 'box');
  const numbered = boxes.filter((b) => Number.isFinite(b.order)).sort((a, b) => a.order - b.order || byPos(a, b));
  const unnumbered = boxes.filter((b) => !Number.isFinite(b.order)).sort(byPos);
  for (let k = 1; k < numbered.length; k++) if (numbered[k].order === numbered[k - 1].order) W(`Nummer ${numbered[k].order} ist doppelt vergeben`, numbered[k].id);
  const seq = [...numbered, ...unnumbered];
  result.order = seq.map((b) => b.id);

  // Ausgaenge nach speisender Box gruppieren
  const outputs = [...els.values()].filter((e) => e.type === 'output').sort(byPos);
  const outsAfter = new Map(), outsEnd = [];
  for (const o of outputs) {
    const d = driverOf(o.id, 'IN');
    if (!d) { W('Ausgang ist nicht verbunden', o.id, 'IN'); continue; }
    const s = els.get(d.id);
    if (s && s.type === 'box') { if (!outsAfter.has(d.id)) outsAfter.set(d.id, []); outsAfter.get(d.id).push(o); } else outsEnd.push(o);
  }
  const assigned = new Map();
  for (const o of outputs) {
    const k = String(o.expr || '').replace(/\s+/g, '').toUpperCase();
    if (!k) continue;
    if (assigned.has(k)) W(`${String(o.expr).trim()} wird mehrfach zugewiesen (auch in ${assigned.get(k)}), der letzte Wert gilt`, o.id);
    else assigned.set(k, o.id);
  }
  for (const e of els.values()) if (e.type === 'mark-source' && !(plan.links || []).some((l) => l && Array.isArray(l.to) && String(l.to[0]) === e.id)) W(`Verbindungsmarke ${e.name} ist nicht verbunden`, e.id);

  // Anweisungen erzeugen
  const body = [];
  const emitOutputs = (list) => {
    for (const o of list) {
      const x = srcExpr(driverOf(o.id, 'IN'));
      if (x != null) body.push({ text: `${String(o.expr).trim()} := ${x};`, el: o.id });
    }
  };
  seq.forEach((e, n) => {
    const i = info.get(e.id);
    if (!i || i.bad) return;
    const tag = ` (* ${n + 1} *)`;
    let ind = '';
    const startLen = body.length;
    if (i.eno) {
      const en = argExpr(e, 'EN');
      body.push({ text: `IF ${en === undefined || en === null ? 'TRUE' : en} THEN${tag}`, el: e.id });
      ind = '\t';
    }
    if (i.kind === 'op') {
      const args = i.op.inputs.map((p) => {
        const a = argExpr(e, p);
        if (a === undefined) E(`Eingang ${p} ist nicht verbunden`, e.id, p);
        return a;
      });
      if (args.every((a) => a != null)) body.push({ text: `${i.temp} := ${i.op.gen(args)};${tag}`, el: e.id });
    } else if (i.kind === 'fn') {
      const parts = [];
      for (const v of [...i.fi.inputs, ...i.fi.inouts]) {
        const a = argExpr(e, v.name);
        if (a === undefined) { if (!v.init || v.section === 'VAR_IN_OUT') E(`Eingang ${v.name} ist nicht verbunden`, e.id, v.name); continue; }
        if (a == null) continue;
        if (v.section === 'VAR_IN_OUT') checkInOut(e, v);
        parts.push(`${v.name} := ${a}`);
      }
      body.push({ text: `${i.temp} := ${i.fi.name}(${parts.join(', ')});${tag}`, el: e.id });
    } else if (i.kind === 'fb') {
      const parts = [];
      for (const v of [...i.fi.inputs, ...i.fi.inouts]) {
        const a = argExpr(e, v.name);
        if (a === undefined) { if (v.section === 'VAR_IN_OUT') E(`VAR_IN_OUT ${v.name} muss verbunden sein`, e.id, v.name); continue; }
        if (a == null) continue;
        if (v.section === 'VAR_IN_OUT') checkInOut(e, v);
        parts.push(`${v.name} := ${a}`);
      }
      body.push({ text: `${i.inst}(${parts.join(', ')});${tag}`, el: e.id });
    }
    if (i.eno) {
      for (let k = startLen + 1; k < body.length; k++) body[k].text = ind + body[k].text.replace(/ \(\* \d+ \*\)$/, '');
      body.push({ text: `\t${i.eno} := TRUE;`, el: e.id }, { text: 'ELSE', el: e.id }, { text: `\t${i.eno} := FALSE;`, el: e.id }, { text: 'END_IF;', el: e.id });
    }
    // Ausgaenge nach dem Baustein; bei EN = FALSE behalten die Bausteinausgaenge ihren Wert
    emitOutputs(outsAfter.get(e.id) || []);
  });
  emitOutputs(outsEnd);

  function checkInOut(e, v) {
    const d = driverOf(e.id, v.name);
    const s = d && els.get(d.id);
    if (!d) return;
    if (!s || s.type !== 'input' || d.negate) { E(`VAR_IN_OUT ${v.name} braucht direkt eine Variable`, e.id, v.name); return; }
    try { parseTarget(info.get(s.id).expr, name); } catch (x) { E(`VAR_IN_OUT ${v.name} braucht direkt eine Variable`, e.id, v.name); }
  }

  // Versteckte Variablen
  const hidden = [];
  for (const e of opBoxes) {
    const tt = typeText(types.get(e.id));
    if (!tt) { E(`Ergebnistyp von ${e.call} ist nicht bestimmbar. Bitte an der Box einen Typ angeben.`, e.id); continue; }
    hidden.push(`  ${info.get(e.id).temp} : ${tt};`);
  }
  for (const a of autoVars) hidden.push(`  ${a.name} : ${a.type};`);
  for (const i of info.values()) if (i.eno) hidden.push(`  ${i.eno} : BOOL;`);
  for (const v of hidden) {
    const nm = v.trim().split(/\s/)[0];
    if (own.vars.has(UP(nm))) E(`Variable ${nm} ist fuer den CFC-Generator reserviert`, 'decl');
  }

  // Text zusammensetzen
  const header = kind === 'FUNCTION' ? `FUNCTION ${name} : ${pou.returnType}` : `${kind} ${name}`;
  const lines = [header];
  if (decl) lines.push(...decl.split(/\r?\n/));
  if (hidden.length) lines.push('VAR (* vom CFC-Generator erzeugt *)', ...hidden, 'END_VAR');
  const map = {};
  for (const b of body) { lines.push(b.text); map[lines.length] = b.el; }
  lines.push(`END_${kind}`);
  result.st = lines.join('\n') + '\n';
  result.map = map;
  result.declLines = { from: 2, to: 1 + (decl ? decl.split(/\r?\n/).length : 0) };
  result.ok = errors.length === 0;
  return result;
}

// Zeilennummer eines Compilerfehlers einem Element zuordnen
function elementForLine(gen, line) {
  if (!gen || !line) return null;
  if (gen.map[line]) return gen.map[line];
  if (gen.declLines && line >= gen.declLines.from && line <= gen.declLines.to) return 'decl';
  return null;
}

// Bausteinkatalog fuer den Editor: Operatoren und Bausteine der Bibliothek mit Pins
function catalog(lib, lang) {
  const docs = require('./docs');
  const pous = [];
  if (lib) for (const p of lib.pous.values()) {
    if (p.kind === 'PROGRAM' || /^__/.test(p.name)) continue;
    const f = ifaceOf(p.ast);
    const doc = docs.docFor(p.name, p.ast, lang);
    const v = (x) => ({ name: x.name, type: typeText(x.type) || 'ANY', doc: docs.pinDoc(doc, x.name, lang) || undefined });
    pous.push({
      name: p.name, kind: p.kind, system: !!p.ast.system, group: doc.group, desc: docs.firstSentence(doc.x) || undefined,
      inputs: [...f.inputs, ...f.inouts].map(v), inouts: f.inouts.map((x) => x.name),
      outputs: p.kind === 'FUNCTION' ? [{ name: 'OUT', type: typeText(f.ret) || 'ANY', doc: docs.pinDoc(doc, 'OUT', lang) || undefined }] : f.outputs.map(v),
    });
  }
  pous.sort((a, b) => a.name.localeCompare(b.name));
  const en = docs.lang(lang) === 'en';
  return { ops: OP_NAMES, opDocs: en ? docs.OPS_EN : docs.OPS, opPins: en ? docs.OP_PIN_EN : docs.OP_PIN, pous };
}

// Vollstaendige Beschreibung eines Bausteins fuer den Info-Dialog im Editor
function describe(lib, name, lang) {
  const docs = require('./docs');
  const p = lib && lib.pous.get(UP(name));
  const d = docs.docFor(name, p ? p.ast : null, lang);
  const out = { ok: true, name: d.name, kind: d.kind, group: d.group, text: d.x || '', url: d.url || null, imgs: d.imgs || [], vendor: d.vendor || null, pins: [] };
  if (p) {
    const f = ifaceOf(p.ast);
    const row = (x, s) => ({ name: x.name, type: typeText(x.type) || 'ANY', section: s, doc: docs.pinDoc(d, x.name, lang) || '', init: x.init ? true : undefined });
    out.pins = [...f.inputs.map((x) => row(x, 'VAR_INPUT')), ...f.inouts.map((x) => row(x, 'VAR_IN_OUT')), ...f.outputs.map((x) => row(x, 'VAR_OUTPUT'))];
    if (p.kind === 'FUNCTION') out.pins.push({ name: 'OUT', type: typeText(f.ret) || 'ANY', section: docs.lang(lang) === 'en' ? 'Return' : 'Rückgabe', doc: docs.pinDoc(d, 'OUT', lang) });
    out.source = p.ast.system ? '' : (lib.cfc && lib.cfc[p.name] ? lib.cfc[p.name].st : d.src || '');
    out.cfc = !!p.ast.cfc;
    if (out.cfc && lib.cfc && lib.cfc[p.name] && lib.cfc[p.name].plan) { const pl = lib.cfc[p.name].plan; out.plan = { format: pl.format, pou: pl.pou, decl: pl.decl, elements: pl.elements, links: pl.links }; }
    out.file = p.ast.file ? require('path').basename(p.ast.file) : null;
  } else {
    const op = opInfo(name, { inputs: 2 });
    if (!op) return { ok: false, error: `Unbekannter Baustein ${name}` };
    const opp = docs.lang(lang) === 'en' ? docs.OP_PIN_EN : docs.OP_PIN;
    out.pins = op.inputs.map((n) => ({ name: n, section: 'VAR_INPUT', doc: opp[n] || '' })).concat([{ name: 'OUT', section: docs.lang(lang) === 'en' ? 'Result' : 'Ergebnis', doc: opp.OUT }]);
  }
  return out;
}

module.exports = { generate, renumber, nextOrder, resolveLinks, makeResolver, opInfo, typeOfExpr, typeText, ifaceOf, catalog, describe, elementForLine, OP_NAMES };
