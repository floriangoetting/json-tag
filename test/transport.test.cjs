const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const tick = () => new Promise(resolve => setImmediate(resolve));
function harness(file, responses = [202]) {
  const requests = [], timers = [], beacons = [], logs = [];
  const window = {location: {href: 'https://shop.example/'}, setTimeout(fn) {timers.push(fn); return timers.length;}};
  const context = {window, URL, Headers, TextEncoder, Blob, Response, CompressionStream, btoa,
    Request: class {keepalive = false;},
    navigator: {userAgent: 'Chrome', sendBeacon(...args) {beacons.push(args); return true;}},
    console: {log(...args) {logs.push(args);}},
    fetch: async (url, options) => {
      requests.push({url, ...options});
      const response = responses.length > 1 ? responses.shift() : responses[0];
      if (response === 'network') throw new Error('offline');
      if (response === 'invalid-json') return new Response('not-json', {status: 200});
      if (response === 204) return new Response(null, {status: 204});
      return Response.json({device_id: 'device-test'}, {status: response});
    }};
  vm.runInNewContext(fs.readFileSync(path.join(root, file), 'utf8'), context);
  return {requests, timers, beacons, window, logs, context,
    async drain() {for (let i=0; timers.length && i<20; i++) {timers.shift()(); await tick();}},
    send(options = {}, method = 'fetch', batch = {enabled:false}, payload = {event_name:'page_view'}, gzip = false, preview = undefined, base64 = false) {
      return window.jsonTagSendData('https://ingest.example/events', payload, gzip,
        {dataLayerName:'dataLayer',dataLayerEventName:'response'}, method, false, false, preview, base64, batch, options);
    }};
}
for (const file of ['dist/jsonTagSendData.js','dist/jsonTagSendData-min.js']) {
  test(`${file}: original call keeps cookies, payload and JSON Client response`, async () => {
    const h=harness(file); assert.match(h.send(),/^\d+\.\d+\.\d+$/); await tick();
    assert.equal(h.requests[0].credentials,'include');
    assert.deepEqual(JSON.parse(h.requests[0].body),{event_name:'page_view'});
    assert.equal(h.window.dataLayer[0].jsonclient.device_id,'device-test');
  });
  test(`${file}: direct ingestion headers and credentials`, async () => {
    const h=harness(file); h.send({headers:[{name:'Authorization',value:'Bearer PUBLIC_TEST'},{name:'X-Schema-Version',value:'7'}],credentials:'omit',addKeepaliveHeader:false},'fetchKeepalive'); await tick();
    const r=h.requests[0]; assert.equal(r.credentials,'omit'); assert.equal(r.keepalive,true);
    assert.equal(r.headers.authorization,'Bearer PUBLIC_TEST'); assert.equal(r.headers['x-schema-version'],'7');
    assert.equal(r.headers['X-Keepalive-Request'],undefined);
  });
  test(`${file}: beacon falls back for headers or credential control`, async () => {
    for(const options of [{headers:[{name:'Authorization',value:'Bearer TEST'}]},{credentials:'omit'},{credentials:'same-origin'}]) {
      const h=harness(file); h.send(options,'sendBeacon'); await tick(); assert.equal(h.beacons.length,0); assert.equal(h.requests[0].keepalive,true);
    }
    const h=harness(file); h.send({},'sendBeacon'); await tick(); assert.equal(h.beacons.length,1);
  });
  test(`${file}: beacon stays a beacon when a preview token is set`,async()=>{
    const h=harness(file);h.send({},'sendBeacon',{enabled:true},{event_name:'place_order'},false,'PREVIEW');
    assert.equal(h.beacons.length,1);await tick();assert.equal(h.requests.length,0);
  });
  test(`${file}: JSON Client preview, keepalive and base64 remain available`,async()=>{
    const h=harness(file);h.send({},'fetchKeepalive',{enabled:false},{event_name:'ä'},true,'PREVIEW',true);await tick();
    assert.equal(h.requests[0].url,'https://ingest.example/events/ba');
    assert.equal(h.requests[0].headers['X-Keepalive-Request'],1);
    assert.equal(h.requests[0].headers['X-Gtm-Server-Preview'],'PREVIEW');
    assert.equal(Buffer.from(h.requests[0].body,'base64').toString(),JSON.stringify({event_name:'ä'}));
  });
  test(`${file}: gzip keeps custom headers and credentials`,async()=>{
    const h=harness(file);h.send({credentials:'omit',headers:[{name:'Authorization',value:'Bearer TEST'}]},'fetch',{enabled:false},{event_name:'page_view'},true);
    for(let i=0;i<20&&!h.requests.length;i++) await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(h.requests[0].credentials,'omit');assert.equal(h.requests[0].headers.authorization,'Bearer TEST');assert.equal(h.requests[0].headers['Content-Encoding'],'gzip');
  });
  test(`${file}: batches separate keys, versions and credentials and snapshot input`,async()=>{
    const h=harness(file),batch={enabled:true,delay:0,maxSize:20};
    const payload={event_name:'first'};
    const variants=[{headers:[{name:'Authorization',value:'A'}]}, {headers:[{name:'Authorization',value:'B'}]}, {headers:[{name:'Authorization',value:'A'},{name:'X-Schema-Version',value:'2'}]}, {headers:[{name:'Authorization',value:'A'}],credentials:'omit'}];
    variants.forEach(options=>h.send(options,'fetch',batch,payload));payload.event_name='mutated';
    h.send(variants[0],'fetch',batch,{event_name:'second'});await h.drain();assert.equal(h.requests.length,4);
    assert.deepEqual(JSON.parse(h.requests[0].body),[{event_name:'first'},{event_name:'second'}]);
    assert.equal(h.requests[1].headers.authorization,'B');
  });
  test(`${file}: queued events keep nested values with and without cleaning`,async()=>{
    for(const clean of [true,false]) {
      const h=harness(file),payload={event_name:'x',cart:{total:1,items:[{sku:'a'}]}},original=JSON.stringify(payload);
      h.window.jsonTagSendData('https://ingest.example/events',payload,false,false,'fetch',clean,false,undefined,false,{enabled:true,delay:0});
      payload.cart.total=99;payload.cart.items[0].sku='changed';await h.drain();
      assert.equal(h.requests[0].body,original,`cleanPayload ${clean}`);
    }
  });
  test(`${file}: permanent failures stop, transient failures retry unchanged IDs`,async()=>{
    for(const status of [400,401,403,422,408,429,500,'network',204,'invalid-json']) {
      const h=harness(file,[status,202]);h.send({},'fetch',{enabled:true,delay:0,maxRetries:1},{event_name:'test',event_id:'stable'});await h.drain();
      const retry=[408,429,500,'network'].includes(status);assert.equal(h.requests.length,retry?2:1, String(status));
      if(retry) assert.equal(h.requests[0].body,h.requests[1].body);
    }
  });
  test(`${file}: accepted batch is not resent when the data layer push throws`,async()=>{
    const h=harness(file,[200]);h.window.dataLayer={push(){throw new Error('push failed');}};
    h.send({},'fetch',{enabled:true,delay:0,maxRetries:3});await h.drain();assert.equal(h.requests.length,1);
  });
  test(`${file}: empty or non-JSON response pushes no response event`,async()=>{
    for(const response of [204,'invalid-json']) {
      const h=harness(file,[response]);h.send({},'fetch',{enabled:true,delay:0,maxRetries:3});await h.drain();
      assert.equal(h.requests.length,1);assert.equal((h.window.dataLayer||[]).length,0,String(response));
    }
  });
  test(`${file}: invalid headers fail synchronously without leaking values`,async()=>{
    for(const headers of [[{name:'Cookie',value:'SECRET'}],[{name:'Content-Type',value:'SECRET'}],[{name:'Authorization',value:'SECRET\r\nx:y'}],[{name:'X-Test',value:'a'},{name:'x-test',value:'SECRET'}]]) {
      const h=harness(file);assert.equal(h.send({headers}),false);await tick();assert.equal(h.requests.length,0);assert.ok(!JSON.stringify(h.logs).includes('SECRET'));
    }
  });
}
function section(text, marker, next) {return text.split(marker)[1].split(next)[0].trim();}
test('template source and request options agree with settings fields',()=>{
  const tpl=fs.readFileSync(path.join(root,'template.tpl'),'utf8');
  const source=fs.readFileSync(path.join(root,'source/source.js'),'utf8').trim();
  assert.equal(section(tpl,'___SANDBOXED_JS_FOR_WEB_TEMPLATE___','___WEB_PERMISSIONS___'),source);
  const settings=fs.readFileSync(path.join(root,'../json-tag-variable/template.tpl'),'utf8');
  const params=JSON.parse(section(settings,'___TEMPLATE_PARAMETERS___','___SANDBOXED_JS_FOR_WEB_TEMPLATE___'));
  const values={requestHeaders:[{name:'Authorization',value:'Bearer TEST'}],requestCredentials:'omit',addKeepaliveHeader:false};
  const config=new Function('data', section(settings,'___SANDBOXED_JS_FOR_WEB_TEMPLATE___','___TESTS___'))(values);
  assert.equal(config.requestCredentials,'omit');assert.equal(config.requestHeaders,values.requestHeaders);
  assert.ok(JSON.stringify(params).includes('requestHeaders'));
  function run(globalConfig) {
    let call,ok=false,failed=false;
    const api={Object, encodeUri:encodeURI, makeNumber:Number, logToConsole(){},getTimestampMillis:()=>1,makeTableMap:()=>({}),callInWindow:(...args)=>{call=args;return true;}};
    new Function('require','data',source)(name=>api[name], {globalConfig:{type:'jsontag',endpointHostname:'https://example.test',endpointPath:'/events',...globalConfig},eventName:'test',eventType:'custom',gtmOnSuccess:()=>{ok=true;},gtmOnFailure:()=>{failed=true;}});
    assert.ok(ok&&!failed);return call;
  }
  assert.equal(run({})[0],'jsonTagSendData');
  const call=run(config);assert.equal(call[0],'jsonTagSendData');assert.equal(call[11].credentials,'omit');
  JSON.parse(section(tpl,'___WEB_PERMISSIONS___','___TESTS___'));
});
test('self-hosted and preloaded libraries work, outdated libraries cause a warning',()=>{
  const source=fs.readFileSync(path.join(root,'source/source.js'),'utf8');
  const cases=[[true,true],['2.0.9',true],['1.10.0',true],['2.1.0',false],['2.1.1',false],['2.10.0',false],['3.0.0',false]];
  for(const libraryHost of ['selfHosted','none']) {
    for(const [returned,outdated] of [...cases,[undefined,false]]) {
      let succeeded=false,failed=false,scriptUrl;const logs=[];
      const api={Object,encodeUri:encodeURI,makeNumber:Number,logToConsole:message=>logs.push(message),getTimestampMillis:()=>1,makeTableMap:()=>({}),
        injectScript:(url,success)=>{scriptUrl=url;success();},callInWindow:()=>returned};
      const globalConfig={type:'jsontag',libraryHost,libraryUrl:'https://shop.example/library.js',endpointHostname:'https://shop.example',endpointPath:'/events'};
      new Function('require','data',source)(name=>api[name],{globalConfig,eventName:'test',gtmOnSuccess:()=>{succeeded=true;},gtmOnFailure:()=>{failed=true;}});
      assert.equal(succeeded,returned!==undefined);assert.equal(failed,returned===undefined);
      assert.equal(logs.some(message=>message.includes('outdated')),outdated,String(returned));
      assert.equal(scriptUrl,libraryHost==='selfHosted'?globalConfig.libraryUrl:undefined);
    }
  }
});
test('library and default version are not older than the version the template requires',()=>{
  const number=version=>version.split('.').reduce((sum,part)=>sum*1000+Number(part),0);
  const required=fs.readFileSync(path.join(root,'source/source.js'),'utf8').match(/requiredLibraryVersion = '([\d.]+)'/)[1];
  for(const file of ['dist/jsonTagSendData.js','dist/jsonTagSendData-min.js']) assert.ok(number(harness(file).send())>=number(required),file);
  const settings=fs.readFileSync(path.join(root,'../json-tag-variable/template.tpl'),'utf8');
  const defaultVersion=settings.match(/"name": "libraryVersion"[\s\S]*?"defaultValue": "([\d.]+)"/)[1];
  assert.ok(number(defaultVersion)>=number(required),`default ${defaultVersion}`);
});
