'use strict';
// Online-Modus wie in Codesys: Variablen eines laufenden Bausteins lesen, schreiben und forcen.
// Pfade in ST-Schreibweise: Kessel.Vorlauf, f1[3].Q, Ergaenzungen.Raum[2].Ist
const { fromJson, toJsonT } = require('./index');
const { toString, REAL_TYPES, TIME_TYPES } = require('./runtime');
const { lex } = require('./lexer');

const MAX_ROWS = 4000;
const MAX_ELEMS = 64;
const MAX_DEPTH = 6;

function typeName(t) {
  if (!t) return '?';
  switch (t.k) {
    case 'elem': return t.n === 'ANY_INT' ? 'DINT' : t.n === 'ANY_REAL' ? 'REAL' : t.n;
    case 'string': return t.len ? `STRING(${t.len})` : 'STRING';
    case 'array': return `ARRAY[${t.dims.map((d) => `${d.lo}..${d.hi}`).join(',')}] OF ${typeName(t.elem)}`;
    case 'pointer': return `POINTER TO ${typeName(t.to)}`;
    case 'reference': return `REFERENCE TO ${typeName(t.to)}`;
    case 'fb': case 'struct': case 'enum': return t.name || t.k.toUpperCase();
    default: return t.name || t.k;
  }
}
const isLeaf = (t) => t && (t.k === 'elem' || t.k === 'string' || t.k === 'enum' || t.k === 'pointer');
const deref = (v) => (v && v.__ref ? v.get() : v);

// Wert fuer die Anzeige: Zahlen gerundet, Zeiten als T#..., Enums mit Namen
function display(t, v) {
  v = deref(v);
  if (!t) return String(v);
  if (t.k === 'pointer') return v && v.__ref ? `16#${((v.base || 0) + (v.off || 0)).toString(16).toUpperCase()}` : '0';
  if (t.k === 'string') return `'${String(v == null ? '' : v)}'`;
  if (t.k === 'enum') { for (const e of t.values.values()) if (e.v === v) return e.name; return String(v); }
  if (t.k === 'elem') {
    if (t.n === 'BOOL') return v ? 'TRUE' : 'FALSE';
    if (REAL_TYPES.has(t.n)) return typeof v === 'number' && Number.isFinite(v) ? String(Number(v.toPrecision(7))) : String(v);
    return toString(v, t.n);
  }
  return '';
}

// Variablenliste eines FB-Typs (Instanzfelder)
function fbVars(t) { return (t.pou && t.pou.vars ? t.pou.vars : []).filter((v) => v.section !== 'VAR_TEMP'); }

// Alle Zeilen unterhalb eines Wertes
function walk(rows, t, v, path, depth, ctx) {
  if (rows.length >= MAX_ROWS) return;
  v = deref(v);
  const forced = ctx.forced && ctx.forced.has(path.toUpperCase());
  if (isLeaf(t)) { rows.push({ p: path, t: typeName(t), v: display(t, v), d: depth, f: forced || undefined, a: ctx.alias ? ctx.alias(path) : undefined }); return; }
  rows.push({ p: path, t: typeName(t), d: depth, g: true });
  if (depth >= MAX_DEPTH || v == null) return;
  if (t.k === 'struct') {
    for (const f of t.fields) walk(rows, f.type, v[f.name], `${path}.${f.name}`, depth + 1, ctx);
  } else if (t.k === 'fb') {
    for (const vi of fbVars(t)) walk(rows, vi.type, v[vi.name], `${path}.${vi.name}`, depth + 1, ctx);
  } else if (t.k === 'array') {
    const walkDim = (arr, dimIdx, prefix) => {
      const d = t.dims[dimIdx];
      const n = Math.min(d.hi - d.lo + 1, MAX_ELEMS);
      for (let i = 0; i < n && rows.length < MAX_ROWS; i++) {
        const idx = prefix.concat(d.lo + i);
        if (dimIdx + 1 < t.dims.length) walkDim(arr[i], dimIdx + 1, idx);
        else walk(rows, t.elem, arr[i], `${path}[${idx.join(',')}]`, depth + 1, ctx);
      }
    };
    if (Array.isArray(v)) walkDim(v, 0, []);
  }
}

// Pfad zerlegen: Name, .Feld, [i] oder [i,j]
function parsePath(p) {
  const out = [];
  const re = /\s*(?:\.?\s*([A-Za-z_][A-Za-z0-9_]*)|\[\s*([-0-9,\s]+)\s*\])/y;
  let m;
  while (re.lastIndex < p.length && (m = re.exec(p))) {
    if (m[1]) out.push({ name: m[1] }); else out.push({ idx: m[2].split(',').map((x) => parseInt(x.trim(), 10)) });
  }
  if (re.lastIndex < p.trim().length) throw new Error(`Pfad nicht lesbar: ${p}`);
  return out;
}

