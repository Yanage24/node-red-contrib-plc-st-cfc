'use strict';
// Erzeugt lib/docs/oscat-de.json und oscat-en.json aus der OSCAT-Dokumentation (EPL-2.0)
// Quellen: https://github.com/eclipse-oscat/oscat-basic-docs und oscat-building-docs
// Aufruf: node tools/build-oscat-docs.js <pfad zu oscat-basic-docs> <pfad zu oscat-building-docs>
const fs = require('fs');
const path = require('path');

const GROUP_DE = {
  'Data Types': 'Datentypen', Logic: 'Logik', String: 'Text', 'Time&Date': 'Zeit und Datum', 'List Processing': 'Listen',
  'Buffer Management': 'Puffer', Engineering: 'Technik', Mathematical: 'Mathematik', Other: 'Sonstiges', Others: 'Sonstige',
  sensor: 'Sensoren', 'signal generators': 'Signalgeneratoren', automation: 'Automation', 'signal processing': 'Signalverarbeitung',
  Control: 'Regelung', Conversion: 'Umrechnung', measurements: 'Messtechnik', generators: 'Generatoren',
  'FF pulse triggered': 'Flipflops pulsgesteuert', 'gate logic': 'Gatterlogik', 'FF edge triggered': 'Flipflops flankengesteuert',
  memory: 'Speicher', Vektormathematik: 'Vektoren', Geometry: 'Geometrie', 'Double Precision': 'Doppelte Genauigkeit',
  Complex: 'Komplexe Zahlen', functions: 'Funktionen', Array: 'Arrays',
  actuators: 'Aktoren', Jalousie: 'Jalousie', HLK: 'HLK', electrical: 'Elektro',
};
const SKIP_DIRS = new Set(['Introduction']);
const clean = (s) => s.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();

