'use strict';
// 定向验收：P2 界面功能（内置离线词典、高频核心词本、CSV/Anki 导出、自由自测、
// 深色模式、本地学习提醒）。使用本机 Chrome/Edge 无头实例 + 本地静态站点 + 失败态 fetch 夹具，
// 不访问外网、不写入真实用户词库；全程验证自由自测不修改数据库。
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
const types={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.json':'application/json; charset=utf-8'};
// 所有在线查词请求一律失败并记录：内置词本已覆盖的词不应发起任何网络请求。
const MOCK=String.raw`(()=>{const calls=[];window.__fetchCalls=calls;
  window.fetch=input=>{const u=String(input&&input.url||input);calls.push(u);
    return Promise.resolve({ok:false,status:503,json:async()=>null});};})();`;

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
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'bianbei-p2-'));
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

test('P2 界面：离线词典、高频核心词本、词表导出、自测、深色模式与本地提醒',{timeout:180000,skip:CHROME?false:'未找到本机 Chrome/Edge'},async()=>{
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
  const key=key=>evalJS(`document.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(key)},bubbles:true,cancelable:true}));true`);
  const textOf=selector=>evalJS(`(document.querySelector(${JSON.stringify(selector)})?.textContent||'')`);
  const readDb=()=>evalJS(`new Promise((resolve,reject)=>{
    const req=indexedDB.open('bianbei-bianji',1);
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{const db=req.result,tx=db.transaction('kv','readonly'),get=tx.objectStore('kv').get('${DB_KEY}');
      get.onerror=()=>reject(get.error);
      get.onsuccess=()=>{db.close();resolve(get.result);};};
  })`);
  const words=async()=>JSON.parse(await readDb()).words.map(w=>({id:w.id,term:w.term,meaning:w.meaning,posCn:w.posCn,phonetic:w.phonetic,audio:w.audio}));
  const word=async term=>(await words()).find(w=>w.term===term);
  try{
    chrome=await launchChrome();cdp=chrome.cdp;
    await cdp.send('Page.navigate',{url:'http://127.0.0.1:'+port+'/?t='+Date.now()});
    await waitFor(()=>evalJS("document.readyState==='complete' && !!document.querySelector('[data-act=\"authMode\"]')"),'登录页');
    await evalJS("document.querySelector('[data-act=\"authMode\"]').click();true");
    await waitFor(()=>evalJS('!!document.querySelector(\'form[data-form="reg"]\')'),'注册表单');
    await evalJS(`(()=>{const f=document.querySelector('form[data-form="reg"]');
      f.elements.namedItem('phone').value='13800138000';f.elements.namedItem('pw').value='test123456';
      f.elements.namedItem('pw2').value='test123456';f.requestSubmit();return true;})()`);
    await waitFor(()=>evalJS('!!document.querySelector("#composerInput")'),'注册后首页');

    // 1. 内置离线词典：词本收录的词无需联网即可补全释义/词性/音标并合成发音地址
    await evalJS(`(()=>{document.querySelector('#composerInput').value='abandon';
      document.querySelector('form[data-form="add"]').requestSubmit();return true;})()`);
    const abandon=await waitFor(async()=>{const w=await word('abandon');return w&&w.meaning&&w.posCn&&w.phonetic&&w.audio?w:null;},'离线词典补全 abandon');
    assert.match(abandon.meaning,/放弃/);
    assert.equal(abandon.posCn,'动词 / 名词');
    assert.ok(abandon.phonetic.length>0,'内置词本应带音标');
    assert.equal(abandon.audio,'https://dict.youdao.com/dictvoice?audio=abandon&type=2');
    await waitFor(()=>evalJS("document.querySelector('#toast').textContent.includes('内置离线词典')"),'离线词典提示');
    assert.equal(await evalJS('window.__fetchCalls.filter(u=>u.includes("abandon")).length'),0,'内置词本已覆盖的词不发起网络请求');

    // 2. 高频核心词本（虚拟词本，按词频取前 2000 词）
    assert.equal(await evalJS('typeof window.WordbookCatalog'),'object','离线查词已懒加载词本资源');
    await evalJS("document.querySelector('[data-act=\"wordbooks\"]').click();true");
    await waitFor(()=>evalJS('!!document.querySelector(\'form[data-form="wordbook"]\')'),'词本弹层');
    const bookInfo=await evalJS(`(()=>{const sel=document.querySelector('form[data-form="wordbook"]').elements.book;
      return {count:sel.options.length,first:sel.options[0].value,firstText:sel.options[0].textContent,last:sel.options[sel.options.length-1].value};})()`);
    assert.equal(bookInfo.count,7);
    assert.equal(bookInfo.first,'core');
    assert.match(bookInfo.firstText,/高频核心词.*2000 词/);
    assert.equal(bookInfo.last,'toefl');
    await evalJS(`(()=>{const f=document.querySelector('form[data-form="wordbook"]');f.elements.limit.value='20';f.elements.limit.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
    await waitFor(()=>evalJS("document.querySelector('#wordbookPreview').textContent.includes('本次添加 20 词')"),'核心词本 20 词预览');
    assert.match(await textOf('#wordbookPreview'),/本词本 2000 词/);
    await evalJS("document.querySelector('form[data-form=\"wordbook\"] button[type=\"submit\"]').click();true");
    await waitFor(async()=>{const ws=await words();return ws.length===21 && await evalJS('!document.querySelector(\'form[data-form="wordbook"]\')');},'核心词本导入 20 词');
    const terms=(await words()).map(w=>w.term);
    assert.ok(terms.includes('the')&&terms.includes('be'),'核心词本按词频靠前的词导入');
    await evalJS("document.querySelector('[data-act=\"wordbooks\"]').click();true");
    await waitFor(()=>evalJS('!!document.querySelector(\'form[data-form="wordbook"]\')'),'再次打开词本弹层');
    await waitFor(()=>evalJS("document.querySelector('#wordbookPreview').textContent.includes('已收录 21 词')"),'核心词本去重预览');
    await key('Escape');
    await waitFor(()=>evalJS('!document.querySelector(".sheet")'),'关闭词本弹层');

    // 3. CSV / Anki 导出入口与导出内容
    await evalJS("location.hash='#/me';true");
    await waitFor(()=>evalJS('!!document.querySelector(\'[data-act="exportWords"]\')'),'我的页面');
    assert.equal(await evalJS('typeof window.WordExport.toCsv'),'function');
    assert.equal(await evalJS('typeof window.WordExport.toAnkiTsv'),'function');
    const exportInfo=await evalJS(`(async()=>{
      const raw=await new Promise((res,rej)=>{const r=indexedDB.open('bianbei-bianji',1);r.onsuccess=()=>{const db=r.result,tx=db.transaction('kv','readonly'),g=tx.objectStore('kv').get('${DB_KEY}');g.onsuccess=()=>{db.close();res(g.result);};};});
      const db=JSON.parse(raw),ws=window.Wordisle.wordsOf(db,db.session),E=window.Wordisle;
      const csv=window.WordExport.toCsv(ws,E.learningFields),tsv=window.WordExport.toAnkiTsv(ws,E.learningFields);
      return {csvLines:csv.split('\\r\\n').filter(Boolean).length,tsvLines:tsv.split('\\n').filter(Boolean).length,hasAbandon:csv.includes('abandon,'),tsvCols:tsv.split('\\n')[0].split('\\t').length,bom:csv.charCodeAt(0)===0xFEFF};
    })()`);
    assert.equal(exportInfo.csvLines,22,'表头 + 21 个词条');
    assert.equal(exportInfo.tsvLines,21);
    assert.ok(exportInfo.hasAbandon);
    assert.equal(exportInfo.tsvCols,5);
    assert.ok(exportInfo.bom,'CSV 带 BOM 便于 Excel 识别 UTF-8');
    await evalJS("document.querySelector('[data-act=\"exportWords\"]').click();true");
    await waitFor(()=>evalJS('!!document.querySelector(\'[data-act="exportCsv"]\')'),'导出词表弹层');
    assert.match(await textOf('.sheet'),/Anki/);
    await evalJS("document.querySelector('[data-act=\"exportCsv\"]').click();true");
    await waitFor(()=>evalJS("document.querySelector('#toast').textContent.includes('已请求下载词表')"),'CSV 导出提示');
    await evalJS("document.querySelector('.sheet [data-act=\"close\"]').click();true");
    await waitFor(()=>evalJS('!document.querySelector(".sheet")'),'关闭导出弹层');

    // 4. 深色模式：立即生效、本地保存、重载后保持
    assert.equal(await evalJS('getComputedStyle(document.body).backgroundColor'),'rgb(245, 239, 227)');
    await evalJS("document.querySelector('[data-act=\"theme\"]').click();true");
    await waitFor(()=>evalJS("document.documentElement.dataset.theme==='dark'"),'切换到深色模式');
    assert.equal(await evalJS("localStorage.getItem('bianbei.theme')"),'dark');
    assert.equal(await evalJS('getComputedStyle(document.body).backgroundColor'),'rgb(23, 20, 15)');
    assert.match(await textOf('[data-act="theme"]'),/已开启/);
    await cdp.send('Page.navigate',{url:'http://127.0.0.1:'+port+'/?r='+Date.now()+'#/me'});
    await waitFor(()=>evalJS("document.readyState==='complete' && !!document.querySelector('[data-act=\"theme\"]')"),'重载后的我的页面');
    assert.equal(await evalJS("document.documentElement.dataset.theme"),'dark');
    assert.equal(await evalJS('getComputedStyle(document.body).backgroundColor'),'rgb(23, 20, 15)');
    await evalJS("document.querySelector('[data-act=\"theme\"]').click();true");
    await waitFor(()=>evalJS("document.documentElement.dataset.theme==='light'"),'切回浅色模式');
    assert.equal(await evalJS("localStorage.getItem('bianbei.theme')"),'light');

    // 5. 本地学习提醒：保存设置，到点且有任务时在页面内提醒，每天最多一次
    await evalJS("location.hash='#/home';true");
    await waitFor(()=>evalJS('!!document.querySelector("#composerInput")'),'回到首页');
    if(await evalJS('!!document.querySelector(\'[data-act="seal"]\')')){
      await evalJS("document.querySelector('[data-act=\"seal\"]').click();true");
      await waitFor(()=>evalJS('!document.querySelector(\'[data-act="seal"]\')'),'封关剩余词');
    }
    await evalJS("location.hash='#/me';true");
    await waitFor(()=>evalJS('!!document.querySelector(\'[data-act="reminder"]\')'),'提醒入口');
    await evalJS("document.querySelector('[data-act=\"reminder\"]').click();true");
    await waitFor(()=>evalJS('!!document.querySelector(\'form[data-form="reminder"]\')'),'提醒表单');
    assert.match(await textOf('form[data-form="reminder"]'),/每天最多提醒一次/);
    await evalJS(`(()=>{const f=document.querySelector('form[data-form="reminder"]');
      f.elements.namedItem('enabled').checked=true;f.elements.namedItem('time').value='00:00';f.requestSubmit();return true;})()`);
    await waitFor(()=>evalJS("document.querySelector('[data-act=\"reminder\"]')?.textContent.includes('每天 00:00')"),'提醒设置显示');
    const savedReminder=JSON.parse(await evalJS("localStorage.getItem('bianbei.reminder')"));
    assert.equal(savedReminder.enabled,true);assert.equal(savedReminder.time,'00:00');assert.equal(savedReminder.last_on,'');
    await evalJS("window.dispatchEvent(new Event('focus'));true");
    await waitFor(()=>evalJS("document.querySelector('#toast').textContent.includes('学习提醒')"),'本地提醒触发');
    assert.match(await textOf('#toast'),/边贝边记提醒/);
    const reminded=JSON.parse(await evalJS("localStorage.getItem('bianbei.reminder')"));
    assert.ok(reminded.last_on,'提醒触发后记录当天已提醒');
    await evalJS("document.querySelector('[data-act=\"reminder\"]').click();true");
    await waitFor(()=>evalJS('!!document.querySelector(\'form[data-form="reminder"]\')'),'再次打开提醒表单');
    await evalJS(`(()=>{const f=document.querySelector('form[data-form="reminder"]');f.elements.namedItem('enabled').checked=false;f.requestSubmit();return true;})()`);
    await waitFor(()=>evalJS("document.querySelector('[data-act=\"reminder\"]')?.textContent.includes('未开启')"),'提醒已关闭');

    // 6. 自由自测：只操作内存，不写入数据库
    const beforeQuiz=await readDb();
    await evalJS("location.hash='#/all';true");
    await waitFor(()=>evalJS('!!document.querySelector("#allSearch")'),'单词页');
    await evalJS(`(()=>{const el=document.querySelector('#allSearch');el.value='abandon';el.dispatchEvent(new Event('input',{bubbles:true}));return true;})()`);
    await waitFor(()=>evalJS("document.querySelector('#allCount').textContent==='共 1 个词'"),'筛选 abandon');
    await evalJS("document.querySelector('[data-act=\"quiz\"]').click();true");
    await waitFor(()=>evalJS('!!document.querySelector(\'form[data-form="quizStart"]\')'),'自测设置弹层');
    assert.match(await textOf('.sheet'),/共 1 词/);
    await evalJS(`(()=>{const f=document.querySelector('form[data-form="quizStart"]');
      f.elements.namedItem('mode').value='d1';f.elements.namedItem('count').value='all';f.requestSubmit();return true;})()`);
    await waitFor(()=>evalJS("location.hash==='#/quiz' && !!document.querySelector('.word-card')"),'进入自测');
    assert.match(await textOf('.word-card'),/abandon/);
    assert.match(await textOf('.word-card .pill'),/看英文想中文/);
    await key(' ');
    await waitFor(()=>evalJS('!!document.querySelector(\'[data-act="quizSelf"][data-ok="0"]\')'),'空格显示自测答案');
    await key('1');
    await waitFor(()=>evalJS('!!document.querySelector(".feedback-no")'),'自测判错');
    await key('Enter');
    await waitFor(()=>evalJS("!!document.querySelector('.word-card .pill') && document.querySelector('.word-card .pill').textContent.includes('重来')"),'错题轮转重来');
    await key(' ');
    await waitFor(()=>evalJS('!!document.querySelector(\'[data-act="quizSelf"][data-ok="1"]\')'),'再次显示答案');
    await key('2');
    await waitFor(()=>evalJS('!!document.querySelector(".feedback-ok")'),'重试答对');
    assert.match(await textOf('.word-card'),/重试/);
    await key('Enter');
    await waitFor(()=>evalJS("document.querySelector('.done-wrap')?.textContent.includes('自测完成')"),'自测结果页');
    assert.match(await textOf('.done-stats'),/0 \/ 1/);
    assert.match(await textOf('.done-wrap'),/没记住的词（1）/);
    assert.equal(await readDb(),beforeQuiz,'自测不写入数据库');
    await evalJS("document.querySelector('[data-act=\"quizRestart\"]').click();true");
    await waitFor(()=>evalJS("!!document.querySelector('.word-card .pill') && document.querySelector('.word-card .pill').textContent.includes('看英文想中文')"),'再测一轮');
    await key(' ');
    await waitFor(()=>evalJS('!!document.querySelector(\'[data-act="quizSelf"][data-ok="1"]\')'),'再测显示答案');
    await key('2');
    await waitFor(()=>evalJS('!!document.querySelector(".feedback-ok")'),'再测答对');
    await key('Enter');
    await waitFor(()=>evalJS("document.querySelector('.done-wrap')?.textContent.includes('自测完成')"),'再测结果页');
    assert.match(await textOf('.done-stats'),/1 \/ 1/);
    assert.equal(await readDb(),beforeQuiz,'自测全程不写入数据库');
    await evalJS("document.querySelector('[data-act=\"quizBack\"]').click();true");
    await waitFor(()=>evalJS("location.hash==='#/all' && !!document.querySelector('[data-act=\"quiz\"]')"),'返回单词页');

    // 7. 中→英默写自测：错误反馈、忽略大小写重试、结果页
    await evalJS("document.querySelector('[data-act=\"quiz\"]').click();true");
    await waitFor(()=>evalJS('!!document.querySelector(\'form[data-form="quizStart"]\')'),'再次打开自测设置');
    await evalJS(`(()=>{const f=document.querySelector('form[data-form="quizStart"]');
      f.elements.namedItem('mode').value='d2';f.elements.namedItem('count').value='all';f.requestSubmit();return true;})()`);
    await waitFor(()=>evalJS("location.hash==='#/quiz' && !!document.querySelector('form[data-form=\"quizAnswer\"]')"),'进入中→英默写');
    assert.match(await textOf('.word-card'),/看中文默写英文/);
    assert.match(await textOf('.word-card'),/放弃/);
    assert.ok(await evalJS("document.activeElement===document.querySelector('form[data-form=\"quizAnswer\"] input[name=\"ans\"]')"),'默写输入框自动聚焦');
    await evalJS(`(()=>{const f=document.querySelector('form[data-form="quizAnswer"]');f.elements.namedItem('ans').value='wrongword';f.requestSubmit();return true;})()`);
    await waitFor(()=>evalJS('!!document.querySelector(".feedback-no")'),'默写错误反馈');
    assert.match(await textOf('.word-card'),/wrongword/);
    await key('Enter');
    await waitFor(()=>evalJS('!!document.querySelector(\'form[data-form="quizAnswer"]\')'),'错题重来默写');
    await evalJS(`(()=>{const f=document.querySelector('form[data-form="quizAnswer"]');f.elements.namedItem('ans').value='Abandon ';f.requestSubmit();return true;})()`);
    await waitFor(()=>evalJS('!!document.querySelector(".feedback-ok")'),'默写答对（忽略大小写与首尾空格）');
    await key('Enter');
    await waitFor(()=>evalJS("document.querySelector('.done-wrap')?.textContent.includes('自测完成')"),'默写结果页');
    assert.match(await textOf('.done-stats'),/0 \/ 1/);
    assert.match(await textOf('.done-stats'),/重试次数/);
    assert.equal(await readDb(),beforeQuiz,'自测不改变任何存储数据');
    await evalJS("document.querySelector('[data-act=\"quizBack\"]').click();true");
    await waitFor(()=>evalJS("location.hash==='#/all'"),'结束自测返回');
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
