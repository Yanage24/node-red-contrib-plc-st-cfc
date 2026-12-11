# node-red-contrib-plc-st-cfc

**SPS-Programmierung in Node-RED:** Structured Text nach IEC 61131-3 im Codesys-Dialekt ausführen, Bausteine als CFC-Plan zeichnen wie in Codesys und bestehende Codesys- und OSCAT-Bausteine wiederverwenden.

🇬🇧 [English version](README.md)

Der Editor folgt der Sprache des Node-RED-Editors (Deutsch oder Englisch). Log-Meldungen folgen der Sprache der Node-RED-Laufzeit; mit `ST_LANG=de` bzw. `ST_LANG=en` lässt sie sich fest einstellen.

![CFC-Editor online](https://raw.githubusercontent.com/Yanage24/node-red-contrib-plc-st-cfc/main/docs/images/cfc-online.png)

## Funktionen

- **ST-Node:** Funktionsbaustein in Structured Text mit Deklarationsfeld und Codefeld wie in Codesys. Läuft bei jeder Nachricht oder zyklisch wie eine SPS-Task.
- **CFC-Node:** grafischer CFC-Editor (eigene SVG-Zeichnung) mit festen Abarbeitungsnummern, EN/ENO, Verbindungsmarken, Rückkopplungen, Rückgängig, Kopieren/Einfügen und Vollbild.
- **Online Change:** Ein Deploy behält die Werte und laufenden Timer der Bausteine, wie eine Online-Änderung in Codesys.
- **Online-Modus** in ST und CFC: Live-Werte im Code und auf den Linien, Variablen schreiben und forcen, Simulation mit Zeitraffer bis x3600.
- **Bibliotheken:** Codesys-Exporte (`.export`, V2.3 `.EXP`), PLCopen XML (ST- und CFC-Bausteine), `.st`-Dateien und CFC-Pläne (`.cfc.json`). CFC-Pläne und ST-Bausteine rufen sich gegenseitig auf.
- **OSCAT BASIC und BUILDING** (rund 600 Bausteine) mit gegliederter Bausteinliste, Beschreibungen, Pin-Hilfe beim Darüberfahren und der Originaldokumentation offline (EPL-2.0).
- **Import von CFC aus Codesys** über PLCopen XML.
- **Doppelklick** auf eine Box zeigt Beschreibung, Quelltext und die Online-Werte der Instanz. Bei CFC-Bausteinen öffnet er den Plan darunter, Ebene um Ebene, wie das Öffnen von Instanzen in Codesys.

### Screenshots

| Verschachtelter CFC-Baustein, Online-Werte der Instanz | OSCAT-Dokumentation per Doppelklick |
|---|---|
| ![Verschachtelter CFC](https://raw.githubusercontent.com/Yanage24/node-red-contrib-plc-st-cfc/main/docs/images/cfc-nested.png) | ![OSCAT-Doku](https://raw.githubusercontent.com/Yanage24/node-red-contrib-plc-st-cfc/main/docs/images/cfc-docs.png) |

| ST-Node online |
|---|
| <img src="https://raw.githubusercontent.com/Yanage24/node-red-contrib-plc-st-cfc/main/docs/images/st-online.png" width="420" alt="ST-Node online"> |

(Screenshots mit englischer Oberfläche.)

## Installation

In Node-RED: Menü > Palette verwalten > Installieren, nach `node-red-contrib-plc-st-cfc` suchen.

Oder im Node-RED-Benutzerverzeichnis (meist `~/.node-red`):

```
npm install node-red-contrib-plc-st-cfc
```

Danach Node-RED neu starten. In der Palette erscheinen unter „Funktion“ die Nodes **ST**, **CFC** und **ST-Eingang**.

Für OSCAT zusätzlich das Begleitpaket (OSCAT BASIC 3.35 und BUILDING 1.00, von [www.oscat.de](https://www.oscat.de)):

```
npm install node-red-contrib-plc-st-cfc-oscat
```

Bisheriger Paketname: `node-red-contrib-structured-text`. Vorher deinstallieren, sonst sind die Node-Typen doppelt registriert.

## Die Nodes

### ST (`st-function`)

Der Code entspricht dem Inhalt eines Funktionsbausteins mit `VAR_INPUT`, `VAR_OUTPUT` und `VAR`.

- Das Deklarationsfeld lässt sich am Griff darunter grösser oder kleiner ziehen (Doppelklick passt es an den Inhalt an). *Vollbild* zeigt Deklaration und Code über den ganzen Bildschirm.
- Eingänge kommen aus `msg.payload` als Objekt, z. B. `{"Freigabe": true, "Temp_Aussen": 2.5}`, oder einzeln über `msg.topic` = Name des Eingangs.
- Ausgänge gehen als Objekt in `msg.payload` raus oder über einen Port pro `VAR_OUTPUT` (`msg.topic` = Name).
- Ausführung **bei jeder Nachricht** oder **zyklisch** mit einstellbarer Zykluszeit. Im zyklischen Modus setzen Nachrichten nur die Eingänge.
- Ausgabe nach jedem Durchlauf oder **nur bei Änderung**.
- Der zyklische Modus läuft nach festem Zeitraster. Im Online-Modus stehen Zykluszeit (aktuell, Mittel, Max), Jitter und Überläufe. Ein optionaler **Watchdog** hält den Baustein an, wenn ein Zyklus zu lange dauert, wie bei einer Codesys-Task.
- `msg.reset = true` ist ein Warmstart (RETAIN bleibt), `msg.reset = "kalt"` setzt alles zurück.
- **Prüfen** übersetzt den Code und zeigt Fehler mit Zeilennummer.
- Ein `STRING`-Ausgang `Zustand` erscheint unter dem Node, gefärbt nach dem ersten Wort (FEHLER/ALARM rot, WARNUNG/BEOBACHTUNG gelb).

### CFC (`st-cfc`)

Läuft wie der ST-Node, das Programm wird aber als CFC-Plan gezeichnet.

- *Vollbild* zeigt Deklaration und Grafik, der Erweitern-Knopf in der Ecke der Grafik vergrössert nur die Grafik.
- Aufbau wie in Codesys: Deklaration oben, Zeichenfläche, Bausteinliste rechts, Eigenschaften der ausgewählten Box unten.
- Bausteine per Ziehen oder Klick einfügen, Pins durch Ziehen verbinden, Rechtsklick auf einen Eingang negiert.
- Abarbeitungsnummern an jeder Box. *Datenfluss* und *Position* nummerieren alles neu.
- Werte an offenen Eingängen (z. B. `PT = T#30S`), Instanzen deklariert oder automatisch angelegt.
- *Prüfen* markiert fehlerhafte Elemente rot, *ST-Code* zeigt den erzeugten Code.
- Speichern und Laden als `.cfc.json`. Eine Datei im Ordner der Bibliothek wird zum Baustein für ST- und CFC-Nodes.
- *Import* lädt einen PLCopen-XML-Export aus Codesys (Projekt > PLCopenXML exportieren).

### ST-Eingang (`st-input`)

Beschrifteter Eingang. Vor einen ST- oder CFC-Node hängen und den `VAR_INPUT` aus einer Liste wählen. So lassen sich Dashboard-, Modbus- oder Inject-Nodes ohne Topic-Einstellungen anschliessen.

### ST-Bibliothek (`st-library`, Konfigurations-Node)

Lädt Bausteine, Datentypen und GVLs aus Codesys-Exporten, PLCopen XML, `.st`-Dateien, CFC-Plänen oder einem Ordner. Fehlende Konstanten (z. B. Arraygrenzen aus einer nicht exportierten GVL) gehören ins Feld *Konstanten*, fehlende globale Variablen ins Feld *Ergänzungen* als normaler ST-Code.

## Unterstütztes ST

- `FUNCTION`, `FUNCTION_BLOCK`, `PROGRAM`, `TYPE … STRUCT`, Enums, Aliase, `VAR_GLOBAL` inkl. `qualified_only`
- `VAR_INPUT`, `VAR_OUTPUT`, `VAR_IN_OUT`, `VAR`, `VAR_TEMP`, `VAR CONSTANT`, `VAR RETAIN`
- alle Ganzzahltypen mit Überlauf wie auf der SPS, `REAL` mit 32-Bit-Genauigkeit, `LREAL`, `BOOL`, `STRING(n)`
- `TIME`, `TOD`, `DATE`, `DT` inkl. Literalen und Arithmetik, `NOW()`, `WEEKDAY()`
- Strukturen, mehrdimensionale Arrays mit Initialisierung `[1, 2, 3(0)]`, Bitzugriff `wert.3`
- `IF`, `CASE`, `FOR`, `WHILE`, `REPEAT`, `EXIT`, `CONTINUE`, `RETURN`
- Standardbausteine `TON`, `TOF`, `TP`, `R_TRIG`, `F_TRIG`, `SR`, `RS`, `CTU`, `CTD`, `CTUD`
- Konvertierungen, Mathematik, `MIN`, `MAX`, `LIMIT`, `SEL`, `MUX`, Schiebebefehle, String-Funktionen
- `POINTER TO`, `ADR`, `^`, `SIZEOF` wie auf der SPS (Little Endian)

Arrayzugriffe ausserhalb der Grenzen werden mit Bausteinname gemeldet. Endlosschleifen werden nach 1 Mio. Durchläufen abgebrochen.

**Noch nicht unterstützt:** FUP, KOP, AS; Methoden, Properties, Interfaces, `EXTENDS`; `AT %IX`-Adressen; kompilierte Herstellerbibliotheken.

## RETAIN

Node-RED hält den Kontext standardmässig nur im Arbeitsspeicher und löscht ihn beim Deploy. Damit RETAIN einen Neustart übersteht, in `settings.js` einen Dateispeicher einrichten und dessen Namen in der Bibliothek unter *RETAIN-Speicher* eintragen:

```js
contextStorage: {
    default: { module: "memory" },
    datei:   { module: "localfilesystem" }
},
```

## Beispiele

Import über Menü > Importieren > Beispiele. `examples/Heating-ST-CFC-example.json` zeigt alle Nodes: einen CFC-Plan (Pumpenfreigabe, Heizkurve, Raumventil), einen ST-Raumregler und ST-Eingänge (englisch beschriftet). `examples/Elternhaus-Heizung.json` ist eine komplette Heizungssteuerung mit Shelly BLU TRV über MQTT, nur in ST. `examples/cfc/FB_Pumpe_CFC.cfc.json` ist ein CFC-Plan.

## Tests

```
npm test
```

## Wichtiger Hinweis

Node-RED ist nicht echtzeitfähig. Die Nodes nicht für Sicherheitsfunktionen verwenden.

## Marken

CODESYS® ist eine eingetragene Marke der CODESYS Group. SIMATIC® ist eine eingetragene Marke der Siemens AG. Alle anderen Namen gehören ihren jeweiligen Inhabern und werden nur zur Beschreibung der Kompatibilität verwendet. Dieses Projekt steht in keiner Verbindung zur CODESYS GmbH, zur Siemens AG oder zum OSCAT-Projekt und wird von ihnen nicht unterstützt.

Die OSCAT-Bibliothek ist kostenlos erhältlich unter [www.oscat.de](http://www.oscat.de).

## Lizenz

MIT, © Jannis Püntener. Die mitgelieferte OSCAT-Dokumentation (`lib/docs`: `oscat-de.json`, `oscat-en.json`, `img/`) steht unter EPL-2.0, siehe `lib/docs/OSCAT-DOKUMENTATION.md` und `lib/docs/LICENSE-EPL-2.0.txt`.
