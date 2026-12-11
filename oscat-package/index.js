'use strict';
// OSCAT BASIC 3.35 and OSCAT BUILDING 1.00 as source code for node-red-contrib-plc-st-cfc.
// OSCAT: Open Source Community for Automation Technology, www.oscat.de
const path = require('path');
const dir = path.join(__dirname, 'oscat');
module.exports = {
  sources: [path.join(dir, 'OSCAT_BASIC_335.TXT'), path.join(dir, 'OSCAT_BUILDING_100.TXT')],
  versions: { basic: '3.35', building: '1.00' },
  website: 'https://www.oscat.de',
};
