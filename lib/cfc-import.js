'use strict';
// Import von CFC-Bausteinen aus einem Codesys-PLCopen-XML-Export
// (Projekt > PLCopenXML exportieren). Codesys legt CFC unter
// <body><addData><data name=".../plcopenxml/cfc"><CFC>...</CFC></data></addData></body> ab.

const { opInfo } = require('./cfc');

const UP = (s) => String(s || '').toUpperCase();
const kids = (n, tag) => (n ? n.children.filter((c) => c.tag === tag) : []);
const kid = (n, tag) => kids(n, tag)[0] || null;
function* walk(n) { yield n; for (const c of n.children) yield* walk(c); }
const find = (n, pred) => { for (const x of walk(n)) if (pred(x)) return x; return null; };
const textOf = (n) => (n ? [...walk(n)].map((x) => x.text).join('') : '');
const SX = 40, SY = 28;
const snap = (v) => Math.round(v / 10) * 10;

const POU_KIND = { functionblock: 'FUNCTION_BLOCK', function: 'FUNCTION', program: 'PROGRAM' };
const SECTIONS = [['inputVars', 'VAR_INPUT'], ['outputVars', 'VAR_OUTPUT'], ['inOutVars', 'VAR_IN_OUT'], ['localVars', 'VAR'], ['tempVars', 'VAR_TEMP'], ['externalVars', 'VAR_EXTERNAL']];

// PLCopen-Typ als ST-Text
function typeText(t) {
  if (!t) return '?';
  const c = t.children[0];
  if (!c) return '?';
  if (c.tag === 'derived') return c.attrs.name;
  if (c.tag === 'string' || c.tag === 'wstring') return (c.tag === 'string' ? 'STRING' : 'WSTRING') + (c.attrs.length ? `(${c.attrs.length})` : '');
  if (c.tag === 'array') {
    const dims = kids(c, 'dimension').map((d) => `${d.attrs.lower}..${d.attrs.upper}`).join(', ');
    return `ARRAY[${dims}] OF ${typeText(kid(c, 'baseType'))}`;
  }
  if (c.tag === 'pointer') return `POINTER TO ${typeText(kid(c, 'baseType'))}`;
  return c.tag.toUpperCase();
}
function initText(v) {
  const iv = kid(v, 'initialValue');
  const sv = iv && find(iv, (x) => x.tag === 'simpleValue');
  return sv ? ` := ${sv.attrs.value}` : '';
}

// Deklaration: bevorzugt der Klartext von Codesys, sonst aus <interface> aufgebaut
function declOf(pou) {
  const plain = find(pou, (x) => x.tag === 'InterfaceAsPlainText');
  if (plain) {
    const lines = textOf(plain).replace(/\r\n?/g, '\n').split('\n');
    const i = lines.findIndex((l) => /^\s*(FUNCTION_BLOCK|FUNCTION|PROGRAM)\b/i.test(l));
    if (i >= 0) lines.splice(i, 1);
    return lines.join('\n').trim();
  }
  const itf = kid(pou, 'interface');
  const out = [];
  for (const [tag, kw] of SECTIONS) {
    for (const sec of kids(itf, tag)) {
      const vars = kids(sec, 'variable');
      if (!vars.length) continue;
      const q = sec.attrs.constant === 'true' ? ' CONSTANT' : sec.attrs.retain === 'true' ? ' RETAIN' : '';
      out.push(kw + q);
      for (const v of vars) out.push(`\t${v.attrs.name} : ${typeText(kid(v, 'type'))}${initText(v)};`);
      out.push('END_VAR');
    }
  }
  return out.join('\n');
}