function parsePage(md) {
  const lines = md.split('\n');
  const res = { kind: '', pins: [], text: [] };
  const tm = md.match(/^##\s*Type\s+(.+)$/m);
  if (tm) res.kind = clean(tm[1]);
  let section = 'Input';
  for (const l of lines) {
    const m = /^\|(.*)\|(.*)\|\s*$/.exec(l);
    if (!m || /^\|\s*:?-+/.test(l) || /^\|\s*\|\s*\|\s*$/.test(l)) continue;
    const a = m[1].trim(), b = m[2].trim();
    const ca = clean(a), cb = clean(b);
    const a2 = a.replace(/\t/g, ' ').replace(/\s+/g, ' ').replace(/I\s*\/\s*O/, 'I/O');
    const pm = /^\*\*(?:(Input|Output|I\/O|Setup|Config)\s+)?([A-Za-z_][A-Za-z0-9_.]*)\*\*$/.exec(a2);
    const sec = /^\*\*(Input|Output|I\/O|Setup|Config)\*\*$/.exec(a.replace(/I\s*\/\s*O/, 'I/O'));
    if (sec && cb) { // Rueckgabewert einer Funktion: "**Output** | REAL (Beschreibung)"
      res.pins.push({ s: sec[1], n: 'OUT', t: cb.replace(/\s*\(.*$/, ''), d: (cb.match(/\((.*)\)\s*$/) || [])[1] || '' });
      continue;
    }
    if (pm && /^[A-Z][A-Za-z0-9_ ]*(\(|$|OF|\[)/.test(cb) && cb.length < 300) {
      if (pm[1]) section = pm[1];
      const tt = cb.match(/^([^(]+?)\s*(?:\((.*)\))?\s*$/);
      res.pins.push({ s: section, n: pm[2], t: tt ? tt[1].trim() : cb, d: tt && tt[2] ? tt[2].trim() : '' });
      continue;
    }
    const parts = [ca, cb].filter(Boolean).join(' ');
    if (parts) res.text.push(parts);
  }
  const imgs = [...md.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)].map((x) => x[1]).filter((x) => !/^https?:/.test(x));
  res.imgs = imgs;
  return res;
}

const IMG_DIR = path.join(__dirname, '..', 'lib', 'docs', 'img');
const GROUP_EN = { 'Data Types': 'Data types', Logic: 'Logic', String: 'String', 'Time&Date': 'Time and date', 'List Processing': 'List processing',
  'Buffer Management': 'Buffer management', Engineering: 'Engineering', Mathematical: 'Mathematics', Other: 'Other', Others: 'Others',
  sensor: 'Sensors', 'signal generators': 'Signal generators', automation: 'Automation', 'signal processing': 'Signal processing',
  Control: 'Control', Conversion: 'Conversion', measurements: 'Measurement', generators: 'Generators', 'FF pulse triggered': 'Flip-flops (pulse triggered)',
  'gate logic': 'Gate logic', 'FF edge triggered': 'Flip-flops (edge triggered)', memory: 'Memory', Vektormathematik: 'Vectors', Geometry: 'Geometry',
  'Double Precision': 'Double precision', Complex: 'Complex numbers', functions: 'Functions', Array: 'Arrays',
  actuators: 'Actuators', Jalousie: 'Blinds', HLK: 'HVAC', electrical: 'Electrical' };
let LANG = 'de';
function walkDocs(root, lib, base, out, key) {
  const de = path.join(root, 'docs', LANG);
  const GROUPS = LANG === 'de' ? GROUP_DE : GROUP_EN;
  const rec = (dir, rel) => {
    for (const f of fs.readdirSync(dir)) {
      const fp = path.join(dir, f);
      if (fs.statSync(fp).isDirectory()) { if (!SKIP_DIRS.has(f)) rec(fp, rel.concat(f)); continue; }
      if (!/\.md$/.test(f) || f === 'index.md' || !rel.length) continue;
      const name = f.replace(/\.md$/, '').toUpperCase();
      const page = parsePage(fs.readFileSync(fp, 'utf8'));
      if (!page.pins.length && !page.text.length) continue;
      const urlPath = rel.concat(f.replace(/\.md$/, '')).map(encodeURIComponent).join('/');
      out[name] = {
        g: [lib].concat(rel.map((r) => GROUPS[r] || r)),
        k: page.kind,
        p: page.pins,
        x: page.text.join('\n\n'),
        u: `${base}/${urlPath}/`,
        // Bilder lokal im Paket, damit sie auch ohne Internet erscheinen
        i: page.imgs.map((im) => {
          const src = path.join(dir, im);
          const relImg = [key].concat(rel, [path.basename(im)]).join('/').replace(/[^A-Za-z0-9_./&-]/g, '_');
          const dst = path.join(IMG_DIR, relImg);
          if (fs.existsSync(dst)) return relImg; // gleiche Bilder fuer beide Sprachen
          if (!fs.existsSync(src)) return null;
          fs.mkdirSync(path.dirname(dst), { recursive: true });
          fs.copyFileSync(src, dst);
          return relImg;
        }).filter(Boolean),
      };
    }
  };
  rec(de, []);
}

fs.rmSync(IMG_DIR, { recursive: true, force: true });
for (const lang of ['de', 'en']) {
  LANG = lang;
  const out = {};
  const ll = lang === 'de' ? 'de' : 'en';
  walkDocs(process.argv[2], 'OSCAT Basic', `https://oscat.readthedocs.io/projects/oscat-basic/${ll}/latest`, out, 'basic');
  walkDocs(process.argv[3], 'OSCAT Building', `https://oscat.readthedocs.io/projects/oscat-building/${ll}/latest`, out, 'building');
  const target = path.join(__dirname, '..', 'lib', 'docs', `oscat-${lang}.json`);
  fs.writeFileSync(target, JSON.stringify(out));
  console.log(lang, Object.keys(out).length, 'Seiten,', (fs.statSync(target).size / 1024).toFixed(0), 'KB');
}
