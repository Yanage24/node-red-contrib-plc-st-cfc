'use strict';
const { Library, CompileError } = require('./compiler');
const { loadSources, readCodesysExport, readPlcOpen } = require('./codesys-export');
const { createRuntime, convert, copyInto, wrapInt, parseStringTo, INT_RANGE, TIME_TYPES } = require('./runtime');
const cfc = require('./cfc');

// "Name = Wert" je Zeile -> Objekt
function parseDefines(text) {
  const out = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_]\w*)\s*[:=]+\s*(-?[\d.]+|16#[0-9A-Fa-f]+)\s*;?\s*$/.exec(line);
    if (m) out[m[1]] = /^16#/.test(m[2]) ? parseInt(m[2].slice(3), 16) : Number(m[2]);
  }
  return out;
}

function createLibrary(opts = {}) {
  const lib = new Library({ defines: Object.assign({}, opts.defines || {}, parseDefines(opts.definesText)), runtime: opts.runtime });
  const info = { files: 0, units: 0, skipped: [] };
  const sources = [].concat(opts.source || []).filter(Boolean);
  const importedPlans = [];
  for (const s of sources) {
    const r = loadSources(s);
    if (r.plans) importedPlans.push(...r.plans);
    info.files++;
    info.skipped.push(...r.skipped);
    for (const u of r.units) { lib.add(u.name, u.text, { gvlName: u.name, file: u.file, path: u.path }); info.units++; }
  }
  for (const u of opts.units || []) { lib.add(u.name, u.text, { gvlName: u.name }); info.units++; }
  if (opts.supplement && opts.supplement.trim()) lib.add('Ergaenzungen', opts.supplement, { gvlName: 'Ergaenzungen' });
  // CFC-Plaene: aus Optionen und aus *.cfc.json in den Quellen, als ST in die Bibliothek
  const plans = [];
  for (const s of sources) for (const p of loadCfcPlans(s)) plans.push(p);
  plans.push(...importedPlans);
  for (const p of [].concat(opts.cfc || [])) plans.push(typeof p === 'string' ? JSON.parse(p) : p);
  lib.cfc = {};
  if (plans.length) {
    const resolver = cfc.makeResolver(lib, plans);
    for (const p of plans) {
      const g = cfc.generate(p, { resolver });
      const nm = g.name || '?';
      g.plan = p;
      lib.cfc[nm] = g;
      for (const e of g.errors) lib.errors.push({ unit: nm, message: e.message, element: e.element, pin: e.pin, phase: 'cfc' });
      for (const w of g.warnings) lib.warnings.push({ unit: nm, message: w.message, element: w.element, pin: w.pin });
      if (g.ok) { lib.add(nm, g.st, { cfc: true, file: p.__file || null }); info.units++; }
    }
  }
  lib.build();
  for (const e of lib.errors) {
    const g = lib.cfc[e.unit];
    if (g && e.phase !== 'cfc' && e.element === undefined) e.element = cfc.elementForLine(g, e.line);
  }
  const pous = Object.values(lib.report.pous).filter((p) => !p.system);
  info.pous = pous.length;
  info.pousOk = pous.filter((p) => p.ok).length;
  lib.info = info;
  return lib;
}

// *.cfc.json-Dateien (einzeln oder in Ordnern) als CFC-Plaene laden
function loadCfcPlans(p) {
  const fs = require('fs'), path = require('path');
  const out = [];
  let st;
  try { st = fs.statSync(p); } catch (e) { return out; }
  if (st.isDirectory()) {
    for (const f of fs.readdirSync(p)) out.push(...loadCfcPlans(path.join(p, f)));
  } else if (/\.cfc\.json$/i.test(p)) {
    const plan = JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
    Object.defineProperty(plan, '__file', { value: p, enumerable: false });
    out.push(plan);
  }
  return out;
}

