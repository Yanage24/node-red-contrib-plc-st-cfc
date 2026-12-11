'use strict';
const { createLibrary, fromJson, toJsonT, compileCfcProgram, cfc } = require('../lib');
const i18n = require('../lib/i18n');
const { copyInto } = require('../lib/runtime');
const online = require('../lib/online');
const { transfer } = require('../lib/online-change');

// Online Change: beim Deploy legt der alte Node seine Instanz hier ab, der neue uebernimmt die Werte
const handover = new Map();
const HANDOVER_MAX_AGE = 60000;

// Prueftsumme des Codes, damit der Editor erkennt, ob er die deployte Version zeigt (gleiche Formel im Editor)
function codeHash(s) { let h = 5381; s = String(s || ''); for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(16); }
// Forcen der GVL gilt fuer alle Bausteine einer Bibliothek
const defaultLibState = { forces: new Map(), sim: { on: false, factor: 1 }, on() {}, removeListener() {} };

let defaultLib = null;
const getDefaultLib = () => (defaultLib || (defaultLib = createLibrary({})));

// Struktur mit den Feldern Topic und Payload = eigene Nachricht
function isMsgStruct(t) { return t && t.k === 'struct' && t.fmap.has('TOPIC') && t.fmap.has('PAYLOAD'); }
function isMsgArray(t) { return t && t.k === 'array' && t.dims.length === 1 && isMsgStruct(t.elem); }
function msgField(v, name) { const k = Object.keys(v || {}).find((x) => x.toUpperCase() === name); return k === undefined ? undefined : v[k]; }

let routesDone = false;

