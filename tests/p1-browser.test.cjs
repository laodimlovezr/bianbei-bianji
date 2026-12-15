'use strict';
// 定向验收：P1 界面功能（词本懒加载、错词专项、词表筛选/排序、单词详情、
// 撤销删除、修改密码、统计热力图与预测、键盘快捷键）。
// 使用本机 Chrome/Edge 无头实例 + 本地静态站点 + 内存夹具，不访问外网、不写入真实用户词库。
const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawn}=require('node:child_process');

const root=path.join(__dirname,'..');
const CHROME=[process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].filter(Boolean)
  .find(p=>{try{return fs.statSync(p).isFile();}catch(_){return false;}});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const types={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.json':'application/json; charset=utf-8'};
const MOCK=String.raw`window.fetch=()=>Promise.resolve({ok:false,status:503,json:async()=>null});`;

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
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'bianbei-p1-'));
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

test('P1 界面：懒加载词本、错词专项、筛选排序、详情、撤销删除、修改密码、统计与快捷键',{timeout:180000,skip:CHROME?false:'未找到本机 Chrome/Edge'},async()=>{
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
  try{
    chrome=await launchChrome();cdp=chrome.cdp;
    await cdp.send('Page.navigate',{url:'http://127.0.0.1:'+port+'/?t='+Date.now()});
    await waitFor(()=>evalJS("document.readyState==='complete' && !!document.querySelector('[data-act=\"authMode\"]')"),'登录页');
    assert.equal(await evalJS('typeof window.WordbookCatalog'),'undefined','启动时不应加载 1.6MB 词本目录');
    await evalJS("document.querySelector('[data-act=\"authMode\"]').click();true");
    await waitFor(()=>evalJS('!!document.querySelector(\'form[data-form="reg"]\')'),'注册表单');
    await evalJS(`(()=>{const f=document.querySelector('form[data-form="reg"]');
      f.elements.namedItem('phone').value='13800138000';f.elements.namedItem('pw').value='test123456';
      f.elements.namedItem('pw2').value='test123456';f.requestSubmit();return true;})()`);
    await waitFor(()=>evalJS('!!document.querySelector("#composerInput")'),'注册后首页');

    // 1. 词本目录懒加载
    await evalJS("document.querySelector('[data-act=\"wordbooks\"]').click();true");
    await waitFor(()=>evalJS('!!document.querySelector(\'form[data-form="wordbook"]\')'),'词本弹层');
    assert.equal(await evalJS('typeof window.WordbookCatalog'),'object');
    assert.equal(await evalJS('document.querySelector(\'form[data-form="wordbook"]\').elements.book.options.length'),7);
    assert.equal(await evalJS('document.querySelector(\'form[data-form="wordbook"]\').elements.book.options[0].value'),'core');
    await key('Escape');
    await waitFor(()=>evalJS('!document.querySelector(".sheet")'),'Esc 关闭词本弹层');

    // 2. 录词、封关、D1 快捷键作答
    for(const spec of ['alpha | 阿尔法 | 名词','bravo | 布拉沃 | 名词','charlie | 查理 | 名词']){
      await evalJS(`(()=>{document.querySelector('#composerInput').value=${JSON.stringify(spec)};
        document.querySelector('form[data-form="add"]').requestSubmit();return true;})()`);
      await sleep(80);
    }
    await waitFor(()=>evalJS("document.querySelectorAll('.word-row').length===3"),'录入 3 个词');
    await waitFor(()=>evalJS('!!document.querySelector(\'[data-act="seal"]\')'),'封关入口');
    await evalJS("document.querySelector('[data-act=\"seal\"]').click();true");
    await waitFor(()=>evalJS('!!document.querySelector(\'[data-act="today"]\') && !document.querySelector(\'[data-act="today"]\').disabled'),'今日入口可用');
    await evalJS("document.querySelector('[data-act=\"today\"]').click();true");
    await waitFor(()=>evalJS('!!document.querySelector(\'[data-act="reveal"]\')'),'D1 题目');
    await key(' ');
    await waitFor(()=>evalJS('!!document.querySelector(\'[data-act="self"][data-ok="0"]\')'),'空格显示答案');
    await key('1');
    await waitFor(()=>evalJS('!!document.querySelector(".feedback-no")'),'按 1 判为不认识');
    await key('Enter');
    await waitFor(()=>evalJS('!!document.querySelector(\'[data-act="reveal"]\')'),'Enter 进入下一题');
    for(let i=0;i<3;i++){
      await key(' ');
      await waitFor(()=>evalJS('!!document.querySelector(\'[data-act="self"][data-ok="1"]\')'),'显示答案');
      await key('2');
      await waitFor(()=>evalJS('!!document.querySelector(".feedback-ok")'),'按 2 判为认识');
      await key('Enter');
      await waitFor(()=>evalJS('!!document.querySelector(\'[data-act="reveal"]\') || !!document.querySelector(\'[data-act="finish"]\')'),'继续或结算');
    }
    await waitFor(()=>evalJS('!!document.querySelector(\'[data-act="finish"]\')'),'结算按钮');
    await evalJS("document.querySelector('[data-act=\"finish\"]').click();true");
    await waitFor(()=>evalJS("location.hash==='#/home' && !!document.querySelector('[data-act=\"weak\"]')"),'首页错词专项入口');
    assert.match(await textOf('[data-act="weak"]'),/错词专项 · 1 词/);

    // 3. 错词专项练习（复习模式）
    await evalJS("document.querySelector('[data-act=\"weak\"]').click();true");
    await waitFor(()=>evalJS('!!document.querySelector(\'form[data-form="answer"]\')'),'错词专项题目');
    assert.match(await textOf('.progress-note'),/复习/);
    assert.match(await textOf('.word-card .pill'),/看中文默写英文/);
    await evalJS(`(()=>{const f=document.querySelector('form[data-form="answer"]');
      f.elements.namedItem('ans').value='alpha';f.requestSubmit();return true;})()`);
    await waitFor(()=>evalJS('!!document.querySelector(".feedback-ok")'),'错词专项答对');
    assert.match(await textOf('.word-card'),/下次复习/);
    await key('Enter');
    await waitFor(()=>evalJS('!!document.querySelector(\'[data-act="finish"]\')'),'错词专项结算');
    await evalJS("document.querySelector('[data-act=\"finish\"]').click();true");
    await waitFor(()=>evalJS("location.hash==='#/home'"),'返回首页');

    // 4. 词表筛选、排序、详情
    await evalJS("location.hash='#/all';true");
    await waitFor(()=>evalJS('!!document.querySelector("#wordStatus")'),'词表页');
    const statusOptions=await evalJS("Array.from(document.querySelectorAll('#wordStatus option')).map(o=>o.value)");
    assert.ok(statusOptions.includes('weak'));
    assert.equal(await evalJS('document.querySelectorAll("#wordSort option").length'),4);
    await evalJS(`(()=>{const el=document.querySelector('#wordStatus');el.value='weak';el.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
    await waitFor(()=>evalJS("document.querySelectorAll('#allRows .word-row').length===1"),'错词筛选');
    assert.match(await textOf('#allRows .word-row'),/alpha/);
    assert.match(await textOf('#allRows .word-row'),/错 1 次/);
    await evalJS(`(()=>{const el=document.querySelector('#wordStatus');el.value='all';el.dispatchEvent(new Event('change',{bubbles:true}));
      const sort=document.querySelector('#wordSort');sort.value='alpha';sort.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
    await waitFor(()=>evalJS("document.querySelectorAll('#allRows .word-row').length===3"),'全部词条');
    const order=await evalJS("Array.from(document.querySelectorAll('#allRows .term-link')).map(el=>el.textContent)");
    assert.deepEqual(order,['alpha','bravo','charlie']);
    await evalJS("document.querySelector('#allRows .term-link').click();true");
    await waitFor(()=>evalJS('!!document.querySelector(".detail-meta")'),'单词详情弹层');
    const detail=await textOf('.sheet');
    assert.match(detail,/答题历史/);assert.match(detail,/首轮正确率/);assert.match(detail,/下次复习/);
    assert.ok(await evalJS("document.querySelectorAll('.history-row').length>=3"),'详情应包含作答历史');
    await key('Escape');
    await waitFor(()=>evalJS('!document.querySelector(".sheet")'),'Esc 关闭详情');

    // 5. 删除词条与撤销
    await evalJS(`(()=>{window.confirm=()=>true;
      const row=Array.from(document.querySelectorAll('#allRows .word-row')).find(el=>el.textContent.includes('bravo'));
      row.querySelector('[data-act="edit"]').click();return true;})()`);
    await waitFor(()=>evalJS('!!document.querySelector(\'.sheet [data-act="delete"]\')'),'编辑弹层');
    await evalJS("document.querySelector('.sheet [data-act=\"delete\"]').click();true");
    await waitFor(()=>evalJS("!document.querySelector('.sheet') && !Array.from(document.querySelectorAll('#allRows .word-row')).some(el=>el.textContent.includes('bravo'))"),'删除后列表');
    await waitFor(()=>evalJS('!!document.querySelector(\'#toast [data-act="undoDelete"]\')'),'撤销按钮');
    await evalJS("document.querySelector('#toast [data-act=\"undoDelete\"]').click();true");
    await waitFor(()=>evalJS("Array.from(document.querySelectorAll('#allRows .word-row')).some(el=>el.textContent.includes('bravo'))"),'撤销后恢复词条');

    // 6. 修改密码、退出并用新密码登录
    await evalJS("location.hash='#/me';true");
    await waitFor(()=>evalJS('!!document.querySelector(\'[data-act="password"]\')'),'我的页面');
    await evalJS("document.querySelector('[data-act=\"password\"]').click();true");
    await waitFor(()=>evalJS('!!document.querySelector(\'form[data-form="password"]\')'),'修改密码表单');
    await evalJS(`(()=>{const f=document.querySelector('form[data-form="password"]');
      f.elements.namedItem('cur').value='test123456';f.elements.namedItem('pw').value='newpass789';
      f.elements.namedItem('pw2').value='newpass789';f.requestSubmit();return true;})()`);
    await waitFor(()=>evalJS("document.querySelector('#toast').textContent.includes('密码已更新')"),'修改密码成功');
    await waitFor(()=>evalJS('!!document.querySelector(\'[data-act="logout"]\')'),'退出入口');
    await evalJS("document.querySelector('[data-act=\"logout\"]').click();true");
    await waitFor(()=>evalJS('!!document.querySelector(\'form[data-form="login"]\')'),'登录表单');
    const login=pw=>evalJS(`(()=>{const f=document.querySelector('form[data-form="login"]');
      f.elements.namedItem('phone').value='13800138000';f.elements.namedItem('pw').value=${JSON.stringify(pw)};f.requestSubmit();return true;})()`);
    await login('test123456');
    await waitFor(()=>evalJS("document.querySelector('[role=\"alert\"]')?.textContent.includes('密码不正确')"),'旧密码被拒绝');
    await login('newpass789');
    await waitFor(()=>evalJS('!!document.querySelector("#composerInput")'),'新密码登录成功');

    // 7. 统计热力图与到期预测
    await evalJS("location.hash='#/stats';true");
    await waitFor(()=>evalJS('!!document.querySelector(".heat-grid")'),'统计页');
    assert.equal(await evalJS('document.querySelectorAll(".heat-grid .heat-cell").length'),35);
    assert.equal(await evalJS('document.querySelectorAll(".forecast .forecast-col").length'),7);
    const statsText=await textOf('.page');
    assert.match(statsText,/近 5 周学习热力/);assert.match(statsText,/未来 7 天到期预测/);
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
