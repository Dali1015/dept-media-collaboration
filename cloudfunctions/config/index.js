const { makeMain } = require('./shared/serve');
const { actions, probes } = require('./logic');

exports.main = makeMain(actions, 'config', { probes });
