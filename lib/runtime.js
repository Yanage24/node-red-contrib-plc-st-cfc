'use strict';
// Laufzeitbibliothek: Datentyp-Semantik wie auf der SPS

const INT_RANGE = {
  SINT: [8, true], USINT: [8, false], BYTE: [8, false],
  INT: [16, true], UINT: [16, false], WORD: [16, false],
  DINT: [32, true], UDINT: [32, false], DWORD: [32, false],
  LINT: [64, true], ULINT: [64, false], LWORD: [64, false],
};
const TIME_TYPES = new Set(['TIME', 'TOD', 'DATE', 'DT', 'LTIME']);
const REAL_TYPES = new Set(['REAL', 'LREAL']);

function wrapInt(v, t) {
  if (typeof v === 'boolean') v = v ? 1 : 0;
  if (!Number.isFinite(v)) v = 0;
  v = Math.trunc(v);
  switch (t) {
    case 'SINT': return (v << 24) >> 24;
    case 'USINT': case 'BYTE': return v & 0xFF;
    case 'INT': return (v << 16) >> 16;
    case 'UINT': case 'WORD': return v & 0xFFFF;
    case 'DINT': return v | 0;
    case 'UDINT': case 'DWORD': return v >>> 0;
    case 'TIME': case 'TOD': case 'DATE': case 'DT': return v >>> 0;
    default: return v; // 64 Bit: Genauigkeit von JS-Zahlen
  }
}

// IEC-Rundung: REAL_TO_INT rundet kaufmaennisch (0.5 von Null weg)
function roundIEC(v) { return v < 0 ? -Math.round(-v) : Math.round(v); }

function bitWidth(t) {
  if (INT_RANGE[t]) return INT_RANGE[t][0];
  if (t === 'BOOL') return 1;
  return 32;
}

