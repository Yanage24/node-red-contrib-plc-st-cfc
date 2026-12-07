'use strict';
// Tests des CFC-Generators: Uebersetzung nach ST, Laufzeitverhalten, Fehlermeldungen
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createLibrary, compileCfcProgram, cfc } = require('../lib');

let pass = 0, fail = 0;
const ok = (c, m, extra) => { if (c) pass++; else { fail++; console.log('  FEHLER:', m, extra !== undefined ? JSON.stringify(extra) : ''); } };
let sim = 0;

// Kleiner Baukasten fuer Plaene
const inp = (id, expr, x, y) => ({ id, type: 'input', expr, x, y });
const out = (id, expr, x, y) => ({ id, type: 'output', expr, x, y });
const box = (id, call, order, more) => Object.assign({ id, type: 'box', call, order, x: 100 * (order || 1), y: 50 }, more || {});
const L = (f, fp, t, tp, negate) => ({ from: [f, fp], to: [t, tp], negate: !!negate });
const plan = (name, decl, elements, links, kind) => ({ format: 'st-cfc/1', pou: Object.assign({ name, kind: kind || 'FUNCTION_BLOCK' }, kind === 'FUNCTION' ? { returnType: 'INT' } : {}), decl, elements, links });

const ST_UNITS = `
TYPE tRaum : STRUCT Temp : REAL; Soll : REAL := 21.0; Name : STRING(20); END_STRUCT END_TYPE
FUNCTION Addiere : INT
VAR_INPUT a : INT; b : INT := 10; END_VAR
Addiere := a + b;
END_FUNCTION
FUNCTION_BLOCK FB_Hochzaehlen
VAR_INPUT Ein : BOOL; END_VAR
VAR_IN_OUT Zaehler : INT; END_VAR
IF Ein THEN Zaehler := Zaehler + 1; END_IF;
END_FUNCTION_BLOCK
`;

const pumpe = plan('FB_Pumpe',
  'VAR_INPUT\n  Freigabe : BOOL;\n  Temp_Aussen : REAL;\nEND_VAR\nVAR_OUTPUT\n  Pumpe_Ein : BOOL;\nEND_VAR\nVAR\n  tVerzoeg : TON;\nEND_VAR',
  [inp('e1', 'Temp_Aussen', 40, 80), inp('e2', '5.0', 40, 120), box('e3', 'LT', 1), inp('e4', 'Freigabe', 200, 30),
    box('e5', 'AND', 2), box('e6', 'TON', 3, { instance: 'tVerzoeg', params: { PT: 'T#30S' } }), out('e7', 'Pumpe_Ein', 640, 50)],
  [L('e1', 'OUT', 'e3', 'IN1'), L('e2', 'OUT', 'e3', 'IN2'), L('e4', 'OUT', 'e5', 'IN1'), L('e3', 'OUT', 'e5', 'IN2'),
    L('e5', 'OUT', 'e6', 'IN'), L('e6', 'Q', 'e7', 'IN')]);

// Ein CFC-Plan, der einen anderen CFC-Plan (FB_Pumpe) und eine ST-Funktion aufruft
const anlage = plan('FB_Anlage',
  'VAR_INPUT Ein : BOOL; Aussen : REAL; END_VAR\nVAR_OUTPUT Laeuft : BOOL; Summe : INT; END_VAR\nVAR P1 : FB_Pumpe; END_VAR',
  [inp('a', 'Ein', 0, 0), inp('b', 'Aussen', 0, 40), box('p', 'FB_Pumpe', 1, { instance: 'P1' }), out('o', 'Laeuft', 300, 0),
    inp('c', '5', 0, 80), box('f', 'Addiere', 2), out('s', 'Summe', 300, 80)],
  [L('a', 'OUT', 'p', 'Freigabe'), L('b', 'OUT', 'p', 'Temp_Aussen'), L('p', 'Pumpe_Ein', 'o', 'IN'), L('c', 'OUT', 'f', 'a'), L('f', 'OUT', 's', 'IN')]);

