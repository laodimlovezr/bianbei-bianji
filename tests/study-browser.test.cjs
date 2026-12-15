'use strict';
// 定向验收：D3 听写页的发音兜底与异步语音列表。
// 使用本机 Chrome/Edge 无头实例 + 本地静态站点 + 共享引擎生成的有效 v5 数据；
// 语音接口由页面内夹具接管，不访问外网、不写入真实用户词库。无浏览器时跳过。
const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawn}=require('node:child_process');
const E=require('../engine.js');

const root=path.join(__dirname,'..');
const DB_KEY=E.DB_KEY;
const CHROME=[process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].filter(Boolean)
  .find(p=>{try{return fs.statSync(p).isFile();}catch(_){return false;}});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const types={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.json':'application/json; charset=utf-8'};

function d3Database(){
  let raw=null;const storage={getItem:()=>raw,setItem:(k,v)=>{raw=v;}};
  let today='2026-12-30';
  const store=new E.Store(storage,()=>today);
  store.register({id:'u-d3',phone:'13800000000',salt:'salt',hash:'plain:hash',name:'t',created:today});
  store.addWords([{term:'apple',meaning:'苹果',posCn:'名词',phonetic:'/ˈæpəl/',example:'An apple a day.',audio:''}]);
  store.editWord(store.value.words[0].id,{key:true});
  store.seal(1);
  const drain=answer=>{while(store.value.studies['u-d3'].phase!=='summary'){const s=store.value.studies['u-d3'];if(s.phase==='ask')store.answer(answer);else store.next();}store.finishStudy();};
  store.startStage(1,1);drain({ok:true});
  today='2026-12-31';
  store.startStage(1,2);drain({answer:'apple',pos:'名词'});
  today='2027-01-01';
  store.startStage(1,3);
  assert.equal(store.value.studies['u-d3'].mode,'d3');
  return store.value;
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

async function launchChrome(){
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'bianbei-study-'));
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
    return {child,profile,ws,cdp};
  }catch(error){try{child.kill();}catch(_){};throw error;}
}

test('D3 听写：等待异步语音列表并优先英语音色；无发音时可显示中文提示并正常判题',{timeout:120000,skip:CHROME?false:'未找到本机 Chrome/Edge'},async()=>{
  const {server,port}=await staticServer();
  let chrome,cdp;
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
  try{
    chrome=await launchChrome();
    cdp=chrome.cdp;
    await cdp.send('Page.navigate',{url:'http://127.0.0.1:'+port+'/?t='+Date.now()});
    await waitFor(()=>evalJS("document.readyState==='complete' && !!document.querySelector('[data-act=\"authMode\"]')"),'首页登录页');
    await evalJS(`localStorage.setItem(${JSON.stringify(DB_KEY)},${JSON.stringify(JSON.stringify(d3Database()))});true`);
    await cdp.send('Page.navigate',{url:'http://127.0.0.1:'+port+'/?t='+Date.now()});
    await waitFor(()=>evalJS('!!document.querySelector(\'[data-act="today"]\')'),'恢复登录与今日入口');
    await evalJS("document.querySelector('[data-act=\"today\"]').click();true");
    await waitFor(()=>evalJS('!!document.querySelector(".listen-btn")'),'D3 听写页');
    const initial=await evalJS('document.querySelector(".word-card").textContent');
    assert.match(initial,/听发音写英文 \+ 词性/);
    assert.ok(!initial.includes('苹果'),'作答前不得显示中文词义');
    assert.ok(!initial.includes('apple'),'作答前不得显示英文答案');
    assert.equal(await evalJS('!!document.querySelector(\'[data-act="d3hint"]\')'),true,'应提供发音不可用的中文提示入口');

    // 语音列表初始为空，稍后通过 voiceschanged 异步到达；应等待并选择 en-US。
    await evalJS(`(()=>{window.__spoken=[];let voices=[];const listeners=[];
      const fake={getVoices:()=>voices,speaking:false,pending:false,cancel(){},
        addEventListener(type,fn){if(type==='voiceschanged')listeners.push(fn);},
        removeEventListener(type,fn){const i=listeners.indexOf(fn);if(i>=0)listeners.splice(i,1);},
        speak(utterance){window.__spoken.push({text:utterance.text,lang:utterance.lang,voice:utterance.voice&&utterance.voice.name});setTimeout(()=>utterance.onend&&utterance.onend(),10);}};
      Object.defineProperty(window,'speechSynthesis',{value:fake,configurable:true});
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text;this.lang='';this.voice=null;this.rate=1;}};
      setTimeout(()=>{voices=[{name:'Chinese',lang:'zh-CN'},{name:'US English',lang:'en-US'}];listeners.slice().forEach(fn=>fn());},80);
      return true;})()`);
    await evalJS("document.querySelector('.listen-btn').click();true");
    const spoken=await waitFor(async()=>{const list=await evalJS('window.__spoken');return list.length?list:null;},'朗读调用');
    assert.deepEqual(spoken[0],{text:'apple',lang:'en-US',voice:'US English'});

    await evalJS("document.querySelector('[data-act=\"d3hint\"]').click();true");
    await waitFor(()=>evalJS('document.querySelector(".word-card").textContent.includes("已显示中文提示")'),'中文提示显示');
    const hinted=await evalJS('document.querySelector(".word-card").textContent');
    assert.ok(hinted.includes('苹果'),'提示应显示中文词义');
    assert.equal(await evalJS('!!document.querySelector(\'[data-act="d3hint"]\')'),false,'显示提示后不再重复出现入口');

    await evalJS(`(()=>{const f=document.querySelector('form[data-form="answer"]');
      f.elements.namedItem('ans').value='apple';f.elements.namedItem('pos').value='名词';f.requestSubmit();return true;})()`);
    await waitFor(()=>evalJS('!!document.querySelector(".feedback-ok")'),'D3 反馈');
    assert.match(await evalJS('document.querySelector(".word-card").textContent'),/答对了/);
  } finally {
    if(chrome){
      try{chrome.ws.close();}catch(_){}
      const exited=chrome.child.exitCode!==null?Promise.resolve():new Promise(resolve=>{
        const timer=setTimeout(resolve,5000);chrome.child.once('exit',()=>{clearTimeout(timer);resolve();});chrome.child.kill();
      });
      await exited;
      try{fs.rmSync(chrome.profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});}catch(_){}
    }
    server.closeAllConnections?.();
    server.close();
  }
});