function fmtTime(ms) {
  ms = Math.round(ms);
  if (ms === 0) return 'T#0ms';
  let s = 'T#';
  const parts = [[86400000, 'd'], [3600000, 'h'], [60000, 'm'], [1000, 's'], [1, 'ms']];
  for (const [f, u] of parts) { const q = Math.floor(ms / f); if (q) { s += q + u; ms -= q * f; } }
  return s;
}
const pad = (n, w = 2) => String(n).padStart(w, '0');
function fmtTod(ms) {
  ms = Math.round(ms) % 86400000;
  const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60, r = ms % 1000;
  return `TOD#${h}:${pad(m)}:${pad(s)}${r ? '.' + pad(r, 3) : ''}`;
}
function fmtDate(sec) { const d = new Date(sec * 1000); return `D#${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; }
function fmtDt(sec) {
  const d = new Date(sec * 1000);
  return `DT#${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}-${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}
function fmtReal(v) {
  if (!Number.isFinite(v)) return Number.isNaN(v) ? 'NAN' : (v > 0 ? 'INF' : '-INF');
  let s = String(Number(Math.fround(v).toPrecision(7)));
  if (/e/.test(s)) return s.replace('e', 'E');
  return s;
}

function toString(v, from) {
  if (from === 'BOOL') return v ? 'TRUE' : 'FALSE';
  if (from === 'TIME' || from === 'LTIME') return fmtTime(v);
  if (from === 'TOD') return fmtTod(v);
  if (from === 'DATE') return fmtDate(v);
  if (from === 'DT') return fmtDt(v);
  if (REAL_TYPES.has(from)) return fmtReal(v);
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return String(v);
}

function parseStringTo(s, to) {
  s = String(s).trim();
  const up = s.toUpperCase();
  if (to === 'BOOL') return up === 'TRUE' || up === '1';
  if (TIME_TYPES.has(to)) {
    try {
      const { lex } = require('./lexer');
      const t = lex(/#/.test(s) ? s : (to === 'TIME' ? 'T#' + s : s))[0];
      if (t.type === 'literal') return wrapInt(t.value, to);
    } catch (e) { /* ignorieren */ }
    return 0;
  }
  let v;
  const m = /^(\d+)#([0-9A-Fa-f_]+)$/.exec(s);
  if (m) v = parseInt(m[2].replace(/_/g, ''), +m[1]); else v = parseFloat(s);
  if (Number.isNaN(v)) v = 0;
  if (REAL_TYPES.has(to)) return to === 'REAL' ? Math.fround(v) : v;
  return wrapInt(v, to);
}

// Konvertierung X_TO_Y
function convert(v, from, to) {
  if (to === 'STRING' || to === 'WSTRING') return toString(v, from);
  if (from === 'STRING' || from === 'WSTRING') return parseStringTo(v, to);
  if (to === 'BOOL') return typeof v === 'boolean' ? v : v !== 0;
  if (typeof v === 'boolean') v = v ? 1 : 0;
  if (REAL_TYPES.has(to)) {
    let x = v;
    return to === 'REAL' ? Math.fround(x) : x;
  }
  // Zeittypen untereinander
  if (TIME_TYPES.has(to) && TIME_TYPES.has(from)) {
    if (from === 'DT' && to === 'DATE') return wrapInt(Math.floor(v / 86400) * 86400, 'DATE');
    if (from === 'DT' && to === 'TOD') return wrapInt((v % 86400) * 1000, 'TOD');
    if ((from === 'DATE') && to === 'DT') return v;
    return wrapInt(v, to);
  }
  if (REAL_TYPES.has(from) && (INT_RANGE[to] || TIME_TYPES.has(to))) return wrapInt(roundIEC(v), to);
  return wrapInt(v, to);
}

function getBit(v, n) {
  if (typeof v === 'boolean') return n === 0 ? v : false;
  if (n >= 32) return Math.floor(v / 2 ** n) % 2 === 1;
  return ((v >>> n) & 1) === 1;
}
function setBit(v, n, b, t) {
  let r;
  if (n >= 32) { const cur = getBit(v, n); r = cur === !!b ? v : v + (b ? 1 : -1) * 2 ** n; return r; }
  r = b ? (v | (1 << n)) : (v & ~(1 << n));
  return wrapInt(r, t || 'DWORD');
}

function shl(v, n, t) { const w = bitWidth(t); if (n >= w) return 0; return wrapInt(w === 32 ? (v << n) >>> 0 : v * 2 ** n, t); }
function shr(v, n, t) { const w = bitWidth(t); if (n >= w) return 0; v = wrapInt(v, t); return w <= 32 ? wrapInt(v >>> n, t) : Math.floor(v / 2 ** n); }
function rol(v, n, t) {
  const w = bitWidth(t); n %= w; v = wrapInt(v, unsignedOf(t));
  if (w === 32) return ((v << n) | (v >>> (32 - n))) >>> 0;
  const mask = 2 ** w - 1;
  return ((v << n) | (v >>> (w - n))) & mask;
}
function ror(v, n, t) { const w = bitWidth(t); n %= w; return rol(v, (w - n) % w, t); }
function unsignedOf(t) { const w = bitWidth(t); return w === 8 ? 'BYTE' : w === 16 ? 'WORD' : 'DWORD'; }

// Referenzen fuer VAR_IN_OUT, ADR und Ausgaben von Funktionen.
// Zeiger aus ADR haben eine virtuelle Adresse (base + off) und greifen byteweise auf das Ziel zu:
// Strings als Bytefolge (0 = Ende), Arrays elementweise, Einzelwerte ueber ihre Bitdarstellung.
const ESIZE = { BOOL: 1, BYTE: 1, SINT: 1, USINT: 1, CHAR: 1, WORD: 2, INT: 2, UINT: 2, DWORD: 4, DINT: 4, UDINT: 4, REAL: 4, TIME: 4, TOD: 4, DATE: 4, DT: 4, LWORD: 8, LINT: 8, ULINT: 8, LREAL: 8, LTIME: 8 };
const esize = (tn) => ESIZE[tn] || 4;
let nextBase = 0x100000;
const recent = new Map();                    // fuer DWORD -> Zeiger (nur die letzten Zeiger)
const newBase = () => { nextBase = nextBase >= 0x7FF00000 ? 0x100000 : nextBase + 0x10000; return nextBase; };
function ref(get, set, t) { return { __ref: true, get, set, t, off: 0, base: newBase() }; }
// ADR: gleiche Variable = gleiche Adresse (Objekte ueber WeakMap, Einzelwerte ueber Besitzer + Pfad)
const objBase = new WeakMap(), ownerBase = new WeakMap(), pathBase = new Map();
function adr(get, set, t, owner, path) {
  const v = get();
  let base;
  if (v !== null && typeof v === 'object') { base = objBase.get(v); if (!base) objBase.set(v, base = newBase()); }
  else if (owner && typeof owner === 'object') {
    let m = ownerBase.get(owner); if (!m) ownerBase.set(owner, m = new Map());
    base = m.get(path); if (!base) m.set(path, base = newBase());
  } else { base = pathBase.get(path); if (!base) { pathBase.set(path, base = newBase()); if (pathBase.size > 5000) pathBase.clear(); } }
  const r = { __ref: true, get, set, t, off: 0, base };
  recent.set(base, r); if (recent.size > 1024) recent.delete(recent.keys().next().value);
  return r;
}
const dv = new DataView(new ArrayBuffer(8));
function toBytes(v, tn) {
  const n = esize(tn);
  if (tn === 'REAL') dv.setFloat32(0, v, true);
  else if (tn === 'LREAL') dv.setFloat64(0, v, true);
  else if (n === 8) dv.setBigUint64(0, BigInt.asUintN(64, BigInt(Math.trunc(Number(v) || 0))), true);
  else dv.setUint32(0, (typeof v === 'boolean' ? +v : Number(v) || 0) >>> 0, true);
  const out = new Array(n); for (let i = 0; i < n; i++) out[i] = dv.getUint8(i); return out;
}
function fromBytes(b, tn) {
  for (let i = 0; i < 8; i++) dv.setUint8(i, b[i] || 0);
  if (tn === 'REAL') return dv.getFloat32(0, true);
  if (tn === 'LREAL') return dv.getFloat64(0, true);
  if (tn === 'BOOL') return b[0] !== 0;
  if (esize(tn) === 8) return Number(dv.getBigUint64(0, true));
  return wrapInt(dv.getUint32(0, true), tn);
}
function reinterpret(v, from, to) {
  if (from === to) return v;
  return fromBytes(toBytes(v, from), to);
}
const arrElem = (t) => (t && t.startsWith('ARRAY:') ? t.slice(6) : null);
function readBytes(p, n) {
  const v = p.get(), off = p.off, out = new Array(n).fill(0);
  if (typeof v === 'string') { for (let i = 0; i < n; i++) { const c = off + i < v.length ? v.charCodeAt(off + i) : 0; out[i] = c & 255; } return out; }
  if (Array.isArray(v)) {
    const et = arrElem(p.t) || 'BYTE', es = esize(et);
    for (let i = 0; i < n; i++) { const b = off + i, e = Math.floor(b / es); if (e >= 0 && e < v.length) out[i] = toBytes(v[e], et)[b % es]; }
    return out;
  }
  const bytes = toBytes(v, p.t || 'DWORD');
  for (let i = 0; i < n; i++) out[i] = bytes[off + i] || 0;
  return out;
}
function writeBytes(p, b) {
  const v = p.get(), off = p.off;
  if (typeof v === 'string') {
    const a = []; for (let i = 0; i < v.length; i++) a.push(v.charCodeAt(i));
    while (a.length < off + b.length) a.push(0);
    let cut = -1;
    for (let i = 0; i < b.length; i++) { a[off + i] = b[i]; if (b[i] === 0 && cut < 0) cut = off + i; }
    p.set(String.fromCharCode(...(cut >= 0 ? a.slice(0, cut) : a)));
    return;
  }
  if (Array.isArray(v)) {
    const et = arrElem(p.t) || 'BYTE', es = esize(et);
    for (let i = 0; i < b.length; i++) {
      const bb = off + i, e = Math.floor(bb / es);
      if (e < 0 || e >= v.length) throw new Error(`Zeigerzugriff ausserhalb des Arrays (Byte ${bb})`);
      const cur = toBytes(v[e], et); cur[bb % es] = b[i]; v[e] = fromBytes(cur, et);
    }
    return;
  }
  const tn = p.t || 'DWORD', cur = toBytes(v, tn);
  for (let i = 0; i < b.length; i++) if (off + i < cur.length) cur[off + i] = b[i];
  p.set(fromBytes(cur, tn));
}
function deref(p, to) {
  if (!p || !p.__ref) throw new Error('Zugriff ueber ungueltigen Pointer');
  const v = p.get();
  if (to === 'STRING') { if (typeof v !== 'string') return ''; const s = v.slice(p.off); const z = s.indexOf('\0'); return z >= 0 ? s.slice(0, z) : s; }
  if (!p.off && !arrElem(p.t) && typeof v !== 'string' && esize(p.t) === esize(to)) return p.t === to || !p.t ? v : reinterpret(v, p.t, to);
  if (Array.isArray(v)) { const et = arrElem(p.t), es = esize(et); if (et && p.off % es === 0 && esize(to) === es) { const x = v[p.off / es]; return et === to ? x : reinterpret(x, et, to); } }
  return fromBytes(readBytes(p, esize(to)), to);
}
function derefSet(p, to, x) {
  if (!p || !p.__ref) throw new Error('Zugriff ueber ungueltigen Pointer');
  const v = p.get();
  if (to === 'STRING') { p.set(typeof v === 'string' ? v.slice(0, p.off) + x : x); return; }
  if (!p.off && !arrElem(p.t) && typeof v !== 'string' && esize(p.t) === esize(to)) { p.set(p.t === to || !p.t ? x : reinterpret(x, to, p.t)); return; }
  if (Array.isArray(v)) { const et = arrElem(p.t), es = esize(et); if (et && p.off % es === 0 && esize(to) === es) { const k = p.off / es; if (k >= v.length) throw new Error('Zeigerzugriff ausserhalb des Arrays'); v[k] = et === to ? x : reinterpret(x, to, et); return; } }
  writeBytes(p, toBytes(x, to));
}
// Dereferenzierter Zeiger auf ein Array: direkt das Array oder eine byteweise Sicht
function derefView(p, et) {
  if (!p || !p.__ref) throw new Error('Zugriff ueber ungueltigen Pointer');
  const v = p.get();
  if (Array.isArray(v) && !p.off && arrElem(p.t) === et) return v;
  const es = esize(et);
  return new Proxy({}, {
    get: (_, k) => (typeof k === 'string' && /^\d+$/.test(k) ? deref(ptrAdd(p, +k * es), et) : undefined),
    set: (_, k, x) => { derefSet(ptrAdd(p, +k * es), et, x); return true; },
  });
}
function derefObj(p) { if (!p || !p.__ref) throw new Error('Zugriff ueber ungueltigen Pointer'); return p.get(); }
function ptrNum(p) { return p && p.__ref ? (p.base + p.off) >>> 0 : Number(p) >>> 0; }
function ptrFromNum(n) {
  if (n && n.__ref) return n;
  n = Number(n) >>> 0; if (!n) return null;
  const base = n - (n % 0x10000), r = recent.get(base) || recent.get(base - 0x10000);
  if (!r) throw new Error('Zeiger aus Zahl: Adresse unbekannt');
  return Object.assign({}, r, { off: n - r.base });
}
function strNul(s) { const z = s.indexOf('\0'); return z >= 0 ? s.slice(0, z) : s; }
function ptrAdd(p, n) { if (p && p.__ref) { const q = Object.assign({}, p); q.off = (p.off || 0) + n; return q; } return p; }

// Strukturen und Arrays werden bei Zuweisung kopiert, nicht referenziert
function copyInto(dst, src) {
  if (src === dst || src == null || dst == null) return dst;
  if (Array.isArray(dst)) {
    for (let i = 0; i < dst.length && i < src.length; i++) {
      if (dst[i] !== null && typeof dst[i] === 'object') copyInto(dst[i], src[i]); else dst[i] = src[i];
    }
    return dst;
  }
  for (const k of Object.keys(dst)) {
    if (!(k in src)) continue;
    if (dst[k] !== null && typeof dst[k] === 'object' && !dst[k].__ref) copyInto(dst[k], src[k]); else dst[k] = src[k];
  }
  return dst;
}

// Funktion, die wie ein Funktionsbaustein instanziert wird (Codesys toleriert das)
function fnInst(getFn, params, init) {
  const o = Object.assign({}, init);
  Object.defineProperty(o, '__call', {
    enumerable: false,
    value(rt) {
      const args = params.map((p) => (p.s === 'VAR_OUTPUT' ? ref(() => o[p.n], (v) => { o[p.n] = v; }) : o[p.n]));
      o.__ret = getFn()(rt, ...args);
    },
  });
  return o;
}

function makeArray(dims, mk, d = 0) {
  const { lo, hi } = dims[d];
  const a = new Array(hi - lo + 1);
  for (let i = 0; i < a.length; i++) a[i] = d + 1 < dims.length ? makeArray(dims, mk, d + 1) : mk();
  return a;
}

function fillArray(arr, vals) {
  let k = 0;
  const walk = (a) => {
    for (let i = 0; i < a.length && k < vals.length; i++) {
      if (Array.isArray(a[i])) walk(a[i]);
      else if (a[i] !== null && typeof a[i] === 'object') copyInto(a[i], vals[k++]);
      else a[i] = vals[k++];
    }
  };
  walk(arr);
  return arr;
}

function idx(i, lo, hi, where) {
  if (i < lo || i > hi || !Number.isInteger(i)) throw new Error(`Arrayindex ${i} ausserhalb [${lo}..${hi}] in ${where}`);
  return i - lo;
}

function strCut(s, len) { s = String(s); return len && s.length > len ? s.slice(0, len) : s; }

// Arithmetik mit Zeittypen (TIME in ms, TOD in ms, DATE/DT in Sekunden)
function tAdd(a, ta, b, tb) {
  if ((ta === 'DT' || ta === 'DATE') && tb === 'TIME') return a + Math.floor(b / 1000);
  if ((tb === 'DT' || tb === 'DATE') && ta === 'TIME') return b + Math.floor(a / 1000);
  return a + b;
}
function tSub(a, ta, b, tb) {
  if ((ta === 'DT' || ta === 'DATE') && (tb === 'DT' || tb === 'DATE')) return (a - b) * 1000;
  if ((ta === 'DT' || ta === 'DATE') && tb === 'TIME') return a - Math.floor(b / 1000);
  return a - b;
}

function idiv(a, b) { if (b === 0) return 0; return Math.trunc(a / b); }
function mod(a, b) { if (b === 0) return 0; return a % b; }

// Zeichenketten (1-basiert wie IEC)
const strf = {
  LEN: (s) => String(s).length,
  LEFT: (s, n) => String(s).slice(0, Math.max(0, n)),
  RIGHT: (s, n) => (n <= 0 ? '' : String(s).slice(-n)),
  MID: (s, n, p) => String(s).substr(Math.max(0, p - 1), Math.max(0, n)),
  CONCAT: (...a) => a.map(String).join(''),
  INSERT: (s1, s2, p) => String(s1).slice(0, p) + s2 + String(s1).slice(p),
  DELETE: (s, n, p) => String(s).slice(0, p - 1) + String(s).slice(p - 1 + n),
  REPLACE: (s1, s2, n, p) => String(s1).slice(0, p - 1) + s2 + String(s1).slice(p - 1 + n),
  FIND: (s1, s2) => (String(s2) === '' ? 0 : String(s1).indexOf(s2) + 1),
};

class LoopGuard extends Error {}
class WatchdogError extends Error { constructor(m) { super(m); this.name = 'Watchdog'; } }
const { performance } = require('perf_hooks');

function createRuntime(opts = {}) {
  const rt = {
    // Zeitbasis: Millisekunden. Fuer Tests kann sie ersetzt werden.
    clock: opts.clock || (() => Date.now()),
    // Systemzeit als DT (Sekunden seit 1970, lokale Zeit wie auf der SPS)
    wallclock: opts.wallclock || (() => { const d = new Date(); return Math.floor(d.getTime() / 1000) - d.getTimezoneOffset() * 60; }),
    maxLoop: opts.maxLoop || 1000000,
    cycleTime: 0,
    now() { return wrapInt(rt.clock(), 'TIME'); },
    nowDT() { return wrapInt(rt.wallclock(), 'DT'); },
    weekday(sec) { const d = new Date(sec * 1000).getUTCDay(); return d === 0 ? 7 : d; },
    loopErr(where) { throw new LoopGuard(`Schleife in ${where} hat mehr als ${rt.maxLoop} Durchlaeufe (Endlosschleife?)`); },
    // Watchdog: Ende der erlaubten Zykluszeit (performance.now), 0 = aus. Schleifen pruefen es alle 4096 Durchlaeufe.
    deadline: 0,
    wdCheck(where) { if (rt.deadline && performance.now() > rt.deadline) throw new WatchdogError(`Watchdog: Zyklus abgebrochen in Schleife in ${where}`); },
    wrapInt, roundIEC, convert, getBit, setBit, shl, shr, rol, ror, ref, adr, deref, derefSet, ptrAdd, derefView, derefObj, ptrNum, ptrFromNum, strNul,
    copyInto, makeArray, fillArray, fnInst, idx, strCut, tAdd, tSub, idiv, mod, strf, toString, reinterpret,
    fround: Math.fround,
  };
  return rt;
}

module.exports = { createRuntime, wrapInt, convert, INT_RANGE, TIME_TYPES, REAL_TYPES, bitWidth, copyInto, toString, parseStringTo };
