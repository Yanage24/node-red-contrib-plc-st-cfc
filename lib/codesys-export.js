'use strict';
// Liest Codesys-V3-Exportdateien (*.export) und PLCopenXML (*.xml) und liefert ST-Quelltexte
const fs = require('fs');
const path = require('path');

const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decode = (s) => s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  return ENT[e] !== undefined ? ENT[e] : m;
});

// Minimaler XML-Parser (reicht fuer die Codesys-Formate)
function parseXml(xml) {
  const root = { tag: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(xml))) {
    const cur = stack[stack.length - 1];
    if (m[1] !== undefined) { cur.text += m[1]; continue; }
    if (m[6] !== undefined) { cur.text += decode(m[6]); continue; }
    if (!m[3]) continue;
    if (m[2] === '/') { stack.pop(); continue; }
    const attrs = {};
    const ar = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let a;
    while ((a = ar.exec(m[4] || ''))) attrs[a[1]] = decode(a[2] !== undefined ? a[2] : a[3]);
    const node = { tag: m[3], attrs, children: [], text: '' };
    cur.children.push(node);
    if (!m[5]) stack.push(node);
  }
  return root;
}
const kids = (n, tag) => n.children.filter((c) => c.tag === tag);
const byName = (n, name) => n.children.find((c) => c.attrs.Name === name);
function* walk(n) { yield n; for (const c of n.children) yield* walk(c); }

const TYPE_POU = '6f9dac99-8de1-4efc-8465-68ac443b7d08';
const TYPE_DUT = '2db5746d-d284-4425-9f7f-2663a34b0ebc';
const TYPE_GVL = 'ffbfa93a-b94d-45fc-a329-229860183b1d';
const TYPE_FOLDER = '738bea1e-99bb-4f04-90bb-a7a567e74e3a';

function readCodesysExport(xml) {
  const root = parseXml(xml);
  const out = { units: [], skipped: [], folders: 0 };
  const entries = [];
  for (const n of walk(root)) {
    if (n.tag !== 'Single') continue;
    const mo = byName(n, 'MetaObject');
    const obj = byName(n, 'Object');
    if (!mo || !obj) continue;
    const g = (k) => { const x = byName(mo, k); return x ? x.text.trim() : ''; };
    entries.push({ guid: g('Guid'), parent: g('ParentGuid'), name: g('Name'), type: g('TypeGuid'), obj });
  }
  const byGuid = new Map(entries.map((e) => [e.guid, e]));
  const pathOf = (e) => { const p = []; let x = e; while (x) { p.unshift(x.name); x = byGuid.get(x.parent); } return p.join('/'); };
  const blob = (n) => {
    if (!n) return '';
    const parts = [];
    for (const x of walk(n)) if (x.attrs.Name === 'TextBlobForSerialisation') parts.push(x.text);
    return parts.join('\n');
  };
  for (const e of entries) {
    if (e.type === TYPE_FOLDER) { out.folders++; continue; }
    if (e.type === TYPE_POU) {
      const decl = blob(byName(e.obj, 'Interface'));
      const impl = blob(byName(e.obj, 'Implementation'));
      const implNode = byName(e.obj, 'Implementation');
      if (implNode && !blob(implNode) && implNode.children.length) {
        out.skipped.push({ name: e.name, path: pathOf(e), reason: 'Implementierung nicht in ST (z. B. CFC/FUP)' });
        continue;
      }
      out.units.push({ name: e.name, path: pathOf(e), kind: 'POU', text: decl.replace(/\r\n/g, '\n') + '\n' + impl.replace(/\r\n/g, '\n') });
    } else if (e.type === TYPE_DUT || e.type === TYPE_GVL) {
      out.units.push({ name: e.name, path: pathOf(e), kind: e.type === TYPE_GVL ? 'GVL' : 'DUT', text: blob(e.obj).replace(/\r\n/g, '\n') });
    } else {
      out.skipped.push({ name: e.name, path: pathOf(e), reason: 'Objektart wird nicht uebernommen (z. B. Visualisierung)' });
    }
  }
  return out;
}

// PLCopenXML: nur ST-Rumpf und Deklarationen im Codesys-Zusatzformat (InterfaceAsPlainText)
function readPlcOpen(xml) {
  const root = parseXml(xml);
  const out = { units: [], skipped: [], plans: [] };
  // CFC-Bausteine werden zu CFC-Plaenen
  const { readPlcOpenCfc } = require('./cfc-import');
  for (const p of readPlcOpenCfc(xml, parseXml)) {
    if (p.error) out.skipped.push({ name: p.pou.name, reason: `CFC-Import: ${p.error}` });
    else out.plans.push(p);
  }
  const cfcNames = new Set(out.plans.map((p) => p.pou.name.toUpperCase()));
  for (const n of walk(root)) {
    if (n.tag === 'pou' && cfcNames.has(String(n.attrs.name).toUpperCase())) continue;
    if (n.tag === 'pou') {
      const plain = [...walk(n)].find((x) => x.tag === 'InterfaceAsPlainText');
      const st = [...walk(n)].find((x) => x.tag === 'ST');
      const decl = plain ? [...walk(plain)].map((x) => x.text).join('') : '';
      if (!st) { out.skipped.push({ name: n.attrs.name, reason: 'Implementierung nicht in ST' }); continue; }
      const body = [...walk(st)].map((x) => x.text).join('');
      if (!decl) { out.skipped.push({ name: n.attrs.name, reason: 'Deklaration fehlt (InterfaceAsPlainText)' }); continue; }
      out.units.push({ name: n.attrs.name, kind: 'POU', text: decl + '\n' + body });
    }
    if (n.tag === 'dataType' || (n.tag === 'data' && /globalvars|datatype/i.test(n.attrs.name || ''))) {
      const plain = [...walk(n)].find((x) => x.tag === 'InterfaceAsPlainText');
      if (plain) out.units.push({ name: n.attrs.name, kind: 'DUT', text: [...walk(plain)].map((x) => x.text).join('') });
    }
  }
  return out;
}

