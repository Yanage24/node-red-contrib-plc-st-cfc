'use strict';
// Tests der Sprachsemantik. Optional: ST_EXPORT=/pfad/zur/Vorlage.export prueft zusaetzlich eine eigene Bibliothek.
const { createLibrary } = require('../lib');

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FEHLER:', m); } };
let sim = 0;

const lib = createLibrary({
  runtime: { clock: () => sim },
  units: [{ name: 'Testbib', text: `
TYPE tPunkt : STRUCT x : INT := 1; y : INT := 2; END_STRUCT END_TYPE
TYPE eModus : (Aus, Hand := 5, Auto) END_TYPE
FUNCTION Addiere : INT
VAR_INPUT a : INT; b : INT := 10; END_VAR
Addiere := a + b;
END_FUNCTION
FUNCTION Tausche : BOOL
VAR_IN_OUT a : INT; b : INT; END_VAR
VAR h : INT; END_VAR
h := a; a := b; b := h; Tausche := TRUE;
END_FUNCTION
FUNCTION_BLOCK Zaehler
VAR_INPUT Takt : BOOL; END_VAR
VAR_OUTPUT N : INT; END_VAR
VAR_IN_OUT P : tPunkt; END_VAR
VAR f : R_TRIG; END_VAR
f(CLK := Takt);
IF f.Q THEN N := N + 1; P.x := P.x + 1; END_IF;
END_FUNCTION_BLOCK
` }],
});
ok(lib.errors.length === 0, 'Testbibliothek uebersetzt: ' + JSON.stringify(lib.errors));

function run(code, inputs, cycles = 1) {
  const p = lib.compileProgram(code, 'T');
  const i = new p.Class();
  Object.assign(i, inputs || {});
  for (let k = 0; k < cycles; k++) i.__call(lib.rt);
  return i;
}

console.log('Datentypen');
let r = run(`VAR_OUTPUT a : INT; b : BYTE; c : DWORD; d : SINT; e : UINT; END_VAR
a := 32767; a := a + 1; b := 255; b := b + 2; c := 0; c := c - 1; d := -128; d := d - 1; e := 0; e := e - 1;`);
ok(r.a === -32768, 'INT laeuft ueber auf -32768');
ok(r.b === 1, 'BYTE 255 + 2 = 1');
ok(r.c === 4294967295, 'DWORD 0 - 1 = 16#FFFFFFFF');
ok(r.d === 127 && r.e === 65535, 'SINT / UINT Ueberlauf');
r = run(`VAR_OUTPUT a : INT; b : INT; c : REAL; d : DINT; e : INT; f : INT; END_VAR
a := 7 / 2; b := -7 / 2; c := 7.0 / 2; d := REAL_TO_DINT(2.5); e := REAL_TO_INT(-2.5); f := TRUNC(-2.7);`);
ok(r.a === 3 && r.b === -3, 'Ganzzahldivision schneidet ab');
ok(r.c === 3.5, 'REAL-Division');
ok(r.d === 3 && r.e === -3 && r.f === -2, 'REAL_TO_INT rundet, TRUNC schneidet ab');
r = run(`VAR_OUTPUT x : REAL; END_VAR x := 0.1;`);
ok(r.x === Math.fround(0.1), 'REAL hat 32-Bit-Genauigkeit');

console.log('Bits und Schieben');
r = run(`VAR_OUTPUT w : WORD; b3 : BOOL; s : DWORD; ro : BYTE; n : WORD; END_VAR
w := 0; w.3 := TRUE; w.15 := TRUE; b3 := w.3; s := SHL(DWORD#1, 31); ro := ROL(BYTE#16#81, 1); n := NOT WORD#16#00FF;`);
ok(r.w === 0x8008 && r.b3 === true, 'Bitzugriff lesen/schreiben');
ok(r.s === 0x80000000, 'SHL DWORD');
ok(r.ro === 0x03, 'ROL BYTE');
ok(r.n === 0xFF00, 'NOT auf WORD');

console.log('Zeit');
r = run(`VAR_OUTPUT t : TIME; s : STRING; d : TIME; tod1 : TOD; END_VAR
t := T#1h2m3s4ms; s := TIME_TO_STRING(T#90S); d := DT#2026-11-24-12:00:00 - DT#2026-11-24-11:59:30; tod1 := TOD#12:00 + T#90M;`);
ok(r.t === 3723004, 'TIME-Literal in ms');
ok(r.s === 'T#1m30s', 'TIME_TO_STRING');
ok(r.d === 30000, 'DT - DT = TIME');
ok(r.tod1 === (13 * 3600 + 30 * 60) * 1000, 'TOD + TIME');

