'use strict';
// Parser: Token-Strom -> AST
const { lex, StError } = require('./lexer');

const VAR_SECTIONS = new Set(['VAR', 'VAR_INPUT', 'VAR_OUTPUT', 'VAR_IN_OUT', 'VAR_GLOBAL', 'VAR_TEMP', 'VAR_STAT', 'VAR_INST', 'VAR_EXTERNAL']);

function parseUnit(src, unitName) {
  const toks = lex(src, unitName);
  let p = 0;
  const peek = (o = 0) => toks[p + o];
  const next = () => toks[p++];
  const err = (m, t = peek()) => { throw new StError(m, t.line, t.col, unitName); };
  const isKw = (k, o = 0) => peek(o).type === 'kw' && peek(o).value === k;
  const isOp = (k, o = 0) => peek(o).type === 'op' && peek(o).value === k;
  const acceptKw = (k) => { if (isKw(k)) { next(); return true; } return false; };
  const acceptOp = (k) => { if (isOp(k)) { next(); return true; } return false; };
  const expectKw = (k) => { if (!acceptKw(k)) err(`'${k}' erwartet, gefunden '${peek().value}'`); };
  const expectOp = (k) => { if (!acceptOp(k)) err(`'${k}' erwartet, gefunden '${peek().value === null ? 'Dateiende' : peek().value}'`); };
  const ident = () => {
    const t = peek();
    if (t.type !== 'ident') err(`Bezeichner erwartet, gefunden '${t.value}'`);
    next(); return t.value;
  };
  const loc = () => ({ line: peek().line, col: peek().col });

  const units = [];
  while (peek().type !== 'eof') {
    if (isKw('TYPE')) units.push(parseTypeDecl());
    else if (isKw('FUNCTION') || isKw('FUNCTION_BLOCK') || isKw('PROGRAM')) units.push(parsePou());
    else if (isKw('VAR_GLOBAL')) units.push(parseGlobals());
    else err(`Unerwartet: '${peek().value}'`);
  }
  return units;

  function parseGlobals() {
    const l = loc();
    const blocks = [];
    while (isKw('VAR_GLOBAL')) blocks.push(parseVarBlock());
    return { kind: 'globals', name: unitName, blocks, qualifiedOnly: /\{attribute\s+'qualified_only'\}/i.test(src), loc: l };
  }

  function parseTypeDecl() {
    const l = loc();
    expectKw('TYPE');
    const out = [];
    do {
      const name = ident();
      expectOp(':');
      let def;
      if (isKw('STRUCT')) {
        next();
        const fields = [];
        while (!isKw('END_STRUCT')) fields.push(...parseVarDecl());
        expectKw('END_STRUCT');
        def = { k: 'struct', fields };
      } else if (isOp('(')) {
        next();
        const values = [];
        do {
          const vn = ident();
          let init = null;
          if (acceptOp(':=')) init = parseExpr();
          values.push({ name: vn, init });
        } while (acceptOp(','));
        expectOp(')');
        let base = null;
        if (peek().type === 'ident') base = parseType();
        let init = null;
        if (acceptOp(':=')) init = parseExpr();
        def = { k: 'enum', values, base, init };
      } else {
        const t = parseType();
        let init = null;
        if (acceptOp(':=')) init = parseInit();
        def = { k: 'alias', type: t, init };
      }
      acceptOp(';');
      out.push({ kind: 'type', name, def, loc: l });
    } while (!isKw('END_TYPE') && peek().type === 'ident');
    expectKw('END_TYPE');
    acceptOp(';');
    return out.length === 1 ? out[0] : { kind: 'multi', units: out };
  }

  function parsePou() {
    const l = loc();
    const pouType = next().value;
    const name = ident();
    let retType = null;
    if (pouType === 'FUNCTION' && acceptOp(':')) retType = parseType();
    const blocks = [];
    while (peek().type === 'kw' && VAR_SECTIONS.has(peek().value)) blocks.push(parseVarBlock());
    const body = parseStatements(['END_FUNCTION', 'END_FUNCTION_BLOCK', 'END_PROGRAM']);
    if (isKw('END_FUNCTION') || isKw('END_FUNCTION_BLOCK') || isKw('END_PROGRAM')) next();
    return { kind: 'pou', pouType, name, retType, blocks, body, loc: l };
  }

  function parseVarBlock() {
    const section = next().value;
    const block = { section, constant: false, retain: false, persistent: false, vars: [] };
    for (;;) {
      if (acceptKw('CONSTANT')) block.constant = true;
      else if (acceptKw('RETAIN')) block.retain = true;
      else if (acceptKw('PERSISTENT')) block.persistent = true;
      else break;
    }
    while (!isKw('END_VAR')) block.vars.push(...parseVarDecl());
    expectKw('END_VAR');
    return block;
  }

  function parseVarDecl() {
    const l = loc();
    const names = [ident()];
    while (acceptOp(',')) names.push(ident());
    if (isKw('AT')) err('AT-Adressen werden nicht unterstuetzt');
    expectOp(':');
    const type = parseType();
    let init = null;
    if (acceptOp(':=')) init = type.k === 'array' && !isOp('[') ? parseBareArrayInit() : parseInit();
    expectOp(';');
    return names.map((name) => ({ name, type, init, loc: l }));
  }

  function parseType() {
    if (acceptKw('ARRAY')) {
      expectOp('[');
      const dims = [];
      do {
        const lo = parseExpr(); expectOp('..'); const hi = parseExpr();
        dims.push({ lo, hi });
      } while (acceptOp(','));
      expectOp(']');
      expectKw('OF');
      return { k: 'array', dims, elem: parseType() };
    }
    if (acceptKw('POINTER')) { expectKw('TO'); return { k: 'pointer', to: parseType() }; }
    if (acceptKw('REFERENCE')) { expectKw('TO'); return { k: 'reference', to: parseType() }; }
    const t = peek();
    if (t.type !== 'ident') err(`Typ erwartet, gefunden '${t.value}'`);
    next();
    let name = t.value;
    // qualifizierte Typnamen (Bibliothek.Typ)
    while (isOp('.') && peek(1).type === 'ident') { next(); name += '.' + next().value; }
    const up = name.toUpperCase();
    if ((up === 'STRING' || up === 'WSTRING') && isOp('(')) {
      next(); const len = parseExpr(); expectOp(')');
      return { k: 'string', wide: up === 'WSTRING', len };
    }
    if ((up === 'STRING' || up === 'WSTRING') && isOp('[')) {
      next(); const len = parseExpr(); expectOp(']');
      return { k: 'string', wide: up === 'WSTRING', len };
    }
    if (up === 'STRING' || up === 'WSTRING') return { k: 'string', wide: up === 'WSTRING', len: null };
    return { k: 'named', name };
  }

  // Codesys V2: Array-Initialisierung ohne Klammern  a : ARRAY[0..3] OF INT := 1, 2, 2(0);
  function parseBareArrayInit() {
    const items = [];
    do {
      if (peek().type === 'literal' && peek().ltype === 'ANY_INT' && isOp('(', 1)) {
        const count = next().value; next();
        const v = isOp(')') ? null : parseInit();
        expectOp(')');
        items.push({ repeat: count, value: v });
      } else items.push({ repeat: 1, value: parseInit() });
    } while (acceptOp(','));
    return { k: 'arrayinit', items };
  }

  // Initialwerte: Ausdruck, [Array-Init] oder (Struct-Init)
  function parseInit() {
    if (isOp('[')) {
      next();
      const items = [];
      if (!isOp(']')) {
        do {
          // n(wert) Wiederholung
          if (peek().type === 'literal' && peek().ltype === 'ANY_INT' && isOp('(', 1)) {
            const count = next().value; next();
            const v = isOp(')') ? null : parseInit();
            expectOp(')');
            items.push({ repeat: count, value: v });
          } else items.push({ repeat: 1, value: parseInit() });
        } while (acceptOp(','));
      }
      expectOp(']');
      return { k: 'arrayinit', items };
    }
    if (isOp('(') && peek(1).type === 'ident' && isOp(':=', 2)) {
      next();
      const fields = [];
      do {
        const fname = ident(); expectOp(':=');
        fields.push({ name: fname, value: parseInit() });
      } while (acceptOp(','));
      expectOp(')');
      return { k: 'structinit', fields };
    }
    return parseExpr();
  }

  function parseStatements(enders) {
    const stmts = [];
    for (;;) {
      const t = peek();
      if (t.type === 'eof') break;
      if (t.type === 'kw' && enders.includes(t.value)) break;
      if (acceptOp(';')) continue;
      stmts.push(parseStatement());
    }
    return stmts;
  }

  function parseStatement() {
    const l = loc();
    if (acceptKw('IF')) {
      const branches = [];
      let cond = parseExpr(); expectKw('THEN');
      branches.push({ cond, body: parseStatements(['ELSIF', 'ELSE', 'END_IF']) });
      let elseBody = null;
      for (;;) {
        if (acceptKw('ELSIF')) {
          cond = parseExpr(); expectKw('THEN');
          branches.push({ cond, body: parseStatements(['ELSIF', 'ELSE', 'END_IF']) });
        } else if (acceptKw('ELSE')) {
          elseBody = parseStatements(['END_IF']);
        } else break;
      }
      expectKw('END_IF'); acceptOp(';');
      return { s: 'if', branches, elseBody, loc: l };
    }
    if (acceptKw('CASE')) {
      const sel = parseExpr(); expectKw('OF');
      const cases = [];
      let elseBody = null;
      while (!isKw('END_CASE')) {
        if (acceptKw('ELSE')) { elseBody = parseCaseBody(); continue; }
        const labels = [];
        do {
          const a = parseExpr();
          if (acceptOp('..')) labels.push({ lo: a, hi: parseExpr() });
          else labels.push({ v: a });
        } while (acceptOp(','));
        expectOp(':');
        cases.push({ labels, body: parseCaseBody() });
      }
      expectKw('END_CASE'); acceptOp(';');
      return { s: 'case', sel, cases, elseBody, loc: l };
    }
    if (acceptKw('FOR')) {
      const v = parseExpr(); expectOp(':=');
      const from = parseExpr(); expectKw('TO');
      const to = parseExpr();
      let by = null;
      if (acceptKw('BY')) by = parseExpr();
      expectKw('DO');
      const body = parseStatements(['END_FOR']);
      expectKw('END_FOR'); acceptOp(';');
      return { s: 'for', v, from, to, by, body, loc: l };
    }
    if (acceptKw('WHILE')) {
      const cond = parseExpr(); expectKw('DO');
      const body = parseStatements(['END_WHILE']);
      expectKw('END_WHILE'); acceptOp(';');
      return { s: 'while', cond, body, loc: l };
    }
    if (acceptKw('REPEAT')) {
      const body = parseStatements(['UNTIL']);
      expectKw('UNTIL');
      const cond = parseExpr();
      expectKw('END_REPEAT'); acceptOp(';');
      return { s: 'repeat', cond, body, loc: l };
    }
    if (acceptKw('EXIT')) { acceptOp(';'); return { s: 'exit', loc: l }; }
    if (acceptKw('CONTINUE')) { acceptOp(';'); return { s: 'continue', loc: l }; }
    if (acceptKw('RETURN')) { acceptOp(';'); return { s: 'return', loc: l }; }
    const target = parseExpr();
    if (acceptOp(':=')) {
      // Codesys V2 erlaubt Ketten: a := b := FALSE;  ->  b := FALSE; a := b;
      const targets = [target];
      let value = parseExpr();
      while (acceptOp(':=')) { targets.push(value); value = parseExpr(); }
      expectOp(';');
      if (targets.length === 1) return { s: 'assign', target, value, loc: l };
      const list = [];
      for (let i = targets.length - 1; i >= 0; i--) {
        list.push({ s: 'assign', target: targets[i], value: i === targets.length - 1 ? value : targets[i + 1], loc: l });
      }
      return { s: 'block', body: list, loc: l };
    }
    if (target.e !== 'call') err('Zuweisung oder Aufruf erwartet');
    expectOp(';');
    return { s: 'call', call: target, loc: l };
  }

  // Ein Case-Zweig endet beim naechsten Label "x:" oder "a..b:" oder ELSE / END_CASE
  function parseCaseBody() {
    const stmts = [];
    for (;;) {
      if (isKw('END_CASE') || isKw('ELSE')) break;
      if (acceptOp(';')) continue;
      if (looksLikeCaseLabel()) break;
      stmts.push(parseStatement());
    }
    return stmts;
  }
  function looksLikeCaseLabel() {
    // scannt bis ':' (Label) oder ':=' / ';' (Anweisung)
    let k = p, depth = 0;
    for (;;) {
      const t = toks[k];
      if (t.type === 'eof') return false;
      if (t.type === 'op') {
        if (t.value === '(' || t.value === '[') depth++;
        else if (t.value === ')' || t.value === ']') depth--;
        else if (depth === 0 && t.value === ':') return true;
        else if (depth === 0 && (t.value === ':=' || t.value === ';')) return false;
      }
      if (t.type === 'kw' && ['IF', 'CASE', 'FOR', 'WHILE', 'REPEAT', 'RETURN', 'EXIT', 'END_CASE'].includes(t.value)) return false;
      k++;
    }
  }

  // Ausdruecke nach Codesys-Prioritaet
  function parseExpr() { return parseOr(); }
  function bin(op, a, b, l) { return { e: 'bin', op, a, b, loc: l }; }
  function parseOr() {
    let a = parseXor();
    for (;;) {
      const l = loc();
      if (acceptKw('OR') || acceptKw('OR_ELSE')) a = bin('OR', a, parseXor(), l); else return a;
    }
  }
  function parseXor() {
    let a = parseAnd();
    for (;;) { const l = loc(); if (acceptKw('XOR')) a = bin('XOR', a, parseAnd(), l); else return a; }
  }
  function parseAnd() {
    let a = parseEq();
    for (;;) {
      const l = loc();
      if (acceptKw('AND') || acceptKw('AND_THEN') || acceptOp('&')) a = bin('AND', a, parseEq(), l); else return a;
    }
  }
  function parseEq() {
    let a = parseCmp();
    for (;;) {
      const l = loc();
      if (acceptOp('=')) a = bin('=', a, parseCmp(), l);
      else if (acceptOp('<>')) a = bin('<>', a, parseCmp(), l);
      else return a;
    }
  }
  function parseCmp() {
    let a = parseAdd();
    for (;;) {
      const t = peek(); const l = loc();
      if (t.type === 'op' && ['<', '>', '<=', '>='].includes(t.value)) { next(); a = bin(t.value, a, parseAdd(), l); } else return a;
    }
  }
  function parseAdd() {
    let a = parseMul();
    for (;;) {
      const t = peek(); const l = loc();
      if (t.type === 'op' && (t.value === '+' || t.value === '-')) { next(); a = bin(t.value, a, parseMul(), l); } else return a;
    }
  }
  function parseMul() {
    let a = parseUnary();
    for (;;) {
      const t = peek(); const l = loc();
      if (t.type === 'op' && (t.value === '*' || t.value === '/')) { next(); a = bin(t.value, a, parseUnary(), l); }
      else if (acceptKw('MOD')) a = bin('MOD', a, parseUnary(), l);
      else return a;
    }
  }
  function parseUnary() {
    const l = loc();
    if (acceptOp('-')) {
      const t = peek();
      const v = parseUnary();
      if (v.e === 'lit' && typeof v.v === 'number' && t.type === 'literal') return { e: 'lit', v: -v.v, t: v.t, loc: l };
      return { e: 'un', op: 'NEG', a: v, loc: l };
    }
    if (acceptOp('+')) return parseUnary();
    if (acceptKw('NOT')) return { e: 'un', op: 'NOT', a: parseUnary(), loc: l };
    return parsePow();
  }
  function parsePow() {
    let a = parsePostfix();
    const l = loc();
    if (acceptOp('**')) a = bin('**', a, parseUnary(), l);
    return a;
  }
  function parsePostfix() {
    let a = parsePrimary();
    for (;;) {
      const l = loc();
      if (isOp('.')) {
        next();
        const t = peek();
        if (t.type === 'literal' && typeof t.value === 'number' && t.ltype === 'ANY_INT') { next(); a = { e: 'bit', a, bit: t.value, loc: l }; continue; }
        if (t.type === 'ident') { next(); a = { e: 'member', a, name: t.value, loc: l }; continue; }
        if (t.type === 'kw') { next(); a = { e: 'member', a, name: t.value, loc: l }; continue; }
        err('Bezeichner nach "." erwartet');
      } else if (isOp('[')) {
        next();
        const idx = [];
        do idx.push(parseExpr()); while (acceptOp(','));
        expectOp(']');
        a = { e: 'index', a, idx, loc: l };
      } else if (isOp('^')) {
        next(); a = { e: 'deref', a, loc: l };
      } else if (isOp('(')) {
        next();
        const args = [];
        if (!isOp(')')) {
          do {
            if (peek().type === 'ident' && isOp(':=', 1)) { const nm = next().value; next(); args.push({ name: nm, value: parseExpr() }); }
            else if (peek().type === 'ident' && isOp('=>', 1)) {
              const nm = next().value; next();
              if (isOp(',') || isOp(')')) args.push({ name: nm, out: true, value: null });
              else args.push({ name: nm, out: true, value: parseExpr() });
            } else if (isKw('NOT') && peek(1).type === 'ident' && isOp('=>', 2)) {
              next(); const nm = next().value; next(); args.push({ name: nm, out: true, negate: true, value: parseExpr() });
            } else args.push({ value: parseExpr() });
          } while (acceptOp(','));
        }
        expectOp(')');
        a = { e: 'call', callee: a, args, loc: l };
      } else return a;
    }
  }
  function parsePrimary() {
    const t = peek(); const l = loc();
    if (t.type === 'literal') { next(); return { e: 'lit', v: t.value, t: t.ltype, loc: l }; }
    if (t.type === 'kw' && (t.value === 'TRUE' || t.value === 'FALSE')) { next(); return { e: 'lit', v: t.value === 'TRUE', t: 'BOOL', loc: l }; }
    if (t.type === 'ident') { next(); return { e: 'id', name: t.value, loc: l }; }
    if (acceptOp('(')) { const x = parseExpr(); expectOp(')'); return x; }
    err(`Ausdruck erwartet, gefunden '${t.value === null ? 'Dateiende' : t.value}'`);
  }
}

module.exports = { parseUnit };
