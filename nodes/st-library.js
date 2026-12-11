'use strict';
const { transfer } = require('../lib/online-change');
// Online Change der GVLs: Werte beim Deploy der Bibliothek uebernehmen
const libHandover = new Map();
const i18n = require('../lib/i18n');
const { createLibrary, fromJson, toJsonT } = require('../lib');
const EventEmitter = require('events');

// Quellen aus dem Paket node-red-contrib-plc-st-cfc-oscat suchen (neben diesem Paket oder im Node-RED-Benutzerordner).
// Der fruehere, nie veroeffentlichte Name node-red-contrib-oscat wird weiter erkannt.
const OSCAT_PKGS = ['node-red-contrib-plc-st-cfc-oscat', 'node-red-contrib-oscat'];
function oscatSources(node) {
  const tries = [__dirname, process.cwd()];
  try { const ud = node._RED && node._RED.settings && node._RED.settings.userDir; if (ud) tries.push(ud); } catch (e) { /* egal */ }
  for (const pkg of OSCAT_PKGS) {
    for (const base of tries) {
      try { return require(require.resolve(pkg, { paths: [base] })).sources; } catch (e) { /* weiter */ }
    }
  }
  throw new Error('OSCAT ist aktiviert, aber das Paket node-red-contrib-plc-st-cfc-oscat ist nicht installiert (npm install node-red-contrib-plc-st-cfc-oscat)');
}