console.log('Strukturen, Arrays, Enums');
r = run(`VAR_OUTPUT p : tPunkt; q : tPunkt; m : eModus; mv : INT; summe : INT; END_VAR
VAR arr : ARRAY[1..5] OF INT := [1, 2, 3(7)]; i : INT; END_VAR
q := p; q.x := 99; m := eModus.Auto; mv := m;
summe := 0; FOR i := 1 TO 5 DO summe := summe + arr[i]; END_FOR;`);
ok(r.p.x === 1 && r.p.y === 2, 'Struktur-Initialwerte');
ok(r.q.x === 99 && r.p.x === 1, 'Struktur wird kopiert, nicht referenziert');
ok(r.mv === 6, 'Enum-Werte (Auto = 6)');
ok(r.summe === 1 + 2 + 7 + 7 + 7, 'Array-Initialisierung mit Wiederholung');
let threw = false;
try { run(`VAR a : ARRAY[0..2] OF INT; i : INT := 3; END_VAR a[i] := 1;`); } catch (e) { threw = /ausserhalb/.test(e.message); }
ok(threw, 'Arrayindex ausserhalb wird gemeldet');

console.log('Kontrollstrukturen');
r = run(`VAR_INPUT k : INT; END_VAR VAR_OUTPUT s : STRING; w : INT; END_VAR
CASE k OF 1, 2: s := 'klein'; 3..5: s := 'mittel'; ELSE s := 'gross'; END_CASE;
w := 0; WHILE TRUE DO w := w + 1; IF w >= 10 THEN EXIT; END_IF; END_WHILE;`, { k: 4 });
ok(r.s === 'mittel', 'CASE mit Bereich');
ok(r.w === 10, 'WHILE mit EXIT');
threw = false;
try { run('VAR i : INT; END_VAR WHILE TRUE DO i := i + 1; END_WHILE;'); } catch (e) { threw = /Endlosschleife/.test(e.message); }
ok(threw, 'Endlosschleife wird abgefangen statt Node-RED zu blockieren');

console.log('Funktionen und Bausteine');
r = run(`VAR_OUTPUT a : INT; b : INT; x : INT := 1; y : INT := 2; END_VAR
a := Addiere(5); b := Addiere(a := 1, b := 2); Tausche(x, y);`);
ok(r.a === 15 && r.b === 3, 'Funktion mit Standardwert und benannten Parametern');
ok(r.x === 2 && r.y === 1, 'VAR_IN_OUT bei Funktionen');
const p = lib.compileProgram(`VAR_INPUT T : BOOL; END_VAR VAR_OUTPUT N : INT; P : tPunkt; END_VAR VAR z : Zaehler; END_VAR
z(Takt := T, P := P); N := z.N;`, 'T');
const z = new p.Class();
for (const t of [true, false, true, true, false, true]) { z.T = t; z.__call(lib.rt); }
ok(z.N === 3 && z.P.x === 4, 'FB mit R_TRIG und VAR_IN_OUT-Struktur');

console.log('Standard-Timer');
const tp = lib.compileProgram(`VAR_INPUT IN : BOOL; END_VAR VAR_OUTPUT q1 : BOOL; q2 : BOOL; q3 : BOOL; END_VAR
VAR a : TON; b : TOF; c : TP; END_VAR
a(IN := IN, PT := T#1S); b(IN := IN, PT := T#1S); c(IN := IN, PT := T#1S); q1 := a.Q; q2 := b.Q; q3 := c.Q;`, 'T');
const ti = new tp.Class();
const step = (inp, ms) => { ti.IN = inp; sim += ms; ti.__call(lib.rt); return [ti.q1, ti.q2, ti.q3].map(Number).join(''); };
ok(step(true, 0) === '011', 'Start: TON aus, TOF ein, TP ein');
ok(step(true, 999) === '011', 'nach 0.999 s');
ok(step(true, 1) === '110', 'nach 1 s: TON ein, TP aus');
ok(step(false, 0) === '010', 'IN aus: TON aus, TOF haelt');
ok(step(false, 1000) === '000', 'nach 1 s: TOF aus');