const lib = createLibrary({ runtime: { clock: () => sim }, units: [{ name: 'Basis', text: ST_UNITS }], cfc: [anlage, pumpe] });
ok(lib.errors.length === 0, 'Bibliothek mit zwei CFC-Plaenen uebersetzt', lib.errors);
ok(lib.report.pous.FB_Pumpe && lib.report.pous.FB_Pumpe.ok && lib.report.pous.FB_Anlage && lib.report.pous.FB_Anlage.ok, 'CFC-Plaene stehen als Bausteine in der Bibliothek');

function prog(code) { const p = lib.compileProgram(code, 'T'); return new p.Class(); }
function cyc(i, n = 1) { for (let k = 0; k < n; k++) i.__call(lib.rt); return i; }
function node(pl) { const r = compileCfcProgram(lib, pl); return { r, i: new r.Class() }; }

console.log('Erzeugter Code');
const st = lib.cfc.FB_Pumpe.st;
ok(/_cfc_e3 := Temp_Aussen < 5\.0;/.test(st), 'Vergleich als Ausdruck', st);
ok(/_cfc_e5 := Freigabe AND _cfc_e3;/.test(st), 'AND mit versteckter Variable', st);
ok(/tVerzoeg\(IN := _cfc_e5, PT := T#30S\);/.test(st), 'FB-Aufruf mit Verbindung und Wert am Pin', st);
ok(/Pumpe_Ein := tVerzoeg\.Q;/.test(st), 'Ausgang direkt nach dem speisenden Baustein', st);
ok(/_cfc_e3 : BOOL;/.test(st) && /_cfc_e5 : BOOL;/.test(st), 'Typen der versteckten Variablen bestimmt', st);
const g = lib.cfc.FB_Pumpe;
const lineOf = (re) => g.st.split('\n').findIndex((l) => re.test(l)) + 1;
ok(g.map[lineOf(/tVerzoeg\(/)] === 'e6' && g.map[lineOf(/Pumpe_Ein :=/)] === 'e7', 'Quellzuordnung Zeile -> Element');
ok(JSON.stringify(g.order) === '["e3","e5","e6"]', 'Abarbeitungsreihenfolge nach Nummern', g.order);

console.log('Laufzeit');
sim = 0;
let i = prog('VAR_OUTPUT q : BOOL; END_VAR VAR f : FB_Pumpe; END_VAR\nf(Freigabe := TRUE, Temp_Aussen := 2.0); q := f.Pumpe_Ein;');
cyc(i); ok(i.q === false, 'Pumpe noch aus (Verzoegerung laeuft)');
sim = 29000; cyc(i); ok(i.q === false, 'nach 29 s noch aus');
sim = 30000; cyc(i); ok(i.q === true, 'nach 30 s ein: CFC-Baustein aus ST aufgerufen');
sim = 0;
i = prog('VAR_OUTPUT q : BOOL; s : INT; END_VAR VAR a : FB_Anlage; END_VAR\na(Ein := TRUE, Aussen := 2.0); q := a.Laeuft; s := a.Summe;');
cyc(i); ok(i.s === 15, 'CFC ruft ST-Funktion mit Standardwert auf (5 + 10)', i.s);
sim = 31000; cyc(i); ok(i.q === true, 'CFC ruft CFC auf');

console.log('Reihenfolge und Rueckkopplung');
// Zaehler mit Rueckkopplung: ADD liest den eigenen Ausgang aus dem vorherigen Zyklus
const zaehler = plan('P_Zaehler', 'VAR_OUTPUT N : DINT; END_VAR',
  [inp('k', '1', 0, 0), box('add', 'ADD', 1), out('o', 'N', 200, 0)],
  [L('add', 'OUT', 'add', 'IN1'), L('k', 'OUT', 'add', 'IN2'), L('add', 'OUT', 'o', 'IN')]);
let n = node(zaehler);
cyc(n.i, 3); ok(n.i.N === 3, 'Rueckkopplung zaehlt pro Zyklus', n.i.N);
// Zwei MOVE-Boxen in umgekehrter Nummerierung: Ausgang hinkt einen Zyklus nach
const kette = (orders) => plan('P_Kette', 'VAR_INPUT x : INT; END_VAR\nVAR_OUTPUT y : INT; END_VAR',
  [inp('i', 'x', 0, 0), box('m1', 'MOVE', orders[0], { x: 100 }), box('m2', 'MOVE', orders[1], { x: 200 }), out('o', 'y', 300, 0)],
  [L('i', 'OUT', 'm1', 'IN'), L('m1', 'OUT', 'm2', 'IN'), L('m2', 'OUT', 'o', 'IN')]);
n = node(kette([2, 1]));
n.i.x = 7; cyc(n.i); ok(n.i.y === 0, 'falsche Reihenfolge: Wert kommt erst im naechsten Zyklus', n.i.y);
cyc(n.i); ok(n.i.y === 7, 'und dann verspaetet an');
const sorted = cfc.renumber(kette([2, 1]), 'dataflow');
ok(sorted.elements.find((e) => e.id === 'm1').order === 1 && sorted.elements.find((e) => e.id === 'm2').order === 2, 'Reihenfolge nach Datenfluss korrigiert');
n = node(sorted);
n.i.x = 7; cyc(n.i); ok(n.i.y === 7, 'nach Datenfluss sofort richtig');
const pos = cfc.renumber(kette([2, 1]), 'position');
ok(pos.elements.find((e) => e.id === 'm1').order === 1, 'Reihenfolge nach Position (links zuerst)');
ok(cfc.nextOrder(kette([2, 1])) === 3, 'naechste freie Nummer fuer neue Box');
// Rueckkopplung ueber zwei Boxen: Datenfluss-Sortierung bricht den Kreis an der kleinsten Nummer
const kreis = plan('P_Kreis', 'VAR_OUTPUT y : DINT; END_VAR',
  [inp('k', '1', 0, 0), box('a', 'ADD', 2, { x: 100 }), box('b', 'MOVE', 1, { x: 200 }), out('o', 'y', 300, 0)],
  [L('b', 'OUT', 'a', 'IN1'), L('k', 'OUT', 'a', 'IN2'), L('a', 'OUT', 'b', 'IN'), L('b', 'OUT', 'o', 'IN')]);
const ks = cfc.renumber(kreis, 'dataflow');
ok(ks.elements.find((e) => e.id === 'b').order === 1 && ks.elements.find((e) => e.id === 'a').order === 2, 'Kreis: kleinste Nummer bleibt zuerst');
n = node(ks); cyc(n.i, 4); ok(n.i.y === 3, 'Kreis zaehlt mit einem Zyklus Versatz', n.i.y);
// Ohne Nummern: Reihenfolge nach Position
const ohne = kette([undefined, undefined]);
n = node(ohne); n.i.x = 5; cyc(n.i); ok(n.i.y === 5, 'Boxen ohne Nummer: nach Position');

console.log('Negation, Marken, Instanzen');
const flanke = plan('P_Flanke', 'VAR_INPUT Taster : BOOL; Sperre : BOOL; END_VAR\nVAR_OUTPUT Anzahl : WORD; Frei : BOOL; END_VAR',
  [inp('t', 'Taster', 0, 0), inp('s', 'Sperre', 0, 40), box('and', 'AND', 1), { id: 'ms', type: 'mark-source', name: 'Impuls', x: 200, y: 0 },
    { id: 'mk', type: 'mark-sink', name: 'impuls', x: 0, y: 200 }, box('rt', 'R_TRIG', 2), box('ctu', 'CTU', 3, { params: { PV: '100' } }),
    out('o', 'Anzahl', 400, 200), out('f', 'Frei', 400, 0), { id: 'c1', type: 'comment', text: 'Zaehlt Tastendruecke', x: 0, y: 300 }],
  [L('t', 'OUT', 'and', 'IN1'), L('s', 'OUT', 'and', 'IN2', true), L('and', 'OUT', 'ms', 'IN'), L('mk', 'OUT', 'rt', 'CLK'),
    L('rt', 'Q', 'ctu', 'CU'), L('ctu', 'CV', 'o', 'IN'), L('s', 'OUT', 'f', 'IN', true)]);
n = node(flanke);
ok(/_cfc_and := Taster AND \(NOT Sperre\);/.test(n.r.cfc.st), 'Negation an der Verbindung', n.r.cfc.st);
ok(/_cfc_rt\(CLK := _cfc_and\);/.test(n.r.cfc.st), 'Verbindungsmarke aufgeloest, Instanz automatisch angelegt', n.r.cfc.st);
ok(/Frei := NOT Sperre;/.test(n.r.cfc.st), 'Eingang direkt auf Ausgang mit Negation');
for (const v of [true, false, true, false, true]) { n.i.Taster = v; cyc(n.i); }
ok(n.i.Anzahl === 3, 'drei Flanken gezaehlt', n.i.Anzahl);
n.i.Sperre = true; n.i.Taster = false; cyc(n.i); n.i.Taster = true; cyc(n.i);
ok(n.i.Anzahl === 3 && n.i.Frei === false, 'Sperre wirkt');

console.log('Typen');
const raum = plan('P_Raum', 'VAR_INPUT R : tRaum; Offset : REAL; END_VAR\nVAR_OUTPUT Zu_Kalt : BOOL; Grenze : REAL; Wahl : REAL; Begrenzt : INT; Txt : STRING; END_VAR',
  [inp('t', 'R.Temp', 0, 0), inp('so', 'R.Soll', 0, 40), inp('of', 'Offset', 0, 80), box('sub', 'SUB', 1), box('lt', 'LT', 2),
    out('o1', 'Zu_Kalt', 400, 0), out('o2', 'Grenze', 400, 40),
    box('sel', 'SEL', 3, { params: { IN0: '1.5', IN1: '2.5' } }), out('o3', 'Wahl', 400, 120),
    box('lim', 'LIMIT', 4, { params: { MN: '0', IN: '250', MX: '100' } }), out('o4', 'Begrenzt', 400, 160),
    box('cv', 'REAL_TO_STRING', 5), out('o5', 'Txt', 400, 200)],
  [L('so', 'OUT', 'sub', 'IN1'), L('of', 'OUT', 'sub', 'IN2'), L('t', 'OUT', 'lt', 'IN1'), L('sub', 'OUT', 'lt', 'IN2'),
    L('lt', 'OUT', 'o1', 'IN'), L('sub', 'OUT', 'o2', 'IN'), L('lt', 'OUT', 'sel', 'G'), L('sel', 'OUT', 'o3', 'IN'),
    L('lim', 'OUT', 'o4', 'IN'), L('t', 'OUT', 'cv', 'IN'), L('cv', 'OUT', 'o5', 'IN')]);
n = node(raum);
ok(/_cfc_sub : REAL;/.test(n.r.cfc.st) && /_cfc_lt : BOOL;/.test(n.r.cfc.st) && /_cfc_sel : REAL;/.test(n.r.cfc.st), 'Typen aus Strukturfeldern und Literalen', n.r.cfc.st);
ok(/_cfc_lim : DINT;/.test(n.r.cfc.st) && /_cfc_cv : STRING;/.test(n.r.cfc.st), 'LIMIT aus Literalen DINT, Umwandlung nach STRING');
n.i.R.Temp = 19.0; n.i.Offset = 1.5; cyc(n.i);
ok(n.i.Zu_Kalt === true && n.i.Grenze === 19.5 && n.i.Wahl === 2.5 && n.i.Begrenzt === 100, 'Rechnung mit Struktur, SEL und LIMIT', [n.i.Zu_Kalt, n.i.Grenze, n.i.Wahl, n.i.Begrenzt]);
ok(typeof n.i.Txt === 'string' && n.i.Txt.length > 0, 'REAL_TO_STRING', n.i.Txt);
// Typ manuell an der Box
const manuell = plan('P_Manuell', 'VAR_OUTPUT y : LREAL; END_VAR',
  [inp('a', '1', 0, 0), inp('b', '2', 0, 40), box('add', 'ADD', 1, { resultType: 'LREAL' }), out('o', 'y', 200, 0)],
  [L('a', 'OUT', 'add', 'IN1'), L('b', 'OUT', 'add', 'IN2'), L('add', 'OUT', 'o', 'IN')]);
n = node(manuell);
ok(/_cfc_add : LREAL;/.test(n.r.cfc.st), 'Ergebnistyp an der Box ueberschreibt die Ableitung');
// ADD mit drei Eingaengen
const add3 = plan('P_Add3', 'VAR_OUTPUT y : INT; END_VAR VAR a : INT := 1; END_VAR',
  [inp('a', 'a', 0, 0), inp('b', '2', 0, 40), inp('c', '3', 0, 80), box('add', 'ADD', 1, { inputs: 3 }), out('o', 'y', 200, 0)],
  [L('a', 'OUT', 'add', 'IN1'), L('b', 'OUT', 'add', 'IN2'), L('c', 'OUT', 'add', 'IN3'), L('add', 'OUT', 'o', 'IN')]);
n = node(add3); cyc(n.i);
ok(n.i.y === 6 && /_cfc_add : INT;/.test(n.r.cfc.st), 'ADD mit drei Eingaengen, Typ vom Variableneingang', n.r.cfc.st);

console.log('Funktion, VAR_IN_OUT, Dateien');
const fn = plan('F_Doppelt', 'VAR_INPUT x : INT; END_VAR',
  [inp('x', 'x', 0, 0), inp('k', '2', 0, 40), box('mul', 'MUL', 1), out('o', 'F_Doppelt', 200, 0)],
  [L('x', 'OUT', 'mul', 'IN1'), L('k', 'OUT', 'mul', 'IN2'), L('mul', 'OUT', 'o', 'IN')], 'FUNCTION');
const inout = plan('P_InOut', 'VAR_INPUT Ein : BOOL; END_VAR\nVAR_OUTPUT Z : INT; END_VAR\nVAR Hz : FB_Hochzaehlen; END_VAR',
  [inp('e', 'Ein', 0, 0), inp('z', 'Z', 0, 40), box('h', 'FB_Hochzaehlen', 1, { instance: 'Hz' })],
  [L('e', 'OUT', 'h', 'Ein'), L('z', 'OUT', 'h', 'Zaehler')]);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfc-'));
fs.writeFileSync(path.join(dir, 'Basis.st'), ST_UNITS);
fs.mkdirSync(path.join(dir, 'cfc'));
fs.writeFileSync(path.join(dir, 'cfc', 'F_Doppelt.cfc.json'), JSON.stringify(fn, null, 2));
fs.writeFileSync(path.join(dir, 'cfc', 'P_InOut.cfc.json'), JSON.stringify(inout));
const lib2 = createLibrary({ source: dir });
ok(lib2.errors.length === 0 && lib2.cfc.F_Doppelt && lib2.cfc.P_InOut, 'CFC-Plaene aus *.cfc.json im Bibliotheksordner geladen', lib2.errors);
const p2 = lib2.compileProgram('VAR_OUTPUT y : INT; z : INT; END_VAR VAR h : P_InOut; END_VAR\ny := F_Doppelt(x := 21); h(Ein := TRUE); h(Ein := TRUE); z := h.Z;', 'T');
const i2 = new p2.Class(); i2.__call(lib2.rt);
ok(i2.y === 42, 'CFC-Funktion aus ST aufgerufen', i2.y);
ok(i2.z === 2, 'VAR_IN_OUT ueber Eingangsvariable', i2.z);

console.log('Fehlermeldungen');
const err = (pl, re, el, what) => {
  const r = cfc.generate(pl, { library: lib });
  const e = r.errors.find((x) => re.test(x.message));
  ok(!r.ok && e && (el === undefined || e.element === el), what, r.errors);
};
const base = () => plan('P_F', 'VAR_INPUT a : INT; END_VAR\nVAR_OUTPUT y : INT; END_VAR\nVAR T1 : TON; END_VAR', [inp('a', 'a', 0, 0), out('o', 'y', 300, 0)], []);
let pl = base(); pl.elements.push(box('b', 'GIBTSNICHT', 1)); err(pl, /Unbekannter Baustein/, 'b', 'Unbekannter Baustein');
pl = base(); pl.elements.push(box('b', 'ADD', 1)); pl.links.push(L('a', 'OUT', 'b', 'IN1'));
err(pl, /IN2 ist nicht verbunden/, 'b', 'Offener Operator-Eingang');
pl = base(); pl.elements.push(box('b', 'MOVE', 1)); pl.links.push(L('a', 'OUT', 'b', 'IN'), L('a', 'OUT', 'b', 'IN'));
err(pl, /mehr als eine Verbindung/, 'b', 'Zwei Verbindungen auf einen Eingang');
pl = base(); pl.elements.push(box('b', 'MOVE', 1)); pl.links.push(L('a', 'OUT', 'b', 'XY'));
err(pl, /Eingang XY gibt es nicht/, 'b', 'Unbekannter Pin');
pl = base(); pl.elements.push(box('b', 'TON', 1, { instance: 'Tx' })); err(pl, /nicht deklariert/, 'b', 'Instanz nicht deklariert');
pl = base(); pl.elements.push(box('b', 'TOF', 1, { instance: 'T1' })); err(pl, /nicht den Typ TOF/, 'b', 'Instanz mit falschem Typ');
pl = base(); pl.elements.push(box('b', 'TON', 1, { instance: 'T1' }), box('c', 'TON', 2, { instance: 'T1' })); err(pl, /mehreren Boxen/, 'c', 'Instanz doppelt verwendet');
pl = base(); pl.elements.push({ id: 'mk', type: 'mark-sink', name: 'Weg', x: 0, y: 0 }); pl.links.push(L('mk', 'OUT', 'o', 'IN'));
err(pl, /fehlt die Quelle/, 'mk', 'Verbindungsmarke ohne Quelle');
pl = base(); pl.elements.push(inp('u', 'Unbekannt.Feld', 0, 40), box('b', 'ADD', 1)); pl.links.push(L('u', 'OUT', 'b', 'IN1'), L('u', 'OUT', 'b', 'IN2'));
err(pl, /nicht bestimmbar/, 'b', 'Typ nicht bestimmbar');
pl = base(); pl.decl = 'VAR_INPUT a : INT END_VAR'; err(pl, /Deklaration/, 'decl', 'Syntaxfehler in der Deklaration');
pl = base(); pl.elements.push(inp('x', 'a +', 0, 40)); err(pl, /Eingang:/, 'x', 'Syntaxfehler im Eingangsausdruck');
pl = base(); pl.elements.push(out('x', 'a + 1', 0, 40)); err(pl, /Ausgang:/, 'x', 'Ausgang ist keine Variable');
pl = base(); pl.elements.push(box('b', 'FB_Hochzaehlen', 1)); pl.links.push(L('a', 'OUT', 'b', 'Ein'));
err(pl, /muss verbunden sein/, 'b', 'VAR_IN_OUT offen');
pl = base(); pl.elements.push(box('m', 'MOVE', 1), box('b', 'FB_Hochzaehlen', 2)); pl.links.push(L('a', 'OUT', 'm', 'IN'), L('m', 'OUT', 'b', 'Zaehler'));
err(pl, /braucht direkt eine Variable/, 'b', 'VAR_IN_OUT an Boxausgang');
// Compilerfehler wird auf das Element zurueckgefuehrt
pl = base(); pl.elements.push(inp('s', 'Gibtsnicht', 0, 40), box('b', 'ADD', 1)); pl.links.push(L('a', 'OUT', 'b', 'IN1'), L('s', 'OUT', 'b', 'IN2'), L('b', 'OUT', 'o', 'IN'));
let ce = null; try { compileCfcProgram(lib, pl); } catch (e) { ce = e; }
ok(ce && ce.element === 'b', 'Compilerfehler zeigt auf die Box', ce && { m: ce.message, el: ce.element });
const libBad = createLibrary({ cfc: [pl] });
const be = libBad.errors.find((e) => e.unit === 'P_F');
ok(be && be.element === 'b', 'Compilerfehler in der Bibliothek mit Element', libBad.errors);
pl = base(); pl.elements.push(box('b', 'GIBTSNICHT', 1));
const libBad2 = createLibrary({ cfc: [pl] });
ok(libBad2.errors.some((e) => e.phase === 'cfc' && e.element === 'b') && !libBad2.report.pous.P_F, 'Fehlerhafter Plan wird gemeldet und nicht eingebaut');
// Warnungen
pl = base(); const wr = cfc.generate(pl, { library: lib });
ok(wr.ok && wr.warnings.some((w) => w.element === 'o' && /nicht verbunden/.test(w.message)), 'Offener Ausgang ist eine Warnung');

pl = base(); pl.elements.push(out('o2', 'y', 300, 40)); pl.links.push(L('a', 'OUT', 'o', 'IN'), L('a', 'OUT', 'o2', 'IN'));
const wd = cfc.generate(pl, { library: lib });
ok(wd.ok && wd.warnings.some((w) => w.element === 'o2' && /mehrfach/.test(w.message)), 'Mehrfache Zuweisung ist eine Warnung', wd.warnings);
const cat = cfc.catalog(lib);
const pc = cat.pous.find((x) => x.name === 'FB_Pumpe');
ok(pc && pc.inputs.map((v) => v.name).join() === 'Freigabe,Temp_Aussen' && pc.outputs[0].name === 'Pumpe_Ein' && cat.pous.find((x) => x.name === 'Addiere').outputs[0].name === 'OUT', 'Katalog fuer den Editor mit Pins', pc);

console.log('EN/ENO');
const enPlan = (en) => plan('P_En', 'VAR_INPUT f : BOOL; a : INT; END_VAR\nVAR_OUTPUT y : INT; ok : BOOL; z : WORD; END_VAR',
  [inp('f', 'f', 0, 0), inp('a', 'a', 0, 40), box('m', 'MUL', 1, { enEno: true, params: { IN2: '2' } }), out('o', 'y', 300, 0), out('o2', 'ok', 300, 40),
    box('c', 'CTU', 2, { enEno: true, params: { PV: '10' } }), out('o3', 'z', 300, 80)],
  [...(en ? [L('f', 'OUT', 'm', 'EN')] : []), L('a', 'OUT', 'm', 'IN1'), L('m', 'OUT', 'o', 'IN'), L('m', 'ENO', 'o2', 'IN'),
    L('m', 'ENO', 'c', 'EN'), L('f', 'OUT', 'c', 'CU'), L('c', 'CV', 'o3', 'IN')]);
n = node(enPlan(true));
ok(/IF f THEN \(\* 1 \*\)/.test(n.r.cfc.st) && /_cfc_m_ENO : BOOL;/.test(n.r.cfc.st), 'EN erzeugt IF mit ENO-Variable', n.r.cfc.st);
n.i.a = 5; cyc(n.i); ok(n.i.y === 0 && n.i.ok === false && n.i.z === 0, 'EN = FALSE: Box laeuft nicht, ENO FALSE', [n.i.y, n.i.ok]);
n.i.f = true; cyc(n.i); ok(n.i.y === 10 && n.i.ok === true && n.i.z === 1, 'EN = TRUE: Box laeuft, ENO TRUE, ENO auf EN der naechsten Box', [n.i.y, n.i.ok, n.i.z]);
n.i.f = false; n.i.a = 7; cyc(n.i); ok(n.i.y === 10 && n.i.ok === false, 'EN wieder FALSE: Ausgang behaelt den Wert');
n = node(enPlan(false)); n.i.a = 3; cyc(n.i);
ok(n.i.y === 6 && n.i.ok === true && /IF TRUE THEN/.test(n.r.cfc.st), 'EN offen gilt als TRUE');
pl = base(); pl.elements.push(box('b', 'TON', 1, { instance: 'T1', enEno: true })); pl.links.push(L('a', 'OUT', 'b', 'XY'));
const ee = cfc.generate(pl, { library: lib });
ok(ee.errors.some((e) => /XY gibt es nicht/.test(e.message)) && !ee.errors.some((e) => /EN/.test(e.message)), 'EN/ENO an FB ohne Fehler, falscher Pin erkannt', ee.errors);

console.log('Import aus Codesys (PLCopen XML)');
const { readPlcOpen } = require('../lib/codesys-export');
const imp = readPlcOpen(fs.readFileSync(path.join(__dirname, 'fixtures', 'cfc-plcopen.xml'), 'utf8'));
const lp = imp.plans[0];
ok(imp.plans.length === 1 && lp.pou.name === 'FB_Lueftung' && lp.pou.kind === 'FUNCTION_BLOCK' && imp.units.length === 0, 'CFC-Baustein erkannt, nicht als leerer ST-Baustein geladen', imp);
ok(/tNachlauf : TOF;/.test(lp.decl) && !/FUNCTION_BLOCK/.test(lp.decl), 'Deklaration aus InterfaceAsPlainText');
const byId = (k) => lp.elements.find((e) => e.id === k);
ok(byId('e4').call === 'AND' && lp.links.some((l) => l.to[0] === 'e4' && l.to[1] === 'IN1' && l.from[0] === 'e1'), 'Operatorpins In1 -> IN1, unbenannter Konnektor aufgeloest', lp.links);
ok(lp.links.some((l) => l.to[0] === 'e4' && l.to[1] === 'IN2' && l.negate), 'Negation am Eingang uebernommen');
ok(byId('e5').type === 'mark-source' && byId('e6').type === 'mark-sink', 'Benannte Konnektoren als Verbindungsmarken');
ok(byId('e8').instance === 'tNachlauf' && byId('e8_o0') && byId('e8_o0').expr === 'Ventilator', 'FB-Instanz und Zuweisung direkt am Ausgangspin');
ok(byId('e12').enEno === true && byId('e12').inputs === 3, 'EN/ENO und drei Eingaenge erkannt', byId('e12'));
ok(byId('e4').order === 1 && byId('e8').order === 2 && byId('e12').order === 3, 'Reihenfolge aus executionOrderId');
ok(byId('e15').type === 'comment' && lp.importWarnings.some((w) => /return/.test(w)), 'RETURN als Kommentar mit Warnung');
const lib3 = createLibrary({ source: path.join(__dirname, 'fixtures'), runtime: { clock: () => sim } });
ok(lib3.errors.length === 0 && lib3.report.pous.FB_Lueftung.ok, 'Importierter Plan uebersetzt', lib3.errors);
ok(!lib3.warnings.some((w) => /Lauf ist nicht verbunden/.test(w.message)), 'Keine falsche Warnung zur Verbindungsmarke', lib3.warnings);
sim = 0;
const p3 = lib3.compileProgram('VAR_OUTPUT v : BOOL; s : REAL; l : BOOL; END_VAR VAR f : FB_Lueftung; frei : BOOL := TRUE; END_VAR\nf(Freigabe := frei, Stoerung := FALSE, Temp := 20.0); v := f.Ventilator; s := f.Summe; l := f.Laeuft;', 'T');
ok(true, 'Programm uebersetzt');
const i3 = new p3.Class(); i3.__call(lib3.rt);
ok(i3.v === true && i3.s === 24 && i3.l === true, 'Importierter Baustein laeuft', [i3.v, i3.s, i3.l]);
i3.frei = false; sim = 4000; i3.__call(lib3.rt); ok(i3.v === true && i3.l === false, 'Nachlauf aktiv, ADD gesperrt (ENO FALSE)');
sim = 9100; i3.__call(lib3.rt); ok(i3.v === false && i3.l === false, 'Nachlauf abgelaufen, ENO FALSE');

console.log(`\nErgebnis: ${pass} bestanden, ${fail} fehlgeschlagen`);
process.exit(fail ? 1 : 0);
