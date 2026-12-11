'use strict';
// Funktionstests der OSCAT-Bausteine im Node-RED-ST-Kern.
// Sollwerte stammen aus Physik/Normformeln oder unabhaengigen Rechnungen, nicht aus OSCAT selbst.
const { load, check, near, eq, results, D, DT, TOD } = require('./helpers');
const env = load();
const one = env.one;
const t0 = Date.now();

console.log('Bibliothek');
check('OSCAT BASIC 3.35 + BUILDING 1.00 uebersetzt', env.lib.errors.length === 0, `${env.lib.info.pousOk}/${env.lib.info.pous} Bausteine`);

console.log('Feuchte Luft und Wasser');
// Taupunkt nach Magnus (a=17.62, b=243.12)
const magnus = (rh, t) => { const g = Math.log(rh / 100) + 17.62 * t / (243.12 + t); return 243.12 * g / (17.62 - g); };
near('DEW_TEMP 50 % / 20 °C', one('REAL', 'DEW_TEMP(50.0, 20.0)'), magnus(50, 20), 0.1);
near('DEW_TEMP 80 % / 25 °C', one('REAL', 'DEW_TEMP(80.0, 25.0)'), magnus(80, 25), 0.1);
near('DEW_TEMP 100 % = Lufttemperatur', one('REAL', 'DEW_TEMP(100.0, 15.0)'), 15, 0.05);
near('SDD Saettigungsdampfdruck 20 °C (Pa)', one('REAL', 'SDD(20.0, FALSE)'), 2339, 5);
near('SDD 0 °C ueber Wasser (Pa)', one('REAL', 'SDD(0.0, FALSE)'), 611, 2);
near('DEW_CON Wasserdampfgehalt 50 % / 20 °C (g/m³)', one('REAL', 'DEW_CON(50.0, 20.0)'), 8.65, 0.1);
near('AIR_DENSITY 20 °C, 1013.25 hPa, trocken', one('REAL', 'AIR_DENSITY(20.0, 101325.0, 0.0)'), 1.204, 0.005);
// Bekannter Fehler im Original: OSCAT rechnet mit DEW_CON in g/m³ statt Wassergehalt in kg/kg.
// Der Port uebernimmt das Original unveraendert, deshalb wird hier die Originalformel geprueft.
{ const dc = one('REAL', 'DEW_CON(50.0, 20.0)');
  near('AIR_ENTHALPY wie Original (OSCAT-Fehler, siehe README)', one('REAL', 'AIR_ENTHALPY(20.0, 50.0)'), 1.00482 * 20 + (1.86 * 20 + 2500.78) * dc, 1); }
near('WATER_DENSITY 20 °C (kg/m³)', one('REAL', 'WATER_DENSITY(20.0, FALSE)'), 998.2, 0.5);
near('WATER_DENSITY 60 °C (kg/m³)', one('REAL', 'WATER_DENSITY(60.0, FALSE)'), 983.2, 0.5);
near('WATER_CP 20 °C (kJ/kgK)', one('REAL', 'WATER_CP(20.0)'), 4.182, 0.005);
near('WATER_ENTHALPY 60 °C (kJ/kg)', one('REAL', 'WATER_ENTHALPY(60.0)'), 251.1, 0.5);
near('HEAT_INDEX 32 °C / 70 % (NOAA ≈ 41 °C)', one('REAL', 'HEAT_INDEX(32.0, 70.0)'), 40.9, 1.0);

console.log('Fuehler');
near('RES_PT Pt100 bei 0 °C', one('REAL', 'RES_PT(0.0, 100.0)'), 100, 0.001);
near('RES_PT Pt100 bei 100 °C (EN 60751)', one('REAL', 'RES_PT(100.0, 100.0)'), 138.506, 0.01);
near('TEMP_PT Pt1000 1385.06 Ohm', one('REAL', 'TEMP_PT(1385.06, 1000.0)'), 100, 0.02);
near('TEMP_PT Pt100 119.40 Ohm', one('REAL', 'TEMP_PT(119.40, 100.0)'), 50, 0.02);
near('TEMP_NTC 10k B3950 bei Nennwiderstand', one('REAL', 'TEMP_NTC(10000.0, 10000.0, 3950.0)'), 25, 0.01);
{ const r = 10000 * Math.exp(3950 * (1 / 273.15 - 1 / 298.15));
  near('TEMP_NTC 10k B3950 bei 0 °C', one('REAL', `TEMP_NTC(${r.toFixed(2)}, 10000.0, 3950.0)`), 0, 0.02); }
