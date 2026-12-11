# node-red-contrib-plc-st-cfc-oscat

**OSCAT BASIC 3.35 und OSCAT BUILDING 1.00 für [node-red-contrib-plc-st-cfc](https://www.npmjs.com/package/node-red-contrib-plc-st-cfc)**, damit sich die OSCAT-Bausteine in Structured-Text- und CFC-Nodes in Node-RED verwenden lassen.

🇬🇧 [English version](README.md)

Die Bibliotheken stammen von **OSCAT, Open Source Community for Automation Technology: [www.oscat.de](https://www.oscat.de)**.
Die Quelltexte liegen unverändert im Ordner `oscat/`, so wie sie im offiziellen Archiv von OSCAT veröffentlicht sind ([github.com/eclipse-oscat/oscat-libs-archive](https://github.com/eclipse-oscat/oscat-libs-archive)).
Dieses Paket ist kostenlos. Es gelten die Lizenzbedingungen von OSCAT, siehe `LICENSE-OSCAT-BASIC.md` und `LICENSE-OSCAT-BUILDING.md`.

Dies ist ein unabhängiges Community-Paket. Es steht in keiner Verbindung zum OSCAT-Projekt oder zur Eclipse Foundation und wird von ihnen nicht unterstützt.

## Installation

In Node-RED: Menü > Palette verwalten > Installieren, nach `plc-st-cfc-oscat` suchen. Oder im Node-RED-Benutzerordner (meist `~/.node-red`):

```
npm install node-red-contrib-plc-st-cfc-oscat
```

Node-RED neu starten. In der **ST-Bibliothek** den Haken **OSCAT BASIC und BUILDING einbinden** setzen. Danach können alle ST- und CFC-Nodes mit dieser Bibliothek die OSCAT-Bausteine verwenden, im CFC-Editor mit Beschreibung und Pin-Hilfe:

```
VAR kurve : HEAT_TEMP; glaetten : FT_PT1; END_VAR
glaetten(in := T_Aussen, T := T#30M);
kurve(T_EXT := glaetten.out, T_INT := 21.0, TY_MAX := 55.0, TY_CONFIG := 55.0, T_EXT_CONFIG := -12.0, C := 1.3);
Vorlauf := kurve.TY;
```

Ein fertiges Beispiel liegt in `examples/OSCAT-Heizkurve.json`.

## Stand

| | Bausteine | übersetzt |
|---|---|---|
| OSCAT BASIC 3.35 | 545 (+ 14 Datentypen) | alle |
| OSCAT BUILDING 1.00 | 57 | alle |

Das sind alle Funktionen und Funktionsbausteine beider Bibliotheken, auch die Zeiger-Bausteine (Puffer, Listen, Arrays, Textfunktionen).
Die Systemzeit der SPS (`T_PLC_MS`, `T_PLC_US`) kommt von der Uhr von Node-RED.

`npm test` prüft 92 Fälle. Die Sollwerte kommen aus Normen und unabhängigen Rechnungen, nicht aus OSCAT selbst:
feuchte Luft und Wasser (Taupunkt nach Magnus, Sättigungsdampfdruck, Dichte, Enthalpie), Fühler (Pt100/Pt1000 nach EN 60751, NTC), Heizkurve nach DIN 4703, Boiler, Wärmezähler, Pumpe mit Mindestlauf- und Stillstandszeit, PI- und PID-Regler im geschlossenen Regelkreis, Filter, Hysterese, Zeitglieder, Schaltuhr, Ostern, Sommerzeit EU, Sonnenauf- und Untergang Zürich (NOAA), Sonnenstand, Textfunktionen, Zeiger, CRC-16.

## Hinweise zum Original

Der Port übernimmt OSCAT unverändert, inklusive Eigenheiten des Originals:

- `AIR_ENTHALPY` rechnet mit `DEW_CON` in g/m³ statt mit dem Wassergehalt in kg/kg. Der Feuchteanteil ist deshalb etwa um den Faktor 1000 zu gross. Für die Enthalpie besser selbst rechnen: `h = 1.006 * T + x * (2501 + 1.86 * T)` mit x in kg/kg.
- `LEAP_YEAR` gilt laut OSCAT nur für 1970 bis 2099 (1900 gilt als Schaltjahr).
- `SUN_TIME.SUN_DECLINATION` liefert die Sonnenhöhe am Mittag, nicht die Deklination.
- Positionelle Parameter folgen wie in Codesys der Deklarationsreihenfolge. Bei `LIST_GET(SEP, POS, LIST)` steht die Liste deshalb am Schluss. Benannte Parameter sind sicherer.

## Nicht enthalten

**OSCAT NETWORK** braucht TCP/UDP-Verbindungen der SPS und ist nicht portiert. Für diese Aufgaben gibt es in Node-RED eigene Nodes (HTTP, MQTT, Modbus, E-Mail).

## Haftung

Wie bei OSCAT selbst: keine Gewähr. Vor dem Einsatz in einer Anlage die verwendeten Bausteine mit eigenen Tests prüfen. Node-RED ist nicht echtzeitfähig und nicht für Sicherheitsfunktionen gedacht.

CODESYS® ist eine eingetragene Marke der CODESYS Group. Alle anderen Namen gehören ihren jeweiligen Inhabern.