// Ein <pou> mit CFC-Rumpf in einen CFC-Plan umwandeln
function convertPou(pou) {
  const warnings = [];
  const name = pou.attrs.name;
  const kind = POU_KIND[UP(pou.attrs.pouType).toLowerCase()] || 'FUNCTION_BLOCK';
  const cfcNode = find(pou, (x) => x.tag === 'CFC');
  if (!cfcNode) return null;
  const plan = { format: 'st-cfc/1', pou: { name, kind }, decl: declOf(pou), elements: [], links: [], source: 'plcopen' };
  if (kind === 'FUNCTION') {
    const rt = kid(kid(pou, 'interface'), 'returnType');
    const plain = find(pou, (x) => x.tag === 'InterfaceAsPlainText');
    const m = plain && /FUNCTION\s+\w+\s*:\s*([^\r\n]+)/i.exec(textOf(plain));
    plan.pou.returnType = m ? m[1].trim() : rt ? typeText(rt) : 'INT';
  }

  const nodes = new Map();
  for (const c of cfcNode.children) if (c.attrs.localId !== undefined) nodes.set(c.attrs.localId, c);
  const pos = (n) => { const p = kid(n, 'position'); return p ? { x: snap(Number(p.attrs.x || 0) * SX), y: snap(Number(p.attrs.y || 0) * SY) } : { x: 0, y: 0 }; };
  const isJunction = (n) => n && n.tag === 'connector' && !(n.attrs.name || '').trim();
  const id = (n) => `e${n.attrs.localId}`;

  // Bausteine: Pins abbilden (Operatoren heissen in Codesys In1, In2 ... Out1)
  const blockInfo = new Map();
  for (const n of nodes.values()) {
    if (n.tag !== 'block') continue;
    const type = n.attrs.typeName;
    const callType = UP(textOf(find(n, (x) => x.tag === 'CallType')).trim());
    const inVars = kids(kid(n, 'inputVariables'), 'variable').concat(kids(kid(n, 'inOutVariables'), 'variable'));
    const outVars = kids(kid(n, 'outputVariables'), 'variable');
    const enEno = inVars.some((v) => UP(v.attrs.formalParameter) === 'EN') || outVars.some((v) => UP(v.attrs.formalParameter) === 'ENO');
    const dataIns = inVars.filter((v) => UP(v.attrs.formalParameter) !== 'EN');
    const dataOuts = outVars.filter((v) => UP(v.attrs.formalParameter) !== 'ENO');
    const op = !n.attrs.instanceName && (callType === 'OPERATOR' || !callType) ? opInfo(type, { inputs: dataIns.length }) : null;
    const isFn = !n.attrs.instanceName && !op;
    const inMap = new Map(), outMap = new Map();
    dataIns.forEach((v, i) => inMap.set(v.attrs.formalParameter, op ? op.inputs[i] || `IN${i + 1}` : v.attrs.formalParameter));
    dataOuts.forEach((v, i) => outMap.set(v.attrs.formalParameter, op || (isFn && i === 0) ? 'OUT' : v.attrs.formalParameter));
    if (enEno) { inMap.set('EN', 'EN'); outMap.set('ENO', 'ENO'); for (const v of inVars) if (UP(v.attrs.formalParameter) === 'EN') inMap.set(v.attrs.formalParameter, 'EN'); for (const v of outVars) if (UP(v.attrs.formalParameter) === 'ENO') outMap.set(v.attrs.formalParameter, 'ENO'); }
    const firstOut = dataOuts[0] ? outMap.get(dataOuts[0].attrs.formalParameter) : 'OUT';
    blockInfo.set(n.attrs.localId, { n, type, op, isFn, enEno, inMap, outMap, inVars, outVars, firstOut, order: Number(n.attrs.executionOrderId) });
  }

  // Quelle einer Verbindung, unbenannte Konnektoren (Knotenpunkte) werden durchlaufen
  const resolve = (conn, depth = 0) => {
    if (!conn || depth > 50) return null;
    const ref = conn.attrs.refLocalId;
    const src = nodes.get(ref);
    if (!src) { warnings.push(`Verbindung auf unbekanntes Element ${ref}`); return null; }
    if (isJunction(src)) {
      const inner = kid(kid(src, 'connectionPointIn'), 'connection');
      const r = resolve(inner, depth + 1);
      return r && { id: r.id, pin: r.pin, negate: r.negate !== (src.attrs.negated === 'true') };
    }
    if (src.tag === 'block') {
      const bi = blockInfo.get(ref);
      const fp = conn.attrs.formalParameter;
      let pin = fp && bi.outMap.get(fp);
      if (!pin && fp) for (const [k, v] of bi.outMap) if (UP(k) === UP(fp)) pin = v;
      if (!pin) pin = bi.firstOut;
      const ov = bi.outVars.find((v) => UP(v.attrs.formalParameter) === UP(fp || ''));
      return { id: id(src), pin, negate: !!(ov && ov.attrs.negated === 'true') };
    }
    if (src.tag === 'inVariable') return { id: id(src), pin: 'OUT', negate: src.attrs.negated === 'true' };
    if (src.tag === 'continuation') return { id: id(src), pin: 'OUT', negate: false };
    warnings.push(`Quelle ${src.tag} wird nicht unterstuetzt`);
    return null;
  };
  const linkTo = (cpIn, toId, toPin, negate) => {
    const conns = kids(cpIn, 'connection');
    if (!conns.length) return false;
    const r = resolve(conns[0]);
    if (!r) return false;
    const l = { from: [r.id, r.pin], to: [toId, toPin] };
    if (r.negate !== !!negate) l.negate = true;
    plan.links.push(l);
    return true;
  };

  // Elemente
  let extraY = 0;
  for (const n of nodes.values()) {
    const p = pos(n);
    switch (n.tag) {
      case 'inVariable':
        plan.elements.push({ id: id(n), type: 'input', expr: textOf(kid(n, 'expression')).trim(), x: p.x, y: p.y });
        break;
      case 'outVariable':
      case 'inOutVariable': {
        const e = { id: id(n), type: 'output', expr: textOf(kid(n, 'expression')).trim(), x: p.x, y: p.y };
        plan.elements.push(e);
        linkTo(kid(n, 'connectionPointIn'), e.id, 'IN', n.attrs.negated === 'true');
        if (n.tag === 'inOutVariable') warnings.push(`Ein-/Ausgangsvariable ${e.expr} als Ausgang uebernommen`);
        break;
      }
      case 'connector':
        if (isJunction(n)) break;
        plan.elements.push({ id: id(n), type: 'mark-source', name: n.attrs.name, x: p.x, y: p.y });
        linkTo(kid(n, 'connectionPointIn'), id(n), 'IN', false);
        break;
      case 'continuation':
        plan.elements.push({ id: id(n), type: 'mark-sink', name: n.attrs.name, x: p.x, y: p.y });
        break;
      case 'comment':
        plan.elements.push({ id: id(n), type: 'comment', text: textOf(kid(n, 'content')).trim(), x: p.x, y: p.y });
        break;
      case 'block': {
        const bi = blockInfo.get(n.attrs.localId);
        const e = { id: id(n), type: 'box', call: bi.type, x: p.x, y: p.y };
        if (n.attrs.instanceName) e.instance = n.attrs.instanceName;
        if (bi.enEno) e.enEno = true;
        if (bi.op && ['AND', 'OR', 'XOR', 'ADD', 'MUL', 'MAX', 'MIN', 'MUX'].includes(UP(bi.type))) {
          const nIn = [...bi.inMap.values()].filter((x) => x !== 'EN' && x !== 'K').length;
          if (nIn > 2) e.inputs = nIn;
        }
        if (Number.isFinite(bi.order)) e._ord = bi.order;
        plan.elements.push(e);
        for (const v of bi.inVars) {
          const pin = bi.inMap.get(v.attrs.formalParameter);
          const cp = kid(v, 'connectionPointIn');
          if (!linkTo(cp, e.id, pin, v.attrs.negated === 'true')) {
            const ex = textOf(kid(cp, 'expression')).trim();
            if (ex) { e.params = e.params || {}; e.params[pin] = ex; }
          }
        }
        // Codesys SP18: Zuweisung direkt am Ausgangspin
        bi.outVars.forEach((v, k) => {
          const ex = textOf(kid(kid(v, 'connectionPointOut'), 'expression')).trim();
          if (!ex) return;
          const o = { id: `${e.id}_o${k}`, type: 'output', expr: ex, x: p.x + 200, y: p.y + k * 20 + extraY };
          plan.elements.push(o);
          const l = { from: [e.id, bi.outMap.get(v.attrs.formalParameter)], to: [o.id, 'IN'] };
          if (v.attrs.negated === 'true') l.negate = true;
          plan.links.push(l);
        });
        break;
      }
      case 'jump': case 'label': case 'return':
        warnings.push(`Element ${n.tag} wird nicht unterstuetzt und als Kommentar eingefuegt`);
        plan.elements.push({ id: id(n), type: 'comment', text: `Nicht uebernommen: ${n.tag.toUpperCase()} ${n.attrs.label || ''}`.trim(), x: p.x, y: p.y });
        break;
      default:
        if (n.attrs.localId !== undefined && n.tag !== 'connector') warnings.push(`Element ${n.tag} wird nicht unterstuetzt`);
    }
  }
  // Abarbeitungsreihenfolge aus executionOrderId, neu nummeriert ab 1
  plan.elements.filter((e) => e.type === 'box').sort((a, b) => (a._ord ?? 1e9) - (b._ord ?? 1e9) || a.y - b.y || a.x - b.x).forEach((e, i) => { e.order = i + 1; delete e._ord; });
  // Ausgaenge direkt am Pin: neben die Box legen, nicht ueberlappen
  const ids = new Set(plan.elements.map((e) => e.id));
  plan.links = plan.links.filter((l) => ids.has(l.from[0]) && ids.has(l.to[0]));
  if (warnings.length) plan.importWarnings = warnings;
  return plan;
}

// Alle CFC-Bausteine aus einem PLCopen-XML-Text
function readPlcOpenCfc(xml, parseXml) {
  const root = parseXml(xml);
  const plans = [];
  for (const n of walk(root)) {
    if (n.tag !== 'pou') continue;
    if (!find(n, (x) => x.tag === 'CFC')) continue;
    try { const p = convertPou(n); if (p) plans.push(p); } catch (e) { plans.push({ error: e.message, pou: { name: n.attrs.name } }); }
  }
  return plans;
}

module.exports = { readPlcOpenCfc, convertPou };
