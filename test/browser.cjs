// Optional real-browser check. Requires playwright-core, express and Chromium.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const express=require('express');
const {chromium}=require('playwright-core');
const listen=app=>new Promise(resolve=>{const server=app.listen(0,'127.0.0.1',()=>resolve(server));});
const address=server=>`http://127.0.0.1:${server.address().port}`;
const close=server=>new Promise(resolve=>server.close(resolve));
test('real browser: direct CORS ingestion and JSON Client cookies', {timeout:30000},async()=>{
 const site=express(),ingest=express(),seen=[],preflights=[];
 site.get('/',(req,res)=>res.type('html').send('<!doctype html><title>JSON Tag local transport test</title>'));
 let siteServer,ingestServer,browser;
 try {
 siteServer=await listen(site);const origin=address(siteServer);
 ingest.use((req,res,next)=>{if(req.method==='OPTIONS')preflights.push(req.headers['access-control-request-headers']);next();});
 ingest.options('/events',(req,res)=>res.set({'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'Authorization, Content-Type, X-Schema-Version'}).sendStatus(204));
 ingest.use(express.json());
 ingest.post('/events',(req,res)=>{
   seen.push({headers:req.headers,body:req.body});
   assert.equal(req.headers.authorization,'Bearer PUBLIC_TEST');
   assert.equal(req.headers['x-schema-version'],'7');
   res.set('Access-Control-Allow-Origin',origin);
   res.status(202).json({accepted:true});
 });
 site.use(express.json());site.post('/client',(req,res)=>{seen.push({headers:req.headers,body:req.body});res.set('Set-Cookie','fp_device_id=server-tracking-id; Path=/; HttpOnly; SameSite=Lax').json({device_id:'server-tracking-id'});});
 ingestServer=await listen(ingest);
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_BIN||'/usr/bin/chromium',args:['--no-sandbox']});
 for(const file of ['jsonTagSendData.js','jsonTagSendData-min.js']) {
   const context=await browser.newContext();const page=await context.newPage();await page.goto(origin);
   await context.addCookies([{name:'website_cookie',value:'must-not-forward',url:origin}]);
   await page.addScriptTag({path:path.join(__dirname,'../dist',file)});
   for(const method of ['fetch','fetchKeepalive','sendBeacon']) {
     const response=page.waitForResponse(r=>r.url()===address(ingestServer)+'/events'&&r.request().method()==='POST');
     await page.evaluate(({url,method})=>window.jsonTagSendDataWithOptions(url,{event_name:'page_view',event_id:'test-id'},false,false,method,false,false,undefined,false,{enabled:false},{headers:[{name:'Authorization',value:'Bearer PUBLIC_TEST'},{name:'X-Schema-Version',value:'7'}],credentials:'omit',addKeepaliveHeader:false}),{url:address(ingestServer)+'/events',method});
     assert.equal((await response).status(),202);assert.equal(seen.at(-1).headers.cookie,undefined);assert.equal(seen.at(-1).headers['x-keepalive-request'],undefined);
   }
   await page.evaluate(url=>window.jsonTagSendData(url,{event_name:'legacy'},false,{dataLayerName:'dataLayer',dataLayerEventName:'response'},'fetch',false,false,undefined,false,{enabled:false}),origin+'/client');
   await page.waitForFunction(()=>window.dataLayer?.[0]?.jsonclient?.device_id==='server-tracking-id');
   assert.ok(seen.at(-1).headers.cookie.includes('website_cookie='));assert.ok((await context.cookies()).some(c=>c.name==='fp_device_id'&&c.httpOnly));
   await context.close();
 }
 assert.ok(preflights.length>=2);
 assert.ok(preflights.every(value=>!value.includes('x-keepalive-request')));
 } finally {if(browser)await browser.close();if(ingestServer)await close(ingestServer);if(siteServer)await close(siteServer);}
});