console.log('Codesys V2 und Zeiger (0.4)');
{
  const r = run(`VAR_OUTPUT a : UINT; b : BOOL; c : INT; s : STRING; d : UDINT; e : BOOL; END_VAR
VAR x : BOOL; y, z : BOOL; arr : ARRAY[0..3] OF INT := 1, 2, 2(7); pb : POINTER TO BYTE; pw : POINTER TO WORD; buf : ARRAY[0..3] OF BYTE := 16#11, 16#22, 16#33, 16#44; str : STRING := 'abc'; END_VAR
a := BOOL_TO_UINT(NOT x);
y := z := TRUE; b := y AND z;
c := arr[0] + arr[1] + arr[2] + arr[3];
pb := ADR(str) + 1; pb^ := 66; s := str;
pw := ADR(buf); d := pw^ + SIZEOF(buf);
e := ADR(buf) + 2 > ADR(buf);`);
  ok(r.a === 1, 'NOT als erstes Argument einer Funktion');
  ok(r.b === true, 'Kettenzuweisung a := b := TRUE');
  ok(r.c === 17, 'Array-Initialisierung ohne Klammern mit Wiederholung');
  ok(r.s === 'aBc', 'Zeiger auf Stringzeichen schreiben');
  ok(r.d === 0x2211 + 4, 'WORD-Zeiger auf BYTE-Array (Little Endian) und SIZEOF');
  ok(r.e === true, 'Zeigervergleich ueber Adressen');
  const { readV2Export } = require('../lib/codesys-export');
  const v2 = readV2Export(`(* @NESTEDCOMMENTS := 'Yes' *)\n(* @PATH := '\\/Test' *)\nFUNCTIONBLOCK FB1\nVAR_OUTPUT q : INT; END_VAR\nq := 3;\nEND_FUNCTION_BLOCK\n\n(* @NESTEDCOMMENTS := 'Yes' *)\nTYPE T1 : STRUCT a : INT; END_STRUCT\nEND_TYPE\n`);
  ok(v2.units.length === 2 && v2.units[0].kind === 'DUT' && v2.units[1].name === 'FB1' && v2.units[1].path === '/Test', 'Codesys-V2-Export zerlegen');
}

console.log('Eigene Typen im Node (0.5)');
{
  const p = lib.compileProgram(`(* Kopf *)
TYPE tZeile : STRUCT Name : STRING(20); Wert : REAL := 1.5; END_STRUCT END_TYPE
VAR_OUTPUT z : ARRAY[1..2] OF tZeile; END_VAR
z[2].Name := 'b'; z[2].Wert := z[2].Wert * 2.0;
x := 1;`.replace('x := 1;', ''), 'T');
  const i = new p.Class(); i.__call(lib.rt);
  ok(i.z[1].Wert === 1.5 && i.z[1].Name === 'b' ? false : i.z[1].Name === 'b' && i.z[1].Wert === 3, 'TYPE im Node mit Startwerten');
  let line = 0; try { lib.compileProgram('TYPE tQ : STRUCT a : INT; END_STRUCT END_TYPE\nVAR_OUTPUT q : tQ; END_VAR\nq.a := unbekannt;', 'T'); } catch (e) { line = e.line; }
  ok(line === 3, 'Zeilennummern stimmen trotz TYPE-Block');
}

console.log('Online Change');
{
  const { transfer } = require('../lib/online-change');
  let clock = 0; const lib = createLibrary({ runtime: { clock: () => clock } });
  const a = lib.compileProgram(`VAR_INPUT En : BOOL := TRUE; END_VAR VAR_OUTPUT Q : BOOL; N : DINT; END_VAR
VAR t : TON; arr : ARRAY[1..3] OF REAL; s : STRING(20); chg : INT; END_VAR
t(IN := En, PT := T#10S); Q := t.Q; N := N + 1; arr[2] := 7.5; s := 'alt'; chg := 3;`, 'A');
  const ia = new a.Class(); for (let k = 0; k < 60; k++) { clock += 100; ia.__call(lib.rt); }
  const b = lib.compileProgram(`VAR_INPUT En : BOOL := TRUE; END_VAR VAR_OUTPUT Q : BOOL; N : DINT; Neu : INT := 42; END_VAR
VAR t : TON; arr : ARRAY[1..3] OF REAL; s : STRING(20); chg : REAL; END_VAR
t(IN := En, PT := T#10S); Q := t.Q; N := N + 1;`, 'B');
  const ib = new b.Class();
  const st = transfer(a.pou.vars, ia, b.pou.vars, ib);
  ok(ib.N === 60 && ib.arr[1] === 7.5 && ib.s === 'alt', 'Werte gleichen Namens und Typs werden uebernommen');
  ok(ib.Neu === 42 && st.added === 1, 'neue Variable startet mit Startwert');
  ok(ib.chg === 0 && st.skipped === 1, 'Variable mit geaendertem Typ startet neu');
  for (let k = 0; k < 41; k++) { clock += 100; ib.__call(lib.rt); }
  ok(ib.Q === true, 'laufender TON laeuft nach dem Online Change weiter');
}

if (process.env.ST_EXPORT) {
  console.log('Eigene Bibliothek: ' + process.env.ST_EXPORT);
  const own = createLibrary({ source: process.env.ST_EXPORT, definesText: process.env.ST_DEFINES || '', supplement: process.env.ST_SUPPLEMENT ? require('fs').readFileSync(process.env.ST_SUPPLEMENT, 'utf8') : '' });
  console.log(`  ${own.info.pousOk}/${own.info.pous} Bausteine uebersetzt`);
  for (const e of own.errors) console.log(`  ${e.unit} ${e.line || ''}: ${e.message}`);
  ok(own.errors.length === 0, 'eigene Bibliothek ohne Fehler');
}

console.log(`\nErgebnis: ${pass} bestanden, ${fail} fehlgeschlagen`);
process.exitCode = fail ? 1 : 0;