near('AIN 12 Bit halbe Skala 0..10 V', one('REAL', 'AIN(2048, 12, 255, 0.0, 10.0)'), 10 * 2048 / 4095, 0.01);

console.log('Heizkurve und Anlagen');
{ const ref = (te) => { const tr = 20, tx = (tr - te) / 35; return Math.min(70, Math.max(25, tr + 5 * tx + (70 - 5 - tr) * Math.pow(tx, 1 / 1.33))); };
  const h = env.fb('HEAT_TEMP');
  h.set({ T_EXT: -15, T_INT: 20 }).run(); near('HEAT_TEMP bei Auslegung -15 °C', h.get('TY'), 70, 0.01);
  h.set({ T_EXT: 5 }).run(); near('HEAT_TEMP bei +5 °C (Formel DIN 4703)', h.get('TY'), ref(5), 0.05);
  h.set({ T_EXT: 10 }).run(); near('HEAT_TEMP bei +10 °C, untere Grenze', h.get('TY'), ref(10), 0.05);
  h.set({ T_EXT: 18 }).run(); eq('HEAT_TEMP bei 18 °C: keine Heizung (H = 3 K)', [h.get('TY'), h.get('HEAT')], [0, false]);
  h.set({ T_EXT: 18, T_REQ: 45 }).run(); eq('HEAT_TEMP Anforderung T_REQ hat Vorrang', [h.get('TY'), h.get('HEAT')], [45, true]); }
{ const b = env.fb('BOILER');
  b.set({ T_upper: 45, T_lower: 40 }).run(); eq('BOILER unter t_upper_min: heizen', b.get('Heat'), true);
  b.set({ T_upper: 55 }).run(); eq('BOILER zwischen min und max: weiter heizen', b.get('Heat'), true);
  b.set({ T_upper: 61 }).run(); eq('BOILER ueber t_upper_max: aus', b.get('Heat'), false);
  b.set({ T_upper: 55 }).run(); eq('BOILER Hysterese: bleibt aus', b.get('Heat'), false);
  b.set({ Pressure: false }).run(); eq('BOILER ohne Druck: Fehler', b.get('error'), true); }
{ const m = env.fb('HEAT_METER');
  m.set({ TF: 60, TR: 40, LPH: 1000, E: true }).run(101, 100);  // 10 s
  const p = 1000 / 3600 * 0.9925 * (251.1e3 - 167.5e3);         // W, Dichte bei 40 °C in kg/l
  near('HEAT_METER 60/40 °C, 1000 l/h, 10 s (J)', m.get('Y'), p * 10, p * 10 * 0.02); }
{ const p = env.fb('ACTUATOR_PUMP');
  p.set({ IN: true }).run(50); eq('ACTUATOR_PUMP Mindeststillstand nach Start: noch aus', p.get('PUMP'), false);
  p.run(52); eq('ACTUATOR_PUMP nach 10 s ein', p.get('PUMP'), true);
  p.set({ IN: false }).run(50); eq('ACTUATOR_PUMP Mindestlaufzeit: bleibt ein', p.get('PUMP'), true);
  p.run(52); eq('ACTUATOR_PUMP nach Mindestlaufzeit aus', p.get('PUMP'), false);
  check('ACTUATOR_PUMP zaehlt Laufzeit und Starts', p.get('RUNTIME') === 10 && p.get('CYCLES') === 1, `${p.get('RUNTIME')} s, ${p.get('CYCLES')} Start`); }

