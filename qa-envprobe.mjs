import fs from 'node:fs';
const t=fs.readFileSync('.env','utf8');
const env={};
for(const l of t.split(String.fromCharCode(10))){ const s=l.trim(); if(!s||s.startsWith('#')) continue; const i=s.indexOf('='); if(i>0) env[s.slice(0,i).trim()]=s.slice(i+1).trim(); }
const v=env.BOOTSTRAP_ADMIN_PASSWORD;
console.log('pw-type', typeof v, 'len', v ? v.length : -1, 'keys', Object.keys(env).length);