// Laedt eine Datei oder einen Ordner (*.st, *.export, *.xml)
// Codesys V2.3 Export (.EXP) bzw. OSCAT-Quelltext (.TXT): Bausteine hintereinander, mit (* @... *) Pragmas
function readV2Export(text, prefix) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const out = { units: [], skipped: [] };
  const start = /^\s*(FUNCTION_BLOCK|FUNCTIONBLOCK|FUNCTION|PROGRAM|TYPE|VAR_GLOBAL)\b\s*([A-Za-z_][A-Za-z0-9_]*)?/i;
  let cur = null, pathPragma = null, n = 0;
  const flush = () => { if (cur) { out.units.push({ name: cur.name, path: cur.path, kind: cur.kind, text: cur.lines.join('\n') }); cur = null; } };
  for (const l of lines) {
    const pm = l.match(/^\(\*\s*@PATH\s*:=\s*'([^']*)'/);
    if (pm) pathPragma = pm[1].replace(/\\\//g, '/');
    const m = (!cur || cur.closed) && l.match(start);
    if (m) {
      flush();
      const kw = m[1].toUpperCase();
      cur = { kind: kw === 'TYPE' ? 'DUT' : kw === 'VAR_GLOBAL' ? 'GVL' : 'POU', name: m[2] && kw !== 'VAR_GLOBAL' ? m[2] : 'Globale_Variablen', path: pathPragma, lines: [], closed: false };
      n++;
    }
    if (!cur) continue;
    if (cur.closed) {                                   // Objektname nach dem Ende (GVL)
      const om = l.match(/^\(\*\s*@OBJECT_END\s*:=\s*'([^']*)'/);
      if (om && cur.kind === 'GVL') cur.name = om[1];
      continue;
    }
    cur.lines.push(l);
    if (/^\s*END_(FUNCTION_BLOCK|FUNCTIONBLOCK|FUNCTION|PROGRAM)\b/i.test(l)) cur.closed = true;
    else if (cur.kind === 'DUT' && /^\s*END_TYPE\b/i.test(l)) cur.closed = true;
    else if (cur.kind === 'GVL' && /^\s*END_VAR\b/i.test(l)) cur.closed = true;
  }
  flush();
  // GVL-Namen eindeutig machen (V2 kennt keine qualifizierten GVLs, mehrere Dateien haben 'Globale_Variablen')
  const seen = new Map();
  for (const u of out.units) {
    if (u.kind !== 'GVL') continue;
    if (prefix) u.name = `${prefix}_${u.name}`;
    const k = u.name.toUpperCase(); const c = (seen.get(k) || 0) + 1; seen.set(k, c);
    if (c > 1) u.name = `${u.name}_${c}`;
  }
  // Reihenfolge: Typen, GVLs, Bausteine
  const ord = { DUT: 0, GVL: 1, POU: 2 };
  out.units.sort((a, b) => ord[a.kind] - ord[b.kind]);
  return out;
}
const isV2Export = (text) => /^\(\*\s*@(NESTEDCOMMENTS|PATH|OBJECTFLAGS)/m.test(text);

function loadSources(p) {
  const r = loadSourcesRaw(p);
  for (const u of r.units) if (!u.file) u.file = p;
  return r;
}
function loadSourcesRaw(p) {
  const st = fs.statSync(p);
  if (st.isDirectory()) {
    const all = { units: [], skipped: [], plans: [] };
    const rec = (d) => {
      for (const f of fs.readdirSync(d)) {
        const fp = path.join(d, f);
        if (fs.statSync(fp).isDirectory()) rec(fp);
        else if (/\.(st|export|xml|exp|txt)$/i.test(f)) { const r = loadSources(fp); for (const u of r.units) if (!u.file) u.file = fp; all.units.push(...r.units); all.skipped.push(...r.skipped); if (r.plans) all.plans.push(...r.plans); }
      }
    };
    rec(p);
    return all;
  }
  const raw = fs.readFileSync(p);
  // Codesys V2 und OSCAT sind meist Latin-1 kodiert
  let text = raw.toString('utf8').replace(/^\uFEFF/, '');
  if (text.includes('\uFFFD')) text = raw.toString('latin1');
  if (/\.export$/i.test(p) || /^\s*<ExportFile/.test(text)) return readCodesysExport(text);
  if (/\.xml$/i.test(p)) return readPlcOpen(text);
  if (/\.(exp|txt)$/i.test(p) || isV2Export(text)) return readV2Export(text, path.basename(p, path.extname(p)).replace(/[^A-Za-z0-9_]/g, '_'));
  return { units: [{ name: path.basename(p, path.extname(p)), kind: 'ST', text }], skipped: [] };
}

module.exports = { readCodesysExport, readPlcOpen, readV2Export, loadSources, parseXml };