// Pfad auf Getter/Setter aufloesen. roots: [{ name, type, get, set }] fuer die oberste Ebene
function resolve(roots, path) {
  const parts = parsePath(path);
  if (!parts.length || !parts[0].name) throw new Error(`Pfad nicht lesbar: ${path}`);
  const root = roots.find((r) => r.name.toUpperCase() === parts[0].name.toUpperCase());
  if (!root) throw new Error(`Variable ${parts[0].name} gibt es hier nicht`);
  let t = root.type, get = root.get, set = root.set;
  for (let k = 1; k < parts.length; k++) {
    const part = parts[k];
    const parentGet = get;
    if (part.name) {
      let field;
      if (t.k === 'struct') field = t.fields.find((f) => f.name.toUpperCase() === part.name.toUpperCase());
      else if (t.k === 'fb') field = fbVars(t).find((f) => f.name.toUpperCase() === part.name.toUpperCase());
      else if (t.k === 'gvl') field = t.vars.find((f) => f.name.toUpperCase() === part.name.toUpperCase());
      if (!field) throw new Error(`${part.name} gibt es in ${typeName(t)} nicht`);
      const name = field.name;
      get = () => deref(parentGet())[name];
      set = (x) => { const o = deref(parentGet()); if (o[name] && o[name].__ref) o[name].set(x); else o[name] = x; };
      t = field.type;
    } else {
      if (t.k !== 'array') throw new Error(`${typeName(t)} ist kein Array`);
      if (part.idx.length !== t.dims.length) throw new Error(`Array braucht ${t.dims.length} Index(e)`);
      const offs = part.idx.map((i, n) => { const d = t.dims[n]; if (i < d.lo || i > d.hi) throw new Error(`Index ${i} ausserhalb [${d.lo}..${d.hi}]`); return i - d.lo; });
      get = () => offs.reduce((a, o) => a[o], deref(parentGet()));
      set = (x) => { const a = offs.slice(0, -1).reduce((q, o) => q[o], deref(parentGet())); a[offs[offs.length - 1]] = x; };
      t = t.elem;
    }
  }
  return { type: t, get, set };
}

// Text aus dem Editor in einen Wert des Typs wandeln
function parseValue(t, text) {
  if (t.k === 'enum') {
    const s = String(text).trim();
    const e = t.values.get(s.toUpperCase().replace(/^.*#/, ''));
    if (e) return e.v;
    if (/^-?\d+$/.test(s)) return parseInt(s, 10);
    throw new Error(`${s} ist kein Wert von ${t.name} (${[...t.values.values()].map((x) => x.name).join(', ')})`);
  }
  if (t.k === 'elem' && t.n === 'BOOL') {
    const s = String(text).trim().toUpperCase();
    if (!['TRUE', 'FALSE', '1', '0'].includes(s)) throw new Error('BOOL erwartet TRUE oder FALSE');
    return s === 'TRUE' || s === '1';
  }
  if (t.k === 'elem' || t.k === 'string') {
    let s = String(text);
    if (t.k === 'string') { s = s.replace(/^'(.*)'$/s, '$1'); if (t.len && s.length > t.len) s = s.slice(0, t.len); return s; }
    s = s.trim();
    if (TIME_TYPES.has(t.n)) {
      // Zeit-Literal pruefen: T#5m, TOD#12:00, D#2026-01-01, DT#..., oder Millisekunden
      try { const tok = lex(/#/.test(s) ? s : (t.n === 'TIME' && !/^\d+$/.test(s) ? 'T#' + s : s))[0]; if (!tok || tok.type !== 'literal') throw new Error(); }
      catch (e) { throw new Error(`${s} ist kein gueltiger Wert fuer ${t.n} (z. B. T#5m, TOD#06:30)`); }
    } else if (!/^[-+]?(\d+(\.\d*)?|\.\d+)(e[-+]?\d+)?$/i.test(s) && !/^\d+#[0-9a-f_]+$/i.test(s)) {
      throw new Error(`${s} ist keine Zahl`);
    }
    const v = fromJson(t, s);
    if (typeof v === 'number' && Number.isNaN(v)) throw new Error('Zahl erwartet');
    return v;
  }
  throw new Error('Nur einzelne Werte koennen geschrieben werden');
}

// Bezeichner im Code, die GVL-Variablen sind (fuer die Anzeige im Baustein)
function gvlRefs(lib, code) {
  const found = new Map();
  const text = String(code || '').replace(/\(\*[\s\S]*?\*\)/g, ' ').replace(/\/\/.*$/gm, ' ').replace(/'[^']*'/g, ' ');
  const ids = new Set((text.match(/[A-Za-z_][A-Za-z0-9_]*(?:\s*\.\s*[A-Za-z_][A-Za-z0-9_]*)?/g) || []).map((s) => s.replace(/\s+/g, '')));
  for (const id of ids) {
    const [a, b] = id.toUpperCase().split('.');
    const g = lib.gvls.get(a);
    if (g && b && g.vmap && g.vmap.has(b)) { found.set(`${a}.${b}`, { g, v: g.vmap.get(b), q: true }); continue; }
    const u = lib.globalsUnq.get(a);
    if (u) found.set(`${u.gvl.name.toUpperCase()}.${a}`, { g: u.gvl, v: u.v, q: false });
  }
  return [...found.values()];
}

module.exports = { typeName, display, walk, resolve, parseValue, gvlRefs, parsePath, toJsonT };