function make(RED) {
  function libraryNode(id) { return id ? RED.nodes.getNode(id) : null; }
  function libraryFor(id) {
    const ln = libraryNode(id);
    if (id && ln && ln.getLibrary) { const l = ln.getLibrary(); if (l) return l; throw new Error('Die ST-Bibliothek konnte nicht geladen werden (siehe Log)'); }
    return getDefaultLib();
  }

  function compile(lib, code, id) {
    return lib.compileProgram(code || '', 'Node_' + String(id || 'x').replace(/[^A-Za-z0-9_]/g, '_'));
  }
  // CFC-Plan eines Nodes: Name des Bausteins kommt von der Node-ID
  function nodePlan(plan, id) {
    const p = typeof plan === 'string' ? JSON.parse(plan || '{}') : JSON.parse(JSON.stringify(plan || {}));
    p.pou = { name: 'Node_' + String(id || 'x').replace(/[^A-Za-z0-9_]/g, '_'), kind: 'FUNCTION_BLOCK' };
    return p;
  }
  function compileCfc(lib, plan, id) { return compileCfcProgram(lib, nodePlan(plan, id)); }
  // Deklaration und Code stehen im Editor getrennt (decl + code); zusammen ergeben sie den Baustein
  const fullCode = (config) => (config.decl ? String(config.decl) + '\n' : '') + String(config.code || '');
  const declLines = (config) => (config.decl ? String(config.decl).split('\n').length : 0);
  const where = (e, config) => {
    if (e.element) return ` (Element ${e.element}${e.pin ? ', Pin ' + e.pin : ''})`;
    if (!e.line) return '';
    const n = config ? declLines(config) : 0;
    const col = e.col ? ', Spalte ' + e.col : '';
    if (n && e.line <= n) return ` (Deklaration Zeile ${e.line}${col})`;
    return ` (Zeile ${e.line - n}${col})`;
  };

  function StFunctionNode(config) {
    RED.nodes.createNode(this, config);
    i18n.wrapNode(this, RED);
    const node = this;
    node.mode = config.mode || 'msg';
    node.cycle = Math.max(10, parseInt(config.cycle, 10) || 100);
    node.watchdog = Math.max(0, parseFloat(config.watchdog) || 0);
    node.onlineChange = config.onlineChange !== false;
    node.emitMode = config.emit || 'always';
    node.split = config.outmode === 'split';
    const { performance } = require('perf_hooks');
    let halted = null;
    const stats = { last: 0, max: 0, sum: 0, n: 0, jit: 0, jitMax: 0, overruns: 0 };
    const resetStats = () => { Object.assign(stats, { last: 0, max: 0, sum: 0, n: 0, jit: 0, jitMax: 0, overruns: 0 }); };
    let prog, inst, lib, timer = null, saveTimer = null, lastOut = null, cycles = 0, lastMsg = {};
    let lastSplit = [];
    const libNode = libraryNode(config.library);
    const store = libNode && libNode.store ? libNode.store : undefined;
    const libState = libNode && libNode.stState ? libNode.stState : defaultLibState;
    const forces = new Map();          // eigene Variablen: PFAD -> { path, value, set }
    const held = [];                   // in der Simulation zurueckgehaltene Befehle

    const isCfc = config.type === 'st-cfc';
    let srcCode = isCfc ? '' : fullCode(config);
    try {
      lib = libraryFor(config.library);
      prog = isCfc ? compileCfc(lib, config.plan, node.id) : compile(lib, srcCode, node.id);
      if (isCfc) srcCode = prog.cfc.st;
      inst = new prog.Class();
    } catch (e) {
      const w = where(e, isCfc ? null : config);
      node.status({ fill: 'red', shape: 'ring', text: `Fehler${w}` });
      node.error(`${isCfc ? 'CFC' : 'ST'}-Fehler${w}: ${e.message}`);
      return;
    }
    const inputs = new Map(prog.inputs.map((v) => [v.name.toUpperCase(), v]));
    const outputs = prog.outputs;
    const vTopic = inputs.get('MSG_TOPIC');
    const vPayload = inputs.get('MSG_PAYLOAD');

    // ---- RETAIN / PERSISTENT: im Node-Kontext speichern ----
    const retainVars = prog.pou.vars.filter((v) => v.retain && v.section !== 'VAR_IN_OUT' && v.section !== 'VAR_TEMP');
    let lastRetain = null;
    function restoreRetain() {
      if (!retainVars.length) return;
      try {
        const saved = node.context().get('st_retain', store);
        if (!saved || typeof saved !== 'object') return;
        for (const v of retainVars) {
          if (!(v.name in saved)) continue;
          if (inst[v.name] !== null && typeof inst[v.name] === 'object') fromJson(v.type, saved[v.name], inst[v.name]);
          else inst[v.name] = fromJson(v.type, saved[v.name]);
        }
        lastRetain = JSON.stringify(saved);
      } catch (e) { node.warn(`RETAIN-Werte konnten nicht geladen werden: ${e.message}`); }
    }
    function saveRetain(force) {
      if (!retainVars.length) return;
      const vals = {};
      for (const v of retainVars) vals[v.name] = toJsonT(v.type, inst[v.name]);
      const s = JSON.stringify(vals);
      if (!force && s === lastRetain) return;
      lastRetain = s;
      try { node.context().set('st_retain', vals, store); } catch (e) { node.warn(`RETAIN-Werte konnten nicht gespeichert werden: ${e.message}`); }
    }
    restoreRetain();
    if (retainVars.length) saveTimer = setInterval(() => saveRetain(false), 30000);

    // ---- Online Change: Werte der vorherigen Instanz uebernehmen ----
    let changed = null;
    const ho = handover.get(node.id);
    handover.delete(node.id);
    if (ho && node.onlineChange && Date.now() - ho.t < HANDOVER_MAX_AGE) {
      try {
        changed = transfer(ho.vars, ho.inst, prog.pou.vars, inst);
        cycles = ho.cycles; lastOut = ho.lastOut; lastSplit = ho.lastSplit;
        node.log(`Online Change: ${changed.copied} Werte übernommen, ${changed.added} neue Variablen, ${changed.skipped} mit geändertem Typ neu gestartet`);
      } catch (e) {
        changed = null;
        inst = new prog.Class(); restoreRetain();
        node.warn(`Online Change nicht möglich, Baustein startet neu: ${e.message}`);
      }
    }

    function setInput(vi, val) {
      if (vi.type && (vi.type.k === 'struct' || vi.type.k === 'array')) fromJson(vi.type, val, inst[vi.name]);
      else inst[vi.name] = fromJson(vi.type, val);
    }

    function applyInputs(msg) {
      const p = msg.payload;
      if (vTopic) inst[vTopic.name] = msg.topic == null ? '' : String(msg.topic);
      // Name des Eingangs: zuerst vom ST-Eingang-Node, sonst aus msg.topic
      if (msg.stInput !== undefined) {
        const vi = inputs.get(String(msg.stInput).toUpperCase());
        if (!vi) throw new Error(`Eingang '${msg.stInput}' gibt es in diesem ST-Baustein nicht`);
        setInput(vi, p);
        return;
      }
      // Ganze Nachricht: MSG_PAYLOAD wird bei jeder Nachricht neu gesetzt (nicht gelieferte Felder = Startwert)
      if (vPayload) {
        const t = vPayload.type;
        if (t && (t.k === 'struct' || t.k === 'array')) {
          const fresh = lib.makeDefault(t);
          fromJson(t, p, fresh);
          copyInto(inst[vPayload.name], fresh);
        } else inst[vPayload.name] = fromJson(t, p);
        return;
      }
      if (msg.topic != null && inputs.has(String(msg.topic).toUpperCase())) { setInput(inputs.get(String(msg.topic).toUpperCase()), p); return; }
      if (p !== null && typeof p === 'object' && !Array.isArray(p)) {
        for (const k of Object.keys(p)) { const vi = inputs.get(k.toUpperCase()); if (vi) setInput(vi, p[k]); }
        return;
      }
      const plain = [...inputs.values()].filter((v) => v !== vTopic);
      if (plain.length === 1 && p !== undefined) setInput(plain[0], p);
    }

    function applyForces() {
      for (const f of forces.values()) { try { f.set(f.value); } catch (e) { /* Pfad ungueltig */ } }
      for (const f of libState.forces.values()) { try { f.set(f.value); } catch (e) { /* Pfad ungueltig */ } }
    }
    function trip(ms) {
      halted = `Watchdog: Zyklus ${ms.toFixed(1)} ms > ${node.watchdog} ms, angehalten`;
      if (timer) { clearTimeout(timer); timer = null; }
      node.status({ fill: 'red', shape: 'ring', text: halted });
      node.error(`${halted}. Neu starten mit Deploy oder msg.reset = true.`);
    }
    // Ein Zyklus mit Zeitmessung und Watchdog. Liefert die Ausgaben oder null, wenn der Watchdog ausgeloest hat.
    function timedCycle(base) {
      const t0 = performance.now();
      if (node.watchdog) lib.rt.deadline = t0 + node.watchdog;
      try {
        emitOut(runOnce(), base);
      } catch (e) {
        if (e && e.name === 'Watchdog') { lib.rt.deadline = 0; trip(performance.now() - t0); return false; }
        throw e;
      } finally { lib.rt.deadline = 0; }
      const dt = performance.now() - t0;
      stats.last = dt; stats.n++; stats.sum += dt; if (dt > stats.max) stats.max = dt;
      if (node.watchdog && dt > node.watchdog) { trip(dt); return false; }
      return true;
    }
    function runOnce() {
      // Forcen wie in Codesys: vor und nach dem Zyklus
      const anyForce = forces.size || libState.forces.size;
      if (anyForce) applyForces();
      inst.__call(lib.rt);
      if (anyForce) applyForces();
      cycles++;
      const out = {};
      for (const vi of outputs) out[vi.name] = toJsonT(vi.type, inst[vi.name]);
      return out;
    }

    function baseMsg(base) {
      const m = base ? RED.util.cloneMessage(base) : {};
      delete m.stInput;
      return m;
    }

    function emitOut(out, base) {
      if (node.split) {
        let any = false;
        const msgs = outputs.map((vi, k) => {
          const v = out[vi.name];
          // Nachrichten-Struktur: Topic + Payload, leeres Topic = nichts senden
          if (isMsgStruct(vi.type) || isMsgArray(vi.type)) {
            const list = isMsgArray(vi.type) ? v : [v];
            if (!lastSplit[k]) lastSplit[k] = [];
            const res = [];
            list.forEach((e, j) => {
              const s = JSON.stringify(e);
              if (node.emitMode === 'change' && s === lastSplit[k][j]) return;
              lastSplit[k][j] = s;
              const topic = msgField(e, 'TOPIC');
              if (!topic) return;
              if (libState.sim.on) {           // Simulation: Befehl nicht senden, nur merken
                held.unshift({ zeit: new Date().toISOString(), ausgang: vi.name, topic, payload: msgField(e, 'PAYLOAD') });
                if (held.length > 20) held.length = 20;
                return;
              }
              const m = baseMsg(null);
              m.topic = topic;
              m.payload = msgField(e, 'PAYLOAD');
              res.push(m);
            });
            if (!res.length) return null;
            any = true;
            return res.length === 1 ? res[0] : res;
          }
          const s = JSON.stringify(v);
          if (node.emitMode === 'change' && s === lastSplit[k]) return null;
          lastSplit[k] = s;
          any = true;
          const m = baseMsg(base);
          m.payload = v;
          m.topic = vi.name;
          return m;
        });
        if (any) node.send(msgs);
        return;
      }
      const s = JSON.stringify(out);
      if (node.emitMode === 'change' && s === lastOut) return;
      lastOut = s;
      const msg = baseMsg(base);
      msg.payload = out;
      if (!base && config.name) msg.topic = config.name;
      node.send(msg);
    }

    let lastFail = '', lastFailT = 0;
    function fail(e, msg) {
      node.status({ fill: 'red', shape: 'dot', text: e.message.slice(0, 60) });
      // gleicher Fehler im Zyklus: hoechstens einmal pro Minute ins Log
      const now = Date.now();
      if (e.message !== lastFail || now - lastFailT > 60000) { node.error(`Laufzeitfehler: ${e.message}`, msg); lastFail = e.message; lastFailT = now; }
    }

    node.on('input', (msg, send, done) => {
      try {
        if (halted && !(msg.reset === true || msg.reset === 'kalt' || msg.reset === 'cold')) { done(); return; }
        if (msg.reset === true || msg.reset === 'kalt' || msg.reset === 'cold') {
          if (halted) { halted = null; resetStats(); if (node.mode === 'cycle') startTimer(); setStatus({ fill: 'green', shape: 'dot', text: node.mode === 'cycle' ? `zyklisch ${node.cycle} ms` : '' }); }
          const keep = msg.reset === true ? retainVars.map((v) => [v.name, toJsonT(v.type, inst[v.name])]) : [];
          inst = new prog.Class(); lastOut = null; lastSplit = [];
          for (const [n, val] of keep) { const v = retainVars.find((x) => x.name === n); if (inst[n] !== null && typeof inst[n] === 'object') fromJson(v.type, val, inst[n]); else inst[n] = val; }
          if (msg.reset === 'kalt' || msg.reset === 'cold') saveRetain(true);
        }
        applyInputs(msg);
        lastMsg = msg;
        if (node.mode === 'msg') {
          if (timedCycle(msg) && !showZustand()) setStatus({ fill: 'green', shape: 'dot', text: `${cycles} Aufrufe` });
        }
        done();
      } catch (e) { fail(e, msg); done(); }
    });

    // Hat das Programm einen STRING-Ausgang "Zustand" (oder "Status"), steht dessen Text ungekuerzt unter dem Node.
    // Beginnt er mit FEHLER/ALARM wird der Punkt rot, mit BEOBACHTUNG/WARNUNG gelb.
    const vZustand = outputs.find((v) => /^(ZUSTAND|STATUS)$/i.test(v.name) && v.type && v.type.k === 'string');
    let lastZustand = null;
    function showZustand() {
      if (!vZustand) return false;
      const t = String(inst[vZustand.name] || '');
      if (t === lastZustand) return true;
      lastZustand = t;
      const fill = /^(FEHLER|ERROR|ALARM)/i.test(t) ? 'red' : /^(BEOBACHTUNG|WARNUNG|WARNING)/i.test(t) ? 'yellow' : 'green';
      setStatus({ fill, shape: 'dot', text: t || (node.mode === 'cycle' ? `zyklisch ${node.cycle} ms` : '') });
      return true;
    }
    // Hinweise fuer Simulation und Forcen vor jeden Status setzen
    let lastStatus = {};
    function setStatus(st) {
      lastStatus = st;
      const pre = (libState.sim.on ? `SIM x${libState.sim.factor} ` : '') + (forces.size || libState.forces.size ? 'F ' : '');
      node.status(pre ? { fill: libState.sim.on ? 'blue' : 'yellow', shape: 'ring', text: pre + (st.text || '') } : st);
    }

    // Zyklus nach Echtzeit: jeder Start ist auf ein festes Raster (Start + n * Intervall) bezogen,
    // kleine Verspaetungen summieren sich nicht. Verpasste Zyklen werden gezaehlt und nicht nachgeholt.
    let gen = 0;
    function startTimer() {
      if (timer) { clearTimeout(timer); timer = null; }
      if (halted) return;
      const my = ++gen;
      // Im Zeitraffer laeuft der Zyklus entsprechend oefter, in SPS-Zeit bleibt er gleich lang
      const interval = libState.sim.on ? Math.max(20, Math.round(node.cycle / libState.sim.factor)) : node.cycle;
      stats.interval = interval;
      let next = performance.now() + interval;
      const tick = () => {
        if (my !== gen || halted) return;
        const now = performance.now();
        const late = Math.max(0, now - next);
        stats.jit = late; if (late > stats.jitMax) stats.jitMax = late;
        if (late >= interval) { const missed = Math.floor(late / interval); stats.overruns += missed; next += missed * interval; }
        next += interval;
        try {
          lib.rt.cycleTime = node.cycle;
          if (!timedCycle(null)) return;
          if (!showZustand() && cycles % Math.max(1, Math.round(5000 / interval)) === 0) setStatus({ fill: 'green', shape: 'dot', text: `zyklisch ${node.cycle} ms · ${cycles}` });
        } catch (e) { fail(e, lastMsg); }   // Zyklus laeuft weiter, Fehler bleibt im Status sichtbar
        if (my !== gen || halted) return;
        timer = setTimeout(tick, Math.max(0, next - performance.now()));
      };
      timer = setTimeout(tick, interval);
    }
    if (node.mode === 'cycle') {
      setStatus({ fill: 'green', shape: 'dot', text: changed ? `Online Change · zyklisch ${node.cycle} ms` : `zyklisch ${node.cycle} ms` });
      startTimer();
    } else if (changed) setStatus({ fill: 'green', shape: 'dot', text: `Online Change · ${cycles} Aufrufe` });
    else node.status({});
    const onSim = () => { lastZustand = null; if (node.mode === 'cycle') startTimer(); setStatus(lastStatus); };
    libState.on('sim', onSim);

    // ---- Online-Modus ----
    const localRoots = () => prog.pou.vars.filter((v) => v.section !== 'VAR_TEMP').map((v) => ({
      name: v.name, type: v.type, section: v.section,
      get: () => inst[v.name],
      set: (x) => { if (inst[v.name] && inst[v.name].__ref) inst[v.name].set(x); else inst[v.name] = x; },
    }));
    const gvlRoots = () => [...lib.gvls.values()].filter((g) => !g.ast.system && g.vars).map((g) => ({
      name: g.name, type: { k: 'gvl', vars: g.vars, name: g.name }, get: () => lib.L.G[g.name.toUpperCase()], set: null,
    }));
    const hash = codeHash(isCfc ? (() => { try { return JSON.stringify(JSON.parse(config.plan)); } catch (e) { return config.plan; } })() : srcCode);
    node.online = {
      snapshot() {
        const rows = [];
        const forcedLocal = new Set(forces.keys());
        for (const r of localRoots()) {
          const start = rows.length;
          online.walk(rows, r.type, r.get(), r.name, 0, { forced: forcedLocal });
          rows[start].s = r.section;
        }
        // GVL-Variablen, die im Code vorkommen
        const forcedG = new Set(libState.forces.keys());
        for (const ref of online.gvlRefs(lib, srcCode)) {
          const base = `${ref.g.name}.${ref.v.name}`;
          const cut = ref.g.name.length + 1;
          const start = rows.length;
          online.walk(rows, ref.v.type, lib.L.G[ref.g.name.toUpperCase()][ref.v.name], base, 0,
            { forced: forcedG, alias: ref.q ? null : (p) => p.slice(cut) });
          rows[start].s = 'GVL';
          if (ref.v.constant) rows[start].c = true;
        }
        return {
          ok: true, hash, cycles, mode: node.mode, rows,
          timing: { last: stats.last, max: stats.max, avg: stats.n ? stats.sum / stats.n : 0, jit: stats.jit, jitMax: stats.jitMax,
            overruns: stats.overruns, interval: stats.interval || node.cycle, watchdog: node.watchdog, halted },
          forces: [...forces.values(), ...libState.forces.values()].map((f) => ({ path: f.path, value: f.text })),
          sim: { on: libState.sim.on, factor: libState.sim.factor, library: !!libNode }, held,
        };
      },
      write(action, path, text) {
        if (action === 'resetTiming') { resetStats(); return; }
        if (action === 'unforceAll') { forces.clear(); libState.forces.clear(); setStatus(lastStatus); libState.emit && libState.emit('force'); return; }
        const isGvl = gvlRoots().some((g) => String(path).toUpperCase().startsWith(g.name.toUpperCase() + '.'));
        const roots = isGvl ? gvlRoots() : localRoots();
        const key = String(path).replace(/\s+/g, '').toUpperCase();
        const map = isGvl ? libState.forces : forces;
        if (action === 'unforce') { map.delete(key); setStatus(lastStatus); return; }
        const r = online.resolve(roots, path);
        if (r.type.k !== 'elem' && r.type.k !== 'string' && r.type.k !== 'enum') throw new Error('Nur einzelne Werte koennen geschrieben werden');
        if (isGvl) {
          const gname = String(path).split('.')[0].toUpperCase();
          const g = lib.gvls.get(gname);
          const vname = online.parsePath(path)[1].name.toUpperCase();
          if (g && g.vmap.get(vname) && g.vmap.get(vname).constant) throw new Error('Konstanten koennen nicht geschrieben werden');
        }
        const value = online.parseValue(r.type, text);
        r.set(value);
        if (action === 'force') map.set(key, { path, value, text: String(text), set: r.set });
        setStatus(lastStatus);
      },
    };

    // Geforcte Werte bleiben nach einem Online Change erhalten
    if (changed && ho.forces) for (const f of ho.forces) { try { node.online.write('force', f.path, f.text); } catch (e) { /* Variable gibt es nicht mehr */ } }

    node.on('close', (removed, done) => {
      libState.removeListener('sim', onSim);
      // Beim Deploy (nicht beim Loeschen) die Instanz fuer den neuen Node ablegen
      if (!removed && node.onlineChange && inst && !halted) {
        handover.set(node.id, { t: Date.now(), vars: prog.pou.vars, inst, cycles, lastOut, lastSplit,
          forces: [...forces.values()].map((f) => ({ path: f.path, text: f.text })) });
        setTimeout(() => { const h = handover.get(node.id); if (h && Date.now() - h.t >= HANDOVER_MAX_AGE) handover.delete(node.id); }, HANDOVER_MAX_AGE + 1000).unref();
      } else handover.delete(node.id);
      delete node.online;
      if (timer) clearTimeout(timer); gen++;
      if (saveTimer) clearInterval(saveTimer);
      saveRetain(true);
      done();
    });
  }

  if (routesDone) return StFunctionNode;
  routesDone = true;

  // Online-Modus: Werte lesen und schreiben/forcen
  RED.httpAdmin.get('/st-function/:id/online', RED.auth.needsPermission('st-function.read'), (req, res) => {
    const n = RED.nodes.getNode(req.params.id);
    if (!n || !n.online) { res.json({ ok: false, error: 'Der Baustein ist nicht deployt oder hat einen Fehler.' }); return; }
    try { res.json(n.online.snapshot()); } catch (e) { res.json({ ok: false, error: e.message }); }
  });
  RED.httpAdmin.post('/st-function/:id/online', RED.auth.needsPermission('st-function.write'), (req, res) => {
    const n = RED.nodes.getNode(req.params.id);
    if (!n || !n.online) { res.json({ ok: false, error: 'Der Baustein ist nicht deployt oder hat einen Fehler.' }); return; }
    const b = req.body || {};
    try { n.online.write(b.action, b.path, b.value); res.json({ ok: true }); } catch (e) { res.json({ ok: false, error: e.message }); }
  });

  // Uebersetzungen fuer den Editor (Quelltexte sind deutsch)
  RED.httpAdmin.get('/st-function/i18n', (req, res) => { res.json({ pairs: i18n.PAIRS }); });

  // ---- CFC-Editor ----
  const tn = (t) => (!t ? '?' : t.k === 'elem' ? t.n : t.k === 'string' ? 'STRING' : t.k === 'array' ? 'ARRAY OF ' + tn(t.elem) : t.name || t.k.toUpperCase());
  RED.httpAdmin.get('/st-cfc/catalog', RED.auth.needsPermission('st-function.read'), (req, res) => {
    try { res.json(Object.assign({ ok: true }, cfc.catalog(libraryFor(req.query.library), req.query.lang))); } catch (e) { res.json({ ok: false, error: e.message, ops: cfc.OP_NAMES, pous: [] }); }
  });
  RED.httpAdmin.post('/st-cfc/check', RED.auth.needsPermission('st-function.write'), (req, res) => {
    const body = req.body || {};
    let lib, plan;
    try { lib = libraryFor(body.library); plan = nodePlan(body.plan, 'check'); } catch (e) { res.json({ ok: false, errors: [{ message: e.message }], warnings: [] }); return; }
    const g = cfc.generate(plan, { resolver: cfc.makeResolver(lib, [plan]) });
    const out = { ok: false, errors: g.errors, warnings: g.warnings, st: g.st, order: g.order };
    if (!g.ok) { res.json(out); return; }
    try {
      const prog = lib.compileProgram(g.st, plan.pou.name);
      const fmt = (v) => ({ name: v.name, type: tn(v.type) });
      Object.assign(out, { ok: true, inputs: prog.inputs.map(fmt), outputs: prog.outputs.map(fmt) });
    } catch (e) {
      out.errors = [{ message: e.message, element: cfc.elementForLine(g, e.line), line: e.line }];
    }
    res.json(out);
  });
  // Bilder der OSCAT-Dokumentation aus dem Paket (auch ohne Internet)
  RED.httpAdmin.get('/st-cfc/img', (req, res) => {
    const path = require('path');
    const base = path.join(__dirname, '..', 'lib', 'docs', 'img');
    const f = path.normalize(path.join(base, String(req.query.f || '')));
    if (!f.startsWith(base + path.sep) || !/\.(gif|png|jpe?g|svg)$/i.test(f)) { res.status(404).end(); return; }
    res.sendFile(f, (err) => { if (err && !res.headersSent) res.status(404).end(); });
  });
  RED.httpAdmin.get('/st-cfc/doc', RED.auth.needsPermission('st-function.read'), (req, res) => {
    let lib = null;
    try { lib = libraryFor(req.query.library); } catch (e) { /* ohne Bibliothek: Standardbausteine */ }
    try { res.json(cfc.describe(lib, String(req.query.name || ''), req.query.lang)); } catch (e) { res.json({ ok: false, error: e.message }); }
  });
  RED.httpAdmin.post('/st-cfc/import', RED.auth.needsPermission('st-function.write'), (req, res) => {
    try {
      const { readPlcOpenCfc } = require('../lib/cfc-import');
      const { parseXml } = require('../lib/codesys-export');
      const plans = readPlcOpenCfc(String((req.body || {}).xml || ''), parseXml);
      res.json({ ok: true, plans });
    } catch (e) { res.json({ ok: false, error: e.message }); }
  });
  RED.httpAdmin.post('/st-cfc/renumber', RED.auth.needsPermission('st-function.write'), (req, res) => {
    const body = req.body || {};
    try { res.json({ ok: true, plan: cfc.renumber(typeof body.plan === 'string' ? JSON.parse(body.plan) : body.plan, body.mode === 'position' ? 'position' : 'dataflow') }); } catch (e) { res.json({ ok: false, error: e.message }); }
  });

  // Pruefen-Knopf im Editor: uebersetzt den Code und liefert Ein-/Ausgaenge
  RED.httpAdmin.post('/st-function/check', RED.auth.needsPermission('st-function.write'), (req, res) => {
    const body = req.body || {};
    try {
      const lib = libraryFor(body.library);
      const prog = compile(lib, body.code, 'check');
      const tn = (t) => (!t ? '?' : t.k === 'elem' ? t.n : t.k === 'string' ? 'STRING' : t.k === 'array' ? 'ARRAY OF ' + tn(t.elem) : t.name || t.k.toUpperCase());
      const fmt = (v) => ({ name: v.name, type: tn(v.type) + (isMsgStruct(v.type) || isMsgArray(v.type) ? ' (Nachricht)' : '') });
      res.json({ ok: true, inputs: prog.inputs.map(fmt), outputs: prog.outputs.map(fmt), library: lib.info ? { pous: lib.info.pous, ok: lib.info.pousOk } : null });
    } catch (e) {
      res.json({ ok: false, error: { message: e.message, line: e.line, col: e.col } });
    }
  });
  return StFunctionNode;
}

module.exports = function (RED) { RED.nodes.registerType('st-function', make(RED)); };
module.exports.make = make;
