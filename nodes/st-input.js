'use strict';
const i18n = require('../lib/i18n');

module.exports = function (RED) {
  // Beschrifteter Eingang fuer einen ST-Baustein: haengt den Namen des VAR_INPUT an die Nachricht
  function StInputNode(config) {
    RED.nodes.createNode(this, config);
    i18n.wrapNode(this, RED);
    const node = this;
    node.input = String(config.input || '').trim();
    node.property = config.property || 'payload';
    node.status(node.input ? {} : { fill: 'yellow', shape: 'ring', text: 'kein Eingang gewaehlt' });
    node.on('input', (msg, send, done) => {
      if (!node.input) { done(new Error('Kein Eingang gewaehlt')); return; }
      try {
        if (node.property !== 'payload') msg.payload = RED.util.getMessageProperty(msg, node.property);
        msg.stInput = node.input;
        send(msg);
        done();
      } catch (e) { done(e); }
    });
  }
  RED.nodes.registerType('st-input', StInputNode);
};
