# node-red-contrib-plc-st-cfc-oscat

**OSCAT BASIC 3.35 and OSCAT BUILDING 1.00 for [node-red-contrib-plc-st-cfc](https://www.npmjs.com/package/node-red-contrib-plc-st-cfc)**, so you can use the OSCAT function blocks in Structured Text and CFC nodes in Node-RED.

🇩🇪 [Deutsche Version](README.de.md)

The libraries come from **OSCAT, the Open Source Community for Automation Technology: [www.oscat.de](https://www.oscat.de)**.
The source code is included unchanged in the folder `oscat/`, as published in the official OSCAT archive ([github.com/eclipse-oscat/oscat-libs-archive](https://github.com/eclipse-oscat/oscat-libs-archive)).
This package is free of charge. The OSCAT license terms apply, see `LICENSE-OSCAT-BASIC.md` and `LICENSE-OSCAT-BUILDING.md`.

This is an independent community package. It is not affiliated with or endorsed by the OSCAT project or the Eclipse Foundation.

## Installation

In Node-RED: Menu > Manage palette > Install, search for `plc-st-cfc-oscat`. Or in the Node-RED user directory (usually `~/.node-red`):

```
npm install node-red-contrib-plc-st-cfc-oscat
```

Restart Node-RED. In the **ST library** config node, tick **Include OSCAT BASIC and BUILDING**. All ST and CFC nodes using this library can then use the OSCAT blocks, with descriptions and pin help in the CFC editor:

```
VAR curve : HEAT_TEMP; smooth : FT_PT1; END_VAR
smooth(in := T_Outside, T := T#30M);
curve(T_EXT := smooth.out, T_INT := 21.0, TY_MAX := 55.0, TY_CONFIG := 55.0, T_EXT_CONFIG := -12.0, C := 1.3);
T_Flow := curve.TY;
```

A complete example is in `examples/OSCAT-Heizkurve.json` (variable names in German).

## Status

| | Blocks | compiled |
|---|---|---|
| OSCAT BASIC 3.35 | 545 (+ 14 data types) | all |
| OSCAT BUILDING 1.00 | 57 | all |

These are all functions and function blocks of both libraries, including the pointer blocks (buffers, lists, arrays, string functions).
The PLC system time (`T_PLC_MS`, `T_PLC_US`) comes from the Node-RED clock.

`npm test` checks 92 cases. The expected values come from standards and independent calculations, not from OSCAT itself:
humid air and water (dew point after Magnus, saturation vapour pressure, density, enthalpy), sensors (Pt100/Pt1000 after EN 60751, NTC), heating curve after DIN 4703, boiler, heat meter, pump with minimum run and standstill time, PI and PID controllers in a closed loop, filters, hysteresis, timers, timer switch, Easter, EU daylight saving time, sunrise and sunset Zurich (NOAA), sun position, string functions, pointers, CRC-16.

## Notes on the original

The port keeps OSCAT unchanged, including quirks of the original:

- `AIR_ENTHALPY` uses `DEW_CON` in g/m³ instead of the water content in kg/kg, so the humidity part is about 1000 times too large. Better calculate the enthalpy yourself: `h = 1.006 * T + x * (2501 + 1.86 * T)` with x in kg/kg.
- `LEAP_YEAR` is valid for 1970 to 2099 only, according to OSCAT (1900 counts as a leap year).
- `SUN_TIME.SUN_DECLINATION` returns the sun height at noon, not the declination.
- Positional parameters follow the declaration order as in CODESYS. With `LIST_GET(SEP, POS, LIST)` the list is therefore last. Named parameters are safer.

## Not included

**OSCAT NETWORK** needs TCP/UDP connections of the PLC and is not ported. Node-RED has its own nodes for these tasks (HTTP, MQTT, Modbus, e-mail).

## Liability

As with OSCAT itself: no warranty. Test the blocks you use before using them in a plant. Node-RED is not real-time capable and not meant for safety functions.

CODESYS® is a registered trademark of the CODESYS Group. All other names are the property of their respective owners.
