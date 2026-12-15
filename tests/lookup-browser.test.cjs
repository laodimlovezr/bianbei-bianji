'use strict';
// 定向验收：app.js 的自动查词（单条录入、批量导入、编辑页重查、失败与并发）。
// 使用本机 Chrome 的无头实例 + 本地静态站点，所有公共查词接口由页面内 fetch 夹具接管，
// 不访问外网、不写入真实用户词库。无 Chrome 时跳过，而不是伪造通过。
const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawn}=require('node:child_process');

const root=path.join(__dirname,'..');
const DB_KEY='wordisle.db.v3';
const CHROME=[process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].filter(Boolean)
  .find(p=>{try{return fs.statSync(p).isFile();}catch(_){return false;}});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const types={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.json':'application/json; charset=utf-8'};

const MOCK=String.raw`(() => {
  const probe={calls:[],pending:{},active:0,max:0,mode:'normal',delayed:new Set(),useApi:false};
  window.__lookupProbe=probe;
  window.__lookupDelay=t=>probe.delayed.add(t);
  window.__lookupRelease=t=>{(probe.pending[t]||[]).forEach(fn=>fn());delete probe.pending[t];};
  window.__lookupFail=v=>{probe.mode=v?'fail':'normal';};
  window.__lookupResetMax=()=>{probe.max=probe.active;};
  window.__lookupUseApi=v=>{probe.useApi=v;};
  const termOf=u=>{try{
    if(u.includes('/api/lookup'))return decodeURIComponent((u.match(/[?&]term=([^&]*)/)||[])[1]||'');
    if(u.includes('dictionaryapi.dev'))return decodeURIComponent(u.split('/entries/en/')[1].split('?')[0]);
    if(u.includes('mymemory'))return new URL(u).searchParams.get('q');
  }catch(_){}return '';};
  const dataFor=(u,t)=>{
    if(u.includes('/api/lookup'))return {term:t,meaning:'本机释义-'+t,posCn:'名词',phonetic:'/api-'+t+'/',audio:'https://audio.test/api-'+t+'.mp3'};
    if(u.includes('dictionaryapi.dev'))return [{word:t,phonetic:'/ˈ'+t+'/',phonetics:[{text:'/ˈ'+t+'/',audio:'https://audio.test/'+t+'.mp3'}],
      meanings:[{partOfSpeech:'noun',definitions:[{definition:'definition of '+t}]}]}];
    if(u.includes('mymemory'))return {responseData:{translatedText:'翻译-'+t}};
    return {};
  };
  window.fetch=input=>{
    const u=String(input&&input.url||input);
    if(u.includes('/api/lookup')&&!probe.useApi)return new Promise(resolve=>setTimeout(()=>resolve({ok:false,status:404,json:async()=>null}),5));
    const t=termOf(u);
    probe.calls.push(u);probe.active++;probe.max=Math.max(probe.max,probe.active);
    const respond=()=>{probe.active--;
      if(probe.mode==='fail'&&!u.includes('/api/lookup'))return {ok:false,status:500,json:async()=>null};
      return {ok:true,status:200,json:async()=>dataFor(u,t)};};
    if(probe.delayed.has(t))return new Promise(resolve=>{(probe.pending[t]=probe.pending[t]||[]).push(()=>resolve(respond()));});
    return new Promise(resolve=>setTimeout(()=>resolve(respond()),20));
  };
})();`;

class CDP {
  constructor(ws){
    this.ws=ws;this.id=0;this.pending=new Map();this.sessionId=null;
    ws.addEventListener('message',event=>{
      const msg=JSON.parse(event.data);
      const waiter=msg.id&&this.pending.get(msg.id);
      if(!waiter)return;
      this.pending.delete(msg.id);
      if(msg.error)waiter.reject(new Error(msg.error.message));else waiter.resolve(msg.result);
    });
  }
  send(method,params={},sessionId=this.sessionId){
    const id=++this.id;
    return new Promise((resolve,reject)=>{
      this.pending.set(id,{resolve,reject});
      this.ws.send(JSON.stringify(sessionId?{id,method,params,sessionId}:{id,method,params}));
    });
  }
}

function staticServer(){
  const server=http.createServer((req,res)=>{
    if(!['GET','HEAD'].includes(req.method)){res.writeHead(405);res.end();return;}
    let name;
    try{name=decodeURIComponent(new URL(req.url,'http://localhost').pathname);}catch(_){res.writeHead(400);res.end();return;}
    const file=path.resolve(root,'.'+(name==='/'?'/index.html':name));
    if(!file.startsWith(root+path.sep)||name.includes('\\')||name.includes('\0')){res.writeHead(403);res.end();return;}
    fs.stat(file,(error,stat)=>{
      if(error||!stat.isFile()){res.writeHead(404);res.end('Not found');return;}
      res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Content-Length':stat.size,'Cache-Control':'no-store'});
      if(req.method==='HEAD')res.end();else fs.createReadStream(file).pipe(res);
    });
  });
  return new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve({server,port:server.address().port})));
}

