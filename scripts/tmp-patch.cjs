const fs = require('fs');
for (const p of ['src/lib/export.test.ts', 'src/lib/crypto.test.ts']) {
  let s = fs.readFileSync(p, 'utf8');
  s = s.replace(/new HLC\('([^']+)', ([^)]+)\)/g, "(Object.assign(new HLC('$1'), { lastMs: $2 }))");
  fs.writeFileSync(p, s);
}
console.log('ok');