module.exports = function (RED) {
  function StLibraryNode(config) {
    RED.nodes.createNode(this, config);
    i18n.wrapNode(this, RED);
    const node = this;
    node._RED = RED;
    node.name = config.name;
    node.path = config.path;
    node.defines = config.defines || '';
    node.supplement = config.supplement || '';
    node.store = (config.store || '').trim() || undefined;
    node.expose = config.expose !== false;
    node.oscat = config.oscat === true;
    node._lib = null;
    node._error = null;
    node._saveTimer = null;
    node._lastRetain = null;
    // Gemeinsamer Zustand aller ST-Nodes dieser Bibliothek: Forcen der GVL und Simulation
    node.stState = new EventEmitter();
    node.stState.setMaxListeners(200);
    node.stState.forces = new Map();
    node.stState.sim = { on: false, factor: 1 };
    node.on('close', (removed, done) => {
      if (node._saveTimer) clearInterval(node._saveTimer);
      node.saveRetain(true);
      if (!removed && node._lib) {
        const gvls = new Map();
        for (const [up, g] of node._lib.gvls) if (!g.ast.system && g.vars) gvls.set(up, { vars: g.vars, obj: node._lib.L.G[up] });
        libHandover.set(node.id, { t: Date.now(), gvls, clockOffset: node._clockOffset || 0 });
        setTimeout(() => { const h = libHandover.get(node.id); if (h && Date.now() - h.t >= 60000) libHandover.delete(node.id); }, 61000).unref();
      } else libHandover.delete(node.id);
      if (node.expose && node._lib) { try { node.context().global.set('st', undefined); } catch (e) { /* ignorieren */ } }
      done();
    });
  }

  // RETAIN-Variablen aller GVLs
  StLibraryNode.prototype.retainVars = function () {
    const out = [];
    const lib = this._lib;
    if (!lib) return out;
    for (const [up, g] of lib.gvls) {
      if (g.ast.system || !g.vars) continue;
      for (const v of g.vars) if (v.retain && !v.constant) out.push({ gvl: up, gname: g.name, v });
    }
    return out;
  };

  StLibraryNode.prototype.restoreRetain = function () {
    const vars = this.retainVars();
    if (!vars.length) return;
    try {
      const saved = this.context().get('st_gvl_retain', this.store);
      if (!saved) return;
      const G = this._lib.L.G;
      for (const { gvl, gname, v } of vars) {
        const sv = saved[gname] && saved[gname][v.name];
        if (sv === undefined) continue;
        const cur = G[gvl][v.name];
        if (cur !== null && typeof cur === 'object') fromJson(v.type, sv, cur); else G[gvl][v.name] = fromJson(v.type, sv);
      }
      this._lastRetain = JSON.stringify(saved);
      this.log(`RETAIN-Werte der GVL geladen (${vars.length} Variablen)`);
    } catch (e) { this.warn(`RETAIN-Werte der GVL konnten nicht geladen werden: ${e.message}`); }
  };

  StLibraryNode.prototype.saveRetain = function (force) {
    const vars = this.retainVars();
    if (!vars.length) return;
    const G = this._lib.L.G;
    const vals = {};
    for (const { gvl, gname, v } of vars) { vals[gname] = vals[gname] || {}; vals[gname][v.name] = toJsonT(v.type, G[gvl][v.name]); }
    const s = JSON.stringify(vals);
    if (!force && s === this._lastRetain) return;
    this._lastRetain = s;
    try { this.context().set('st_gvl_retain', vals, this.store); } catch (e) { this.warn(`RETAIN-Werte der GVL konnten nicht gespeichert werden: ${e.message}`); }
  };

  // Uhr der Bibliothek: im Zeitraffer schneller; die SPS-Zeit (ms) laeuft danach ohne Ruecksprung weiter,
  // die Systemzeit (NOW) springt nach der Simulation auf die echte Zeit zurueck.
  StLibraryNode.prototype.installClock = function () {
    const rt = this._lib.rt;
    const realClock = rt.clock, realWall = rt.wallclock;
    const st = this.stState;
    let base = { real: Date.now(), clock: realClock(), wall: realWall() };
    let offset = this._clockOffset || 0;
    rt.clock = () => (st.sim.on ? base.clock + (Date.now() - base.real) * st.sim.factor : realClock() + offset);
    rt.wallclock = () => (st.sim.on ? Math.floor(base.wall + (Date.now() - base.real) * st.sim.factor / 1000) : realWall());
    this.setSim = (on, factor) => {
      const nowClock = rt.clock(), nowWall = rt.wallclock();
      factor = Math.max(1, Math.min(3600, Number(factor) || 1));
      if (on) { base = { real: Date.now(), clock: nowClock, wall: nowWall }; }
      else { offset = nowClock - realClock(); this._clockOffset = offset; }
      st.sim = { on: !!on, factor: on ? factor : 1 };
      this.log(on ? `Simulation ein, Zeitraffer x${factor}` : 'Simulation aus');
      st.emit('sim', st.sim);
    };
  };

  // Bibliothek erst bei Bedarf laden und dann fuer alle ST-Nodes teilen
  StLibraryNode.prototype.getLibrary = function () {
    if (this._lib || this._error) return this._lib;
    try {
      let paths = String(this.path || '').split(/[;\n]/).map((s) => s.trim()).filter(Boolean);
      // OSCAT zuerst laden, damit eigene Bausteine mit gleichem Namen Vorrang haben
      if (this.oscat) paths = oscatSources(this).concat(paths);
      this._lib = createLibrary({ source: paths, definesText: this.defines, supplement: this.supplement });
      const i = this._lib.info;
      this.log(`ST-Bibliothek geladen: ${i.pousOk}/${i.pous} Bausteine uebersetzt, ${i.skipped.length} Objekte uebersprungen`);
      for (const e of this._lib.errors) {
        const t = `${e.unit}${e.element ? ' (CFC-Element ' + e.element + (e.pin ? ', Pin ' + e.pin : '') + ')' : e.line ? ' Zeile ' + e.line : ''}: ${e.message}`;
        // Fehler in einer eigenen GVL: Variablen sind bekannt, aber leer -> deutlich melden
        if (this._lib.report && this._lib.report.gvls && this._lib.report.gvls[e.unit] && !this._lib.report.gvls[e.unit].ok) this.error(`GVL nicht initialisiert, alle Variablen dieser GVL fehlen zur Laufzeit. ${t}`);
        else this.warn(t);
      }
      for (const w of this._lib.warnings) this.log(`Hinweis ${w.unit}${w.element ? ' (CFC-Element ' + w.element + ')' : ''}: ${w.message}`);
      const ho = libHandover.get(this.id);
      libHandover.delete(this.id);
      if (ho && Date.now() - ho.t < 60000) this._clockOffset = ho.clockOffset;
      this.installClock();
      this.restoreRetain();
      if (ho && Date.now() - ho.t < 60000) {
        let copied = 0;
        for (const [up, g] of this._lib.gvls) {
          const old = ho.gvls.get(up);
          if (!old || g.ast.system || !g.vars || !this._lib.L.G[up]) continue;
          try { copied += transfer(old.vars, old.obj, g.vars, this._lib.L.G[up]).copied; } catch (e) { this.warn(`Online Change der GVL ${g.name} nicht möglich: ${e.message}`); }
        }
        if (copied) this.log(`Online Change: ${copied} GVL-Werte übernommen`);
      }
      if (this.retainVars().length) this._saveTimer = setInterval(() => this.saveRetain(false), 30000);
      // GVL fuer Function-Nodes und Dashboard sichtbar machen: global.get("st")
      if (this.expose) this.context().global.set('st', this._lib.globals());
    } catch (e) {
      this._error = e;
      this.error(`ST-Bibliothek konnte nicht geladen werden: ${e.message}`);
    }
    return this._lib;
  };

  RED.nodes.registerType('st-library', StLibraryNode);

  // Simulation zur Laufzeit ein- und ausschalten (nicht gespeichert, nach Deploy wieder aus)
  RED.httpAdmin.get('/st-library/:id/sim', RED.auth.needsPermission('st-library.read'), (req, res) => {
    const n = RED.nodes.getNode(req.params.id);
    if (!n || !n.stState) { res.json({ ok: false, error: 'Bibliothek ist nicht deployt' }); return; }
    res.json({ ok: true, sim: n.stState.sim, forces: n.stState.forces.size });
  });
  RED.httpAdmin.post('/st-library/:id/sim', RED.auth.needsPermission('st-library.write'), (req, res) => {
    const n = RED.nodes.getNode(req.params.id);
    if (!n || !n.stState) { res.json({ ok: false, error: 'Bibliothek ist nicht deployt' }); return; }
    if (!n.getLibrary() || !n.setSim) { res.json({ ok: false, error: 'Bibliothek konnte nicht geladen werden' }); return; }
    const b = req.body || {};
    n.setSim(b.on === true || b.on === 'true', b.factor);
    res.json({ ok: true, sim: n.stState.sim });
  });
};
