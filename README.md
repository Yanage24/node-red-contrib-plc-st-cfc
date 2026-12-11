# node-red-contrib-plc-st-cfc

**PLC programming in Node-RED:** run IEC 61131-3 Structured Text (CODESYS dialect), draw function blocks as CFC charts like in CODESYS, and reuse existing CODESYS and OSCAT blocks.

🇩🇪 [Deutsche Version](README.de.md)

The editor follows the language of the Node-RED editor (English or German). Runtime log messages follow the language of the Node-RED runtime; set `ST_LANG=en` or `ST_LANG=de` to fix it.

![CFC editor online](https://raw.githubusercontent.com/Yanage24/node-red-contrib-plc-st-cfc/main/docs/images/cfc-online.png)

## Features

- **ST node:** a function block in Structured Text with a declaration field and code field like in CODESYS. Runs on every message or cyclically like a PLC task.
- **CFC node:** graphical Continuous Function Chart editor (own SVG drawing) with fixed execution order numbers, EN/ENO, connection marks, feedback loops, undo/redo, copy/paste and full screen.
- **Online change:** a deploy keeps the values and running timers of the blocks, like an online change in CODESYS.
- **Online mode** in ST and CFC: live values in the code and on the lines, write and force variables, simulation with time lapse up to x3600.
- **Libraries:** load CODESYS exports (`.export`, V2.3 `.EXP`), PLCopen XML (ST and CFC blocks), `.st` files and CFC charts (`.cfc.json`). CFC charts and ST blocks can call each other.
- **OSCAT BASIC and BUILDING** (about 600 blocks) with grouped block list, descriptions, pin help on hover and the original documentation offline (EPL-2.0).
- **Import CFC from CODESYS** via PLCopen XML.
- **Double-click** on a box opens description, source code and the online values of the instance. For CFC blocks it opens the nested chart, level by level, like opening instances in CODESYS.

### Screenshots

| Nested CFC block, online values of the instance | OSCAT documentation on double-click |
|---|---|
| ![Nested CFC](https://raw.githubusercontent.com/Yanage24/node-red-contrib-plc-st-cfc/main/docs/images/cfc-nested.png) | ![OSCAT docs](https://raw.githubusercontent.com/Yanage24/node-red-contrib-plc-st-cfc/main/docs/images/cfc-docs.png) |

| ST node online |
|---|
| <img src="https://raw.githubusercontent.com/Yanage24/node-red-contrib-plc-st-cfc/main/docs/images/st-online.png" width="420" alt="ST node online"> |

## Installation

In Node-RED: Menu > Manage palette > Install, search for `node-red-contrib-plc-st-cfc`.

Or in the Node-RED user directory (usually `~/.node-red`):

```
npm install node-red-contrib-plc-st-cfc
```

Restart Node-RED afterwards. The nodes **ST**, **CFC** and **ST input** appear in the palette under "function".

For OSCAT additionally install the companion package (OSCAT BASIC 3.35 and BUILDING 1.00, from [www.oscat.de](https://www.oscat.de)):

```
npm install node-red-contrib-plc-st-cfc-oscat
```

Previous package name: `node-red-contrib-structured-text`. Uninstall it first, otherwise the node types are registered twice.

## The nodes

### ST (`st-function`)

The code is the body of a function block with `VAR_INPUT`, `VAR_OUTPUT` and `VAR`.

- The declaration area can be resized with the handle below it (double-click fits it to the content). *Full screen* shows declaration and code over the whole screen.
- Inputs come from `msg.payload` as an object, e.g. `{"Enable": true, "T_Outside": 2.5}`, or individually with `msg.topic` = input name.
- Outputs leave as an object in `msg.payload`, or one port per `VAR_OUTPUT` (`msg.topic` = name).
- Execution **on every message** or **cyclic** with adjustable cycle time. In cyclic mode messages only set the inputs.
- Output after every run or **only on change**.
- Cyclic mode runs on a fixed time grid. Online mode shows the cycle time (last, average, max), jitter and overruns. An optional **watchdog** stops the block when a cycle takes too long, like a CODESYS task.
- `msg.reset = true` is a warm start (RETAIN is kept), `msg.reset = "cold"` resets everything.
- **Check** compiles the code and shows errors with line numbers.
- A `STRING` output named `Zustand` is shown under the node, coloured by its first word (ERROR/ALARM red, WARNING yellow).

### CFC (`st-cfc`)

Same runtime as the ST node, but the program is drawn as a CFC chart.

- *Full screen* shows declaration and chart, the expand button in the chart corner enlarges only the chart.
- Layout like CODESYS: declaration at the top, drawing area, block list on the right, properties of the selected box at the bottom.
- Insert blocks by drag or click, connect pins by dragging, right-click on an input negates it.
- Execution order numbers on every box. *Data flow* and *Position* renumber everything.
- Values on open inputs (e.g. `PT = T#30S`), instances declared or created automatically.
- *Check* marks faulty elements red, *ST code* shows the generated code.
- Save and load as `.cfc.json`. A saved file in the library folder becomes a block for ST and CFC nodes.
- *Import* loads a CODESYS PLCopen XML export (Project > Export PLCopenXML).

### ST input (`st-input`)

Labelled input. Wire it in front of an ST or CFC node and pick the `VAR_INPUT` from a list. Lets you connect dashboard, Modbus or inject nodes without topic settings.

### ST library (`st-library`, config node)

Loads blocks, data types and GVLs from CODESYS exports, PLCopen XML, `.st` files, CFC charts or a folder. Missing constants (e.g. array bounds from a GVL that was not exported) go into *Constants*, missing global variables into *Supplements* as plain ST code.

## Supported ST

- `FUNCTION`, `FUNCTION_BLOCK`, `PROGRAM`, `TYPE … STRUCT`, enums, aliases, `VAR_GLOBAL` incl. `qualified_only`
- `VAR_INPUT`, `VAR_OUTPUT`, `VAR_IN_OUT`, `VAR`, `VAR_TEMP`, `VAR CONSTANT`, `VAR RETAIN`
- all integer types with overflow like on the PLC, `REAL` with 32-bit precision, `LREAL`, `BOOL`, `STRING(n)`
- `TIME`, `TOD`, `DATE`, `DT` incl. literals and arithmetic, `NOW()`, `WEEKDAY()`
- structures, multi-dimensional arrays with initialisation `[1, 2, 3(0)]`, bit access `value.3`
- `IF`, `CASE`, `FOR`, `WHILE`, `REPEAT`, `EXIT`, `CONTINUE`, `RETURN`
- standard blocks `TON`, `TOF`, `TP`, `R_TRIG`, `F_TRIG`, `SR`, `RS`, `CTU`, `CTD`, `CTUD`
- conversions, math, `MIN`, `MAX`, `LIMIT`, `SEL`, `MUX`, shifts, string functions
- `POINTER TO`, `ADR`, `^`, `SIZEOF` like on the PLC (little endian)

Array access out of bounds is reported with the block name. Endless loops are aborted after 1 million iterations.

**Not supported yet:** FBD, LD, SFC; methods, properties, interfaces, `EXTENDS`; `AT %IX` addresses; compiled vendor libraries.

## RETAIN

Node-RED keeps context in memory by default and clears it on deploy. For RETAIN to survive a restart, add a file store in `settings.js` and enter its name in the library under *RETAIN store*:

```js
contextStorage: {
    default: { module: "memory" },
    file:    { module: "localfilesystem" }
},
```

## Examples

Import via Menu > Import > Examples. `examples/Heating-ST-CFC-example.json` shows all nodes: a CFC chart (pump release, heating curve, room valve), an ST room controller and ST input nodes. `examples/Elternhaus-Heizung.json` is a complete heating control with Shelly BLU TRV over MQTT, written only in ST (variable names in German). `examples/cfc/FB_Pumpe_CFC.cfc.json` is a CFC chart.

## Tests

```
npm test
```

## Important

Node-RED is not real-time capable. Do not use these nodes for safety functions.

## Trademarks

CODESYS® is a registered trademark of the CODESYS Group. SIMATIC® is a registered trademark of Siemens AG. All other names are the property of their respective owners and are used only to describe compatibility. This project is not affiliated with or endorsed by CODESYS GmbH, Siemens AG or the OSCAT project.

The OSCAT library is available free of charge at [www.oscat.de](http://www.oscat.de).

## License

MIT, © Jannis Püntener. The bundled OSCAT documentation (`lib/docs`: `oscat-de.json`, `oscat-en.json`, `img/`) is under EPL-2.0, see `lib/docs/OSCAT-DOKUMENTATION.md` and `lib/docs/LICENSE-EPL-2.0.txt`.