// CFC-Plan als Programm eines Nodes uebersetzen (wie compileProgram fuer ST)
function compileCfcProgram(lib, plan) {
  if (!lib._built) lib.build();
  const p = typeof plan === 'string' ? JSON.parse(plan) : plan;
  const g = cfc.generate(p, { resolver: cfc.makeResolver(lib, [p]) });
  if (!g.ok) {
    const e = new CompileError(g.errors[0].message, null, g.name);
    e.element = g.errors[0].element; e.pin = g.errors[0].pin; e.errors = g.errors; e.cfc = g;
    throw e;
  }
  try {
    const r = lib.compileProgram(g.st, g.name);
    r.cfc = g;
    return r;
  } catch (e) {
    e.element = cfc.elementForLine(g, e.line);
    e.cfc = g;
    throw e;
  }
}

// Wert aus JSON (Node-RED) in den ST-Typ wandeln
function fromJson(t, v, cur) {
  if (!t) return v;
  if (t.k === 'elem') {
    const n = t.n;
    if (n === 'BOOL') return v === true || v === 1 || /^(true|1|ein|on)$/i.test(String(v));
    if (typeof v === 'string') return parseStringTo(v, n);
    if (n === 'REAL') return Math.fround(Number(v) || 0);
    if (n === 'LREAL') return Number(v) || 0;
    if (INT_RANGE[n] || TIME_TYPES.has(n)) return wrapInt(Number(v) || 0, n);
    return v;
  }
  if (t.k === 'string') return v == null ? '' : String(v);
  if (t.k === 'struct' && v && typeof v === 'object' && cur) {
    for (const f of t.fields) {
      const key = Object.keys(v).find((k) => k.toUpperCase() === f.name.toUpperCase());
      if (key === undefined || v[key] === null) continue;   // fehlend oder null: Startwert bleiben lassen
      if (cur[f.name] !== null && typeof cur[f.name] === 'object') fromJson(f.type, v[key], cur[f.name]);
      else cur[f.name] = fromJson(f.type, v[key]);
    }
    return cur;
  }
  if (t.k === 'array' && Array.isArray(v) && cur) {
    const sub = t.dims.length > 1 ? { k: 'array', dims: t.dims.slice(1), elem: t.elem } : t.elem;
    for (let i = 0; i < cur.length && i < v.length; i++) {
      if (cur[i] !== null && typeof cur[i] === 'object') fromJson(sub, v[i], cur[i]); else cur[i] = fromJson(sub, v[i]);
    }
    return cur;
  }
  if (cur && typeof cur === 'object' && v && typeof v === 'object') return copyInto(cur, v);
  return v;
}

// Werte fuer Node-RED als reines JSON ausgeben
function toJson(v) {
  if (v === null || typeof v !== 'object') return v;
  if (v.__ref) return toJson(v.get());
  if (Array.isArray(v)) return v.map(toJson);
  const o = {};
  for (const k of Object.keys(v)) { if (!k.startsWith('__')) o[k] = toJson(v[k]); }
  return o;
}

// Typbewusste Ausgabe: REAL mit 7 signifikanten Stellen (21.1 statt 21.100000381469727)
function toJsonT(t, v) {
  if (!t) return toJson(v);
  if (t.k === 'elem') {
    if (t.n === 'REAL' && typeof v === 'number' && Number.isFinite(v)) return Number(v.toPrecision(7));
    return v;
  }
  if (t.k === 'struct' && v && typeof v === 'object') {
    const o = {};
    for (const f of t.fields) o[f.name] = toJsonT(f.type, v[f.name]);
    return o;
  }
  if (t.k === 'array' && Array.isArray(v)) {
    const sub = t.dims.length > 1 ? { k: 'array', dims: t.dims.slice(1), elem: t.elem } : t.elem;
    return v.map((x) => toJsonT(sub, x));
  }
  return toJson(v);
}

module.exports = { cfc, compileCfcProgram, toJsonT, Library, CompileError, createLibrary, parseDefines, loadSources, readCodesysExport, readPlcOpen, createRuntime, convert, fromJson, toJson };