async function launchChrome(){
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'wordisle-lookup-'));
  const child=spawn(CHROME,['--headless=new','--remote-debugging-port=0','--user-data-dir='+profile,
    '--no-first-run','--no-default-browser-check','--no-sandbox','--disable-gpu','--disable-extensions',
    '--disable-background-networking','--disable-sync','--mute-audio','about:blank'],{stdio:'ignore'});
  try{
    let wsUrl;
    for(let i=0;i<150&&!wsUrl;i++){
      await sleep(100);
      try{
        const lines=fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').trim().split(/\r?\n/);
        if(lines[0])wsUrl='ws://127.0.0.1:'+lines[0]+lines[1];
      }catch(_){}
    }
    if(!wsUrl)throw new Error('Chrome 未写出 DevToolsActivePort');
    const ws=new WebSocket(wsUrl);
    await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});
    const cdp=new CDP(ws);
    const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank'});
    const {sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
    cdp.sessionId=sessionId;
    await cdp.send('Page.enable');await cdp.send('Runtime.enable');
    await cdp.send('Page.addScriptToEvaluateOnNewDocument',{source:MOCK});
    return {child,profile,ws,cdp};
  }catch(error){try{child.kill();}catch(_){};throw error;}
}

test('自动查词：按缺失字段补全、保留手填、限并发、失败与改名删除保护',{timeout:180000,skip:CHROME?false:'未找到本机 Chrome/Edge'},async t=>{
  const {server,port}=await staticServer();
  const chrome=await launchChrome();
  const {cdp}=chrome;
  const evalJS=async expression=>{
    const result=await cdp.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
    if(result.exceptionDetails)throw new Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text||'页面脚本异常');
    return result.result.value;
  };
  const waitFor=async(fn,label,timeout=12000)=>{
    const start=Date.now();let last;
    while(Date.now()-start<timeout){
      try{last=await fn();if(last)return last;}catch(error){last=error.message||String(error);}
      await sleep(50);
    }
    throw new Error('等待超时：'+label+'；最后结果：'+(last instanceof Error?last.message:JSON.stringify(last)));
  };
  const navigate=async()=>{
    await cdp.send('Page.navigate',{url:'http://127.0.0.1:'+port+'/?t='+Date.now()});
    await waitFor(()=>evalJS("document.readyState==='complete' && !!document.querySelector('[data-act=\"authMode\"]')"),'首页登录页');
  };
  const register=async()=>{
    await evalJS("document.querySelector('[data-act=\"authMode\"]').click()");
    await waitFor(()=>evalJS('!!document.querySelector(\'form[data-form="reg"]\')'),'注册表单');
    await evalJS(`(()=>{const f=document.querySelector('form[data-form="reg"]');
      f.elements.namedItem('phone').value='13800138000';f.elements.namedItem('pw').value='test123456';
      f.elements.namedItem('pw2').value='test123456';f.requestSubmit();return true;})()`);
    await waitFor(()=>evalJS('!!document.querySelector("#composerInput")'),'登录后的首页');
  };
  const words=()=>evalJS(`new Promise((resolve,reject)=>{
    const req=indexedDB.open('bianbei-bianji',1);
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{const db=req.result,tx=db.transaction('kv','readonly'),get=tx.objectStore('kv').get('${DB_KEY}');
      get.onerror=()=>reject(get.error);
      get.onsuccess=()=>{db.close();const raw=get.result;
        resolve(JSON.parse(raw).words.map(w=>({id:w.id,term:w.term,meaning:w.meaning,posCn:w.posCn,phonetic:w.phonetic,audio:w.audio,targetMeaning:w.targetMeaning||'',targetPos:w.targetPos||''})));};};
  })`);
  const word=async term=>(await words()).find(w=>w.term===term);
  const probe=()=>evalJS(`({calls:window.__lookupProbe.calls.slice(),max:window.__lookupProbe.max,
    pending:Object.fromEntries(Object.entries(window.__lookupProbe.pending).map(([k,v])=>[k,v.length]))})`);
  const add=spec=>evalJS(`(()=>{document.querySelector('#composerInput').value=${JSON.stringify(spec)};
    document.querySelector('form[data-form="add"]').requestSubmit();return true;})()`);
  const openEdit=id=>evalJS(`document.querySelector('[data-act="edit"][data-id="${id}"]').click();true`);
  const openImport=async()=>{
    await evalJS("document.querySelector('[data-act=\"importWords\"]').click();true");
    await waitFor(()=>evalJS('!!document.querySelector(\'textarea[name="text"]\')'),'批量导入表单');
  };
  try{
    await navigate();await register();

    await t.test('新增：手填 meaning 仍补 phonetic/posCn/audio，且逐一保留手填字段',async()=>{
      await add('alpha|手填释义alpha');
      const w=await waitFor(async()=>{const w=await word('alpha');return w&&w.phonetic&&w.posCn&&w.audio&&w;} ,'alpha 补齐');
      assert.equal(w.meaning,'手填释义alpha');
      assert.equal(w.posCn,'名词');
      assert.equal(w.phonetic,'/ˈalpha/');
      assert.equal(w.audio,'https://audio.test/alpha.mp3');
      assert.equal(w.targetMeaning,'');assert.equal(w.targetPos,'');
      const calls=(await probe()).calls.filter(u=>u.includes('alpha'));
      assert.equal(calls.length,2,'回退路径只查两个仍支持跨域的接口');
    });

    await t.test('编辑页：字段完整时明确提示且不请求；仍只补空字段',async()=>{
      const w=await word('alpha');
      await openEdit(w.id);
      await waitFor(()=>evalJS('!!document.querySelector(\'[data-act="lookup"]\')'),'编辑弹层');
      const before=(await probe()).calls.length;
      await evalJS('document.querySelector(\'[data-act="lookup"]\').click();true');
      await waitFor(()=>evalJS("document.querySelector('#toast').textContent.includes('已完整')"),'完整提示');
      assert.equal((await probe()).calls.length,before,'完整词条不得发起请求');
      await evalJS('document.querySelector(\'.sheet [data-act="close"]\').click();true');
    });

    await t.test('同源接口：优先使用本机固定上游结果，不再直连第三方',async()=>{
      await evalJS('window.__lookupUseApi(true);true');
      const before=(await probe()).calls.length;
      await add('theta|手填theta');
      const w=await waitFor(async()=>{const x=await word('theta');return x&&x.phonetic&&x.posCn&&x.audio?x:null;},'theta 补齐');
      assert.equal(w.meaning,'手填theta');
      assert.equal(w.posCn,'名词');
      assert.equal(w.phonetic,'/api-theta/');
      assert.equal(w.audio,'https://audio.test/api-theta.mp3');
      const calls=(await probe()).calls.slice(before);
      assert.equal(calls.filter(u=>u.includes('theta')).length,1,'只请求同源接口');
      assert.ok(calls.some(u=>u.includes('/api/lookup?term=theta')));
      assert.ok(!calls.some(u=>u.includes('dictionaryapi')||u.includes('allorigins')||u.includes('mymemory')),'主路径不回退第三方');
      await evalJS('window.__lookupUseApi(false);true');
    });

    await t.test('批量导入：每个缺字段的新词各自查词，已有字段逐字段保留，并发受限',async()=>{
      await evalJS('window.__lookupResetMax();true');
      const before=(await probe()).calls.length;
      await openImport();
      const lines=['gammaa | 手填gammaa','deltaa','epsilon | 手填eps | /ɪ/ | | 名词'].join('\n');
      await evalJS(`(()=>{document.querySelector('textarea[name="text"]').value=${JSON.stringify(lines)};
        document.querySelector('form[data-form="words"]').requestSubmit();return true;})()`);
      const batch=await waitFor(async()=>{
        const ws=await words(),g=ws.find(w=>w.term==='gammaa'),d=ws.find(w=>w.term==='deltaa'),e=ws.find(w=>w.term==='epsilon');
        return g&&g.audio&&d&&d.meaning&&d.audio&&e&&e.audio?{g,d,e}:null;
      },'批量补齐');
      assert.equal(batch.g.meaning,'手填gammaa');assert.equal(batch.g.phonetic,'/ˈgammaa/');assert.equal(batch.g.posCn,'名词');
      assert.equal(batch.d.meaning,'翻译-deltaa');assert.equal(batch.d.phonetic,'/ˈdeltaa/');
      assert.equal(batch.e.meaning,'手填eps');assert.equal(batch.e.phonetic,'/ɪ/','手填音标不得覆盖');
      assert.equal(batch.e.posCn,'名词','手填词性不得覆盖');
      assert.equal(batch.e.audio,'https://dict.youdao.com/dictvoice?audio=epsilon&type=2','有释义时直接合成发音地址，无需为音频联网');
      const calls=(await probe()).calls.slice(before);
      assert.equal(calls.filter(u=>u.includes('gammaa')).length,2);
      assert.equal(calls.filter(u=>u.includes('deltaa')).length,2);
      assert.equal(calls.filter(u=>u.includes('epsilon')).length,0,'释义/音标/词性齐全的词不再联网');
      const {max}=await probe();
      assert.ok(max<=3,'同一时刻最多一个词的三接口请求，实际 '+max);
    });

    await t.test('查词返回前改名：不写入改名后的词条',async()=>{
      await evalJS("window.__lookupDelay('zeta');true");
      await add('zeta|手填zeta');
      await waitFor(async()=>{const p=await probe();return p.pending.zeta===2;},'zeta 请求挂起');
      const w=await word('zeta');
      await openEdit(w.id);
      await evalJS(`(()=>{const f=document.querySelector('form[data-form="edit"]');
        f.elements.namedItem('term').value='omega';f.requestSubmit();return true;})()`);
      await waitFor(async()=>{const ws=await words();return !ws.some(w=>w.term==='zeta')&&ws.some(w=>w.term==='omega');},'改名保存');
      await evalJS("window.__lookupRelease('zeta');true");
      await sleep(300);
      const renamed=await word('omega');
      assert.equal(renamed.meaning,'手填zeta');
      assert.equal(renamed.phonetic,'','改名后不得写入旧词的查词结果');
      assert.equal(renamed.posCn,'');
      assert.equal(renamed.audio,'');
    });

    await t.test('查词返回前删除：不复活、不报错',async()=>{
      await evalJS("window.__lookupDelay('kappa');true");
      await add('kappa|手填kappa');
      await waitFor(async()=>{const p=await probe();return p.pending.kappa===2;},'kappa 请求挂起');
      const w=await word('kappa');
      await openEdit(w.id);
      await evalJS('window.confirm=()=>true;document.querySelector(\'.sheet [data-act="delete"]\').click();true');
      await waitFor(async()=>!(await words()).some(w=>w.term==='kappa'),'删除词条');
      await evalJS("window.__lookupRelease('kappa');true");
      await sleep(300);
      assert.equal((await words()).some(w=>w.term==='kappa'),false,'删除后不得被查词结果复活');
    });

    await t.test('查词失败保留手填字段；编辑页重查仍只补空字段',async()=>{
      await evalJS('window.__lookupFail(true);true');
      await add('lambda|手填保留');
      await waitFor(()=>evalJS("document.querySelector('#toast').textContent.includes('未取得')"),'失败提示');
      let w=await word('lambda');
      assert.equal(w.meaning,'手填保留');
      assert.equal(w.phonetic,'');assert.equal(w.posCn,'');assert.equal(w.audio,'');
      await evalJS('window.__lookupFail(false);true');
      await openEdit(w.id);
      await evalJS('document.querySelector(\'[data-act="lookup"]\').click();true');
      await waitFor(async()=>{const x=await word('lambda');return x.phonetic&&x.posCn&&x.audio;},'失败后重查补齐');
      w=await word('lambda');
      assert.equal(w.meaning,'手填保留');
      const before=(await probe()).calls.length;
      await evalJS('document.querySelector(\'[data-act="lookup"]\').click();true');
      await waitFor(()=>evalJS("document.querySelector('#toast').textContent.includes('已完整')"),'完整提示');
      assert.equal((await probe()).calls.length,before,'完整后不得重复请求');
      await evalJS('document.querySelector(\'.sheet [data-act="close"]\').click();true');
    });

    await t.test('查词进行中手填的字段不被返回结果覆盖',async()=>{
      await evalJS("window.__lookupDelay('sigma');true");
      await add('sigma');
      await waitFor(async()=>{const p=await probe();return p.pending.sigma===2;},'sigma 请求挂起');
      const w=await word('sigma');
      await openEdit(w.id);
      await evalJS(`(()=>{const f=document.querySelector('form[data-form="edit"]');
        f.elements.namedItem('meaning').value='手填后来';f.elements.namedItem('phonetic').value='/s/';f.requestSubmit();return true;})()`);
      await waitFor(async()=>{const x=await word('sigma');return x.meaning==='手填后来'&&x.phonetic==='/s/';},'手填保存');
      await evalJS("window.__lookupRelease('sigma');true");
      await waitFor(async()=>{const x=await word('sigma');return x.posCn&&x.audio;},'其余空字段补齐');
      const x=await word('sigma');
      assert.equal(x.meaning,'手填后来');assert.equal(x.phonetic,'/s/');
      assert.equal(x.posCn,'名词');assert.equal(x.audio,'https://audio.test/sigma.mp3');
    });
  } finally {
    try{chrome.ws.close();}catch(_){}
    const exited=chrome.child.exitCode!==null?Promise.resolve():new Promise(resolve=>{
      const timer=setTimeout(resolve,5000);chrome.child.once('exit',()=>{clearTimeout(timer);resolve();});chrome.child.kill();
    });
    await exited;
    server.close();
    try{fs.rmSync(chrome.profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});}catch(_){}
  }
});
