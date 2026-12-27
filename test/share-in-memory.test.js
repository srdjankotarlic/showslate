'use strict';
// DOM-free unit test of the installed button handlers. No Electron instance,
// browser, external service, clipboard or network backend is constructed.
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = process.argv[2] ?
  require('@electron/asar').extractFile(process.argv[2],'controller.html').toString('utf8') :
  fs.readFileSync(require('node:path').join(__dirname,'../controller.html'),'utf8');
const helper = source.match(/^function copyBtn\(btn, getUrl\).*$/m)[0];
const handlers = source.slice(source.indexOf("let publicUrl=''"), source.indexOf("\n",source.indexOf("copyBtn($('btnCopyPublic')")));
assert.ok(handlers.length < 2500 && handlers.length > 400);
const widgets = new Map(), calls = [], timers = [], captured = [];
const get = id => {
  if (!widgets.has(id)) widgets.set(id,{
    style:{}, textContent:id, disabled:false, classList:{add(){},remove(){}},
    addEventListener(event,cb){ this[event]=cb; }
  });
  return widgets.get(id);
};
let changed;
const mock = {
  shareInfo:async()=>({}),onShareInfo:fn=>{changed=fn;},
  shareStart:async()=>{calls.push('start');return {error:'offline'};},
  shareStop:async()=>{calls.push('stop');changed({});}
};
const inputs = {api:mock,$:get,t:key=>key,qrShownFor:'none',
  setTimeout:fn=>timers.push(fn),navigator:{clipboard:{writeText:s=>captured.push(s)}}};
vm.runInNewContext(helper+'\n'+handlers,inputs,{timeout:200});
(async()=>{
  await Promise.resolve();await Promise.resolve();
  const copy = get('btnCopyPublic'), toggle = get('btnShare');
  const check=(name,a,b)=>{assert.deepEqual(a,b);console.log('PASS',name);};
  copy.click();check('empty link ignored',captured,[]);
  await toggle.click();check('simulated offline failure',[...calls,toggle.disabled,toggle.textContent],['start',false,'shareFail']);
  timers.shift()();check('ready for retry',toggle.textContent,'shareOnline');
  changed({starting:true});check('in progress',toggle.textContent,'connecting');
  changed({url:'mock-only'});check('display local placeholder',get('netPublic').textContent,'mock-only');
  copy.click();check('value reaches test array',captured,['mock-only']);
  timers.shift()();check('copy feedback resets',copy.textContent,'btnCopyPublic');
  await toggle.click();check('stop clears the panel',[...calls,get('publicRow').style.display],['start','stop','none']);
  copy.click();check('old value unavailable',captured.length,1);
})().catch(e=>{console.error(e);process.exitCode=1;});
