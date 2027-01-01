import fs from 'node:fs';
import path from 'node:path';

const root = process.argv[2] ? path.resolve(process.argv[2]) : process.cwd();
const servicesDir = path.join(root, 'backend', 'services');
const files = [];
function walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'tests' && e.name !== 'target') walk(p); }
    else if (e.name.endsWith('.rs')) files.push(p);
  }
}
walk(servicesDir);

const defRe = (name) => new RegExp(`pub\\s*\\([^)]*\\)\\s*async\\s+fn\\s+${name}\\b[\\s\\S]{0,400}?InternalAuth|async\\s+fn\\s+${name}\\b[\\s\\S]{0,400}?InternalAuth`, 'm');
const defAnyRe = (name) => new RegExp(`fn\\s+${name}\\b\\s*\\(`, 'm');

let failures = [];
let checked = 0;
const seen = new Set();
const serviceSet = new Set();
for (const file of files) {
  const src = fs.readFileSync(file, 'utf8');
  const rel = path.relative(root, file).replace(/\\/g,'/');
  const svc = rel.split('/')[2] || 'unknown';
  // find .route("/internal..." occurrences (possibly multiline)
  const re = /\.route\(\s*"([^"]*\/internal[^"]*)"\s*,\s*([\s\S]{0,120}?)\)/g;
  for (const m of src.matchAll(re)) {
    const route = m[1];
    const expr = m[2];
    // extract last identifier before end of expr (handler name)
    const ids = [...expr.matchAll(/([A-Za-z_][A-Za-z0-9_]*)/g)].map(x=>x[1]).filter(x=>!['get','post','put','patch','delete','any','head','options','trace','connect','axum','routing'].includes(x));
    if (ids.length === 0) continue;
    const handler = ids[ids.length-1];
    const key = `${rel}:${route}:${handler}`;
    if (seen.has(key)) continue;
    seen.add(key);
    checked++;
    serviceSet.add(svc);
    let found=false, hasAuth=false, defFile='';
    for (const f2 of files) {
      const s2 = fs.readFileSync(f2,'utf8');
      if (defAnyRe(handler).test(s2)) { found=true; defFile=path.relative(root,f2).replace(/\\/g,'/'); if (defRe(handler).test(s2)) { hasAuth=true; break; } }
    }
    if (!found) failures.push(`${rel} route ${route} handler ${handler} NOT FOUND`);
    else if (!hasAuth) failures.push(`${rel} route ${route} handler ${handler} MISSING InternalAuth (def: ${defFile})`);
  }
}
console.log(`checked_internal_routes=${checked}`);
console.log(`services_with_internal_routes=${[...serviceSet].sort().join(',')}`);
for (const f of failures) console.log(`FAIL: ${f}`);
if (failures.length) process.exit(1);
