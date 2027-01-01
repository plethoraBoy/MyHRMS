import { chromium } from 'playwright';
import fs from 'node:fs';
const env={}; for(const l of fs.readFileSync('.env','utf8').split(String.fromCharCode(10))){ const s=l.trim(); if(!s||s.startsWith('#')) continue; const i=s.indexOf('='); if(i>0) env[s.slice(0,i).trim()]=s.slice(i+1).trim(); }
const browser=await chromium.launch();
const page=await browser.newPage({viewport:{width:1440,height:900}});
page.on('console',m=>{ if(m.type()==='error') console.log('CONSOLE:',m.text(),'| LOC:', m.location()?.url||''); });
page.on('pageerror',e=>console.log('PAGEERROR:',e.message));
page.on('response',async r=>{ if(r.status()>=400) console.log('RESP:',r.status(),r.request().method(),r.url()); });
await page.goto('http://localhost:3000/login');
await page.getByRole('textbox',{name:'Workspace'}).fill('dorcas');
await page.getByRole('textbox',{name:'Work email'}).fill('admin@dorcos.local');
await page.getByRole('textbox',{name:'Password'}).fill(env.BOOTSTRAP_ADMIN_PASSWORD);
await page.getByRole('button',{name:'Sign in'}).click();
await page.waitForURL('http://localhost:3000/');
await page.goto('http://localhost:3000/performance');
await page.waitForTimeout(5000);
const txt=await page.evaluate(()=>document.querySelector('main')?.innerText?.slice(0,900) ?? '');
console.log('MAINTEXT:',txt.replace(/\n/g,' | '));
await browser.close();