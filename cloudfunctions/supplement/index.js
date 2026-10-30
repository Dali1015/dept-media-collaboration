const { makeMain } = require('./shared/serve');
const { actions } = require('./logic');

exports.main = makeMain(actions, 'supplement');