console.log('Regler und Filter');
{ const f = env.fb('FT_PT1');
  f.set({ in: 0, T: 10000 }).run(1); f.set({ in: 1 }).run(100, 100);
  near('FT_PT1 nach einer Zeitkonstante 63 %', f.get('out'), 1 - Math.exp(-1), 0.01); }
{ // PI-Regler gegen Strecke PT1 (T = 20 s, K = 2)
  const c = env.fb('CTRL_PI'), s = env.fb('FT_PT1');
  let x = 0; s.set({ in: 0, T: 20000, K: 2 }).run(1, 0);
  for (let i = 0; i < 3000; i++) { c.set({ ACT: x, SET: 21, KP: 2, KI: 0.2, LL: 0, LH: 100 }).run(1, 0); s.set({ in: c.get('Y') }).run(1, 100); x = s.get('out'); }
  near('CTRL_PI regelt PT1-Strecke auf 21', x, 21, 0.05); eq('CTRL_PI nicht in Begrenzung', c.get('LIM'), false); }
{ const c = env.fb('CTRL_PI');
  for (let i = 0; i < 200; i++) c.set({ ACT: 0, SET: 50, KP: 1, KI: 1, LL: 0, LH: 100 }).run(1, 100);
  eq('CTRL_PI Begrenzung oben und LIM', [c.get('Y'), c.get('LIM')], [100, true]); }
{ const c = env.fb('CTRL_PID'), s = env.fb('FT_PT1');
  let x = 0; s.set({ in: 0, T: 30000 }).run(1, 0);
  for (let i = 0; i < 4000; i++) { c.set({ ACT: x, SET: 40, KP: 3, TN: 30, TV: 2, LL: 0, LH: 100 }).run(1, 0); s.set({ in: c.get('Y') }).run(1, 100); x = s.get('out'); }
  near('CTRL_PID regelt PT1-Strecke auf 40', x, 40, 0.1); }
{ const h = env.fb('HYST');
  const seq = [[10, false], [21, true], [17, true], [14, false], [17, false]].map(([v]) => { h.set({ In: v, ON: 20, OFF: 15 }).run(); return h.get('Q'); });
  eq('HYST ein > 20, aus < 15', seq, [false, true, true, false, false]); }
{ const h = env.fb('HYST_2');
  const seq = [20, 20.6, 20.2, 19.4].map((v) => { h.set({ IN: v, VAL: 20, HYS: 1 }).run(); return h.get('Q'); });
  eq('HYST_2 um 20 ±0.5', seq, [false, true, true, false]); }
{ const a = env.fb('FT_AVG');
  for (let i = 1; i <= 4; i++) a.set({ IN: i * 10, N: 4 }).run();
  near('FT_AVG gleitender Mittelwert ueber 4', a.get('AVG'), 25, 0.001); }
near('SCALE_R 5 von 0..10 auf 0..100', one('REAL', 'SCALE_R(5.0, 0.0, 10.0, 0.0, 100.0)'), 50, 1e-4);
near('DEAD_BAND innerhalb', one('REAL', 'DEAD_BAND(0.5, 1.0)'), 0, 1e-6);
near('DEAD_BAND ausserhalb', one('REAL', 'DEAD_BAND(3.0, 1.0)'), 2, 1e-6);
near('MIX 30 %', one('REAL', 'MIX(0.0, 10.0, 0.3)'), 3, 1e-5);
near('F_LIN 3x + 1', one('REAL', 'F_LIN(2.0, 3.0, 1.0)'), 7, 1e-6);
near('ROUND 3.14159 auf 2 Stellen', one('REAL', 'ROUND(3.14159, 2)'), 3.14, 1e-5);
{ const s = env.fb('SEL2_OF_3'); s.set({ IN1: 10, IN2: 10.5, IN3: 30, D: 1 }).run();
  near('SEL2_OF_3 Ausreisser verworfen', s.get('Y'), 10.25, 1e-4); }

