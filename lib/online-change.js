'use strict';
// Online Change wie in Codesys: beim Deploy werden die Werte der alten Instanz in die neue uebernommen,
// statt den Baustein neu zu starten. Zugeordnet wird ueber den Namen und den Typ: Variablen mit gleichem
// Namen und gleichem Typ behalten ihren Wert, neue oder geaenderte Variablen starten mit dem Startwert.
// Laufende Timer (TON, TOF, TP) laufen weiter, weil ihre Startzeit mit uebernommen wird.

const typeSig = (t) => {
  if (!t) return '?';
  switch (t.k) {
    case 'elem': return t.n === 'ANY_INT' ? 'DINT' : t.n === 'ANY_REAL' ? 'REAL' : t.n;
    case 'string': return `STRING(${t.len || 80})`;
    case 'array': return `ARRAY[${t.dims.map((d) => `${d.lo}..${d.hi}`).join(',')}] OF ${typeSig(t.elem)}`;
    case 'pointer': return `POINTER TO ${typeSig(t.to)}`;
    case 'reference': return `REFERENCE TO ${typeSig(t.to)}`;
    default: return `${t.k}:${String(t.name || '').toUpperCase()}`;
  }
};
const fbVars = (t) => (t && t.pou && t.pou.vars ? t.pou.vars : []);
const skipVar = (v) => v.section === 'VAR_TEMP' || v.section === 'VAR_IN_OUT' || v.constant;
const isObj = (x) => x !== null && typeof x === 'object';

// Kopiert einen Wert von alt nach neu. Liefert den neuen Wert (bei einfachen Typen) oder das
// veraenderte Objekt. stats zaehlt uebernommene und uebersprungene Werte.
function copyValue(ot, ov, nt, nv, stats) {
  if (!ot || !nt) return nv;
  // Zeiger und Referenzen zeigen in den alten Speicher: nicht uebernehmen
  if (ot.k === 'pointer' || ot.k === 'reference' || nt.k === 'pointer' || nt.k === 'reference') { stats.skipped++; return nv; }
  if (ov && ov.__ref) { stats.skipped++; return nv; }
  if (nt.k === 'fb' || nt.k === 'struct') {
    if (ot.k !== nt.k || String(ot.name || '').toUpperCase() !== String(nt.name || '').toUpperCase() || !isObj(ov) || !isObj(nv)) { stats.skipped++; return nv; }
    if (nt.k === 'struct') {
      const old = new Map(ot.fields.map((f) => [f.name.toUpperCase(), f]));
      for (const f of nt.fields) {
        const of = old.get(f.name.toUpperCase());
        if (!of) continue;
        const r = copyValue(of.type, ov[of.name], f.type, nv[f.name], stats);
        if (!isObj(nv[f.name])) nv[f.name] = r;
      }
    } else copyVars(fbVars(ot), ov, fbVars(nt), nv, stats);
    return nv;
  }
  if (nt.k === 'array') {
    if (ot.k !== 'array' || typeSig(ot) !== typeSig(nt) || !Array.isArray(ov) || !Array.isArray(nv)) { stats.skipped++; return nv; }
    const sub = (t) => (t.dims.length > 1 ? { k: 'array', dims: t.dims.slice(1), elem: t.elem } : t.elem);
    const os = sub(ot), ns = sub(nt);
    for (let i = 0; i < nv.length && i < ov.length; i++) {
      const r = copyValue(os, ov[i], ns, nv[i], stats);
      if (!isObj(nv[i])) nv[i] = r;
    }
    return nv;
  }
  // einfache Werte: nur bei gleichem Typ
  if (typeSig(ot) !== typeSig(nt)) { stats.skipped++; return nv; }
  stats.copied++;
  return ov;
}

// Variablenliste alt -> neu, Zuordnung ueber den Namen (Gross-/Kleinschreibung egal)
function copyVars(oldVars, oldObj, newVars, newObj, stats) {
  const old = new Map(oldVars.filter((v) => !skipVar(v)).map((v) => [v.name.toUpperCase(), v]));
  for (const v of newVars) {
    if (skipVar(v)) continue;
    const ov = old.get(v.name.toUpperCase());
    if (!ov) { stats.added++; continue; }
    const r = copyValue(ov.type, oldObj[ov.name], v.type, newObj[v.name], stats);
    if (!isObj(newObj[v.name])) newObj[v.name] = r;
  }
  return stats;
}

function transfer(oldVars, oldObj, newVars, newObj) {
  return copyVars(oldVars, oldObj, newVars, newObj, { copied: 0, skipped: 0, added: 0 });
}

module.exports = { transfer, typeSig };
