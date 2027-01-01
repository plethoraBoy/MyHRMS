import { chromium } from 'playwright';
import fs from 'node:fs';
const env={}; for(const l of fs.readFileSync('.env','utf8').split(String.fromCharCode(10))){ const s=l.trim(); if(!s||s.startsWith('#')) continue; const i=s.indexOf('='); if(i>0) env[s.slice(0,i).trim()]=s.slice(i+1).trim(); }
const browser=await chromium.launch();
const page=await browser.newPage({viewport:{width:1440,height:900}});
await page.goto('http://localhost:3000/login');
await page.getByRole('textbox',{name:'Workspace'}).fill('dorcas');
await page.getByRole('textbox',{name:'Work email'}).fill('admin@dorcos.local');
await page.getByRole('textbox',{name:'Password'}).fill(env.BOOTSTRAP_ADMIN_PASSWORD);
await page.getByRole('button',{name:'Sign in'}).click();
await page.waitForURL('http://localhost:3000/');
await page.goto('http://localhost:3000/my-work/permissions');
await page.waitForTimeout(4000);
const info=await page.evaluate(()=>{
 const t=document.querySelector('table');
 const chain=[]; let el=t;
 while(el && chain.length<14){ const r=el.getBoundingClientRect(); chain.push({tag:el.tagName, cls:(el.className&&el.className.baseVal!==undefined?'svg':String(el.className)).slice(0,120), w:Math.round(r.width), x:Math.round(r.x), sw:el.scrollWidth, cw:el.clientWidth}); el=el.parentElement; }
 const wide=[...document.querySelectorAll('*')].map(e=>{const r=e.getBoundingClientRect(); return {tag:e.tagName, cls:String(e.className).slice(0,80), right:Math.round(r.right), w:Math.round(r.width)};}).filter(o=>o.right>1442 && o.w>0).slice(0,12);
 return {url:location.href, vw:innerWidth, docSW:document.documentElement.scrollWidth, chain, wide};
});
console.log(JSON.stringify(info,null,1));
await browser.close();