console.log('Zeitglieder');
{ const t = env.fb('TONOF');
  const r = []; t.set({ IN: true, T_ON: 1000, T_OFF: 2000 });
  t.run(5); r.push(t.get('Q')); t.run(7); r.push(t.get('Q')); t.set({ IN: false }).run(10); r.push(t.get('Q')); t.run(12); r.push(t.get('Q'));
  eq('TONOF 1 s Ein-, 2 s Ausschaltverzoegerung', r, [false, true, true, false]); }
{ const d = env.fb('DEBOUNCE');
  const r = []; d.set({ IN: true, TD: 500 }).run(1); r.push(d.get('Q'));
  d.set({ IN: false }).run(2); r.push(d.get('Q')); d.set({ IN: true }).run(1); d.set({ IN: false }).run(7); r.push(d.get('Q'));
  eq('DEBOUNCE sofort ein, Prellen < 500 ms ignoriert, dann aus', r, [true, true, false]); }
{ const t = env.fb('TP_X'); t.set({ IN: true, PT: 1000 }).run(1); const a = t.get('Q'); t.set({ IN: false }).run(5); const b = t.get('Q'); t.run(6);
  eq('TP_X Impuls 1 s', [a, b, t.get('Q')], [true, true, false]); }
{ const o = env.fb('ONTIME'); o.set({ IN: true }).run(101, 100); check('ONTIME zaehlt Sekunden', o.get('SECONDS') === 10, o.get('SECONDS')); }
{ const m = env.fb('METER'); m.set({ M1: 3600, I1: true, D: 3600 }).run(101, 100);
  near('METER 3600 W ueber 10 s = 10 Wh', m.get('MX'), 10, 0.05); }
{ const t = env.fb('TIMER_1');
  const at = (h, m) => { t.set({ DTI: DT(2026, 11, 30, h, m), START: TOD(6), DURATION: 3600000, DAY: 127 }).run(); return t.get('Q'); };
  eq('TIMER_1 06:00 bis 07:00', [at(5, 59), at(6, 30), at(7, 1)], [false, true, false]); }

console.log('Kalender und Sonne');
eq('EASTER 2026 (5. April)', one('DATE', 'EASTER(2026)'), D(2026, 4, 5));
eq('EASTER 2027 (28. Maerz)', one('DATE', 'EASTER(2027)'), D(2027, 3, 28));
eq('DAY_OF_WEEK 29.11.2026 = Sonntag', one('INT', 'DAY_OF_WEEK(D#2026-11-29)'), 7);
eq('DAY_OF_YEAR 31.12.2024 (Schaltjahr)', one('INT', 'DAY_OF_YEAR(D#2024-12-31)'), 366);
// OSCAT LEAP_YEAR gilt laut Doku fuer 1970..2099 (nur MOD 4)
eq('LEAP_YEAR 2024 / 2026 / 2000', [one('BOOL', 'LEAP_YEAR(2024)'), one('BOOL', 'LEAP_YEAR(2026)'), one('BOOL', 'LEAP_YEAR(2000)')], [true, false, true]);
eq('DAYS_IN_MONTH Februar 2024', one('INT', 'DAYS_IN_MONTH(D#2024-02-10)'), 29);
eq('DST Sommerzeit Juli', one('BOOL', 'DST(DT#2026-07-01-12:00:00)'), true);
eq('DST Winterzeit Januar', one('BOOL', 'DST(DT#2026-01-15-12:00:00)'), false);
eq('DST Beginn 29.3.2026 01:00 UTC', [one('BOOL', 'DST(DT#2026-03-29-00:59:00)'), one('BOOL', 'DST(DT#2026-03-29-01:01:00)')], [false, true]);
eq('DST Ende 25.10.2026 01:00 UTC', [one('BOOL', 'DST(DT#2026-10-25-00:59:00)'), one('BOOL', 'DST(DT#2026-10-25-01:01:00)')], [true, false]);
eq('UTC_TO_LTIME Zuerich Sommer', one('DT', 'UTC_TO_LTIME(DT#2026-07-01-12:00:00, TRUE, 60)'), DT(2026, 7, 1, 14));
eq('UTC_TO_LTIME Zuerich Winter', one('DT', 'UTC_TO_LTIME(DT#2026-01-15-12:00:00, TRUE, 60)'), DT(2026, 1, 15, 13));
{ const s = env.fb('SUN_TIME'); s.set({ LATITUDE: 47.37, LONGITUDE: 8.54, UTC: D(2026, 6, 21) }).run();
  // Referenz (NOAA): Sonnenaufgang 03:28 UTC, Untergang 19:26 UTC in Zuerich am 21.6.
  near('SUN_TIME Zuerich 21.6. Aufgang (min UTC)', s.get('SUN_RISE') / 60000, 3 * 60 + 28, 4);
  near('SUN_TIME Zuerich 21.6. Untergang (min UTC)', s.get('SUN_SET') / 60000, 19 * 60 + 26, 4);
  near('SUN_TIME Sonnenhoehe Mittag 21.6. (Ausgang SUN_DECLINATION)', s.get('SUN_DECLINATION'), 90 - 47.37 + 23.44, 0.2); }
{ const s = env.fb('SUN_POS'); s.set({ latitude: 47.37, longitude: 8.54, utc: DT(2026, 6, 21, 11, 27) }).run();
  near('SUN_POS Zuerich Mittag 21.6. Azimut Sued', s.get('B'), 180, 1.5);
  near('SUN_POS Zuerich Mittag 21.6. Hoehe', s.get('H'), 90 - 47.37 + 23.44, 0.5); }

