'use strict';
// Beschreibungen fuer Bausteine und Pins: Standardbausteine, Operatoren,
// OSCAT (deutsche Dokumentation, EPL-2.0) und Kommentare aus eigenen Bausteinen.

const path = require('path');
const UP = (s) => String(s || '').toUpperCase();

const oscat = {};
const L = (lang) => (/^de/i.test(String(lang || '')) ? 'de' : 'en');
function oscatDocs(lang) {
  const l = L(lang);
  if (!oscat[l]) { try { oscat[l] = require(path.join(__dirname, 'docs', `oscat-${l}.json`)); } catch (e) { oscat[l] = {}; } }
  return oscat[l];
}

const P = (n, t, d, s) => ({ n, t, d, s: s || 'Input' });
const IEC = 'https://content.helpme-codesys.com/de/libs/Standard/Current/index.html';
const STD = {
  TON: { k: 'Funktionsbaustein', x: 'Einschaltverzögerung: Q wird TRUE, wenn IN während der Zeit PT ununterbrochen TRUE war. Fällt IN ab, wird Q sofort FALSE und ET auf 0 gesetzt.',
    p: [P('IN', 'BOOL', 'Startet die Verzögerung bei steigender Flanke'), P('PT', 'TIME', 'Verzögerungszeit'), P('Q', 'BOOL', 'TRUE, wenn IN länger als PT TRUE ist', 'Output'), P('ET', 'TIME', 'Abgelaufene Zeit, höchstens PT', 'Output')] },
  TOF: { k: 'Funktionsbaustein', x: 'Ausschaltverzögerung: Q folgt IN sofort auf TRUE und bleibt nach dem Abfallen von IN noch für die Zeit PT TRUE.',
    p: [P('IN', 'BOOL', 'Fallende Flanke startet die Verzögerung'), P('PT', 'TIME', 'Nachlaufzeit'), P('Q', 'BOOL', 'TRUE, solange IN TRUE ist oder die Nachlaufzeit läuft', 'Output'), P('ET', 'TIME', 'Abgelaufene Nachlaufzeit', 'Output')] },
  TP: { k: 'Funktionsbaustein', x: 'Impuls: Eine steigende Flanke an IN erzeugt an Q einen Impuls der Länge PT. Während der Impuls läuft, werden weitere Flanken ignoriert.',
    p: [P('IN', 'BOOL', 'Steigende Flanke startet den Impuls'), P('PT', 'TIME', 'Impulsdauer'), P('Q', 'BOOL', 'Impulsausgang', 'Output'), P('ET', 'TIME', 'Abgelaufene Impulszeit', 'Output')] },
  R_TRIG: { k: 'Funktionsbaustein', x: 'Erkennt eine steigende Flanke: Q ist genau einen Zyklus lang TRUE, wenn CLK von FALSE auf TRUE wechselt.',
    p: [P('CLK', 'BOOL', 'Zu überwachendes Signal'), P('Q', 'BOOL', 'Einen Zyklus TRUE bei steigender Flanke', 'Output')] },
  F_TRIG: { k: 'Funktionsbaustein', x: 'Erkennt eine fallende Flanke: Q ist genau einen Zyklus lang TRUE, wenn CLK von TRUE auf FALSE wechselt.',
    p: [P('CLK', 'BOOL', 'Zu überwachendes Signal'), P('Q', 'BOOL', 'Einen Zyklus TRUE bei fallender Flanke', 'Output')] },
  SR: { k: 'Funktionsbaustein', x: 'Speicher, Setzen dominant: Q1 := SET1 OR (NOT RESET AND Q1).',
    p: [P('SET1', 'BOOL', 'Setzt Q1, hat Vorrang'), P('RESET', 'BOOL', 'Setzt Q1 zurück'), P('Q1', 'BOOL', 'Speicherausgang', 'Output')] },
  RS: { k: 'Funktionsbaustein', x: 'Speicher, Rücksetzen dominant: Q1 := NOT RESET1 AND (SET OR Q1).',
    p: [P('SET', 'BOOL', 'Setzt Q1'), P('RESET1', 'BOOL', 'Setzt Q1 zurück, hat Vorrang'), P('Q1', 'BOOL', 'Speicherausgang', 'Output')] },
  CTU: { k: 'Funktionsbaustein', x: 'Vorwärtszähler: Jede steigende Flanke an CU erhöht CV um 1. Q wird TRUE, sobald CV >= PV ist. RESET setzt CV auf 0.',
    p: [P('CU', 'BOOL', 'Zähleingang, steigende Flanke zählt'), P('RESET', 'BOOL', 'Setzt CV auf 0'), P('PV', 'WORD', 'Grenzwert'), P('Q', 'BOOL', 'TRUE, wenn CV >= PV', 'Output'), P('CV', 'WORD', 'Zählerstand', 'Output')] },
  CTD: { k: 'Funktionsbaustein', x: 'Rückwärtszähler: Jede steigende Flanke an CD verringert CV um 1. Q wird TRUE, sobald CV <= 0 ist. LOAD lädt CV mit PV.',
    p: [P('CD', 'BOOL', 'Zähleingang, steigende Flanke zählt rückwärts'), P('LOAD', 'BOOL', 'Lädt CV mit PV'), P('PV', 'WORD', 'Startwert'), P('Q', 'BOOL', 'TRUE, wenn CV <= 0', 'Output'), P('CV', 'WORD', 'Zählerstand', 'Output')] },
  CTUD: { k: 'Funktionsbaustein', x: 'Vor- und Rückwärtszähler. CU zählt hoch, CD zählt runter, RESET setzt auf 0, LOAD lädt PV.',
    p: [P('CU', 'BOOL', 'Vorwärts zählen (Flanke)'), P('CD', 'BOOL', 'Rückwärts zählen (Flanke)'), P('RESET', 'BOOL', 'Setzt CV auf 0'), P('LOAD', 'BOOL', 'Lädt CV mit PV'), P('PV', 'WORD', 'Grenz- bzw. Startwert'),
      P('QU', 'BOOL', 'TRUE, wenn CV >= PV', 'Output'), P('QD', 'BOOL', 'TRUE, wenn CV <= 0', 'Output'), P('CV', 'WORD', 'Zählerstand', 'Output')] },
};
const STD_EN = {
  TON: { k: 'Function block', x: 'On-delay timer: Q becomes TRUE when IN has been TRUE without interruption for the time PT. When IN drops, Q becomes FALSE immediately and ET is reset to 0.',
    p: [P('IN', 'BOOL', 'Starts the delay on a rising edge'), P('PT', 'TIME', 'Delay time'), P('Q', 'BOOL', 'TRUE when IN has been TRUE longer than PT', 'Output'), P('ET', 'TIME', 'Elapsed time, at most PT', 'Output')] },
  TOF: { k: 'Function block', x: 'Off-delay timer: Q follows IN to TRUE immediately and stays TRUE for the time PT after IN drops.',
    p: [P('IN', 'BOOL', 'Falling edge starts the delay'), P('PT', 'TIME', 'Run-on time'), P('Q', 'BOOL', 'TRUE while IN is TRUE or the run-on time is running', 'Output'), P('ET', 'TIME', 'Elapsed run-on time', 'Output')] },
  TP: { k: 'Function block', x: 'Pulse timer: a rising edge at IN produces a pulse of length PT at Q. Further edges are ignored while the pulse is running.',
    p: [P('IN', 'BOOL', 'Rising edge starts the pulse'), P('PT', 'TIME', 'Pulse duration'), P('Q', 'BOOL', 'Pulse output', 'Output'), P('ET', 'TIME', 'Elapsed pulse time', 'Output')] },
  R_TRIG: { k: 'Function block', x: 'Detects a rising edge: Q is TRUE for exactly one cycle when CLK changes from FALSE to TRUE.',
    p: [P('CLK', 'BOOL', 'Signal to monitor'), P('Q', 'BOOL', 'TRUE for one cycle on a rising edge', 'Output')] },
  F_TRIG: { k: 'Function block', x: 'Detects a falling edge: Q is TRUE for exactly one cycle when CLK changes from TRUE to FALSE.',
    p: [P('CLK', 'BOOL', 'Signal to monitor'), P('Q', 'BOOL', 'TRUE for one cycle on a falling edge', 'Output')] },
  SR: { k: 'Function block', x: 'Bistable, set dominant: Q1 := SET1 OR (NOT RESET AND Q1).',
    p: [P('SET1', 'BOOL', 'Sets Q1, has priority'), P('RESET', 'BOOL', 'Resets Q1'), P('Q1', 'BOOL', 'Memory output', 'Output')] },
  RS: { k: 'Function block', x: 'Bistable, reset dominant: Q1 := NOT RESET1 AND (SET OR Q1).',
    p: [P('SET', 'BOOL', 'Sets Q1'), P('RESET1', 'BOOL', 'Resets Q1, has priority'), P('Q1', 'BOOL', 'Memory output', 'Output')] },
  CTU: { k: 'Function block', x: 'Up counter: every rising edge at CU increments CV by 1. Q becomes TRUE as soon as CV >= PV. RESET sets CV to 0.',
    p: [P('CU', 'BOOL', 'Count input, rising edge counts'), P('RESET', 'BOOL', 'Sets CV to 0'), P('PV', 'WORD', 'Limit'), P('Q', 'BOOL', 'TRUE when CV >= PV', 'Output'), P('CV', 'WORD', 'Counter value', 'Output')] },
  CTD: { k: 'Function block', x: 'Down counter: every rising edge at CD decrements CV by 1. Q becomes TRUE as soon as CV <= 0. LOAD loads CV with PV.',
    p: [P('CD', 'BOOL', 'Count input, rising edge counts down'), P('LOAD', 'BOOL', 'Loads CV with PV'), P('PV', 'WORD', 'Start value'), P('Q', 'BOOL', 'TRUE when CV <= 0', 'Output'), P('CV', 'WORD', 'Counter value', 'Output')] },
  CTUD: { k: 'Function block', x: 'Up/down counter. CU counts up, CD counts down, RESET sets to 0, LOAD loads PV.',
    p: [P('CU', 'BOOL', 'Count up (edge)'), P('CD', 'BOOL', 'Count down (edge)'), P('RESET', 'BOOL', 'Sets CV to 0'), P('LOAD', 'BOOL', 'Loads CV with PV'), P('PV', 'WORD', 'Limit or start value'),
      P('QU', 'BOOL', 'TRUE when CV >= PV', 'Output'), P('QD', 'BOOL', 'TRUE when CV <= 0', 'Output'), P('CV', 'WORD', 'Counter value', 'Output')] },
};
const OPS_EN = {
  AND: 'Logical AND (bitwise for numbers) of all inputs.', OR: 'Logical OR (bitwise for numbers) of all inputs.', XOR: 'Exclusive OR of all inputs.',
  NOT: 'Negation of the input.', ADD: 'Sum of all inputs.', SUB: 'Difference IN1 - IN2.', MUL: 'Product of all inputs.', DIV: 'Quotient IN1 / IN2. Integers are truncated.',
  MOD: 'Remainder of integer division IN1 MOD IN2.', GT: 'TRUE if IN1 > IN2.', GE: 'TRUE if IN1 >= IN2.', LT: 'TRUE if IN1 < IN2.', LE: 'TRUE if IN1 <= IN2.', EQ: 'TRUE if IN1 = IN2.', NE: 'TRUE if IN1 <> IN2.',
  SEL: 'Selection: OUT = IN0 if G = FALSE, OUT = IN1 if G = TRUE.', MUX: 'Multiplexer: OUT = INk, selected by K (0 = IN0).', LIMIT: 'Limit: OUT = IN, limited to the range MN to MX.',
  MAX: 'Largest value of all inputs.', MIN: 'Smallest value of all inputs.', MOVE: 'Assigns the input unchanged to the output.', ABS: 'Absolute value.', TRUNC: 'Truncates the decimal places (result DINT).',
  EXPT: 'Power IN1 to the IN2.', SQRT: 'Square root.', LN: 'Natural logarithm.', LOG: 'Base-10 logarithm.', EXP: 'Exponential function.', SIN: 'Sine (radians).', COS: 'Cosine (radians).', TAN: 'Tangent (radians).',
  ASIN: 'Arc sine.', ACOS: 'Arc cosine.', ATAN: 'Arc tangent.',
};
const OP_PIN_EN = { G: 'Selector: FALSE = IN0, TRUE = IN1', K: 'Index of the selected input (0 = IN0)', MN: 'Lower limit', MX: 'Upper limit', IN: 'Input', OUT: 'Result', EN: 'Enable: the box only runs when TRUE (open = TRUE)', ENO: 'TRUE when the box has run' };
const GROUP_WORDS_EN = { 'Eigene Bausteine': 'My blocks', 'CFC-Pläne': 'CFC charts', Weitere: 'Other', Operatoren: 'Operators', Standard: 'Standard' };
const KIND_EN = { Funktionsbaustein: 'Function block', Funktion: 'Function', Programm: 'Program', Operator: 'Operator' };
const OPS = {
  AND: 'Logisches UND (bei Zahlen bitweise) aller Eingänge.', OR: 'Logisches ODER (bei Zahlen bitweise) aller Eingänge.', XOR: 'Exklusives ODER aller Eingänge.',
  NOT: 'Negation des Eingangs.', ADD: 'Summe aller Eingänge.', SUB: 'Differenz IN1 - IN2.', MUL: 'Produkt aller Eingänge.', DIV: 'Quotient IN1 / IN2. Bei Ganzzahlen wird abgeschnitten.',
  MOD: 'Rest der Ganzzahldivision IN1 MOD IN2.', GT: 'TRUE, wenn IN1 > IN2.', GE: 'TRUE, wenn IN1 >= IN2.', LT: 'TRUE, wenn IN1 < IN2.', LE: 'TRUE, wenn IN1 <= IN2.', EQ: 'TRUE, wenn IN1 = IN2.', NE: 'TRUE, wenn IN1 <> IN2.',
  SEL: 'Auswahl: OUT = IN0 bei G = FALSE, OUT = IN1 bei G = TRUE.', MUX: 'Multiplexer: OUT = INk, ausgewählt durch K (0 = IN0).', LIMIT: 'Begrenzung: OUT = IN, begrenzt auf den Bereich MN bis MX.',
  MAX: 'Grösster Wert aller Eingänge.', MIN: 'Kleinster Wert aller Eingänge.', MOVE: 'Weist den Eingang unverändert dem Ausgang zu.', ABS: 'Betrag.', TRUNC: 'Schneidet die Nachkommastellen ab (Ergebnis DINT).',
  EXPT: 'Potenz IN1 hoch IN2.', SQRT: 'Quadratwurzel.', LN: 'Natürlicher Logarithmus.', LOG: 'Logarithmus zur Basis 10.', EXP: 'e-Funktion.', SIN: 'Sinus (Bogenmass).', COS: 'Kosinus (Bogenmass).', TAN: 'Tangens (Bogenmass).',
  ASIN: 'Arcussinus.', ACOS: 'Arcuskosinus.', ATAN: 'Arcustangens.',
};
const OP_PIN = { G: 'Auswahl: FALSE = IN0, TRUE = IN1', K: 'Index des gewählten Eingangs (0 = IN0)', MN: 'Untere Grenze', MX: 'Obere Grenze', IN: 'Eingang', OUT: 'Ergebnis', EN: 'Freigabe: Box läuft nur bei TRUE (offen = TRUE)', ENO: 'TRUE, wenn die Box gelaufen ist' };

