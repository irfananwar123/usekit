var fs = require('fs');
var path = require('path');
var databasePath = path.join(__dirname, 'data', 'database.json');

try {
  var r = fs.readFileSync(databasePath, 'utf8');
  var lines = r.split('\n');
  var count = 0;
  for (var i = 0; i < lines.length; i++) {
    if (lines[i].indexOf('"name"') >= 0) count++;
  }
  console.log('database.json entries approx:', count);
  console.log('first 3 tools:');
  for (var i = 0; i < Math.min(6, lines.length); i++) {
    if (lines[i].indexOf('"name"') >= 0) {
      var s = lines[i].substring(20, 80);
      console.log('  ', s);
    }
  }
} catch (e) {
  console.log('error:', e.message);
}