const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
require('./check-version.cjs');
const out = path.join(root, 'dist');
fs.mkdirSync(out, {recursive:true});
for (const file of ['index.html','engine.js','desktop.js','wordbooks.js','wordexport.js','app.js','styles.css','round1.css']) {
  fs.copyFileSync(path.join(root,file),path.join(out,file));
}
fs.cpSync(path.join(root,'assets'),path.join(out,'assets'),{recursive:true});
console.log('Desktop assets prepared.');