// Kommentare aus dem Quelltext eines eigenen Bausteins
function sliceSource(text, name) {
  if (!text) return '';
  const re = new RegExp(`^[ \\t]*(FUNCTION_BLOCK|FUNCTIONBLOCK|FUNCTION|PROGRAM)\\s+${name}\\b`, 'im');
  const m = re.exec(text);
  if (!m) return text.length < 200000 ? text : '';
  const kw = UP(m[1]).replace('FUNCTIONBLOCK', 'FUNCTION_BLOCK');
  const end = new RegExp(`^[ \\t]*END_${kw}\\b.*$`, 'im').exec(text.slice(m.index));
  // ohne END_ (Codesys-Export mit getrenntem Rumpf): bis zum naechsten Baustein
  if (!end) { const nx = /^[ \t]*(FUNCTION_BLOCK|FUNCTIONBLOCK|FUNCTION|PROGRAM|TYPE)\s+\w+/im.exec(text.slice(m.index + m[0].length)); return text.slice(m.index, nx ? m.index + m[0].length + nx.index : undefined).trim(); }
  return text.slice(m.index, m.index + end.index + end[0].length);
}
function cleanComment(c) {
  return c.split('\n').map((l) => l.trim())
    .filter((l) => !/^(version|programmer|tested by|tested|revision|author|date|copyright)\b/i.test(l) && !/^@/.test(l) && !/^[-=*#]{3,}$/.test(l))
    .join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
function sourceDoc(src) {
  const res = { x: '', pins: {} };
  if (!src) return res;
  // Pin-Kommentare: Name : TYP ...; (* Kommentar *) oder // Kommentar
  const re = /^[ \t]*([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s*:(?!=)[^;\n]*;[ \t]*(?:\(\*([^\n]*?)\*\)|\/\/([^\n]*))/gm;
  let m;
  while ((m = re.exec(src))) {
    const d = (m[2] || m[3] || '').trim();
    if (d) for (const n of m[1].split(',')) res.pins[UP(n.trim())] = d;
  }
  // Beschreibung: erster laengerer Blockkommentar (ohne Pragmas)
  const cm = src.match(/\(\*([\s\S]*?)\*\)/g) || [];
  for (const c of cm) {
    const t = cleanComment(c.slice(2, -2));
    if (t.length >= 15 && !/^@/.test(t)) { res.x = t; break; }
  }
  return res;
}

function firstSentence(t) {
  const s = String(t || '').replace(/\s+/g, ' ').trim();
  // Satzende: Punkt nach einem Wort mit mindestens 3 Buchstaben (nicht bei "z B." oder "z.B.")
  const re = /([A-Za-zÄÖÜäöüß0-9)]{3,})[.!?](\s|$)/g;
  let m;
  while ((m = re.exec(s))) { const end = m.index + m[1].length + 1; if (end >= 40) return end > 260 ? s.slice(0, 240) + '…' : s.slice(0, end); }
  return s.length > 240 ? s.slice(0, 240) + '…' : s;
}

// Gruppe fuer die Bausteinliste
function groupOf(name, ast, od) {
  const file = String((ast && ast.file) || '');
  const fromOscatPkg = /oscat/i.test(file);
  if (od && (fromOscatPkg || !file)) return od.g;
  if (fromOscatPkg) {
    const vp = String(ast.vpath || '').split(/[\\/]+/).filter(Boolean);
    return ['OSCAT', vp.length ? vp.join(' / ') : 'Weitere'];
  }
  if (ast && ast.cfc) return ['Eigene Bausteine', 'CFC-Pläne'];
  const base = file ? path.basename(file).replace(/\.(st|exp|txt|export|xml|cfc\.json)$/i, '') : 'Weitere';
  return ['Eigene Bausteine', base];
}

// Dokumentation zu einem Baustein der Bibliothek, einem Standardbaustein oder einem Operator
function docFor(name, ast, lang) {
  const d0 = docForDe(name, ast, lang);
  if (L(lang) === 'de') return d0;
  d0.group = (d0.group || []).map((g) => GROUP_WORDS_EN[g] || g);
  d0.kind = KIND_EN[d0.kind] || d0.kind;
  return d0;
}
function docForDe(name, ast, lang) {
  const up = UP(name);
  const en = L(lang) === 'en';
  if (STD[up] && (!ast || ast.system)) {
    const d = (en ? STD_EN : STD)[up];
    return { name: up, kind: d.k, group: ['Standard'], x: d.x, pins: d.p, url: en ? IEC.replace('/de/', '/en/') : IEC, vendor: 'IEC 61131-3' };
  }
  if (!ast && (OPS[up] || /_TO_/.test(up))) {
    return { name: up, kind: 'Operator', group: ['Operatoren'], x: (en ? OPS_EN : OPS)[up] || (en ? 'Type conversion.' : 'Typumwandlung.'), pins: [] };
  }
  const od = oscatDocs(lang)[up];
  const src = ast ? sliceSource(ast.srcText, ast.name) : '';
  const sd = sourceDoc(src);
  // Kommentar direkt vor dem Bausteinkopf zaehlt als Beschreibung
  if (ast && ast.srcText) {
    const pre = new RegExp(`\\(\\*((?:(?!\\*\\))[\\s\\S])*)\\*\\)\\s*(?:\\(\\*\\s*@[^*]*\\*\\)\\s*)*(?:FUNCTION_BLOCK|FUNCTIONBLOCK|FUNCTION|PROGRAM)\\s+${ast.name}\\b`, 'i').exec(ast.srcText);
    if (pre) { const t = cleanComment(pre[1]); if (t.length >= 10 && !/^@/.test(t)) sd.x = t; }
  }
  const useOscat = od && (!ast || /oscat/i.test(String(ast.file || '')) || !ast.file);
  return {
    name: ast ? ast.name : up,
    kind: useOscat ? od.k : ast ? ({ FUNCTION_BLOCK: 'Funktionsbaustein', FUNCTION: 'Funktion', PROGRAM: 'Programm' }[ast.pouType] || '') : '',
    group: groupOf(name, ast, od),
    x: useOscat ? od.x : sd.x,
    pins: useOscat ? od.p : Object.keys(sd.pins).map((k) => ({ n: k, d: sd.pins[k] })),
    url: useOscat ? od.u : null,
    imgs: useOscat ? od.i : [],
    vendor: useOscat ? 'OSCAT' : null,
    src,
  };
}
function pinDoc(doc, pin, lang) {
  if (!doc) return '';
  const op = L(lang) === 'en' ? OP_PIN_EN : OP_PIN;
  const p = (doc.pins || []).find((x) => UP(x.n) === UP(pin));
  if (p && p.d) return p.d;
  if (doc.kind === 'Operator' && op[UP(pin)]) return op[UP(pin)];
  if (UP(pin) === 'EN' || UP(pin) === 'ENO') return op[UP(pin)];
  return '';
}

module.exports = { docFor, pinDoc, firstSentence, sliceSource, sourceDoc, OPS, OP_PIN, STD, OPS_EN, OP_PIN_EN, lang: L };
