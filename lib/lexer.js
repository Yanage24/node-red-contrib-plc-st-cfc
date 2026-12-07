'use strict';
// Lexer fuer IEC 61131-3 Structured Text (Codesys-Dialekt, Teilmenge)

const KEYWORDS = new Set([
  'FUNCTION', 'END_FUNCTION', 'FUNCTION_BLOCK', 'END_FUNCTION_BLOCK', 'PROGRAM', 'END_PROGRAM',
  'VAR', 'VAR_INPUT', 'VAR_OUTPUT', 'VAR_IN_OUT', 'VAR_GLOBAL', 'VAR_TEMP', 'VAR_STAT', 'VAR_INST',
  'VAR_EXTERNAL', 'END_VAR', 'CONSTANT', 'RETAIN', 'PERSISTENT',
  'TYPE', 'END_TYPE', 'STRUCT', 'END_STRUCT', 'ARRAY', 'OF', 'POINTER', 'REFERENCE', 'TO',
  'IF', 'THEN', 'ELSIF', 'ELSE', 'END_IF', 'CASE', 'END_CASE', 'FOR', 'BY', 'DO', 'END_FOR',
  'WHILE', 'END_WHILE', 'REPEAT', 'UNTIL', 'END_REPEAT', 'EXIT', 'RETURN', 'CONTINUE',
  'AND', 'OR', 'XOR', 'NOT', 'MOD', 'TRUE', 'FALSE', 'AND_THEN', 'OR_ELSE',
]);

const TIME_PREFIX = {
  T: 'TIME', TIME: 'TIME', LT: 'LTIME', LTIME: 'LTIME',
  TOD: 'TOD', TIME_OF_DAY: 'TOD', LTOD: 'TOD',
  D: 'DATE', DATE: 'DATE', LDATE: 'DATE',
  DT: 'DT', DATE_AND_TIME: 'DT', LDT: 'DT',
};

class StError extends Error {
  constructor(msg, line, col, unit) {
    super(msg);
    this.line = line; this.col = col; this.unit = unit;
  }
}

function lex(src, unitName) {
  const toks = [];
  let i = 0, line = 1, col = 1;
  const n = src.length;
  const err = (m) => { throw new StError(m, line, col, unitName); };
  const adv = (k) => {
    for (let j = 0; j < k; j++) {
      if (src[i] === '\n') { line++; col = 1; } else col++;
      i++;
    }
  };
  const push = (type, value, extra) => toks.push(Object.assign({ type, value, line: tl, col: tc }, extra || {}));
  let tl = 1, tc = 1;
  while (i < n) {
    const c = src[i];
    tl = line; tc = col;
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') { adv(1); continue; }
    if (c === '(' && src[i + 1] === '*') {
      // Codesys erlaubt verschachtelte Kommentare
      let depth = 0;
      while (i < n) {
        if (src[i] === '(' && src[i + 1] === '*') { depth++; adv(2); continue; }
        if (src[i] === '*' && src[i + 1] === ')') { depth--; adv(2); if (depth === 0) break; continue; }
        adv(1);
      }
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) adv(1);
      adv(2); continue;
    }
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') adv(1); continue; }
    if (c === '{') { while (i < n && src[i] !== '}') adv(1); adv(1); continue; } // Pragma
    if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < n && /[A-Za-z0-9_]/.test(src[j])) j++;
      const word = src.slice(i, j);
      const up = word.toUpperCase();
      if (src[j] === '#') {
        // typisiertes Literal
        if (TIME_PREFIX[up]) {
          let k = j + 1;
          while (k < n && /[0-9A-Za-z_.:\-+]/.test(src[k])) k++;
          const raw = src.slice(j + 1, k);
          adv(k - i);
          push('literal', parseTimeLiteral(TIME_PREFIX[up], raw, err), { ltype: TIME_PREFIX[up] });
          continue;
        }
        // INT#5, DWORD#16#FF, REAL#1.5, BOOL#TRUE
        adv(j + 1 - i);
        const sub = readNumberOrBool();
        push('literal', sub.value, { ltype: up });
        continue;
      }
      adv(j - i);
      if (up === 'FUNCTIONBLOCK') push('kw', 'FUNCTION_BLOCK');          // Schreibweise Codesys V2
      else if (up === 'END_FUNCTIONBLOCK') push('kw', 'END_FUNCTION_BLOCK');
      else if (KEYWORDS.has(up)) push('kw', up);
      else push('ident', word, { upper: up });
      continue;
    }
    if (/[0-9]/.test(c)) {
      const r = readNumberOrBool();
      push('literal', r.value, { ltype: r.ltype });
      continue;
    }
    if (c === "'" || c === '"') {
      const q = c; let s = ''; adv(1);
      while (i < n && src[i] !== q) {
        if (src[i] === '$') {
          const e = src[i + 1] || '';
          const map = { L: '\n', N: '\n', R: '\r', T: '\t', P: '\f', $: '$', "'": "'", '"': '"' };
          if (/^[0-9A-Fa-f]{2}$/.test(src.substr(i + 1, 2))) { s += String.fromCharCode(parseInt(src.substr(i + 1, 2), 16)); adv(3); continue; }
          if (map[e.toUpperCase()] !== undefined) { s += map[e.toUpperCase()]; adv(2); continue; }
        }
        s += src[i]; adv(1);
      }
      adv(1);
      push('literal', s, { ltype: q === '"' ? 'WSTRING' : 'STRING' });
      continue;
    }
    const three = src.substr(i, 3);
    const two = src.substr(i, 2);
    if (['**'].includes(two) || [':=', '=>', '<=', '>=', '<>', '..'].includes(two)) { adv(2); push('op', two); continue; }
    if ('()[],;:.+-*/=<>&^#'.includes(c)) { adv(1); push('op', c); continue; }
    void three;
    err(`Unerwartetes Zeichen '${c}'`);
  }
  tl = line; tc = col;
  push('eof', null);
  return toks;

  function readNumberOrBool() {
    let j = i;
    const up5 = src.substr(i, 5).toUpperCase();
    if (up5.startsWith('TRUE')) { adv(4); return { value: true, ltype: 'BOOL' }; }
    if (up5 === 'FALSE') { adv(5); return { value: false, ltype: 'BOOL' }; }
    let neg = false;
    if (src[j] === '-') { neg = true; j++; }
    let k = j;
    while (k < n && /[0-9_]/.test(src[k])) k++;
    if (src[k] === '#') {
      const base = parseInt(src.slice(j, k).replace(/_/g, ''), 10);
      let m = k + 1;
      while (m < n && /[0-9A-Fa-f_]/.test(src[m])) m++;
      const v = parseInt(src.slice(k + 1, m).replace(/_/g, ''), base);
      if (Number.isNaN(v)) err('Ungueltige Zahl');
      adv(m - i);
      return { value: neg ? -v : v, ltype: 'ANY_INT' };
    }
    let isReal = false;
    if (src[k] === '.' && /[0-9]/.test(src[k + 1] || '')) {
      isReal = true; k++;
      while (k < n && /[0-9_]/.test(src[k])) k++;
    }
    if ((src[k] === 'e' || src[k] === 'E') && /[-+0-9]/.test(src[k + 1] || '')) {
      isReal = true; k++;
      if (src[k] === '-' || src[k] === '+') k++;
      while (k < n && /[0-9]/.test(src[k])) k++;
    }
    const txt = src.slice(i, k).replace(/_/g, '');
    adv(k - i);
    const v = Number(txt);
    if (Number.isNaN(v)) err('Ungueltige Zahl');
    return { value: v, ltype: isReal ? 'ANY_REAL' : 'ANY_INT' };
  }
}

