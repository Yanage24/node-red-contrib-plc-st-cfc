'use strict';
// CFC-Node: gleiche Laufzeit wie der ST-Node, das Programm kommt aus einem CFC-Plan
const { make } = require('./st-function');

module.exports = function (RED) { RED.nodes.registerType('st-cfc', make(RED)); };