console.log('Texte und Zeiger');
eq('DWORD_TO_STRH', one('STRING', 'DWORD_TO_STRH(16#BEEF)'), '0000BEEF');
eq('BYTE_TO_STRB', one('STRING', 'BYTE_TO_STRB(5)'), '00000101');
eq('HEX_TO_DWORD', one('DWORD', "HEX_TO_DWORD('BEEF')"), 0xBEEF);
eq('DEC_TO_INT', one('INT', "DEC_TO_INT('-123')"), -123);
eq('UPPERCASE mit Umlauten', one('STRING', "UPPERCASE('abc äöü')"), 'ABC ÄÖÜ');
eq('CAPITALIZE', one('STRING', "CAPITALIZE('hallo welt')"), 'Hallo Welt');
eq('MIRROR', one('STRING', "MIRROR('abc')"), 'cba');
eq('TRIM entfernt alle Leerzeichen', one('STRING', "TRIM('  x y  ')"), 'xy');
eq('TRIM1 entfernt aussen und doppelte', one('STRING', "TRIM1('  x  y  ')"), 'x y');
eq('DT_TO_STRF', one('STRING', "DT_TO_STRF(DT#2026-11-29-13:45:07, 0, '#H.#D.#A #N:#R:#T', 2)"), '29.11.2026 13:45:07');
eq('REAL_TO_STRF', one('STRING', "REAL_TO_STRF(3.14159, 2, ',')"), '3,14');
eq('LIST_LEN / LIST_GET', env.eval({ n: ['INT', 'LIST_LEN(44, l)'], g: ['STRING', 'LIST_GET(44, 2, l)'] }, "l : STRING(250) := ',a,bb,ccc';"), { n: 3, g: 'bb' });
eq('REAL_TO_DW', one('DWORD', 'REAL_TO_DW(1.0)'), 0x3F800000);
near('DW_TO_REAL', one('REAL', 'DW_TO_REAL(16#40490FDB)'), Math.PI, 1e-6);
{ const r = env.eval({ ok: ['BOOL', '_ARRAY_SORT(ADR(ar), SIZEOF(ar))'], a0: ['REAL', 'ar[0]'], a4: ['REAL', 'ar[4]'], sum: ['REAL', 'ARRAY_SUM(ADR(ar), SIZEOF(ar))'] }, 'ar : ARRAY[0..4] OF REAL := 5.0, 1.0, 4.0, 2.0, 3.0;');
  eq('_ARRAY_SORT und ARRAY_SUM ueber Zeiger', r, { ok: true, a0: 1, a4: 5, sum: 15 }); }
{ const r = env.eval({ ok: ['BOOL', '_BUFFER_CLEAR(ADR(b), SIZEOF(b))'], s: ['INT', 'b[0] + b[5] + b[9]'] }, 'b : ARRAY[0..9] OF BYTE := 1,2,3,4,5,6,7,8,9,10;');
  eq('_BUFFER_CLEAR mit 32-Bit-Zugriff', r, { ok: true, s: 0 }); }
{ // CRC-16/CCITT-FALSE von '123456789' = 16#29B1
  const r = env.one('DWORD', 'CRC_GEN(ADR(b), 9, 16, 16#1021, 16#FFFF, FALSE, FALSE, 0)', "b : ARRAY[0..8] OF BYTE := 49,50,51,52,53,54,55,56,57;");
  eq('CRC_GEN CRC-16/CCITT-FALSE', r, 0x29B1); }

console.log(`\nErgebnis: ${results.pass} bestanden, ${results.fail} fehlgeschlagen (${Date.now() - t0} ms)`);
process.exit(results.fail ? 1 : 0);
