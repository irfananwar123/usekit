var fs = require("fs");
// Fix app.js
var app = fs.readFileSync("C:\\webpack\\public\\js\\app.js","utf8");
app = app.replace(/â˜…/g, "⭐");
app = app.replace(/â˜†/g, "☆");
fs.writeFileSync("C:\\webpack\\public\\js\\app.js", app);
console.log("app.js fixed stars:", (app.match(/⭐/g)||[]).length, "shiny star,", (app.match(/☆/g)||[]).length, "regular star");

// Fix admin.js
var admin = fs.readFileSync("C:\\webpack\\public\\js\\admin.js","utf8");
admin = admin.replace(/â˜…/g, "⭐");
admin = admin.replace(/â˜†/g, "☆");
fs.writeFileSync("C:\\webpack\\public\\js\\admin.js", admin);
console.log("admin.js fixed stars:", (admin.match(/⭐/g)||[]).length, "shiny star,", (admin.match(/☆/g)||[]).length, "regular star");

// Fix index.html
var idx = fs.readFileSync("C:\\webpack\\public\\index.html","utf8");
idx = idx.replace(/â˜…/g, "⭐");
idx = idx.replace(/â˜†/g, "☆");
fs.writeFileSync("C:\\webpack\\public\\index.html", idx);
console.log("index.html fixed stars:", (idx.match(/⭐/g)||[]).length, "shiny star,", (idx.match(/☆/g)||[]).length, "regular star");

// Fix admin.html
var ad = fs.readFileSync("C:\\webpack\\public\\admin.html","utf8");
ad = ad.replace(/â˜…/g, "⭐");
ad = ad.replace(/â˜†/g, "☆");
fs.writeFileSync("C:\\webpack\\public\\admin.html", ad);
console.log("admin.html fixed stars:", (ad.match(/⭐/g)||[]).length, "shiny star,", (ad.match(/☆/g)||[]).length, "regular star");

console.log("All star fixes done.");