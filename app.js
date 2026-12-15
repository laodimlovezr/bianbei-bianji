/* 边贝边记 · 本地版。业务状态与校验统一由 engine.js 提供。 */
(async function () {
  'use strict';
  const VERSION = '0.5.1';
  const E = window.Wordisle;
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const state = {modal:null,auth:'login',level:0,query:'',wordStatus:'all',wordLevel:'all',wordSort:'default',wordPage:1,error:'',busy:false,d3Hint:null,undoDelete:null,backupStatus:null,quiz:null,theme:'light',reminder:null};
  let store;
  const desktop=window.BianbeiDesktop;
  let desktopDirectory='';
  let storageKind=desktop?'sqlite':'localStorage';
  const askConfirm=message=>desktop?desktop.confirm(message):Promise.resolve(confirm(message));
  const THEME_KEY='bianbei.theme',REMINDER_KEY='bianbei.reminder';
  function storedTheme(){try{return localStorage.getItem(THEME_KEY)==='dark'?'dark':'light';}catch(_){return 'light';}}
  function applyTheme(){
    const dark=state.theme==='dark';
    document.documentElement.dataset.theme=dark?'dark':'light';
    const meta=document.querySelector('meta[name="theme-color"]');if(meta)meta.setAttribute('content',dark?'#17140f':'#f5efe3');
  }
  function loadReminder(){
    try{const raw=JSON.parse(localStorage.getItem(REMINDER_KEY)||'null');
      return {enabled:!!raw?.enabled,time:/^\d{2}:\d{2}$/.test(String(raw?.time||''))?String(raw.time):'20:00',last_on:typeof raw?.last_on==='string'?raw.last_on:''};}
    catch(_){return {enabled:false,time:'20:00',last_on:''};}
  }
  function saveReminder(value){try{localStorage.setItem(REMINDER_KEY,JSON.stringify(value));}catch(_){}}
  state.theme=storedTheme();state.reminder=loadReminder();applyTheme();
  function openBrowserDB(){
    return new Promise((resolve,reject)=>{
      if(!window.indexedDB){reject(new Error('浏览器不支持 IndexedDB'));return;}
      const request=indexedDB.open('bianbei-bianji',1);
      request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains('kv'))request.result.createObjectStore('kv');};
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error||new Error('IndexedDB 无法打开'));
      request.onblocked=()=>reject(new Error('IndexedDB 被其他标签页占用'));
    });
  }
  // 浏览器版优先使用 IndexedDB（容量按磁盘空间管理，不再受 localStorage 5MB 限制）；不可用时回退 localStorage。
  // 首次打开会把 localStorage 中的旧数据库迁入 IndexedDB，并移除旧副本。
  async function openBrowserStorage(){
    let idb;
    try{idb=await openBrowserDB();}catch(_){return {storage:localStorage,kind:'localStorage'};}
    const run=(mode,action)=>new Promise((resolve,reject)=>{
      let request;
      const tx=idb.transaction('kv',mode),objectStore=tx.objectStore('kv');
      try{request=action(objectStore);}catch(error){reject(error);return;}
      tx.oncomplete=()=>resolve(request&&'result' in request?request.result:undefined);
      tx.onerror=()=>reject(tx.error||new Error('IndexedDB 操作失败'));
      tx.onabort=()=>reject(tx.error||new Error('IndexedDB 操作被中止'));
    });
    const revisionOf=text=>{try{return JSON.parse(text).revision;}catch(_){return undefined;}};
    let raw;
    try{raw=await run('readonly',s=>s.get(E.DB_KEY));}catch(_){return {storage:localStorage,kind:'localStorage'};}
    if(raw===undefined||raw===null){
      let legacy=null;try{legacy=localStorage.getItem(E.DB_KEY);}catch(_){}
      if(legacy){
        try{await run('readwrite',s=>s.put(legacy,E.DB_KEY));raw=legacy;try{localStorage.removeItem(E.DB_KEY);}catch(_){}}
        catch(_){return {storage:localStorage,kind:'localStorage'};}
      }
    }
    let queue=Promise.resolve();
    const enqueue=action=>{const next=queue.then(action,action);queue=next.then(()=>undefined,()=>undefined);return next;};
    const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('bianbei-bianji-sync'):null;
    const notify=message=>{if(!channel)return;try{channel.postMessage(message);}catch(_){}};
    const storage={
      getItem:()=>raw,
      setItem(key,body){if(key!==E.DB_KEY)return;raw=body;enqueue(()=>run('readwrite',s=>s.put(body,E.DB_KEY))).catch(()=>{});},
      commit(body,expectedRevision){
        return enqueue(async()=>{
          let current;
          try{current=await run('readonly',s=>s.get(E.DB_KEY));}catch(_){current=raw;}
          if(current!==raw && revisionOf(current)!==expectedRevision)throw new Error('数据已在其他标签页更新，请刷新当前页面后继续。');
          try{await run('readwrite',s=>s.put(body,E.DB_KEY));}
          catch(_){throw new Error('保存失败：浏览器存储空间不足或被限制；此次操作未生效，请先导出备份');}
          raw=body;
        }).then(()=>notify({revision:revisionOf(body)}));
      },
      removeItem(){
        return enqueue(async()=>{await run('readwrite',s=>s.delete(E.DB_KEY));raw=null;}).then(()=>notify({reset:true}));
      }
    };
    if(channel)channel.onmessage=event=>{
      if(!store)return;
      const data=event.data||{};
      if(data.reset || (typeof data.revision==='number' && data.revision!==db().revision)){
        state.error='数据已在其他标签页更新，请刷新当前页面后继续。';toast(state.error);render();
      }
    };
    return {storage,kind:'indexedDB'};
  }
  try {
    const browserStore=desktop?null:await openBrowserStorage();
    storageKind=desktop?'sqlite':browserStore.kind;
    store = new E.Store(desktop?await desktop.storage():browserStore.storage);
    if(desktop)desktopDirectory=await desktop.invoke('data_directory');
  }
  catch (error) {
    const guidance=desktop?'现有数据保持原样。请关闭客户端后重试，并检查应用数据目录是否可读写。请勿直接删除数据库；如需恢复，先保留整个数据目录。':'现有数据保持原样。请保留浏览器数据，关闭浏览器的存储限制后刷新；若有备份，可在新的独立浏览器档案中注册后恢复。';
    $('#app').innerHTML='<div class="auth"><img class="auth-logo" src="assets/dog-badge.png" alt=""><h2>本地数据尚未载入</h2><p class="notice error">'+esc(error.message||String(error))+'</p><p class="help">'+guidance+'</p></div>';
    return;
  }
  const db = () => store.value;
  const user = () => store.user();
  const words = () => E.wordsOf(db(),user().id);
  const prefs = () => db().prefs[user().id];
  const study = () => db().studies[user().id] || null;
  const wordById = id => words().find(w=>w.id===id);
  let toastTimer;
  function toast(message,action) {
    const el=$('#toast');
    el.innerHTML=esc(message)+(action?' <button type="button" class="toast-act" data-act="'+action.act+'">'+esc(action.label)+'</button>':'');
    el.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove('show'),action?9000:4000);
  }
  function dayNumber(value){const [y,m,d]=String(value).split('-').map(Number);return Math.round(Date.UTC(y,m-1,d)/86400000);}
  function relativeDue(due,today){const diff=dayNumber(due)-dayNumber(today);return diff===0?'今天':diff>0?diff+' 天后':Math.abs(diff)+' 天前';}
  function reviewStatusText(w,today){
    if(!w.seen||!w.due)return '尚未开始学习';
    if(w.unresolved)return '待重学 · 今天重练（到期 '+w.due+'）';
    return '下次复习 '+w.due+'（'+relativeDue(w.due,today)+'）';
  }
  let catalogPromise=null;
  function loadWordbookCatalog(){
    if(window.WordbookCatalog)return Promise.resolve(window.WordbookCatalog);
    if(!catalogPromise)catalogPromise=new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      script.src='assets/wordbooks/catalog.js';script.async=true;
      script.onload=()=>{if(window.WordbookCatalog)resolve(window.WordbookCatalog);else{catalogPromise=null;reject(new Error('词本资源格式错误，请重新安装最新版客户端'));}};
      script.onerror=()=>{catalogPromise=null;reject(new Error('词本资源载入失败，请重新安装最新版客户端'));};
      document.head.appendChild(script);
    });
    return catalogPromise;
  }
  async function refreshBackupStatus(){
    const account=user()?.id;
    if(!desktop?.autoBackupStatus||!account)return null;
    const status=await desktop.autoBackupStatus(account);
    if(user()?.id!==account)return null;
    state.backupStatus=status;
    return status;
  }
  const pendingBackups=new Set();
  async function maybeAutoBackup(){
    if(!desktop?.autoBackupStatus||!user())return;
    const today=store.today(),account=user().id;
    if(pendingBackups.has(account))return;
    pendingBackups.add(account);
    try{
      const st=await refreshBackupStatus();
      if(!st?.enabled||st.last_on===today||user()?.id!==account)return;
      await desktop.runAutoBackup(E.serializeBackup(store.exportBackup()),today,account);
      if(user()?.id!==account)return;
      await refreshBackupStatus();
      if(user()?.id===account)toast('已完成今日自动备份');
    }catch(error){if(user()?.id===account)toast('自动备份未完成：'+(error.message||String(error)));}
    finally{pendingBackups.delete(account);}
  }
  function setBusy(busy) { state.busy=busy; const submit=$('.auth-form button[type="submit"]'); if(submit)submit.disabled=busy; }
  function failure(error) { state.error=error.message || String(error); render(); toast(state.error); }
  function act(fn) { try { state.error=''; const result=fn();return result?.then?result.catch(e=>{failure(e);return false;}):result; } catch (e) { failure(e); return false; } }
  function go(to) {state.modal=null;state.error='';if(to==='#/study')state.d3Hint=null;if(location.hash===to) render();else location.hash=to;}
  const ICON = {
    home:'<path d="M3 11 12 3l9 8M5 10v11h14V10"/>',all:'<path d="M4 6h16M4 12h16M4 18h12"/>',
    stats:'<path d="M5 20V10M12 20V4M19 20v-7"/>',me:'<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'
  };
  const icon = type => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+ICON[type]+'</svg>';
  const button = (label,action,cls='primary',attrs='') => '<button class="btn '+cls+'" data-act="'+action+'" '+(['finish','finishContinue'].includes(action)&&user()?'data-session="'+esc(study()?.id)+'" ':'')+attrs+'>'+label+'</button>';
  function shell(body,title,tab) {
    return '<div class="app"><header class="topbar"><img class="brand-mark" src="assets/dog-badge.png" alt=""><h1>'+title+'</h1>'+
      (tab==='home'?button('第 '+(state.level||1)+' 关 ▾','levels','sm ghost'):'')+'</header><main class="page">'+
      (state.error?'<div class="notice error" role="alert">'+esc(state.error)+'</div>':'')+body+'</main><nav class="tabbar"><div class="tabbar-inner">'+
      [['home','首页'],['all','单词'],['stats','统计'],['me','我的']].map(([k,label])=>'<button class="tab '+(tab===k?'active':'')+'" data-act="go" data-to="#/'+k+'" aria-label="'+label+'">'+icon(k)+'<span>'+label+'</span></button>').join('')+'</div></nav></div>';
  }
  function field(name,label,value='',options='') { return '<label class="field-label">'+label+'<input class="field" name="'+name+'" value="'+esc(value)+'" '+options+'></label>'; }
  function recoveryView() {
    const place=desktop?'客户端':'浏览器';
    return '<div class="auth"><img class="auth-logo" src="assets/dog-badge.png" alt=""><h2>本地数据需要恢复</h2><p class="auth-sub">当前'+place+'中的学习数据库无法读取，原始内容仍保留在本机。</p><p class="notice error" role="alert">'+esc(store.corruptError||'数据格式错误')+'</p><div class="stack">'+button('下载原始数据副本','downloadCorrupt','ghost block')+button('清除损坏数据并重新开始','resetCorrupt','danger block')+'</div><p class="help">如果已有 JSON 备份，请先保存原始数据副本，再重置并创建本地账号，通过「我的 → 恢复备份」导入。重置会影响当前'+place+'中的所有本地账号；桌面版还会保留数据库恢复副本。</p></div>';
  }
  function authView() {
    const reg=state.auth==='reg';
    const note=desktop?'桌面版 '+VERSION+' · 数据保存在本机应用目录，无云同步。旧网页版用户请先导出 JSON 备份，再在客户端创建账号并恢复；不会自动读取浏览器。':'仅保存在此浏览器，无云同步。手机号 / 本地账号和密码不上传；本地账号不是加密保险箱，请勿存放敏感资料。换地址、端口或浏览器会使用另一份本地数据。';
    return '<div class="auth"><img class="auth-logo" src="assets/dog-badge.png" alt="黑白边牧"><h2>'+(reg?'创建本地账号':'欢迎回来')+'</h2><p class="auth-sub">'+(reg?'注册仅用于区分本机进度，不发送短信':'登录本机账号，继续今天的关卡')+'</p>'+
      (state.error?'<p class="notice error" role="alert">'+esc(state.error)+'</p>':'')+'<form data-form="'+(reg?'reg':'login')+'" class="auth-form">'+
      field('phone','本地账号（6—20位数字）','','type="tel" maxlength="20" inputmode="numeric" autocomplete="tel" required')+field('pw','密码（至少6位）','','type="password" minlength="6" autocomplete="'+(reg?'new-password':'current-password')+'" required')+
      (reg?field('pw2','再次输入密码','','type="password" autocomplete="new-password" required'):'')+'<button class="btn primary block" type="submit" '+(state.busy?'disabled':'')+'>'+(reg?'注册并开始':'登录')+'</button></form><p class="small" style="text-align:center">'+
      (reg?'已有账号？':'还没有账号？')+'<a href="#" data-act="authMode">'+(reg?'直接登录':'注册一个')+'</a></p><div class="notice" style="margin-top:26px">'+note+'</div></div>';
  }
  function wordRow(w,withLevel=true) {
    const tags=[];
    const requiredD3=(prefs().schedules[w.level].d3Ids || []).includes(w.id);
    if(withLevel) tags.push('第 '+w.level+' 关');
    if(w.key) tags.push('重点');
    if(w.unresolved) tags.push('待重学');
    if(w.lapses>0) tags.push('错 '+w.lapses+' 次');
    if(!w.unresolved) {
      if((!requiredD3 || w.stage>=3) && E.stable(w,store.today())) tags.push('稳定掌握');
      else if(w.stage>=2 && (!requiredD3 || w.stage>=3)) tags.push('阶段已练');
      else if(w.stage) tags.push('已练 Day '+w.stage);
    }
    return '<div class="word-row" id="row-'+esc(w.id)+'"><span class="dot '+(w.stage>=2?'done':'')+'"></span><div class="main"><div class="t"><button type="button" class="term-link" data-act="detail" data-id="'+esc(w.id)+'" aria-label="查看 '+esc(w.term)+' 的详情">'+esc(w.term)+'</button> '+tags.map(t=>'<span class="pill">'+t+'</span>').join('')+'</div>'+
      '<div class="ph">'+esc([w.phonetic,w.posCn].filter(Boolean).join(' · '))+'</div><div class="m">'+esc(w.meaning||'请编辑补全释义')+'</div>'+
      '<div class="ph">本轮目标：'+esc([E.learningFields(w).pos,E.learningFields(w).meaning||'待补充'].filter(Boolean).join(' · '))+'</div><div class="example small">'+(w.example?esc(w.example):'暂无例句，可点编辑补充')+'</div>'+
      (w.seen?'<div class="ph">'+(w.unresolved?'待重学 · ':'下次复习 ')+esc(w.due)+'（'+esc(relativeDue(w.due,store.today()))+'）</div>':'')+'</div><div class="side">'+
      '<button class="mini" data-act="key" data-id="'+esc(w.id)+'" aria-label="'+(w.key?'取消':'标为')+'重点 '+esc(w.term)+'">'+(w.key?'★':'☆')+'</button>'+
      '<button class="mini" data-act="speak" data-id="'+esc(w.id)+'" aria-label="朗读 '+esc(w.term)+'">♪</button><button class="mini" data-act="edit" data-id="'+esc(w.id)+'" aria-label="编辑 '+esc(w.term)+'">✎</button></div></div>';
  }
  function homeView() {
    const u=user().id,today=store.today(),p=prefs(),ls=E.levelsOf(db(),u,today),target=E.targetLevel(db(),u),plan=E.todayPlan(db(),u,today),tasks=plan.tasks,due=E.dueWords(db(),u,today),weak=E.weakWords(db(),u),s=study()||db().parkedStudies[u];
    const dueIds=new Set(due.map(w=>w.id));
    if(!state.level) state.level=target;
    const list=E.inLevel(db(),u,state.level),pending=ls.find(l=>!l.ready);
    const taskHTML=tasks.map(t=>'<button class="task-card '+t.status+'" data-act="stage" data-level="'+t.level+'" data-stage="'+t.stage+'" '+(t.status==='done'?'disabled':'')+'><span class="task-badge">D'+t.stage+'</span><span class="task-main"><span class="task-title">第 '+t.level+' 关 · Day '+t.stage+'</span><span class="task-sub">'+
      ['','英 → 中','中 → 英','听写 + 词性（重点词）'][t.stage]+' · '+(t.status==='done'?'已完成 ':'剩余 ')+t.count+' 词'+(t.stage===1 && t.status==='ready'?' / 本批 '+t.batchCount+' 词':'')+'<br>'+esc(t.reason)+'</span></span><span class="task-side">'+(t.status==='done'?'✓':t.status==='ready'?'开始':t.status==='blocked'?'待补全':t.status==='limit'?'额度已满':'待解锁')+'</span></button>').join('');
    const activeNew=s?.mode==='d1'?s.queue.filter(id=>!wordById(id)?.stage).length:0;
    const body='<section class="today-card"><div class="between"><h2>今日学习</h2><span class="tiny muted">'+today+'</span></div><div class="grid-3 today-counts"><div><b>'+Math.max(plan.newCount,activeNew)+'</b><span>新词待练</span></div><div><b>'+plan.stageCount+'</b><span>已解锁旧阶段</span></div><div><b>'+plan.dueCount+'</b><span>到期 / 重学词</span></div></div><p class="small">今日首次新词 '+plan.quota.used+' / '+plan.quota.limit+'，还可开始 '+plan.quota.remaining+' 词；旧阶段 '+plan.stageWords+' 词。</p><p class="small muted">'+esc(plan.message)+'</p>'+button(s?'继续今日学习':plan.next?'一键开始今日学习':'今日暂无可开始项','today','primary block',plan.next?'':'disabled')+
      (s?'<p class="tiny help">'+(s.phase==='quota'?'新词额度暂停 · ':s.phase==='summary'?'结果已保存，等待结算 · ':'')+'首轮已完成 '+s.first.length+' / '+s.items.length+' · 剩余 '+s.queue.length+' 词 · 重试 '+(s.attempts-s.first.length)+' 次。刷新、退出、重开均保留。</p>':'')+'</section>'+
      (due.length?'<button class="task-card review" data-act="review"><span class="task-badge">↻</span><span class="task-main"><span class="task-title">到期复习 · '+due.length+' 词</span><span class="task-sub">含待重学 '+due.filter(w=>w.unresolved).length+' 词 · 每批 '+p.reviewBatchSize+' 词，余词继续保留</span></span><span class="task-side">开始</span></button>':'')+
      (weak.some(w=>!dueIds.has(w.id))?'<button class="task-card weak" data-act="weak"><span class="task-badge">✎</span><span class="task-main"><span class="task-title">错词专项 · '+weak.length+' 词</span><span class="task-sub">累计出错的词，含 '+weak.filter(w=>w.unresolved).length+' 词待重学 · 按错误次数优先，每批 '+p.reviewBatchSize+' 词，计入复习排程</span></span><span class="task-side">开始</span></button>':'')+
      '<div class="section-title">阶段单独入口</div>'+taskHTML+
      (!tasks.length?'<div class="empty-task">'+esc(plan.message)+'</div>':'')+
      (pending?'<div class="wait-card"><img class="wait-dog" src="assets/dog-sleep.png" alt=""><div class="wait-main"><div class="wait-title">第 '+pending.level+' 关还在攒词</div><div class="wait-sub">'+pending.total+' / '+p.levelSize+' 词；或按当前词数封关</div></div>'+button('用这 '+pending.total+' 词封关','seal','sm ghost','data-level="'+pending.level+'"')+'</div>':'')+
      '<p class="tiny muted help">D2 在本关 D1 正式完成次日解锁，D3 再隔一日。下一关 D1 在上一关 D1 完成次日解锁；缺席后可接着做。关卡完成不等于长期掌握。</p>'+
      '<form class="composer" data-form="add" autocomplete="off" style="margin-top:20px"><input id="composerInput" name="term" aria-label="录入单词" placeholder="单词 | 释义 | 词性" autocapitalize="none" spellcheck="false"><button class="go" type="submit" aria-label="收录">＋</button></form><p class="hint-line">收录到第 '+target+' 关 · 缺少释义、音标、词性或音频会优先用内置离线词典补全，词本未收录时再联网查词，已有内容保留</p>'+
      '<div class="between" style="margin:22px 2px 4px"><span class="small muted">第 '+state.level+' 关 · '+list.length+' 词</span><div>'+button('开源词本','wordbooks','sm ghost')+' '+button('批量导入','importWords','sm ghost')+'</div></div>'+
      (list.length?list.map(w=>wordRow(w,false)).join(''):'<div class="empty"><img src="assets/dog-curious.png" alt="" style="width:120px"><div>这一关还是空的</div><p class="small">从上方录入单词，也可批量导入词表</p></div>');
    return shell(body,'边贝边记','home');
  }
  const WORD_PAGE_SIZE=100;
  function allView() {
    const list=filteredWords(),pages=Math.max(1,Math.ceil(list.length/WORD_PAGE_SIZE));
    state.wordPage=Math.min(Math.max(1,state.wordPage),pages);
    const levels=[...new Set(words().map(w=>w.level))].sort((a,b)=>a-b);
    const levelOptions='<option value="all">全部关卡</option>'+levels.map(level=>'<option value="'+level+'" '+(String(state.wordLevel)===String(level)?'selected':'')+'>第 '+level+' 关</option>').join('');
    return shell('<div class="row"><input class="field" id="allSearch" aria-label="搜索单词、释义或词性" placeholder="搜索单词、释义或词性" value="'+esc(state.query)+'">'+button('自测','quiz','ghost')+button('开源词本','wordbooks','ghost')+button('导入','importWords','ghost')+'</div><div class="row filters"><select class="field" id="wordStatus" aria-label="筛选词条状态"><option value="all" '+(state.wordStatus==='all'?'selected':'')+'>全部状态</option><option value="fresh" '+(state.wordStatus==='fresh'?'selected':'')+'>未开始</option><option value="due" '+(state.wordStatus==='due'?'selected':'')+'>到期 / 重学</option><option value="weak" '+(state.wordStatus==='weak'?'selected':'')+'>错题 / 难点</option><option value="key" '+(state.wordStatus==='key'?'selected':'')+'>重点</option><option value="stable" '+(state.wordStatus==='stable'?'selected':'')+'>稳定掌握</option></select><select class="field" id="wordLevel" aria-label="筛选关卡">'+levelOptions+'</select><select class="field" id="wordSort" aria-label="排序方式"><option value="default" '+(state.wordSort==='default'?'selected':'')+'>排序：关卡与录入</option><option value="lapses" '+(state.wordSort==='lapses'?'selected':'')+'>排序：错误次数</option><option value="due" '+(state.wordSort==='due'?'selected':'')+'>排序：最近到期</option><option value="alpha" '+(state.wordSort==='alpha'?'selected':'')+'>排序：字母顺序</option></select></div><div class="between"><div class="section-title" id="allCount">共 '+list.length+' 个词</div><div id="allPages" class="tiny muted"></div></div><div id="allRows">'+wordListHtml(list.slice((state.wordPage-1)*WORD_PAGE_SIZE,state.wordPage*WORD_PAGE_SIZE))+'</div>','单词','all');
  }
  function filteredWords() {
    const q=state.query.toLowerCase(),today=store.today(),dueIds=new Set(E.dueWords(db(),user().id,today).map(w=>w.id));
    const list=words().filter(w=>{
      const hay=[w.term,w.meaning,w.targetMeaning,w.example,w.phonetic,w.posCn,w.targetPos].join(' ').toLowerCase();
      if(q && !hay.includes(q))return false;
      if(state.wordLevel!=='all' && w.level!==Number(state.wordLevel))return false;
      if(state.wordStatus==='fresh' && w.seen)return false;
      if(state.wordStatus==='due' && !dueIds.has(w.id))return false;
      if(state.wordStatus==='weak' && !E.isWeak(w))return false;
      if(state.wordStatus==='key' && !w.key)return false;
      if(state.wordStatus==='stable' && !E.stable(w,today))return false;
      return true;
    });
    const byDefault=(a,b)=>a.level-b.level || a.created.localeCompare(b.created);
    if(state.wordSort==='lapses')return list.sort((a,b)=>b.lapses-a.lapses || Number(b.unresolved)-Number(a.unresolved) || byDefault(a,b));
    if(state.wordSort==='due')return list.sort((a,b)=>(a.due||'9999-12-31').localeCompare(b.due||'9999-12-31') || byDefault(a,b));
    if(state.wordSort==='alpha')return list.sort((a,b)=>a.term.localeCompare(b.term,'en',{sensitivity:'base'}) || byDefault(a,b));
    return list.sort(byDefault);
  }
  function wordListHtml(list) { return list.length?list.map(w=>wordRow(w)).join(''):'<div class="empty small">还没有匹配的词</div>'; }
  function renderAllResults() {
    const list=filteredWords(),pages=Math.max(1,Math.ceil(list.length/WORD_PAGE_SIZE));
    state.wordPage=Math.min(Math.max(1,state.wordPage),pages);
    const count=$('#allCount'),rows=$('#allRows'),pagesEl=$('#allPages');
    if(!count||!rows)return;
    count.textContent='共 '+list.length+' 个词';
    rows.innerHTML=wordListHtml(list.slice((state.wordPage-1)*WORD_PAGE_SIZE,state.wordPage*WORD_PAGE_SIZE));
    if(pagesEl)pagesEl.innerHTML=(state.wordPage>1?'<button class="mini" data-act="wordPage" data-page="'+(state.wordPage-1)+'">上一页</button> ':'')+'第 '+state.wordPage+' / '+pages+' 页'+(state.wordPage<pages?' <button class="mini" data-act="wordPage" data-page="'+(state.wordPage+1)+'">下一页</button>':'');
  }
  function storageInfo() {
    const bytes=new Blob([JSON.stringify(db())]).size,limit=5*1024*1024,percent=storageKind==='indexedDB'?null:Math.round(bytes/limit*100);
    return {bytes,percent,kind:storageKind,label:bytes<1024*1024?(bytes/1024).toFixed(0)+' KB':(bytes/1024/1024).toFixed(2)+' MB'};
  }
  async function formatCorruptDownload() {
    if(desktop){const saved=await desktop.exportFile('边贝边记原始数据.json',store.corruptRaw);toast(saved?'原始数据已保存':'已取消保存');return;}
    const blob=new Blob([store.corruptRaw],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download='边贝边记损坏数据-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);toast('已请求下载原始数据副本');
  }
  function statsView() {
    const st=E.statsOf(db(),user().id,store.today()),max=Math.max(1,...st.days.map(d=>d.count));
    const metric=(n,label)=>'<div class="stat-mini"><div class="n">'+n+'</div><div class="t">'+label+'</div></div>';
    const heatLevel=count=>count<=0?0:count<5?1:count<15?2:3;
    const heat='<div class="card card-pad" style="margin-top:14px"><div class="between"><b>近 5 周学习热力</b><span class="small muted">每格一天，越深答题越多</span></div><div class="heat-grid">'+st.activity.map(d=>'<div class="heat-cell l'+heatLevel(d.count)+(d.date===store.today()?' today':'')+'" title="'+esc(d.date)+'：'+d.count+' 次">'+Number(d.date.slice(8))+'</div>').join('')+'</div><div class="heat-legend tiny muted"><span>少</span><i class="heat-cell l0"></i><i class="heat-cell l1"></i><i class="heat-cell l2"></i><i class="heat-cell l3"></i><span>多</span></div></div>';
    const forecastMax=Math.max(1,...st.forecast.map(d=>d.count));
    const forecast='<div class="card card-pad" style="margin-top:14px"><div class="between"><b>未来 7 天到期预测</b><span class="small muted">按当前到期日统计</span></div><div class="forecast">'+st.forecast.map((d,i)=>'<div class="forecast-col'+(i===0?' today':'')+'"><b>'+d.count+'</b><div class="forecast-bar"><i style="height:'+Math.max(4,Math.round(d.count/forecastMax*100))+'%"></i></div><span>'+d.date.slice(5)+'</span></div>').join('')+'</div><p class="tiny muted" style="margin-top:10px">待重学和已过期的词计入今天；预测随答题实时变化。</p></div>';
    return shell('<div class="grid-3">'+metric(st.total,'总词数')+metric(st.doneLevels+' / '+st.levels,'关卡完成')+metric(st.stable,'稳定掌握')+'</div><div class="section-title">阶段与复习</div><div class="grid-3">'+metric(st.practiced,'所需阶段已练')+metric(st.due,'待复习（含重学）')+metric(st.unresolved,'待解决错词')+'</div><div class="section-title">练习记录</div><div class="grid-3">'+metric(st.sessions,'练习次数')+metric(st.answers,'答题次数（含重试）')+metric(st.retries,'重试次数')+'</div><div class="card card-pad" style="margin-top:14px"><b>首轮正确率 '+(st.first?Math.round(100*st.firstCorrect/st.first)+'%':'—')+'</b><p class="small muted">'+st.firstCorrect+' / '+st.first+' 题；一个词在同一练习中仅首次回答计入，重试不抬高正确率。恢复同一练习不新增练习次数。</p><p class="tiny muted">旧版汇总答题 '+st.legacyAnswers+' 次另行保留，因没有逐题证据，不计入首轮正确率或稳定掌握。</p></div>'+
      heat+forecast+
      '<div class="card card-pad" style="margin-top:14px"><div class="between"><b>近7天答题次数</b><span class="small muted">连续 '+st.streak+' 天</span></div><div class="chart">'+st.days.map(d=>'<div class="col"><div class="lb">'+d.count+'</div><div class="bar '+(!d.count?'zero':'')+'" style="height:'+Math.max(2,Math.round(d.count/max*80))+'%"></div><div class="lb">'+d.date.slice(5)+'</div></div>').join('')+'</div></div><div class="notice" style="margin-top:14px"><b>口径</b><p>阶段已练：普通词完成 D2，重点词还需练 D3。正式阶段可在首轮完成后结算，错词仍留在重学/到期队列。</p><p>稳定掌握：最近一次错误之后，在至少3个不同自然日完成到期复习并首答正确，当前间隔至少15天、尚未再到期且无待重学。阶段完成或当天反复答对不算稳定掌握。</p><p>练习次数以产生至少一道回答的独立练习计；题数包含重试，首轮题数按每练习每词一次计。</p></div>','统计','stats');
  }
  function meView() {
    const storage=storageInfo();
    const browserStorageNotice=storage.kind==='indexedDB'
      ?'<div class="notice" style="margin-top:16px"><b>本地存储占用约 '+storage.label+'</b><p>数据保存在此浏览器的 IndexedDB 中，容量由浏览器按磁盘空间管理，不再受 5 MB localStorage 限制。仍请定期导出备份，避免清理站点数据。</p></div>'
      :'<div class="notice '+(storage.percent>=80?'error':'')+'" style="margin-top:16px"><b>本地存储占用约 '+storage.label+'</b><p>按常见浏览器 5 MB localStorage 上限估算，当前约 '+storage.percent+'%。'+(storage.percent>=80?'数据较多，请立即导出备份并考虑清理旧答题记录。':'请定期导出备份，避免浏览器清理站点数据。')+'</p></div>';
    const dataItems=[['checkUpdate','检查更新','联网时查看新版；超时或断网不影响使用']];
    if(desktop)dataItems.push(['autoBackup','自动备份',state.backupStatus?.enabled?'已开启 · 上次备份 '+(state.backupStatus.last_on||'尚未备份'):'每天首次打开时备份到所选文件夹，保留最近 7 份']);
    dataItems.push(['exportWords','导出词表 CSV / Anki','导出全部词条，便于 Excel 查看或用 Anki 复习'],['export','导出备份','含词库、日程、进度、设置、复习、统计和中途练习'],['backup','恢复备份 / 合并词库','恢复需确认覆盖；合并仅新增词条，不累计日志'],['clear','清空当前账号词库','删除词库、日程和练习统计，其他本地账号不受影响'],['logout','退出登录',desktop?'数据仍保留在本机':'数据仍保留在此浏览器']);
    return shell('<div class="card card-pad row"><img src="assets/dog-badge.png" alt="" style="width:54px"><div><b>'+esc(user().phone.replace(/(\d{3})\d{4}(\d{4})/,'$1****$2'))+'</b><p class="small muted">账号会保存在本机</p></div></div><div class="list" style="margin-top:12px"><button class="list-item" data-act="password"><div class="grow">修改密码<div class="sub">修改后请用新密码登录；不影响学习数据和备份</div></div><span class="val arrow"></span></button></div><div class="section-title">学习设置</div><div class="list"><button class="list-item" data-act="cap"><div class="grow">每关词数<div class="sub">已封关或已开始的词表保持不变</div></div><span class="val">'+prefs().levelSize+' 词 ›</span></button><button class="list-item" data-act="limits"><div class="grow">每日新词上限<div class="sub">0 表示今天只复习，不限制录词</div></div><span class="val">'+prefs().dailyNewLimit+' 词 ›</span></button><button class="list-item" data-act="limits"><div class="grow">每批复习词数<div class="sub">只限制本批，不清除剩余到期或错词</div></div><span class="val">'+prefs().reviewBatchSize+' 词 ›</span></button><button class="list-item" data-act="levels"><div class="grow">阶段日程<div class="sub">正式完成日期、解锁日期与旧版迁移标记</div></div><span class="val arrow"></span></button><button class="list-item" data-act="theme"><div class="grow">深色模式<div class="sub">仅影响本机界面配色，默认浅色</div></div><span class="val">'+(state.theme==='dark'?'已开启 ›':'已关闭 ›')+'</span></button><button class="list-item" data-act="reminder"><div class="grow">学习提醒<div class="sub">每天到点后，如还有到期词或待完成任务则本机提醒</div></div><span class="val">'+(state.reminder.enabled?'每天 '+state.reminder.time+' ›':'未开启 ›')+'</span></button></div><div class="section-title">数据与备份</div><div class="list">'+
      dataItems.map(([a,t,sub])=>'<button class="list-item" data-act="'+a+'"><div class="grow">'+t+'<div class="sub">'+sub+'</div></div><span class="val arrow"></span></button>').join('')+'</div>'+
      (prefs().migrationNote?'<div class="notice" style="margin-top:16px"><b>旧版迁移 · '+prefs().migratedOn+'</b><p>'+esc(prefs().migrationNote)+'</p></div>':'')+
      (desktop?'<div class="notice" style="margin-top:16px"><b>桌面版 '+VERSION+' · 数据约 '+storage.label+'</b><p>数据已保存到本机 SQLite 数据库，关闭程序后继续保留。</p><p class="tiny">'+esc(desktopDirectory)+'</p><p>联网检查需连接发布者的 HTTPS 镜像；超时或断网不影响本地学习。</p><p>更新下载后先校验发布者签名和 SHA-256，再由你手动运行安装包；不会静默替换程序或学习数据。</p><p>查词优先使用内置词本离线补全；词本未收录的词和词典音频需要网络；系统朗读取决于已安装的英语语音。</p></div>':browserStorageNotice+'<div class="notice" style="margin-top:16px"><b>仅本机保存，请定期导出</b><p>请始终用 http://localhost:18120/ 打开；不同主机名、端口、浏览器各自独立。若来自豆包网页，先在原网页导出 v3 备份，再在这里恢复。不会读取或合并其他站点的数据。</p><p>查词优先使用内置词本（约 1.1 万词条）离线补全释义、词性和音标；词本未收录的词再联网查询公共词典/翻译服务，可能超时或有跨域、额度限制，请核对释义和词性。音频依赖网络或系统语音，离线可用性取决于浏览器和已安装的英语音色。</p><p>小边牧头像、插画和应用图标已从原始文件还原。无云、社交、积分或 AI 生成功能。</p></div>') ,'我的','me');
  }
  function studyView() {
    const s=study();
    if(!s) return shell('<div class="empty">没有进行中的练习</div>'+button('回到首页','home','primary block'),'练习','home');
    const title=s.mode==='review'?'到期复习':'第 '+s.level+' 关 · Day '+s.mode.slice(1);
    const firstCorrect=s.first.filter(r=>r.ok).length,canFinish=s.mode==='review' || s.first.length===s.items.length;
    const header='<div class="study-top"><button class="icon-btn" data-act="pause" aria-label="退出与重新开始">‹</button><div class="track"><i style="width:'+(s.items.length?Math.round(s.first.length/s.items.length*100):100)+'%"></i></div><span class="count">首轮 '+s.first.length+' / '+s.items.length+'</span></div><div class="progress-note small muted">'+title+' · 已自动保存 · 剩余 '+s.queue.length+' 词</div>';
    let body='';
    if(s.phase==='quota') {
      const quota=E.newQuota(db(),user().id,store.today());
      body='<div class="word-card"><h2>今日新词额度已满</h2><p class="help">已开始 '+quota.used+' / '+quota.limit+' 词。下一道未见新词仍保留在原队列，未显示、未扣额；明天或提高上限后继续。</p>'+button('检查额度并继续','resume','primary block')+button('调整学习限额','limits','ghost block')+button('保存并退出','saveExit','ghost block')+'</div>';
      body+=button('先做旧阶段 / 复习（保留新词队列）','oldFirst','ghost block');
    } else if(s.phase==='summary') {
      body='<div class="done-wrap" style="padding-top:20px"><img src="assets/dog-happy.png" alt=""><h2>本批练习结束</h2><div class="done-stats"><div><b>'+firstCorrect+' / '+s.first.length+'</b><div class="tiny muted">首轮答对</div></div><div><b>'+(s.attempts-s.first.length)+'</b><div class="tiny muted">重试次数</div></div><div><b>'+s.queue.length+'</b><div class="tiny muted">待答 / 重学</div></div></div><p class="small muted">'+(s.mode==='d1'?'D1 分批不提前完成整关；所有词练完才记录正式完成日。':'首轮成绩保持不变，未解决错词仍留待复习。')+'</p>'+button('结算并继续今日学习','finishContinue','primary block')+button('完成并返回首页','finish','ghost block')+'</div>';
    } else if(s.phase==='feedback') {
      const w=wordById(s.last.wid),f=w?E.learningFields(w):null;
      body='<div class="word-card"><img src="assets/'+(s.last.ok?'dog-happy':'dog-curious')+'.png" alt="" class="dog-deco" style="width:100px;max-height:110px;object-fit:contain;margin-bottom:10px"><div class="'+(s.last.ok?'feedback-ok':'feedback-no')+'">'+(s.last.ok?'✓ 答对了':'✗ 再记一下')+(s.last.retry?' · 重试':'')+'</div>'+(w?'<div class="word-term">'+esc(w.term)+'</div><div class="word-phonetic">'+esc(w.phonetic)+'</div><div class="answer-line">目标：'+esc([f.pos,f.meaning].filter(Boolean).join(' · '))+'</div><div class="answer-line next-review">'+esc(reviewStatusText(w,store.today()))+'</div>'+exampleHTML(w):'<p>此词条已删除，历史答题与首轮统计保留。</p>')+(!s.last.ok&&s.last.input?'<div class="answer-line muted">你写的是：'+esc(s.last.input)+'</div>':'')+(!s.last.ok?'<p class="tiny muted">错词已保存，在本批其余词之后轮转重学；重试不抬高首轮成绩。</p>':'')+'</div><div class="summary-actions">'+button(s.queue.length?'继续下一题':'查看结果','next','primary block')+
        (canFinish && s.queue.length?button(s.mode==='review'?'结算本批并继续今日学习':'结算首轮并继续今日学习','finishContinue','ghost block'):'')+'</div>';
    } else if(s.phase==='ask' && (!E.learningFields(wordById(s.queue[0])).meaning || s.mode!=='d1' && !E.learningFields(wordById(s.queue[0])).pos)) {
      body='<div class="word-card"><h2>当前词条待补全</h2><p>请补全目标词义；中译英和听写还需词性。当前队列仍已保存。</p>'+button('编辑当前词条','edit','primary block','data-id="'+s.queue[0]+'"')+button('保存并退出','saveExit','ghost block')+'</div>';
    } else {
      const w=wordById(s.queue[0]),kind=s.mode==='review'?'d2':s.mode,retry=s.first.some(r=>r.wid===w.id),prompt=E.promptOf(w,kind);
      body='<div class="word-card"><span class="pill">'+(retry?'错词重学 · ':'首轮 · ')+({'d1':'看英文想中文','d2':'看中文默写英文','d3':'听发音写英文 + 词性'}[kind])+'</span>';
      if(kind==='d1') body+='<div class="word-term" style="margin-top:20px">'+esc(w.term)+'</div><div class="word-phonetic">'+esc(w.phonetic)+'</div>'+button('♪ 朗读','speak','ghost sm','data-id="'+w.id+'"')+(s.revealed?'<div class="answer"><div class="meaning">'+esc(prompt.meaning)+'</div><div class="pos">'+esc(prompt.pos)+'</div>'+exampleHTML(w)+'</div>':'<div class="reveal-hint">先回想当前目标词义，再显示答案</div>')+'</div>'+(s.revealed?'<div class="grade-bar" style="grid-template-columns:1fr 1fr">'+button('不认识','self','g1 grade','data-ok="0"')+button('认识','self','g3 grade','data-ok="1"')+'</div>':button('显示中文','reveal','primary block'));
      else {
        const d3Hint=kind==='d3'&&state.d3Hint===w.id;
        body+=kind==='d3'?'<button class="listen-btn" data-act="speak" data-id="'+w.id+'" aria-label="播放题目发音">♪</button>'+
          (d3Hint?'<div class="answer meaning" style="font-size:24px;font-weight:700;margin-top:10px">'+esc(E.learningFields(w).meaning)+'</div><p class="tiny muted">已显示中文提示（发音不可用时的降级方式）；请默写英文并填写词性。</p>':'<p class="reveal-hint">先确认听到了发音，再提交；答案及例句在反馈显示</p>')+
          (d3Hint?'':'<p class="tiny" style="margin-top:10px">听不到发音？<button type="button" class="btn ghost sm" data-act="d3hint" data-id="'+esc(w.id)+'">显示中文提示</button></p>'):'<div class="answer meaning" style="font-size:27px;font-weight:700">'+esc(prompt.meaning)+'</div><div class="word-phonetic">'+esc(prompt.pos)+'</div><p class="tiny muted">默写当前收录的词 / 目标义项；同义词不自动判对。</p>'+(prompt.hint?'<details class="example-hint"><summary>查看挖空例句提示</summary><p>'+esc(prompt.hint)+'</p></details>':'<p class="tiny muted">'+(w.example?'例句保留在答案反馈显示':'暂无例句，可在词表编辑补充')+'</p>');
        body+='<form class="quiz-box" data-form="answer" autocomplete="off">'+field('ans','英文单词','','autocapitalize="none" autocorrect="off" spellcheck="false" required')+(kind==='d3'?field('pos','词性，如 noun / 名词','','required'):'')+'<button class="btn primary block" type="submit">提交</button></form></div>';
      }
      if(canFinish) body+='<div class="summary-actions">'+button(s.mode==='review'?'结束本批，余词继续待复习':'结算首轮，未解决错词留待重学','finish','ghost block')+'</div>';
    }
    return '<div class="study">'+(state.error?'<div class="notice error" role="alert">'+esc(state.error)+'</div>':'')+header+body+'<p class="session-metric">首轮已完成 '+s.first.length+' / '+s.items.length+'，答对 '+firstCorrect+' · 重试 '+(s.attempts-s.first.length)+' 次 · 剩余 '+s.queue.length+' 词<br>退出会保存；个人重点不影响到期或重学义务。</p><p class="tiny muted shortcut-hint">快捷键：空格/Enter 显示答案，1 不认识 · 2 认识；反馈页 Enter 继续；Esc 关闭弹层。</p></div>';
  }
  function shuffleInPlace(list) {
    for(let i=list.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[list[i],list[j]]=[list[j],list[i]];}
    return list;
  }
  // 自由自测：结果只保存在内存中的 state.quiz，不写入数据库、不计入到期/阶段/统计。
  function quizRecord(ok,input) {
    const qz=state.quiz;if(!qz||qz.phase!=='ask'||!qz.queue.length)return;
    const idx=qz.queue[0],item=qz.items[idx],w=wordById(item.wid);if(!w)return;
    const first=!qz.first.some(r=>r.idx===idx);
    if(first)qz.first.push({idx,ok});
    qz.attempts++;
    qz.last={idx,ok,retry:!first,input:input||''};
    qz.queue.shift();if(!ok)qz.queue.push(idx);
    qz.phase='feedback';qz.revealed=false;state.error='';
    render();
  }
  function quizView() {
    const qz=state.quiz;
    if(!qz)return '<div class="study"><div class="study-top"><button class="icon-btn" data-act="quizBack" aria-label="返回单词页">‹</button><div class="track"><i style="width:0"></i></div><span class="count">自测</span></div><div class="word-card" style="text-align:center"><img src="assets/dog-curious.png" alt="" style="width:110px"><h2>还没有进行中的自测</h2><p class="small muted">在「单词」页筛选后点击「自测」随机抽题。自测不会写入学习进度、到期日或统计。</p>'+button('返回单词页','quizBack','primary block')+'</div></div>';
    const total=qz.items.length,firstDone=qz.first.length,firstCorrect=qz.first.filter(r=>r.ok).length;
    const header='<div class="study-top"><button class="icon-btn" data-act="quizBack" aria-label="退出自测并返回单词页">‹</button><div class="track"><i style="width:'+(total?Math.round(firstDone/total*100):0)+'%"></i></div><span class="count">首轮 '+firstDone+' / '+total+'</span></div><div class="progress-note small muted">自由自测 · 不计入日程与统计 · 剩余 '+qz.queue.length+' 题</div>';
    if(qz.phase==='summary'){
      const wrong=qz.first.filter(r=>!r.ok).map(r=>{const w=wordById(qz.items[r.idx].wid);return w?{w,kind:qz.items[r.idx].kind}:null;}).filter(Boolean);
      const accuracy=firstDone?Math.round(100*firstCorrect/firstDone)+'%':'—';
      return '<div class="study">'+header+'<div class="done-wrap" style="padding-top:20px"><img src="assets/'+(firstCorrect===firstDone&&firstDone?'dog-happy':'dog-curious')+'.png" alt=""><h2>自测完成</h2><div class="done-stats"><div><b>'+firstCorrect+' / '+firstDone+'</b><div class="tiny muted">首轮答对</div></div><div><b>'+accuracy+'</b><div class="tiny muted">首轮正确率</div></div><div><b>'+(qz.attempts-firstDone)+'</b><div class="tiny muted">重试次数</div></div></div>'+
        (wrong.length?'<div class="card card-pad" style="text-align:left;margin-top:14px"><b>没记住的词（'+wrong.length+'）</b><div class="history-list">'+wrong.slice(0,40).map(({w,kind})=>'<div class="history-row"><button type="button" class="term-link" data-act="detail" data-id="'+w.id+'">'+esc(w.term)+'</button><span class="pill">'+(kind==='d1'?'英→中':'中→英')+'</span><span class="small muted">'+esc((E.learningFields(w).meaning||'').slice(0,24))+'</span></div>').join('')+'</div>'+(wrong.length>40?'<p class="tiny muted">仅显示前 40 个。</p>':'')+'</div>':'<p class="small muted" style="margin-top:10px">这一轮全部答对，太棒了。</p>')+
        '<div class="summary-actions">'+button('再测一轮（同样词）','quizRestart','primary block')+button('重新选题','quiz','ghost block')+button('返回单词页','quizBack','ghost block')+'</div><p class="tiny muted">自测只在本页内存中进行，不修改词条、到期日、阶段或正确率统计。</p></div></div>';
    }
    const hasQueue=!!qz.queue.length;
    const idx=hasQueue?qz.queue[0]:-1,item=hasQueue?qz.items[idx]:null,w=item?wordById(item.wid):null;
    const feedbackHtml=last=>{
      const lw=wordById(qz.items[last.idx].wid);
      const nextButton=button(qz.queue.length?'继续下一题':'查看结果','quizNext','primary block');
      if(!lw)return '<div class="word-card"><div class="'+(last.ok?'feedback-ok':'feedback-no')+'">'+(last.ok?'✓ 答对了':'✗ 再记一下')+(last.retry?' · 重试':'')+'</div><p class="small muted">此词条已删除，自测结果保留。</p></div><div class="summary-actions">'+nextButton+'</div>';
      const lf=E.learningFields(lw);
      return '<div class="word-card"><img src="assets/'+(last.ok?'dog-happy':'dog-curious')+'.png" alt="" class="dog-deco" style="width:100px;max-height:110px;object-fit:contain;margin-bottom:10px"><div class="'+(last.ok?'feedback-ok':'feedback-no')+'">'+(last.ok?'✓ 答对了':'✗ 再记一下')+(last.retry?' · 重试':'')+'</div><div class="word-term">'+esc(lw.term)+'</div><div class="word-phonetic">'+esc(lw.phonetic)+'</div><div class="answer-line">目标：'+esc([lf.pos,lf.meaning].filter(Boolean).join(' · '))+'</div>'+exampleHTML(lw)+(!last.ok&&last.input?'<div class="answer-line muted">你写的是：'+esc(last.input)+'</div>':'')+'</div><div class="summary-actions">'+nextButton+'</div>';
    };
    let body='';
    if(qz.phase==='feedback'&&qz.last){
      body=feedbackHtml(qz.last);
    } else if(!hasQueue){
      body='<div class="word-card"><h2>没有题目了</h2>'+button('查看结果','quizNext','primary block')+'</div>';
    } else if(!w){
      body='<div class="word-card"><h2>当前词条已不存在</h2><p class="small muted">它可能已在本轮自测期间被删除，跳过这一题继续。</p>'+button('跳过这一题','quizSkip','primary block')+button('结束自测并返回','quizBack','ghost block')+'</div>';
    } else {
      const f=E.learningFields(w),retry=qz.first.some(r=>r.idx===idx),kindLabel={d1:'看英文想中文',d2:'看中文默写英文'}[item.kind];
      if(!f.meaning || (item.kind==='d2' && !f.pos)){
        body='<div class="word-card"><h2>当前词条待补全</h2><p class="small muted">这个词缺少自测所需的释义或词性，跳过它继续其余题目。</p>'+button('跳过这一题','quizSkip','primary block')+'</div>';
      } else {
        const prompt=E.promptOf(w,item.kind);
        body='<div class="word-card"><span class="pill">'+(retry?'重来 · ':'')+kindLabel+'</span>';
        if(item.kind==='d1'){
          body+='<div class="word-term" style="margin-top:20px">'+esc(w.term)+'</div><div class="word-phonetic">'+esc(w.phonetic)+'</div>'+button('♪ 朗读','speak','ghost sm','data-id="'+w.id+'"')+(qz.revealed?'<div class="answer"><div class="meaning">'+esc(prompt.meaning)+'</div><div class="pos">'+esc(prompt.pos)+'</div>'+exampleHTML(w)+'</div>':'<div class="reveal-hint">先回想当前目标词义，再显示答案</div>')+'</div>'+(qz.revealed?'<div class="grade-bar" style="grid-template-columns:1fr 1fr">'+button('不认识','quizSelf','g1 grade','data-ok="0"')+button('认识','quizSelf','g3 grade','data-ok="1"')+'</div>':button('显示中文','quizReveal','primary block'));
        } else {
          body+='<div class="answer meaning" style="font-size:27px;font-weight:700">'+esc(prompt.meaning)+'</div><div class="word-phonetic">'+esc(prompt.pos)+'</div><p class="tiny muted">默写对应的英文词；同义词不自动判对。</p><form class="quiz-box" data-form="quizAnswer" autocomplete="off">'+field('ans','英文单词','','autocapitalize="none" autocorrect="off" spellcheck="false" required')+'<button class="btn primary block" type="submit">提交</button></form></div>';
        }
      }
    }
    return '<div class="study">'+(state.error?'<div class="notice error" role="alert">'+esc(state.error)+'</div>':'')+header+body+'<p class="tiny muted shortcut-hint">快捷键：空格/Enter 显示答案，1 不认识 · 2 认识；反馈页 Enter 继续；Esc 关闭弹层。</p></div>';
  }
  function exampleHTML(w) {return '<div class="example">'+(w.example?'<span class="tiny muted">收录例句</span><p>'+esc(w.example)+'</p>':'<p class="small muted">暂无例句，可在词表编辑补充。</p>')+'</div>';}
  // 额外提供一个虚拟的“高频核心词”词本：取六套词本合并后按 ECDICT 词频排序的前 2000 词；不改动原始目录文件。
  const CORE_BOOK_ID='core';
  function uiWordbookCatalog() {
    const catalog=window.WordbookCatalog;
    if(!catalog?.books?.length||!Array.isArray(catalog.entries))return catalog;
    if(catalog.books.some(book=>book.id===CORE_BOOK_ID))return catalog;
    const count=Math.min(2000,catalog.entries.length);
    const coreEntries=Array.from({length:count},(_,i)=>i);
    return {...catalog,books:[{id:CORE_BOOK_ID,name:'高频核心词（六套词本词频前 2000）',entries:coreEntries},...catalog.books]};
  }
  function wordbookPreview(bookId,limit=100){
    const plan=window.Wordbooks.plan(uiWordbookCatalog(),bookId,words(),limit);
    return '<p>本词本 '+plan.total+' 词 · 已收录 '+plan.duplicates+' 词 · 还可添加 '+plan.remaining+' 词</p><p><b>本次添加 '+plan.rows.length+' 词</b>，按词库词频顺序跳过已有词；再次导入会接着添加剩余词。</p>'+
      (plan.rows.length?'<ul>'+plan.rows.slice(0,6).map(row=>'<li><b>'+esc(row.term)+'</b> · '+esc(row.meaning.replace(/\n/g,'；').slice(0,90))+'</li>').join('')+'</ul>':'<p>这个词本已全部收录，可换一个词本。</p>');
  }
  function wordbooksView(){
    const catalog=uiWordbookCatalog();
    if(!catalog?.books?.length||!window.Wordbooks){
      if(state.modal?.error)return '<h3>开源词本</h3><p class="notice error">'+esc(state.modal.error)+'</p>';
      return '<h3>开源词本</h3><p class="notice">正在载入词本资源…</p>';
    }
    const first=catalog.books[0];
    return '<h3>开源词本</h3><p class="small muted">内置中文释义、词性和可用音标，无需账号、API Key 或联网下载。词表按 ECDICT 的考试标签整理，供学习参考；「高频核心词」由六套词本按词频合并取前 2000 词。</p><form data-form="wordbook" class="stack"><label class="field-label">选择词本<select class="field" name="book">'+catalog.books.map(book=>'<option value="'+esc(book.id)+'">'+esc(book.name)+' · '+book.entries.length+' 词</option>').join('')+'</select></label><label class="field-label">本次导入数量<select class="field" name="limit"><option value="20">20 词 · 先试一组</option><option value="100" selected>100 词</option><option value="500">500 词</option></select></label><div id="wordbookPreview" class="notice" aria-live="polite">'+wordbookPreview(first.id)+'</div><p class="small muted">仅新增当前账号未收录的词，按每关词数自动分关；每日新词限额继续生效。保留已有释义、重点标记和学习进度。内置词本同时充当离线词典：录入的词若在词本中，缺少的释义/词性/音标会离线补全，词本没有的词才联网查词。</p><button class="btn primary block" type="submit">添加到我的词库</button></form><details style="margin-top:16px"><summary>来源与开源许可</summary><p class="small">'+esc(catalog.source.name)+' · '+esc(catalog.source.license)+'<br>'+esc(catalog.source.url)+'</p><p class="tiny muted">这是开源词库的标签分类，不代表官方完整考试大纲；部分词条可能缺少音标，多义词可在编辑页选择本轮目标词义。</p><pre class="tiny" style="white-space:pre-wrap;overflow-wrap:anywhere">'+esc(catalog.source.licenseText)+'</pre></details>';
  }
  function updateWordbookPreview(){
    const form=document.querySelector('form[data-form="wordbook"]'),preview=$('#wordbookPreview');
    if(!form||!preview||!window.WordbookCatalog)return;
    const plan=window.Wordbooks.plan(uiWordbookCatalog(),form.elements.book.value,words(),Number(form.elements.limit.value));
    preview.innerHTML=wordbookPreview(form.elements.book.value,Number(form.elements.limit.value));
    form.querySelector('button[type="submit"]').disabled=!plan.rows.length;
  }
  function wordDetailView(w) {
    const today=store.today(), f=E.learningFields(w);
    const events=db().events.filter(e=>e.userId===user().id && e.wid===w.id).reverse();
    const firsts=events.filter(e=>e.first), correct=firsts.filter(e=>e.ok).length;
    const modeLabel={d1:'Day 1 · 英→中',d2:'Day 2 · 中→英',d3:'Day 3 · 听写',review:'复习 · 中→英'};
    const history=events.length
      ? '<div class="history-list">'+events.slice(0,60).map(e=>'<div class="history-row"><span class="history-date">'+esc(e.date)+'</span><span class="pill">'+esc(modeLabel[e.mode]||e.mode)+'</span><span class="small">'+(e.first?'首轮':'重试')+'</span><span class="history-ok '+(e.ok?'ok':'no')+'">'+(e.ok?'✓ 正确':'✗ 错误')+'</span></div>').join('')+'</div>'+(events.length>60?'<p class="tiny muted">仅显示最近 60 条，共 '+events.length+' 条作答记录。</p>':'')
      : '<p class="small muted">还没有作答记录。</p>';
    return '<h3>'+esc(w.term)+' <span class="pill">第 '+w.level+' 关</span></h3>'+
      '<div class="detail-meta small">'+
        '<div>音标：'+esc(w.phonetic||'—')+' · 收录词性：'+esc(w.posCn||'—')+'</div>'+
        '<div>收录释义：'+esc(w.meaning||'—')+'</div>'+
        '<div>本轮目标：'+esc([f.pos,f.meaning||'待补充'].filter(Boolean).join(' · '))+'</div>'+
        (w.example?'<div>例句：'+esc(w.example)+'</div>':'')+
        '<div>状态：'+(w.unresolved?'待重学':w.seen?'已开始':'未开始')+' · 重点：'+(w.key?'是':'否')+' · 阶段：Day '+w.stage+'</div>'+
        '<div>错误次数：'+w.lapses+' · 难度系数 EF '+w.ef+' · 连续正确 '+w.reps+' 次 · 当前间隔 '+w.interval+' 天</div>'+
        '<div>'+esc(reviewStatusText(w,today))+'</div>'+
        '<div>上次作答：'+esc(w.last||'—')+' · 录入：'+esc((w.created||'').slice(0,10)||'—')+'</div>'+
      '</div>'+
      '<div class="section-title">答题历史 · 首轮正确率 '+(firsts.length?Math.round(100*correct/firsts.length)+'%（'+correct+' / '+firsts.length+'）':'—')+'</div>'+history+
      '<div class="stack" style="margin-top:16px">'+button('编辑该词','edit','primary block','data-id="'+esc(w.id)+'"')+button('朗读','speak','ghost block','data-id="'+esc(w.id)+'"')+'</div>';
  }
  function modalView() {
    if(!state.modal) return '';
    const m=state.modal;let body='';
    if(m.type==='updateStatus') body='<h3>检查更新</h3><p class="notice">'+esc(m.message)+'</p><p class="tiny muted">检查失败不会影响使用或本地学习数据。</p>';
    else if(m.type==='updateResult') {
      const result=m.result||{};
      if(result.status==='available')body='<h3>发现新版 '+esc(result.version)+'</h3><p class="small muted">当前版本 '+esc(result.current_version)+' · 更新源：'+esc(result.source||'备用更新源')+'</p><div class="notice"><b>更新说明</b><p style="white-space:pre-wrap">'+esc(result.notes||'新版本可用').replace(/\n/g,'<br>')+'</p><p>安装包约 '+(Number(result.size_bytes)/1024/1024).toFixed(1)+' MB，下载后将校验文件完整性，再由你确认保存位置。</p></div><p class="small muted">下载后关闭客户端，再手动运行安装程序。数据保留在本机，无需重新注册。</p>'+button('选择位置并下载验证过的安装包','downloadUpdate','primary block');
      else if(result.status==='current')body='<h3>已经是最新版</h3><p>当前版本 '+esc(result.current_version)+'；更新服务确认最新版本为 '+esc(result.version)+'。</p><p class="tiny muted">更新源：'+esc(result.source||'')+'</p>';
      else body='<h3>暂时无法检查更新</h3><p class="notice error">'+esc(result.error||'更新检查失败')+'</p><p class="small muted">可稍后重试或换网络。检查失败不会影响离线学习；不显示“已是最新版”以免产生误报。</p>';
    } else if(m.type==='updateSaved') body='<h3>安装包已保存并通过校验</h3><p>保存位置：</p><pre class="tiny" style="white-space:pre-wrap;overflow-wrap:anywhere">'+esc(m.path)+'</pre><p class="small muted">关闭边贝边记，再双击这个 .exe 安装。请勿删除应用数据目录；正常安装会保留学习进度。</p>';
    else if(m.type==='detail'){const w=wordById(m.id);if(!w)return '';body=wordDetailView(w);}
    else if(m.type==='password') body='<h3>修改密码</h3><form data-form="password" class="stack">'+field('cur','当前密码','','type="password" autocomplete="current-password" required')+field('pw','新密码（至少6位）','','type="password" minlength="6" autocomplete="new-password" required')+field('pw2','再次输入新密码','','type="password" autocomplete="new-password" required')+'<p class="tiny muted">密码只保存在本机，修改后请用新密码登录；不影响词库、进度和备份。忘记密码无法找回，请妥善保管。</p><button class="btn primary block" type="submit">保存新密码</button></form>';
    else if(m.type==='autoBackup') {
      const st=state.backupStatus||{enabled:false,directory:'',last_on:'',keep:7};
      body='<h3>自动备份</h3>'+(st.enabled
        ?'<div class="notice"><b>已开启</b><p>备份文件夹：</p><pre class="tiny" style="white-space:pre-wrap;overflow-wrap:anywhere">'+esc(st.directory)+'</pre><p>当前账号上次自动备份：'+esc(st.last_on||'尚未备份')+'</p><p>各账号每天首次使用时分别导出 JSON，各保留最近 '+(st.keep||7)+' 份自动备份。</p></div>'
        :'<p class="small muted">尚未开启。选择文件夹后，各账号每天首次使用时分别导出 JSON，各保留最近 7 份自动备份文件，不会上传或同步到网络。</p>')+
        button(st.enabled?'更换备份文件夹':'选择备份文件夹','pickBackupDir','primary block')+
        (st.enabled?button('立即备份一次','backupNow','ghost block'):'')+
        (st.enabled?button('关闭自动备份','disableBackup','ghost block'):'')+
        '<p class="tiny muted">自动备份只保存在本机所选文件夹；手动导出 JSON 仍然可用。备份包含词库、进度、统计和中途练习，不含登录密码。</p>';
    }
    else if(m.type==='edit') {
      const w=wordById(m.id);if(!w) return '';
      body='<h3>编辑 '+esc(w.term)+'</h3><form data-form="edit" data-id="'+w.id+'" class="stack">'+field('term','单词',w.term,'maxlength="40" required')+field('meaning','收录释义（保留原词义）',w.meaning)+field('posCn','收录词性，如 名词 / 动词',w.posCn)+field('targetMeaning','本轮目标词义（留空沿用收录释义）',w.targetMeaning)+field('targetPos','本轮目标词性（留空沿用收录词性）',w.targetPos)+'<p class="tiny muted">可指定一个学习义项；中文提示并非唯一同义表达，判题仅接受当前英文词条，大小写和空格归一化，差字母仍算错。</p>'+field('phonetic','音标',w.phonetic)+field('example','例句（仅使用你收录的内容）',w.example)+'<label class="small"><input name="key" type="checkbox" '+(w.key?'checked':'')+'> 个人重点（不影响到期/重学义务）</label><button class="btn primary block" type="submit">保存</button>'+button('自动查词补全（离线优先）','lookup','soft block','data-id="'+w.id+'"')+button('删除词条','delete','danger block','data-id="'+w.id+'"')+'</form>';
    } else if(m.type==='wordbooks') body=wordbooksView();
    else if(m.type==='quiz') {
      const pool=filteredWords(),d1=pool.filter(w=>E.learningFields(w).meaning).length,d2=pool.filter(w=>{const f=E.learningFields(w);return f.meaning&&f.pos;}).length;
      body='<h3>随机自测</h3><p class="small muted">从当前筛选结果中随机抽题（共 '+pool.length+' 词：可英→中 '+d1+' 词，可中→英 '+d2+' 词）。自测只保存在当前页面内存，不写入词条、到期日、阶段或统计。</p>'+(pool.length
        ?'<form data-form="quizStart" class="stack"><label class="field-label">题目数量<select class="field" name="count"><option value="10">10 题</option><option value="20" selected>20 题</option><option value="50">50 题</option><option value="all">全部（'+pool.length+' 词）</option></select></label><label class="field-label">题型<select class="field" name="mode"><option value="mixed">混合（英→中 / 中→英）</option><option value="d1">英→中 · 自评认识/不认识</option><option value="d2">中→英 · 默写英文</option></select></label><button class="btn primary block" type="submit">开始自测</button></form>'
        :'<p class="notice">当前筛选结果为空，请先在单词页调整筛选或录入单词。</p>')+'<p class="tiny muted" style="margin-top:10px">缺少释义或词性的词会自动跳过对应题型；到期的词可在正式复习中作答，这里不计入学习进度。</p>';
    }
    else if(m.type==='exportWords') body='<h3>导出词表</h3><p class="small muted">导出当前账号全部 '+words().length+' 个词条（按关卡和录入顺序）。导出文件只在本机保存，不上传网络。</p><div class="stack">'+button('导出 CSV 表格（.csv）','exportCsv','primary block')+button('导出 Anki 卡片（.tsv）','exportAnki','primary block')+'</div><p class="tiny muted">CSV 含单词、释义、音标、例句、词性、本轮目标义项、关卡、重点、阶段、错误次数、下次复习等列，可用 Excel 打开；Anki TSV 列顺序为 单词、释义、音标、例句、词性，可在 Anki 中按制表符导入，也能直接粘贴回「批量导入」。</p>';
    else if(m.type==='reminder') {
      const r=state.reminder;
      body='<h3>学习提醒</h3><form data-form="reminder" class="stack"><label class="small"><input type="checkbox" name="enabled" '+(r.enabled?'checked':'')+'> 开启每日学习提醒</label>'+field('time','提醒时间',r.time,'type="time" required')+'<p class="tiny muted">提醒只在本机生效：到设定时间后，如果当天还有到期/待重学词、可开始的阶段任务或保存中的练习，并且当前不在练习或自测页面，'+(desktop?'客户端会弹出本机提醒窗口，确认后跳到首页；':'浏览器版会在页面底部显示提醒（请保持本页打开）；')+'每天最多提醒一次。关闭程序或页面后不会提醒，也不发送系统通知或联网。'+(desktop?'':'')+'</p><button class="btn primary block" type="submit">保存提醒设置</button></form>';
    }
    else if(m.type==='importWords') body='<h3>批量导入词表</h3><form data-form="words" class="stack"><p class="small muted">每行:单词 | 释义 | 音标 | 例句 | 词性。支持 Tab、CSV、竖线。规范化单词后去重;缺少释义、音标、词性或音频会优先用内置离线词典补全,词本未收录时再联网查词,已有内容保留。</p><label class="field-label">词表<textarea class="field" name="text" required placeholder="apple | 苹果 | /ˈæpəl/ | | 名词"></textarea></label><div id="importPreview" class="notice">输入词表后显示预览</div><label class="field-label">选择词表文件<input id="wordFile" type="file" accept=".txt,.csv,.tsv"></label><button class="btn primary block" type="submit">导入词表</button></form>';
    else if(m.type==='cap') body='<h3>每关单词数</h3><form data-form="cap" class="stack">'+field('n','5—200 个词',prefs().levelSize,'type="number" min="5" max="200" required')+'<p class="tiny muted">已有正式练习与封关词表保持不变。</p><button class="btn primary block" type="submit">保存设置</button></form>';
    else if(m.type==='limits') body='<h3>学习限额</h3><form data-form="limits" class="stack">'+field('daily','每日新词上限（0—200）',prefs().dailyNewLimit,'type="number" min="0" max="200" required')+field('batch','每批复习词数（1—30）',prefs().reviewBatchSize,'type="number" min="1" max="30" required')+'<p class="small muted">新词按本地自然日首次显示 D1 的不同词计，不按录入数、答题或重试计。0 只暂停未见新词；旧阶段与复习不受影响。降低上限保留已见题及进度，未见题到明天或提高后继续。复习批次设置从下一批生效。</p><button class="btn primary block" type="submit">保存限额</button></form>';
    else if(m.type==='pause') body='<h3>退出与重新开始</h3><p class="help">本题、反馈、首轮成绩和剩余队列已自动保存。保存退出后可从首页继续同一练习。</p><div class="stack">'+button('保存并退出','saveExit','primary block')+button('继续当前练习','close','ghost block')+button('本批从头再练（保留首轮统计）','restart','ghost block')+'</div><p class="tiny muted">从头再练只重排本批队列，不清除首次新词额度或历史答案；已答词再次作答算重试。</p>';
    else if(m.type==='backup') body='<h3>恢复备份 / 合并词库</h3><form data-form="backup" class="stack"><label class="import-choice"><input type="radio" name="mode" value="restore" checked><span>恢复备份<small>覆盖当前账号的词库、日程、进度、设置、复习、统计和中途队列；保留本地登录密码，导入前再次确认。支持 v3 / v4 / v5，新版含首次新词事件与目标义项。</small></span></label><label class="import-choice"><input type="radio" name="mode" value="merge"><span>合并词库<small>仅新增未重复词条，含收录词义、目标义项及例句；按当前设置分关。保留当前设置、日程、统计和练习，不合并来源进度。同一备份可重复操作。</small></span></label><label class="field-label">JSON 备份文件<input type="file" name="file" accept=".json,application/json" required></label><p class="tiny muted">完整校验通过后一次保存，坏文件不改数据。覆盖前建议先导出。</p><button class="btn primary block" type="submit">读取并导入</button></form>';
    else if(m.type==='levels') {
      const ls=E.levelsOf(db(),user().id,store.today());
      body='<h3>关卡与正式日程</h3>'+(ls.length?ls.map(l=>'<div class="card card-pad" style="margin-bottom:10px"><div class="between"><b>第 '+l.level+' 关 · '+l.total+' 词</b>'+button('查看词表','pickLevel','sm ghost','data-level="'+l.level+'"')+'</div><p class="tiny muted">'+[1,2,3].map(n=>{const s=l.schedule['d'+n];return 'D'+n+'：'+(s.skipped?'无重点词，免考':s.doneOn?'正式完成 '+s.doneOn:s.legacyDone?'旧版已练，日期未知':s.availableOn?'最早 '+s.availableOn:'等待前一阶段');}).join('<br>')+'</p><span class="pill">'+(l.completed?'关卡阶段已完成':l.ready?'已成关':'攒词中')+'</span></div>').join(''):'<p class="small muted">尚未录词</p>');
    }
    return '<div class="sheet-mask" data-act="mask"><section class="sheet" role="dialog" aria-modal="true" aria-label="'+esc({'edit':'编辑单词','detail':'单词详情','password':'修改密码','autoBackup':'自动备份','importWords':'批量导入','wordbooks':'开源词本','exportWords':'导出词表','quiz':'随机自测','reminder':'学习提醒','updateStatus':'检查更新','updateResult':'检查更新','updateSaved':'检查更新','cap':'每关词数','limits':'学习限额','pause':'退出与重新开始','backup':'导入备份','levels':'阶段日程'}[m.type])+'"><button class="icon-btn" data-act="close" aria-label="关闭弹层" style="display:block;margin-left:auto">×</button>'+body+'</section></div>';
  }
  function render() {
    if(store.corruptRaw){ $('#app').innerHTML=recoveryView();return; }
    const u=user();
    if(!u) { $('#app').innerHTML=authView();return; }
    const route=(location.hash||'#/home').replace(/^#\/?/,'').split('/')[0];
    $('#app').innerHTML=(route==='study'?studyView():route==='quiz'?quizView():route==='all'?allView():route==='stats'?statsView():route==='me'?meView():homeView())+modalView();
    if(route==='all')renderAllResults();
    if(state.modal?.type==='wordbooks')updateWordbookPreview();
    if(route==='study' && !state.modal){const input=$('form[data-form="answer"] input[name="ans"]');if(input && document.activeElement!==input)input.focus();}
    if(route==='quiz' && !state.modal && state.quiz?.phase==='ask'){const input=$('form[data-form="quizAnswer"] input[name="ans"]');if(input && document.activeElement!==input)input.focus();}
  }
  async function hashPassword(pw,salt,stored) {
    const alg=stored?.startsWith('plain:')?'plain':'pbkdf2';
    if(alg==='pbkdf2') {
      if(!crypto.subtle) throw new Error('请从 localhost 启动地址打开，再登录');
      const enc=new TextEncoder(),key=await crypto.subtle.importKey('raw',enc.encode(pw),'PBKDF2',false,['deriveBits']);
      const bits=await crypto.subtle.deriveBits({name:'PBKDF2',salt:enc.encode(salt),iterations:120000,hash:'SHA-256'},key,256);
      return 'pbkdf2:'+Array.from(new Uint8Array(bits)).map(b=>b.toString(16).padStart(2,'0')).join('');
    }
    let s=salt+':'+pw+':wordisle',h=0x811c9dc5>>>0;
    for(let r=0;r<128;r++){for(let i=0;i<s.length;i++){h=(h^s.charCodeAt(i))>>>0;h=Math.imul(h,16777619)>>>0;h=((h<<13)|(h>>>19))>>>0;}s=h.toString(16)+s;}
    return 'plain:'+(h>>>0).toString(16).padStart(8,'0')+s.length.toString(16);
  }
  function splitLine(line,sep) {
    const out=[];let current='',quoted=false;
    for(let i=0;i<line.length;i++){const c=line[i];if(c==='"'){if(quoted && line[i+1]==='"'){current+='"';i++;}else quoted=!quoted;}else if(c===sep&&!quoted){out.push(current.trim());current='';}else current+=c;}
    out.push(current.trim());return out;
  }
  function parseRows(text) {
    return String(text).split(/\r?\n/).filter(l=>l.trim()&&!l.trim().startsWith('#')).map(line=>{
      const p=splitLine(line,line.includes('\t')?'\t':line.includes('|')?'|':',');
      return {term:E.normalizeTerm(p[0]),meaning:p[1]||'',phonetic:p[2]||'',example:p[3]||'',posCn:p[4]||''};
    }).filter((r,i)=>r.term && !(i===0 && /^(word|term|单词)$/i.test(r.term)));
  }
  function validImportTerm(value){return /^[A-Za-z][A-Za-z'. -]{0,39}$/.test(E.normalizeTerm(value));}
  function updateImportPreview(){
    const el=$('#importPreview'),area=document.querySelector('textarea[name="text"]');if(!el||!area)return;
    const rows=parseRows(area.value),valid=rows.filter(r=>validImportTerm(r.term)),invalid=rows.length-valid.length;
    const seen=new Set(),duplicates=rows.filter(r=>{const k=E.termKey(r.term);if(seen.has(k))return true;seen.add(k);return false;}).length;
    const existing=new Set(words().map(w=>E.termKey(w.term))),existingCount=valid.filter(r=>existing.has(E.termKey(r.term))).length;
    el.className='notice '+(invalid?'error':'');
    el.innerHTML=rows.length?'解析 '+rows.length+' 行，可新增约 '+Math.max(0,valid.length-duplicates-existingCount)+' 词；输入内重复 '+duplicates+'，已有词 '+existingCount+(invalid?'，格式非法 '+invalid+'，请修正后再导入。':'。'):'输入词表后显示预览';
  }
  const posMap={noun:'名词',verb:'动词',adjective:'形容词',adverb:'副词',preposition:'介词',pronoun:'代词',conjunction:'连词',interjection:'感叹词',article:'冠词',n:'名词',v:'动词',adj:'形容词',adv:'副词',prep:'介词',conj:'连词'};
  async function jsonFetch(url,timeout=8000) {
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
    try{const r=await fetch(url,{signal:controller.signal,cache:'no-store'});if(!r.ok)throw new Error('http '+r.status);return await r.json();}finally{clearTimeout(timer);}
  }
  // 旧路径：没有本地查词服务时（例如被其他静态服务器托管）直接请求两个仍支持跨域的公共接口。
  // 已移除超时率很高的 allorigins 百度代理，避免回退时再空等 8 秒。
  async function legacyLookup(key) {
    const results=await Promise.all([
      jsonFetch('https://api.dictionaryapi.dev/api/v2/entries/en/'+encodeURIComponent(key)).catch(()=>null),
      jsonFetch('https://api.mymemory.translated.net/get?q='+encodeURIComponent(key)+'&langpair=en|zh-CN').catch(()=>null)
    ]);
    const entry=Array.isArray(results[0])?results[0][0]:null;
    const translated=results[1]?.responseData?.translatedText||'';
    const meaning=/\p{Script=Han}/u.test(translated)&&translated.length<120?translated:'';
    const meanings=entry?.meanings||[];
    const parts=[...new Set(meanings.map(m=>posMap[m.partOfSpeech]||m.partOfSpeech))].slice(0,4).join(' / ');
    const phonetic=entry?.phonetic || entry?.phonetics?.find(p=>p.text)?.text || '';
    const audio=entry?.phonetics?.find(p=>p.audio?.startsWith('https://'))?.audio || '';
    return {meaning,posCn:parts,phonetic,audio};
  }
  // 优先同源固定上游接口：服务端聚合有道/百度/MyMemory/Free Dictionary，避免跨域和失效代理。
  async function lookupSources(key) {
    if(desktop)return desktop.lookup(key);
    try {
      const data=await jsonFetch('/api/lookup?term='+encodeURIComponent(key),12000);
      if(!data || typeof data!=='object')throw new Error('bad response');
      return {meaning:String(data.meaning||''),posCn:String(data.posCn||''),phonetic:String(data.phonetic||''),audio:String(data.audio||'')};
    } catch(error) {
      // 5xx 表示本机查词服务已尝试过全部上游，不再重复直连；404/网络错误才回退旧路径。
      if(/^http 5/.test(String(error.message||'')))return {meaning:'',posCn:'',phonetic:'',audio:''};
      return legacyLookup(key);
    }
  }
  // 自动补全字段：与实际 lookup 写入的 patch 保持一致。en 只在备份数据中出现，
  // 现有查词与界面都不产出该字段，纳入会为不可见字段反复请求，故不纳入。
  const AUTO_FIELDS=['meaning','posCn','phonetic','audio'];
  const autoGaps=w=>AUTO_FIELDS.filter(k=>!String(w?.[k]??'').trim());
  // 内置离线词典：复用内置词本（约 1.1 万词条，带中文释义、词性和部分音标），无需联网。
  let offlineMap=null;
  function offlineLookup(key) {
    const catalog=window.WordbookCatalog;
    if(!catalog?.entries)return null;
    const wanted=E.termKey(key);
    if(!offlineMap){
      offlineMap=new Map();
      for(const entry of catalog.entries){const k=E.termKey(entry.term);if(k&&!offlineMap.has(k))offlineMap.set(k,entry);}
    }
    const entry=offlineMap.get(wanted);
    if(!entry)return null;
    const meaning=String(entry.meaning||'').trim(),posCn=String(entry.posCn||'').trim(),phonetic=String(entry.phonetic||'').trim();
    if(!meaning&&!posCn&&!phonetic)return null;
    return {meaning,posCn,phonetic,audio:''};
  }
  const offlineAudioUrl=key=>'https://dict.youdao.com/dictvoice?'+new URLSearchParams({audio:key,type:'2'}).toString();
  async function collectLookup(id,term) {
    const key=E.termKey(term);
    let data={meaning:'',posCn:'',phonetic:'',audio:''},offline=false;
    try{await loadWordbookCatalog();}catch(_){}
    if(wordById(id)?.term===term){const local=offlineLookup(key);if(local){offline=true;data={...data,...local};}}
    // 内置词本已覆盖核心字段时不再联网；词本未收录（或仍缺核心字段）才请求在线词典。
    const current=wordById(id);
    const hasMeaning=!!(data.meaning || String(current?.meaning||'').trim());
    const needOnline=!!current && autoGaps(current).some(k=>!data[k] && !(k==='audio' && hasMeaning));
    let usedOnline=false;
    if(needOnline){
      try{
        const online=await lookupSources(key);
        for(const k of AUTO_FIELDS)if(!data[k]&&online?.[k]){data[k]=String(online[k]);usedOnline=true;}
      }catch(_){/* 离线或上游不可用时保留内置词典结果 */}
    }
    // 有释义但缺音频时按词条合成在线发音地址，无需为音频单独联网；播放时若断网会自动退回系统朗读。
    // 仅在词典给出了释义，或词条核心字段（释义/词性/音标）本就齐全时合成，避免查词失败时只补一个音频掩盖失败。
    const latest=wordById(id);
    const coreIncomplete=latest?autoGaps(latest).some(k=>k!=='audio'):true;
    const finalMeaning=!!(data.meaning || (!coreIncomplete && String(latest?.meaning||'').trim()));
    if(!data.audio && finalMeaning)data.audio=offlineAudioUrl(key);
    return {...data,offline,usedOnline};
  }
  const lookupBusy=new Set();
  // 后台查词完成时不要重绘正在输入的弹层或录词框，避免丢掉尚未保存的手填内容。
  function renderIfIdle() {
    const a=document.activeElement;
    if(state.modal || (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)))return;
    render();
  }
  async function lookup(id,opts={}) {
    const quiet=!!opts.quiet;
    const w=wordById(id);if(!w)return 0;
    if(lookupBusy.has(id))return 0;
    if(!autoGaps(w).length){if(!quiet)toast('自动字段已完整，无需查词');return 0;}
    const term=w.term;
    lookupBusy.add(id);
    if(!quiet)toast('正在查词（内置离线词典优先）…');
    try {
      const data=await collectLookup(id,term);
      const current=wordById(id);if(!current || current.term!==term)return 0;
      const patch={},missing=autoGaps(current);
      for(const k of AUTO_FIELDS)if(missing.includes(k) && data[k])patch[k]=data[k];
      if(!Object.keys(patch).length){if(!quiet)toast('未取得可用释义；请手动编辑补全，联网词典可能受限');return 0;}
      const result=await act(async()=>await store.editWord(id,patch));
      if(result===false)return 0;
      if(!quiet){
        opts.deferRender?renderIfIdle():render();
        toast(data.offline&&!data.usedOnline?'已用内置离线词典补充字段；请核对释义与词性':'已补充可用词典字段；请核对释义与词性');
      }
      return Object.keys(patch).length;
    } finally { lookupBusy.delete(id); }
  }
  // 批量导入后按词顺序查词：一次只跑一个词（词本未收录时内部回退在线接口），已有字段不覆盖。
  async function lookupMissing(ids) {
    const pending=ids.filter(id=>autoGaps(wordById(id)).length);
    if(!pending.length)return;
    let patched=0;
    for(const id of pending){try{patched+=await lookup(id,{quiet:true});}catch(_){/* 单个词失败不阻断其余词 */}}
    if(!patched){toast('查词未取得可用字段；请手动编辑补全');return;}
    renderIfIdle();
    toast('已自动补充 '+patched+' 处词典信息；请核对释义与词性');
  }
  let voicesLoading=null;
  function englishVoices() {
    if(!window.speechSynthesis)return [];
    try{return speechSynthesis.getVoices().filter(v=>/^en([-_]|$)/i.test(v.lang||''));}catch(_){return [];}
  }
  function loadEnglishVoices(timeout=1500) {
    const now=englishVoices();
    if(now.length||!window.speechSynthesis)return Promise.resolve(now);
    if(voicesLoading)return voicesLoading;
    voicesLoading=new Promise(resolve=>{
      let settled=false;
      const finish=()=>{if(settled)return;settled=true;clearTimeout(timer);speechSynthesis.removeEventListener?.('voiceschanged',onChange);voicesLoading=null;resolve(englishVoices());};
      const onChange=()=>{if(englishVoices().length)finish();};
      const timer=setTimeout(finish,timeout);
      speechSynthesis.addEventListener?.('voiceschanged',onChange);
      try{speechSynthesis.getVoices();}catch(_){}
    });
    return voicesLoading;
  }
  function pickEnglishVoice(voices) {
    return voices.find(v=>/^en[-_]us/i.test(v.lang))||voices.find(v=>/^en[-_]gb/i.test(v.lang))||voices[0];
  }
  function speakTTS(text) {
    return new Promise(resolve=>{
      if(!window.speechSynthesis){toast('浏览器缺少朗读支持，请换用带英语语音的浏览器');resolve(false);return;}
      loadEnglishVoices().then(voices=>{
        try{
          const voice=pickEnglishVoice(voices),utterance=new SpeechSynthesisUtterance(text);
          utterance.lang=voice?.lang||'en-US';utterance.rate=.85;if(voice)utterance.voice=voice;
          utterance.onend=()=>resolve(true);
          utterance.onerror=event=>{
            if(/cancel|interrupt/i.test(String(event?.error||''))){resolve(false);return;}
            toast('发音失败，请检查网络或系统英语音色；可退出保留本题，或使用中文提示');resolve(false);
          };
          const start=()=>{try{speechSynthesis.speak(utterance);}catch(_){toast('发音失败，请检查浏览器语音支持');resolve(false);}};
          if(speechSynthesis.speaking||speechSynthesis.pending){speechSynthesis.cancel();setTimeout(start,60);}else start();
        }catch(_){toast('发音失败，请检查浏览器语音支持');resolve(false);}
      });
    });
  }
  async function speak(id) {
    const w=wordById(id);if(!w)return false;
    if(w.audio){
      try{await new Audio(w.audio).play();return true;}catch(_){/* 网络音频不可用时回退系统语音 */}
    }
    return speakTTS(w.term);
  }
  async function exportData() {
    const payload=E.serializeBackup(store.exportBackup());
    if(desktop){const saved=await desktop.exportFile('边贝边记备份-'+store.today()+'.json',payload);toast(saved?'备份已保存':'已取消保存');return;}
    const blob=new Blob([payload],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download='边贝边记备份-'+store.today()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);toast('已请求下载备份，请在浏览器下载列表确认文件');
  }
  async function exportWordList(kind) {
    const list=words().slice().sort((a,b)=>a.level-b.level || String(a.created||'').localeCompare(String(b.created||'')) || a.term.localeCompare(b.term));
    if(!list.length){toast('词库还是空的，先收录一些词吧');return;}
    const isCsv=kind==='csv';
    const body=isCsv?window.WordExport.toCsv(list,E.learningFields):window.WordExport.toAnkiTsv(list,E.learningFields);
    const name='边贝边记词表-'+store.today()+(isCsv?'.csv':'.tsv');
    if(desktop){const saved=await desktop.exportFile(name,body);toast(saved?'词表已保存':'已取消保存');return;}
    const blob=new Blob([body],{type:isCsv?'text/csv;charset=utf-8':'text/tab-separated-values;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);toast('已请求下载词表，请在浏览器下载列表确认文件');
  }
  document.addEventListener('click',async event=>{
    const el=event.target.closest('[data-act]');if(!el)return;
    const a=el.dataset.act;
    if(a==='mask' && event.target.closest('.sheet'))return;
    event.preventDefault();
    if(state.busy)return;
    setBusy(true);
    await act(async()=>{
      switch(a){
        case 'go':go(el.dataset.to);break;
        case 'home':go('#/home');break;
        case 'authMode':state.auth=state.auth==='reg'?'login':'reg';state.error='';render();break;
        case 'checkUpdate':{
          if(!desktop){toast('只有 Windows 桌面版支持检查更新');break;}
          state.modal={type:'updateStatus',message:'正在检查新版；网络请求每个地址最多等待 6 秒。'};render();
          try{const result=await desktop.checkUpdate();state.modal={type:'updateResult',result};render();}
          catch(error){state.modal={type:'updateResult',result:{status:'error',error:'暂时无法检查更新：'+(error.message||String(error)),current_version:VERSION}};render();}
          break;
        }
        case 'downloadUpdate':{
          state.modal={type:'updateStatus',message:'正在下载并校验安装包；下载时网络中断可稍后重试。'};render();
          try{const path=await desktop.downloadUpdate();state.modal={type:'updateSaved',path};render();}
          catch(error){state.modal={type:'updateResult',result:{status:'error',error:error.message||String(error),current_version:VERSION}};render();}
          break;
        }
        case 'levels':case 'cap':case 'limits':case 'pause':case 'backup':case 'importWords':case 'exportWords':state.modal={type:a};render();break;
        case 'wordbooks':{
          if(window.WordbookCatalog){state.modal={type:'wordbooks'};render();break;}
          state.modal={type:'wordbooks',loading:true};render();
          try{await loadWordbookCatalog();}catch(error){state.modal={type:'wordbooks',error:error.message||String(error)};render();break;}
          if(state.modal?.type==='wordbooks'){state.modal={type:'wordbooks'};render();}
          break;
        }
        case 'detail':state.modal={type:'detail',id:el.dataset.id};render();break;
        case 'password':state.modal={type:'password'};render();break;
        case 'autoBackup':await refreshBackupStatus();state.modal={type:'autoBackup'};render();break;
        case 'pickBackupDir':{if(!desktop)break;const st=await desktop.chooseBackupDirectory(user().id);if(st){state.backupStatus=st;state.modal={type:'autoBackup'};render();toast('已设置自动备份文件夹');await maybeAutoBackup();render();}else toast('已取消选择');break;}
        case 'backupNow':{if(!desktop)break;const result=await desktop.runAutoBackup(E.serializeBackup(store.exportBackup()),store.today(),user().id);await refreshBackupStatus();state.modal={type:'autoBackup'};render();toast('已备份到 '+result.path);break;}
        case 'disableBackup':{if(!desktop)break;await desktop.disableAutoBackup();await refreshBackupStatus();state.modal={type:'autoBackup'};render();toast('已关闭自动备份');break;}
        case 'edit':state.modal={type:'edit',id:el.dataset.id};render();break;
        case 'close':case 'mask':state.modal=null;render();break;
        case 'wordPage':state.wordPage=Number(el.dataset.page)||1;renderAllResults();break;
        case 'downloadCorrupt':await formatCorruptDownload();break;
        case 'resetCorrupt':if(await askConfirm('清除当前浏览器中损坏的边贝边记数据并重新开始？如果没有 JSON 备份，原学习进度可能无法恢复。')){await store.resetCorrupt();render();}break;
        case 'pickLevel':state.level=Number(el.dataset.level);go('#/home');break;
        case 'seal':await store.seal(Number(el.dataset.level));render();toast('已封关，按日程解锁');break;
        case 'today':await store.startToday();if(study())go('#/study');else render();break;
        case 'stage':if(study() && !(study().phase==='quota' && Number(el.dataset.stage)>1)){await store.resume();go('#/study');break;}await store.startStage(Number(el.dataset.level),Number(el.dataset.stage));go('#/study');break;
        case 'review':if(study() && study().phase!=='quota'){await store.resume();go('#/study');break;}await store.startReview();go('#/study');break;
        case 'weak':if(study() && study().phase!=='quota'){await store.resume();go('#/study');break;}await store.startWeakReview();go('#/study');break;
        case 'resume':await store.resume();go('#/study');break;
        case 'saveExit':go('#/home');toast('练习已保存，可从今日学习继续');break;
        case 'oldFirst':{const p=E.todayPlan(db(),user().id,store.today()),old=p.tasks.find(t=>t.stage>1 && t.status==='ready');if(E.dueWords(db(),user().id,store.today()).some(w=>E.learningFields(w).meaning && E.learningFields(w).pos))await store.startReview();else if(old)await store.startStage(old.level,old.stage);else{toast('暂无可做的旧阶段或复习，原新词队列继续保留');break;}go('#/study');break;}
        case 'restart':if(await askConfirm('重排本批从头再练？首轮统计、已扣新词额度与历史答案保留，已答词再次作答算重试。')){await store.restartStudy();go('#/study');}break;
        case 'reveal':await store.reveal();render();break;
        case 'self':await store.answer({ok:el.dataset.ok==='1'});render();break;
        case 'next':await store.next();state.d3Hint=null;render();break;
        case 'finish':{const result=await store.finishStudy(el.dataset.session);go('#/home');toast(result.mode==='review'?'本批结束，剩余到期与错词保留':result.stageDone?'阶段已记录，后续按自然日解锁':'D1 本批已记录，整关未完成；按额度继续');break;}
        case 'finishContinue':{const {next}=await store.continueToday(el.dataset.session);go(next?'#/study':'#/home');if(!next)toast(E.todayPlan(db(),user().id,store.today()).message);break;}
        case 'key':{const w=wordById(el.dataset.id);await store.editWord(w.id,{key:!w.key});render();break;}
        case 'd3hint':state.d3Hint=el.dataset.id;render();break;
        case 'speak':speak(el.dataset.id);break;
        case 'lookup':lookup(el.dataset.id).catch(failure);break;
        case 'delete':{
          const w=wordById(el.dataset.id);
          if(w && await askConfirm('删除「'+w.term+'」？已统计的历史答题次数保留；删除后 9 秒内可撤销。')){
            const snapshot=JSON.parse(JSON.stringify(store.value));
            await store.deleteWord(w.id);
            const rev=store.value.revision;
            state.modal=null;render();
            state.undoDelete={snapshot,rev,term:w.term};
            toast('已删除「'+w.term+'」',{label:'撤销',act:'undoDelete'});
          }
          break;
        }
        case 'undoDelete':{
          const u=state.undoDelete;if(!u){toast('没有可撤销的删除');break;}
          state.undoDelete=null;await store.undoDelete(u.snapshot,u.rev);render();toast('已恢复「'+u.term+'」');break;
        }
        case 'export':await exportData();break;
        case 'exportCsv':await exportWordList('csv');break;
        case 'exportAnki':await exportWordList('anki');break;
        case 'quiz':{
          if(!words().length){toast('词库还是空的，先收录一些词吧');break;}
          state.modal={type:'quiz'};render();break;
        }
        case 'quizReveal':if(state.quiz&&state.quiz.phase==='ask'){state.quiz.revealed=true;render();}break;
        case 'quizSelf':if(state.quiz&&state.quiz.phase==='ask'&&state.quiz.revealed)quizRecord(el.dataset.ok==='1','');break;
        case 'quizNext':if(state.quiz&&(state.quiz.phase==='feedback'||!state.quiz.queue.length)){const qz=state.quiz;qz.phase=qz.queue.length?'ask':'summary';qz.revealed=false;render();}break;
        case 'quizSkip':if(state.quiz&&state.quiz.phase!=='summary'){const qz=state.quiz;if(qz.queue.length)qz.queue.shift();qz.phase=qz.queue.length?'ask':'summary';qz.revealed=false;qz.last=null;render();}break;
        case 'quizRestart':if(state.quiz){const qz=state.quiz;qz.queue=qz.items.map((_,i)=>i);qz.first=[];qz.attempts=0;qz.phase='ask';qz.revealed=false;qz.last=null;render();}break;
        case 'quizBack':state.quiz=null;go('#/all');break;
        case 'theme':{
          state.theme=state.theme==='dark'?'light':'dark';
          try{localStorage.setItem(THEME_KEY,state.theme);}catch(_){}
          applyTheme();render();toast(state.theme==='dark'?'已切换到深色模式':'已切换到浅色模式');break;
        }
        case 'reminder':state.modal={type:'reminder'};render();break;
        case 'logout':await store.logout();state.level=0;state.quiz=null;state.backupStatus=null;state.auth='login';go('#/home');break;
        case 'clear':if(await askConfirm('清空当前账号的全部词条、日程和练习统计？请先导出备份。')){await store.clear();state.level=0;state.quiz=null;go('#/home');}break;
      }
    });
    setBusy(false);
  });
  document.addEventListener('submit',async event=>{
    const form=event.target,kind=form.dataset.form;if(!kind)return;event.preventDefault();
    if(state.busy)return;
    const fd=new FormData(form);state.error='';setBusy(true);
    try{
      if(kind==='login'||kind==='reg'){
        const phone=String(fd.get('phone')).replace(/\D/g,''),pw=String(fd.get('pw'));
        if(!/^\d{6,20}$/.test(phone))throw new Error('本地账号请填6—20位数字');
        if(pw.length<6)throw new Error('密码至少6位');
        if(kind==='reg'){
          if(pw!==fd.get('pw2'))throw new Error('两次密码不一致');
          const salt=Array.from(crypto.getRandomValues(new Uint8Array(8))).map(b=>b.toString(16).padStart(2,'0')).join('');
          await store.register({id:E.uid('u'),phone,salt,hash:await hashPassword(pw,salt),name:'学习者',created:store.today()});
        }else{
          const u=db().users.find(u=>u.phone===phone);if(!u)throw new Error('这个手机号尚未在此浏览器注册');
          if(await hashPassword(pw,u.salt,u.hash)!==u.hash)throw new Error('密码不正确');await store.login(u.id);
        }
        state.level=0;setBusy(false);go('#/home');render();maybeAutoBackup();return;
      }
      if(kind==='add'){
        const p=String(fd.get('term')).split('|').map(s=>s.trim()),ids=await store.addWords([{term:p[0],meaning:p[1]||'',posCn:p[2]||''}]);
        state.level=ids.length?wordById(ids[0]).level:state.level;render();$('#composerInput')?.focus();
        if(!ids.length)toast('这个词已在当前词库中');else if(autoGaps(wordById(ids[0])).length)lookup(ids[0],{deferRender:true}).catch(failure);
      }else if(kind==='answer'){await store.answer({answer:String(fd.get('ans')||''),pos:String(fd.get('pos')||'')});state.d3Hint=null;render();}
      else if(kind==='edit'){
        await store.editWord(form.dataset.id,{term:String(fd.get('term')),meaning:String(fd.get('meaning')),posCn:String(fd.get('posCn')),targetMeaning:String(fd.get('targetMeaning')),targetPos:String(fd.get('targetPos')),phonetic:String(fd.get('phonetic')),example:String(fd.get('example')),key:fd.get('key')==='on'});
        state.modal=null;render();toast('已保存');
      }else if(kind==='wordbook'){
        const plan=window.Wordbooks.plan(uiWordbookCatalog(),String(fd.get('book')),words(),Number(fd.get('limit')));
        if(!plan.rows.length)throw new Error('这个词本已全部收录，可换一个词本');
        const ids=await store.addWords(plan.rows);
        state.modal=null;state.level=ids.length?wordById(ids[0]).level:state.level;render();
        toast('已从「'+plan.book.name+'」新增 '+ids.length+' 词，已有词条和学习进度已保留');
      }else if(kind==='words'){
        const rows=parseRows(fd.get('text'));if(!rows.length)throw new Error('没有解析到单词');
        const invalid=rows.filter(r=>!validImportTerm(r.term));if(invalid.length)throw new Error('有 '+invalid.length+' 行不是合法英文单词或短语，请先修正');
        const ids=await store.addWords(rows);state.modal=null;state.level=ids.length?wordById(ids[0]).level:state.level;render();toast('新增 '+ids.length+' 词，跳过重复 '+(rows.length-ids.length)+' 词');
        if(ids.length)lookupMissing(ids).catch(failure);
      }else if(kind==='cap'){await store.setLevelSize(Number(fd.get('n')));state.modal=null;render();toast('设置已保存');}
      else if(kind==='limits'){await store.setLimits(Number(fd.get('daily')),Number(fd.get('batch')));if(location.hash==='#/study')await store.resume();state.modal=null;render();toast('限额已保存，已见题和历史额度保留');}
      else if(kind==='password'){
        const cur=String(fd.get('cur')||''),pw=String(fd.get('pw')||''),pw2=String(fd.get('pw2')||'');
        const me=user();
        if(await hashPassword(cur,me.salt,me.hash)!==me.hash)throw new Error('当前密码不正确');
        if(pw.length<6)throw new Error('新密码至少6位');
        if(pw!==pw2)throw new Error('两次输入的新密码不一致');
        const salt=Array.from(crypto.getRandomValues(new Uint8Array(8))).map(b=>b.toString(16).padStart(2,'0')).join('');
        await store.changePassword(salt,await hashPassword(pw,salt));
        state.modal=null;render();toast('密码已更新，下次请用新密码登录');
      }
      else if(kind==='backup'){
        const file=fd.get('file');if(!file?.size)throw new Error('请选择 JSON 备份');E.checkBackupSize(file.size);
        const raw=await file.text(),data=E.parseBackup(raw,store.today()),mode=String(fd.get('mode'));
        if(mode==='restore'&&!await askConfirm('将用备份的 '+data.words.length+' 个词、日程、设置和统计覆盖当前账号。'+(data.user.phone!==user().phone?'来源为另一手机号，请确认这是你要恢复的词库。':'')+'确认覆盖？'))return;
        const result=await store.importBackup(raw,mode);state.modal=null;state.level=0;state.query='';state.quiz=null;render();toast(result.restored?'已恢复全部备份状态；本地登录密码不变':'已合并新增 '+result.added+' 词；当前日程和统计保持不变');
      }else if(kind==='reminder'){
        const enabled=fd.get('enabled')==='on',time=/^\d{2}:\d{2}$/.test(String(fd.get('time')||''))?String(fd.get('time')):'20:00';
        const prev=state.reminder,last_on=(enabled&&prev.enabled&&prev.time===time)?prev.last_on:'';
        state.reminder={enabled,time,last_on};saveReminder(state.reminder);state.modal=null;render();
        toast(enabled?'已开启每天 '+time+' 学习提醒':'已关闭学习提醒');
      }else if(kind==='quizStart'){
        const pool=filteredWords(),mode=String(fd.get('mode')||'mixed'),count=String(fd.get('count')||'20'),needsPos=mode==='d2';
        const eligible=pool.filter(w=>{const f=E.learningFields(w);return f.meaning&&(!needsPos||f.pos);});
        if(!eligible.length)throw new Error(needsPos?'当前筛选结果里没有同时具备释义和词性的词':'当前筛选结果里没有可自测的词（需要释义）');
        const picked=shuffleInPlace(eligible.slice()).slice(0,count==='all'?eligible.length:Math.min(Math.max(1,Number(count)||20),eligible.length));
        const items=picked.map(w=>{const f=E.learningFields(w),kind=mode==='mixed'?(f.pos&&Math.random()<0.5?'d2':'d1'):mode;return {wid:w.id,kind};});
        state.quiz={items,queue:items.map((_,i)=>i),first:[],attempts:0,phase:'ask',revealed:false,last:null};
        state.modal=null;state.error='';go('#/quiz');
      }else if(kind==='quizAnswer'){
        const qz=state.quiz;
        if(!qz||qz.phase!=='ask'||!qz.queue.length){state.error='自测已结束';render();return;}
        const item=qz.items[qz.queue[0]],w=wordById(item.wid);
        if(!w){state.error='当前词条已删除，请跳过此题';render();return;}
        const answer=String(fd.get('ans')||'').trim();
        quizRecord(!!answer && E.judge(w,answer,'','d2'),answer);
      }
    }catch(e){failure(e);}finally{setBusy(false);}
  });
  function updateSearch(event) {
    if(event.isComposing)return;
    if(event.target.id==='allSearch'){state.query=event.target.value;state.wordPage=1;renderAllResults();}
    if(event.target.id==='wordStatus'){state.wordStatus=event.target.value;state.wordPage=1;renderAllResults();}
    if(event.target.id==='wordLevel'){state.wordLevel=event.target.value;state.wordPage=1;renderAllResults();}
    if(event.target.id==='wordSort'){state.wordSort=event.target.value;state.wordPage=1;renderAllResults();}
    if(event.target.name==='text' && state.modal?.type==='importWords')updateImportPreview();
    if(['book','limit'].includes(event.target.name)&&state.modal?.type==='wordbooks')updateWordbookPreview();
  }
  document.addEventListener('input',updateSearch);
  document.addEventListener('change',updateSearch);
  document.addEventListener('compositionend',updateSearch);
  document.addEventListener('change',async event=>{
    if(event.target.id!=='wordFile'||!event.target.files[0])return;
    try{const file=event.target.files[0];if(file.size>2500000)throw new Error('词表文件超过2.5MB');$('textarea[name=text]').value=await file.text();updateImportPreview();toast('已读取，请确认后导入');}catch(e){failure(e);}
  });
  window.addEventListener('storage',event=>{
    if(event.key!==E.DB_KEY)return;
    let changed=true;
    try{changed=!event.newValue || JSON.parse(event.newValue).revision!==db().revision;}catch(_){changed=true;}
    if(changed){state.error='数据已在其他标签页更新，请刷新当前页面后继续。';toast(state.error);render();}
  });
  window.addEventListener('hashchange',()=>{state.modal=null;state.error='';render();window.scrollTo(0,0);});
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape' && state.modal){if(state.busy)return;event.preventDefault();state.modal=null;render();return;}
    if(state.modal||state.busy)return;
    const tag=(event.target?.tagName||'').toUpperCase(),typing=/^(INPUT|TEXTAREA|SELECT)$/.test(tag),interactive=/^(BUTTON|A)$/.test(tag);
    const route=(location.hash||'#/home').replace(/^#\/?/,'').split('/')[0];
    const clickAct=action=>{const el=document.querySelector('[data-act="'+action+'"]');if(el&&!el.disabled){el.click();return true;}return false;};
    if(route==='quiz'){
      if(typing)return;
      const qz=state.quiz;if(!qz)return;
      if(qz.phase==='feedback' && (event.key==='Enter'||event.key===' ') && !interactive){if(clickAct('quizNext'))event.preventDefault();return;}
      if(qz.phase==='ask' && qz.queue.length && qz.items[qz.queue[0]]?.kind==='d1'){
        if(!qz.revealed && (event.key===' '||event.key==='Enter') && !interactive){if(clickAct('quizReveal'))event.preventDefault();return;}
        if(qz.revealed && (event.key==='1'||event.key==='2')){const btn=document.querySelector('[data-act="quizSelf"][data-ok="'+(event.key==='2'?'1':'0')+'"]');if(btn){event.preventDefault();btn.click();}}
      }
      return;
    }
    if(route!=='study'||typing)return;
    const s=study();if(!s)return;
    if(s.phase==='feedback' && (event.key==='Enter'||event.key===' ') && !interactive){if(clickAct('next'))event.preventDefault();return;}
    if(s.mode==='d1' && s.phase==='ask'){
      if(!s.revealed && (event.key===' '||event.key==='Enter') && !interactive){if(clickAct('reveal'))event.preventDefault();return;}
      if(s.revealed && (event.key==='1'||event.key==='2')){const btn=document.querySelector('[data-act="self"][data-ok="'+(event.key==='2'?'1':'0')+'"]');if(btn){event.preventDefault();btn.click();}}
    }
  });
  // 本地提醒：仅在应用保持打开时生效，每天最多一次；页面处于练习/自测或弹层打开时不打断。
  let reminderBusy=false;
  async function checkReminder(){
    if(reminderBusy||!store||store.corruptRaw||!state.reminder?.enabled||state.modal)return;
    const u=user();if(!u)return;
    const r=state.reminder,today=store.today();
    if(r.last_on===today)return;
    const now=new Date(),hhmm=String(now.getHours()).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0');
    if(hhmm<r.time)return;
    const route=(location.hash||'#/home').replace(/^#\/?/,'').split('/')[0];
    if(route==='study'||route==='quiz')return;
    const due=E.dueWords(db(),u.id,today),plan=E.todayPlan(db(),u.id,today);
    const readyStage=plan.tasks.some(t=>t.status==='ready'),resume=plan.next?.kind==='resume';
    if(!due.length&&!readyStage&&!resume)return;
    const parts=[];
    if(due.length)parts.push('有 '+due.length+' 个到期/待重学词');
    if(readyStage)parts.push('有阶段任务可以开始');
    if(resume)parts.push('有保存中的练习可以继续');
    reminderBusy=true;
    try{
      const body='边贝边记提醒：'+(parts.join('，')||'今天的学习任务还没完成')+'。现在开始学习吗？';
      r.last_on=today;state.reminder=r;saveReminder(r);
      if(desktop?.remind){
        const goNow=await desktop.remind('边贝边记 · 学习提醒',body);
        if(goNow){go('#/home');if(route!=='home')render();}
      }else{
        toast('学习提醒：'+body);
      }
    }catch(_){/* 提醒失败不打断使用 */}finally{reminderBusy=false;}
  }
  // Recompute date-dependent task lists after midnight or returning to the tab.
  let renderedDay=store.today();
  function refreshDay(){if(store.today()!==renderedDay){renderedDay=store.today();if(location.hash==='#/study' && study()?.phase==='quota')act(()=>store.resume());render();maybeAutoBackup();}checkReminder();}
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshDay();});
  window.addEventListener('focus',refreshDay);
  setInterval(refreshDay,30000);
  render();
  maybeAutoBackup().then(()=>{if((location.hash||'').replace(/^#\/?/,'').split('/')[0]==='me'&&!state.modal)render();});
  checkReminder();
})();
