'use strict';
// Testhilfen: OSCAT-Bibliothek mit simulierter Uhr laden, Funktionen und FBs direkt aufrufen
const path = require('path');
function findSt() {
  if (process.env.ST_PKG) return process.env.ST_PKG;
  try { return path.dirname(require.resolve('node-red-contrib-plc-st-cfc/package.json', { paths: [path.join(__dirname, '..'), process.cwd()] })); } catch (e) { /* Entwicklungsordner */ }
  return path.join(__dirname, '..', '..');
}
const ST = findSt();
const { createLibrary, toJsonT } = require(path.join(ST, 'lib'));
const SRC = path.join(__dirname, '..', 'oscat');

function load() {
  let ms = 1000;                      // SPS-Zeit in ms
  let utc = Date.UTC(2026, 10, 29, 12, 0, 0) / 1000;
  const lib = createLibrary({ source: [path.join(SRC, 'OSCAT_BASIC_335.TXT'), path.join(SRC, 'OSCAT_BUILDING_100.TXT')], runtime: { clock: () => ms, wallclock: () => utc } });
  if (lib.errors.length) throw new Error('OSCAT nicht uebersetzt: ' + JSON.stringify(lib.errors.slice(0, 3)));
  const env = {
    lib,
    adv(d) { ms += d; },
    // Ausdruecke in einem kleinen Programm auswerten
    eval(exprs, decl = '') {
      let d = 'VAR_OUTPUT\n', b = '';
      for (const [n, [t, e]] of Object.entries(exprs)) { d += `  ${n} : ${t};\n`; b += `${n} := ${e};\n`; }
      const p = lib.compileProgram(`${d}END_VAR\n${decl ? `VAR\n${decl}\nEND_VAR\n` : ''}${b}`);
      const inst = new p.Class(); inst.__call(lib.rt);
      const o = {}; for (const v of p.outputs) o[v.name] = toJsonT(v.type, inst[v.name]);
      return o;
    },
    one(type, expr, decl) { return env.eval({ r: [type, expr] }, decl).r; },
    // FB-Instanz: Eingaenge setzen, Zyklen laufen lassen
    fb(name) {
      const p = lib.compileProgram(`VAR f : ${name}; END_VAR`);
      const inst = new p.Class();
      const f = inst.f;
      const keys = new Map(Object.keys(f).map((k) => [k.toUpperCase(), k]));
      const k = (n) => { const x = keys.get(n.toUpperCase()); if (!x) throw new Error(`${name} hat kein ${n}`); return x; };
      // VAR_IN_OUT (Referenzen) an eigene Variablen binden, wie im aufrufenden Programm
      const io = {};
      for (const key of Object.keys(f)) {
        if (f[key] && f[key].__ref) { const box = { v: f[key].get() }; io[key] = box; f[key] = lib.rt.ref(() => box.v, (v) => { box.v = v; }); }
      }
      const h = {
        set(o) { for (const [n, v] of Object.entries(o)) { const x = k(n); if (io[x]) io[x].v = v; else f[x] = v; } return h; },
        run(cycles = 1, dt = 100) { for (let i = 0; i < cycles; i++) { f.__call(lib.rt); env.adv(dt); } return h; },
        get(n) { const x = k(n); return io[x] ? io[x].v : f[x]; },
        raw: f,
      };
      return h;
    },
  };
  return env;
}

// Kleines Test-Geruest
const results = { pass: 0, fail: 0, list: [] };
function check(name, ok, info) {
  if (ok) results.pass++; else results.fail++;
  results.list.push({ name, ok, info });
  console.log(`  ${ok ? 'ok    ' : 'FEHLER'} ${name}${info !== undefined ? '  (' + info + ')' : ''}`);
}
const near = (name, act, exp, tol) => check(name, typeof act === 'number' && Math.abs(act - exp) <= tol, `${fmt(act)} statt ${fmt(exp)} ±${tol}`);
const eq = (name, act, exp) => check(name, JSON.stringify(act) === JSON.stringify(exp), `${JSON.stringify(act)}${JSON.stringify(act) === JSON.stringify(exp) ? '' : ' statt ' + JSON.stringify(exp)}`);
const fmt = (x) => (typeof x === 'number' ? +x.toPrecision(6) : JSON.stringify(x));
const D = (y, m, d) => Date.UTC(y, m - 1, d) / 1000;
const DT = (y, m, d, h = 0, mi = 0, s = 0) => Date.UTC(y, m - 1, d, h, mi, s) / 1000;
const TOD = (h, m = 0, s = 0) => ((h * 60 + m) * 60 + s) * 1000;

module.exports = { load, check, near, eq, results, D, DT, TOD };