// Zeitliterale in die interne Darstellung umrechnen:
// TIME/LTIME = Millisekunden, TOD = ms seit Mitternacht, DATE/DT = Sekunden seit 1970
function parseTimeLiteral(kind, raw, err) {
  if (kind === 'TIME' || kind === 'LTIME') {
    let s = raw.replace(/_/g, '').toLowerCase();
    let neg = false;
    if (s.startsWith('-')) { neg = true; s = s.slice(1); }
    const re = /(\d+(?:\.\d+)?)(ms|us|ns|d|h|m|s)/g;
    let m, total = 0, consumed = 0;
    const f = { d: 86400000, h: 3600000, m: 60000, s: 1000, ms: 1, us: 0.001, ns: 0.000001 };
    while ((m = re.exec(s))) { total += parseFloat(m[1]) * f[m[2]]; consumed += m[0].length; }
    if (consumed !== s.length || s.length === 0) err(`Ungueltiges Zeitliteral T#${raw}`);
    return neg ? -total : total;
  }
  if (kind === 'TOD') {
    const m = /^(\d+):(\d+)(?::(\d+(?:\.\d+)?))?$/.exec(raw);
    if (!m) err(`Ungueltiges TOD-Literal ${raw}`);
    return Math.round(((+m[1]) * 3600 + (+m[2]) * 60 + (+(m[3] || 0))) * 1000);
  }
  if (kind === 'DATE') {
    const m = /^(\d+)-(\d+)-(\d+)$/.exec(raw);
    if (!m) err(`Ungueltiges DATE-Literal ${raw}`);
    return Date.UTC(+m[1], +m[2] - 1, +m[3]) / 1000;
  }
  if (kind === 'DT') {
    const m = /^(\d+)-(\d+)-(\d+)-(\d+):(\d+)(?::(\d+(?:\.\d+)?))?$/.exec(raw);
    if (!m) err(`Ungueltiges DT-Literal ${raw}`);
    return Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], 0) / 1000 + (+(m[6] || 0)));
  }
  err('Unbekanntes Literal');
}

module.exports = { lex, StError, KEYWORDS };
