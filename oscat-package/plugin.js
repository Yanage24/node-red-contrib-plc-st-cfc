'use strict';
// Node-RED plugin: makes the package installable from the palette and reports the OSCAT version.
// The blocks are included by the ST library node (option "Include OSCAT BASIC and BUILDING").
const oscat = require('./index');
module.exports = function (RED) {
  RED.plugins.registerPlugin('plc-st-cfc-oscat', {
    type: 'plc-st-cfc-oscat-library',
    sources: oscat.sources,
    onadd() {
      RED.log.info(`OSCAT BASIC ${oscat.versions.basic} and BUILDING ${oscat.versions.building} ready for ST libraries (www.oscat.de)`);
    },
  });
};
