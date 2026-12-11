# Changelog

## 0.17.0
- **Online change:** a deploy keeps the values of the block instead of restarting it, like an online change in CODESYS. Variables with the same name and type keep their value, running timers keep running, forces stay. New variables and variables with a changed type start with their initial value. Works for ST, CFC and the GVLs of the library. Can be switched off per node.
- **OSCAT companion package** `node-red-contrib-plc-st-cfc-oscat` (OSCAT BASIC 3.35 and BUILDING 1.00) is now published on npm. The README previously referred to a package that was not available.
- README: trademark notice (CODESYS, SIMATIC) and link to www.oscat.de.
- License: package.json now declares `(MIT AND EPL-2.0)`. The full EPL-2.0 text is included in `lib/docs/LICENSE-EPL-2.0.txt`, and `lib/docs/OSCAT-DOKUMENTATION.md` lists all EPL-2.0 files (German and English docs, images).

## 0.16.0
- Cyclic execution on a fixed time grid: small delays no longer add up, missed cycles are counted as overruns and not executed afterwards.
- Online mode shows execution time per cycle (last, average, max), max jitter and overruns, with a button to reset the maximum values.
- Optional watchdog per node (ms): stops the block when a cycle takes longer, loops are checked while running. Restart with deploy or `msg.reset = true`.

## 0.15.0
- ST node: full screen mode for declaration and code together (button next to Online, Esc exits).
- CFC node: expand button in the chart enlarges only the chart (declaration hidden). The Full screen button still shows declaration and chart together.

## 0.14.1
- Expand button on the declaration area in the ST and CFC editor (opens the large text editor, like the code field).

## 0.14.0
- Declaration area in the ST and CFC editor can be resized: drag the handle below it, double-click fits it to the content. The height is remembered per browser.

## 0.13.2
- New English example `examples/Heating-ST-CFC-example.json` with CFC, ST and ST input nodes.

## 0.13.1
- Online status line fully translated, also when the chart or code was changed.
- "Chart changed" no longer shown for unchanged charts that were written by hand or by tools.
- Comment boxes wide enough for their text.
- Screenshots in the README.

## 0.13.0
- English and German: editor texts, help, log messages and OSCAT descriptions follow the Node-RED language. `ST_LANG` fixes the runtime language.
- `msg.reset = "cold"` as an alias for `"kalt"`, status colours also for ERROR/WARNING.
- README in English, German version in README.de.md.

## 0.12.0
- Double-click on a CFC block opens its chart read-only, online with the values of that instance, level by level.
- OSCAT documentation images bundled for offline use.

## 0.11.0
- Block list as a tree grouped like the OSCAT documentation, search in descriptions.
- Descriptions for standard blocks, operators and OSCAT, pin help on hover, info dialog on double-click.

## 0.10.0
- Online values on CFC lines, write and force in the chart.
- Separate declaration field in the ST node. Full screen CFC editor.

## 0.9.0
- EN/ENO on every box. Import of CFC from CODESYS PLCopen XML.

## 0.8.0
- Graphical CFC editor (node CFC).

## 0.7.0
- CFC generator: `.cfc.json` charts compiled to ST. License MIT.

## 0.6.x and earlier
- Online mode and simulation, CODESYS V2.3 and OSCAT, pointers, RETAIN, message outputs, system time. Package previously named `node-red-contrib-structured-text`.
