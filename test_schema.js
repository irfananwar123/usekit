const db = require('./db');
db.listTools({}).then(t => {
  console.log('Tools count:', t.length);
  if (t.length) {
    console.log('Sample tool keys:', Object.keys(t[0]));
    console.log('Sample tool:', JSON.stringify(t[0], null, 2));
  }
}).catch(e => console.error(e));