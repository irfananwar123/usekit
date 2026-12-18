var fs = require('fs');
var r = fs.readFileSync('C:\\webkit\\public\\index.html', 'utf8');
var lines = r.split('\n');
var images = [];
for (var i = 0; i < lines.length; i++) {
  var line = lines[i];
  // Check for src attributes
  var srcMatch = line.match(/src=[\"'`]([^\"'`>]+)[\"'`]/);
  if (srcMatch) {
    images.push({ line: i + 1, url: srcMatch[1], context: line.substring(0, 100) });
  }
  // Check for href attributes
  var hrefMatch = line.match(/href=[\"'`]([^\"'`>]+)[\"'`]/);
  if (hrefMatch) { 
    images.push({ line: i + 1, url: hrefMatch[1], context: line.substring(0, 100) });
  }
}
// Also check CSS and JS files
var js = fs.readFileSync('C:\\webkit\\public\\js\\app.js', 'utf8');
var jsLines = js.split('\n');
for (var i = 0; i < jsLines.length; i++) {
  var line = jsLines[i];
  var srcMatch = line.match(/src=[\"'`]([^\"'`>]+)[\"\'\\s]/);
  if (srcMatch) {
    images.push({ line: i + 1 + 619, url: srcMatch[1], context: line.substring(0, 100) }); // +619 because app.js starts after index.html
  }
}
console.log('Total image/asset references from index.html and app.js: ' + images.length);
images.slice(0, 100).forEach(function (i) {
  console.log(i.line + ': ' + i.url);
});