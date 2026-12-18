const m = require('./db');
console.log('init:', typeof m.init);
console.log('exports:', Object.keys(m).sort().join(', '));