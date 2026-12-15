(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Wordisle = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const DB_KEY = 'wordisle.db.v3';
  const VERSION = 5;
  const MAX_WORDS = 20000;
  const MAX_EVENTS = 200000;
  const MAX_INTRODUCTIONS = 100000;
  const MAX_BACKUP_BYTES = 64 * 1024 * 1024;
  const MODES = ['d1', 'd2', 'd3', 'review'];
  const copy = value => JSON.parse(JSON.stringify(value));
  const uid = prefix => prefix + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2));
  const fail = message => { throw new Error(message); };
  const object = (v, label) => {
    if (!v || typeof v !== 'object' || Array.isArray(v) || Object.getPrototypeOf(v) !== Object.prototype) fail(label + '须为对象');
    return v;
  };
  function text(v, label, max = 4000, empty = true) {
    if (typeof v !== 'string' || v.length > max || (!empty && !v.trim())) fail(label + '格式错误');
    return v;
  }
  function number(v, label, min, max, integer = true) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max || (integer && !Number.isInteger(v))) fail(label + '超出范围');
    return v;
  }
  function bool(v, label) { if (typeof v !== 'boolean') fail(label + '须为布尔值'); return v; }
  function array(v, label, max = 100000) { if (!Array.isArray(v) || v.length > max) fail(label + '格式错误或过大'); return v; }
  function id(v) { text(v, '记录标识', 160, false); if (!/^[a-zA-Z0-9_.:-]+$/.test(v)) fail('记录标识格式错误'); return v; }
  const pad = n => String(n).padStart(2, '0');
  function dateString(date = new Date()) { return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()); }
  function parseDay(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail('日期格式错误');
    const [y, m, d] = value.split('-').map(Number);
    const dt = new Date(0);
    dt.setFullYear(y, m - 1, d); dt.setHours(12, 0, 0, 0);
    if (y < 1000 || y > 9999 || dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) fail('日期不存在');
    return dt;
  }
  function day(v, empty = true) { if (empty && v === '') return v; parseDay(v); return v; }
  function addDays(base, n) { const d = parseDay(base); d.setDate(d.getDate() + n); return day(dateString(d), false); }
  function normalizeTerm(s) { return String(s || '').replace(/\s+/g, ' ').replace(/^[\s"'“”]+|[\s"'“”]+$/g, '').trim(); }
  const termKey = s => normalizeTerm(s).toLowerCase();
  function term(s) { s = normalizeTerm(text(s, '单词', 40, false)); if (!/^[A-Za-z][A-Za-z'\-. ]{0,39}$/.test(s)) fail('只支持英文单词或短语，最多40字符'); return s; }
  const POS_ALIAS = {
    '名词':'noun', noun:'noun', n:'noun', '动词':'verb', verb:'verb', v:'verb', '及物动词':'verb', '不及物动词':'verb',
    '形容词':'adj', adjective:'adj', adj:'adj', a:'adj', '副词':'adv', adverb:'adv', adv:'adv',
    '介词':'prep', preposition:'prep', prep:'prep', '代词':'pron', pronoun:'pron', pron:'pron',
    '连词':'conj', conjunction:'conj', conj:'conj', '数词':'num', '感叹词':'interj', interjection:'interj',
    '限定词':'det', '冠词':'art', article:'art'
  };
  function normPos(s) { const t = String(s || '').toLowerCase().trim().replace(/\./g, '').replace(/\s+/g, ' '); return POS_ALIAS[t] || t; }
  // Only case and surrounding/repeated spaces are normalized. No fuzzy spelling or removed punctuation.
  const normAnswer = s => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const accountDigits = value => String(value || '').replace(/\D/g,'');
  const validAccount = value => /^\d{6,20}$/.test(String(value || ''));
  function judge(word, input, pos, mode) {
    if (normAnswer(input) !== normAnswer(word.term)) return false;
    if (mode !== 'd3') return true;
    const options = learningFields(word).pos.split('/').map(normPos).filter(Boolean);
    return options.length > 0 && options.includes(normPos(pos));
  }
  const blankPhase = () => ({ doneOn: '', legacyDone: false, anchorOn: '', availableOn: '', skipped: false });
  const blankSchedule = () => ({ d1: blankPhase(), d2: blankPhase(), d3: blankPhase(), d3Ids: null });
  const defaultPrefs = () => ({ levelSize: 20, dailyNewLimit: 20, reviewBatchSize: 20, sealed: {}, schedules: {}, startDate: '', migratedOn: '', migrationNote: '' });
  const emptyDB = () => ({v:VERSION,revision:0,users:[],words:[],logs:[],prefs:{},session:null,events:[],studies:{},parkedStudies:{},introductions:[]});
  const wordsOf = (db, userId) => db.words.filter(w => w.userId === userId);
  const inLevel = (db, userId, level) => wordsOf(db, userId).filter(w => w.level === level).sort((a,b) => a.created.localeCompare(b.created));
  function groupByLevel(db, userId) {
    const map = new Map();
    for (const w of db.words) {
      if (w.userId !== userId) continue;
      const list = map.get(w.level);
      if (list) list.push(w); else map.set(w.level, [w]);
    }
    for (const list of map.values()) list.sort((a,b) => a.created.localeCompare(b.created));
    return map;
  }
  const completed = phase => !!(phase.doneOn || phase.legacyDone || phase.skipped);
  const anchor = phase => phase.doneOn || phase.anchorOn;
  function reservedLevel(db,userId) {
    return Math.max(db.studies[userId]?.level||0,db.parkedStudies[userId]?.level||0);
  }
  function syncSchedules(db, userId, today) {
    const p = db.prefs[userId];
    const levels = [...new Set(wordsOf(db, userId).map(w => w.level))].sort((a,b) => a-b);
    const retained = new Set([...levels,db.studies[userId]?.level,db.parkedStudies[userId]?.level]);
    for (const table of [p.schedules,p.sealed]) {
      for (const key of Object.keys(table)) if (!retained.has(Number(key))) delete table[key];
    }
    let previous = null;
    for (const lv of levels) {
      const s = p.schedules[lv] || (p.schedules[lv] = blankSchedule());
      s.d1.availableOn = previous ? (completed(previous.d1) ? addDays(anchor(previous.d1), 1) : '') : (s.d1.availableOn || today);
      s.d2.availableOn = completed(s.d1) ? addDays(anchor(s.d1), 1) : '';
      s.d3.availableOn = completed(s.d2) ? addDays(anchor(s.d2), 1) : '';
      previous = s;
    }
  }
  function levelStarted(db, u, lv, ws) {
    const s = db.prefs[u].schedules[lv];
    return !!db.studies[u] && db.studies[u].level === lv || !!s && MODES.slice(0,3).some(m => completed(s[m])) || (ws || inLevel(db,u,lv)).some(w => w.seen || w.stage > 0);
  }
  function levelsOf(db, u, today, grouped) {
    const p = db.prefs[u];
    const byLevel = grouped || groupByLevel(db, u);
    return [...byLevel.keys()].sort((a,b)=>a-b).map(lv => {
      const ws = byLevel.get(lv), s = p.schedules[lv];
      const ids = s.d3Ids === null ? ws.filter(w=>w.key).map(w=>w.id) : s.d3Ids;
      return { level:lv, total:ws.length, d1:ws.filter(w=>w.stage>=1).length, d2:ws.filter(w=>w.stage>=2).length,
        d3:ws.filter(w=>ids.includes(w.id) && w.stage>=3).length, keys:ids.length,
        ready:!!p.sealed[lv] || ws.length>=p.levelSize || levelStarted(db,u,lv,ws),
        completed:completed(s.d2) && completed(s.d3), schedule:s,
        due:ws.filter(w=>isDue(w,today)).length };
    });
  }
  function tasksOf(db, u, today) {
    const quota=newQuota(db,u,today);
    const grouped=groupByLevel(db,u);
    const introduced=new Set();
    for (const e of db.introductions) if (e.userId===u) introduced.add(e.wid);
    return levelsOf(db,u,today,grouped).flatMap(l => {
      const tasks=[];
      const all=grouped.get(l.level);
      for (let stage=1;stage<=3;stage++) {
        const phase=l.schedule['d'+stage];
        if (phase.skipped) continue;
        if (completed(phase)) {
          if (phase.doneOn===today) tasks.push({level:l.level,stage,status:'done',date:phase.doneOn,count:stage===3?l.keys:l.total,reason:'今日已完成'});
          continue;
        }
        if (stage===3 && l.schedule.d3Ids!==null && !l.keys) continue;
        const ws=stage===1?all.filter(w=>w.stage<1):stage===3?all.filter(w=>l.schedule.d3Ids?.includes(w.id)):all;
        const missing=ws.filter(w=>!canAsk(w,'d'+stage));
        const selected=stage===1?selectD1(db,u,ws,quota.remaining,introduced):ws;
        const ready=l.ready && !!phase.availableOn && phase.availableOn<=today;
        const status=!ready?'locked':!ws.length?'blocked':missing.length?'blocked':!selected.length?'limit':'ready';
        const reason=!ready?(!l.ready?'攒词中，可用现有单词封关':phase.availableOn?'于 '+phase.availableOn+' 解锁':stage===1?'上一关 Day 1 完成次日解锁':'本关 Day '+(stage-1)+' 完成次日解锁'):
          missing.length?'请补全 '+missing.map(w=>w.term).join('、')+' 的目标词义'+(stage>1?'和词性':''):!ws.length?'本关已无待练词':status==='limit'?'今日新词额度已用完，可到设置调整或明天继续':'今日可做';
        tasks.push({level:l.level,stage,status,date:phase.availableOn,count:ws.length,batchCount:selected.length,missing:missing.length,reason});
        break;
      }
      return tasks;
    });
  }
  function targetLevel(db,u) {
    const ls=levelsOf(db,u,'1000-01-01');
    const reserved=reservedLevel(db,u);
    if (!ls.length || reserved>ls[ls.length-1].level) return reserved+1;
    const last=ls[ls.length-1];
    return last.total<db.prefs[u].levelSize && !db.prefs[u].sealed[last.level] && !levelStarted(db,u,last.level) ? last.level : last.level+1;
  }
  const isDue = (w,today) => w.seen && !!w.due && (w.unresolved || w.due<=today);
  function dueWords(db,u,today) {
    return wordsOf(db,u).filter(w=>isDue(w,today)).sort((a,b)=>Number(b.unresolved)-Number(a.unresolved) || a.due.localeCompare(b.due) || a.level-b.level || a.id.localeCompare(b.id));
  }
  const isWeak = w => !!(w.unresolved || w.lapses > 0 || w.errS1 || w.errS2);
  function weakWords(db,u) {
    return wordsOf(db,u).filter(isWeak).sort((a,b)=>Number(b.unresolved)-Number(a.unresolved) || b.lapses-a.lapses || (a.due||'9999-12-31').localeCompare(b.due||'9999-12-31') || a.level-b.level || a.id.localeCompare(b.id));
  }
  function learningFields(w) { return {meaning:(w.targetMeaning||w.meaning||'').trim(),pos:(w.targetPos||w.posCn||'').trim()}; }
  function canAsk(w,mode) { const f=learningFields(w);return !!f.meaning && (mode==='d1' || !!f.pos); }
  function literalPattern(value) { return value.split(/\s+/).map(s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('\\s+'); }
  function hideTerm(value,w) { return String(value||'').replace(new RegExp(literalPattern(w.term),'gi'),'______'); }
  function exampleHint(w) {
    if (!w.example) return '';
    const pattern=literalPattern(w.term), exact=new RegExp("(^|[^A-Za-z'-])("+pattern+")(?=$|[^A-Za-z'-])",'gi');
    let found=false;
    const hint=w.example.replace(exact,(_,prefix)=>{found=true;return prefix+'______';});
    return found && !new RegExp(pattern,'i').test(hint)?hint:'';
  }
  function promptOf(w,mode) {
    if (mode==='d3') return {meaning:'',pos:'',hint:''};
    const f=learningFields(w);
    return mode==='d1'?{...f,hint:''}:{meaning:hideTerm(f.meaning,w),pos:hideTerm(f.pos,w),hint:exampleHint(w)};
  }
  function newQuota(db,u,today) {
    const limit=db.prefs[u].dailyNewLimit, used=db.introductions.filter(e=>e.userId===u && e.date===today).length;
    return {limit,used,remaining:Math.max(0,limit-used)};
  }
  function needsIntroduction(db,u,w) {return !db.introductions.some(e=>e.userId===u && e.wid===w.id);}
  function stageWords(db,u,level,stage) {
    const ws=inLevel(db,u,level);
    return stage===1?ws.filter(w=>w.stage<1):stage===3?ws.filter(w=>db.prefs[u].schedules[level].d3Ids?.includes(w.id)):ws;
  }
  function selectD1(db,u,ws,remaining,introduced) {
    const known=introduced || new Set(db.introductions.filter(e=>e.userId===u).map(e=>e.wid));
    return ws.filter(w=>known.has(w.id) || remaining-->0);
  }
  function todayPlan(db,u,today) {
    const tasks=tasksOf(db,u,today),due=dueWords(db,u,today),validDue=due.filter(w=>canAsk(w,'review')),s=db.studies[u],parked=db.parkedStudies[u];
    const old=tasks.filter(t=>t.stage>1 && t.status==='ready'), fresh=tasks.filter(t=>t.stage===1 && t.status==='ready');
    const next=s || parked && canResumeParked(db,u,today)?{kind:'resume'}:validDue.length?{kind:'review'}:old.length?{kind:'stage',level:old[0].level,stage:old[0].stage}:parked?{kind:'resume'}:fresh.length?{kind:'stage',level:fresh[0].level,stage:1}:null;
    const blocked=tasks.filter(t=>t.status==='blocked').length + due.length-validDue.length;
    const message=s?'已保存当前练习，优先继续同一进度':next?(next.kind==='review' && !old.length && !fresh.length?'今天先做旧词复习':'按重学/复习 → 已解锁 D2/D3 → 新词 D1 继续'):
      blocked?'有词条缺少目标词义或词性，请到单词页编辑补全':tasks.some(t=>t.status==='limit')?'今日新词额度已用完；旧阶段与到期复习仍可照常进行':
      tasks.some(t=>t.status==='locked')?(tasks.some(t=>t.status==='done')?'今日可做的学习已全部完成；其余阶段等待自然日解锁':'今日暂无可做任务；等待自然日解锁，或将攒词中的关卡封关'):wordsOf(db,u).length?'今日可做的学习已全部完成，后续按到期日继续':'录入单词后开始；不足一关可手动封关';
    return {next,message,quota:newQuota(db,u,today),newCount:fresh.reduce((n,t)=>n+t.batchCount,0),stageCount:old.length,stageWords:old.reduce((n,t)=>n+t.count,0),dueCount:due.length,blocked,tasks};
  }
  function canResumeParked(db,u,today) {
    const s=db.parkedStudies[u],w=s && db.words.find(w=>w.userId===u && w.id===s.queue[0]);
    return !!s && (s.phase==='summary' || w && (!needsIntroduction(db,u,w) || newQuota(db,u,today).remaining>0));
  }
  function parkBlockedNew(db,u) {
    const s=db.studies[u];
    if (s?.mode==='d1' && s.phase==='quota' && !db.parkedStudies[u]) {db.parkedStudies[u]=s;delete db.studies[u];}
  }
  function restoreParked(db,u) {if (!db.studies[u] && db.parkedStudies[u]) {db.studies[u]=db.parkedStudies[u];delete db.parkedStudies[u];}}
  function presentStudy(db,u,today) {
    const s=db.studies[u];
    if (!s || !['ask','quota'].includes(s.phase)) return;
    if (!s.queue.length) {s.phase='summary';return;}
    const w=db.words.find(w=>w.userId===u && w.id===s.queue[0]);
    if (!w) fail('待答词条已失效，请先删除该词条或恢复有效备份');
    if (s.mode==='d1' && needsIntroduction(db,u,w)) {
      if (!newQuota(db,u,today).remaining) {s.phase='quota';s.revealed=false;return;}
      db.introductions.push({userId:u,wid:w.id,date:today});
    }
    s.phase='ask';
  }
  function makeStudy(db,u,today,mode,level,ids) {
    db.studies[u]={id:uid('s'),mode,level,startedOn:today,items:ids.slice(),queue:ids.slice(),first:[],attempts:0,phase:'ask',last:null,revealed:false};
    presentStudy(db,u,today);
  }
  function beginStage(db,u,today,level,stage) {
    if (stage>1) parkBlockedNew(db,u);
    if (stage===1 && db.parkedStudies[u]) fail('请先继续已保存的新词批次');
    if (db.studies[u]) fail('已有保存中的练习，请先继续或结束它');
    const task=tasksOf(db,u,today).find(t=>t.level===level && t.stage===stage);
    if (!task || task.status!=='ready') fail(task?.reason||'这个正式阶段已完成或尚未解锁');
    const ws=stageWords(db,u,level,stage), selected=stage===1?selectD1(db,u,ws,newQuota(db,u,today).remaining):ws;
    db.prefs[u].sealed[level]=true;
    makeStudy(db,u,today,'d'+stage,level,selected.map(w=>w.id));
  }
  function beginReview(db,u,today) {
    parkBlockedNew(db,u);
    if (db.studies[u]) fail('请先继续或结束已保存的练习');
    const due=dueWords(db,u,today), valid=due.filter(w=>canAsk(w,'review')), ws=valid.slice(0,db.prefs[u].reviewBatchSize);
    if (!ws.length) fail(due.length?'到期词缺少目标词义或词性，请先在词表补全':'今天没有到期词');
    makeStudy(db,u,today,'review',0,ws.map(w=>w.id));
    return {selected:ws.length,missing:due.length-valid.length};
  }
  function beginWeakReview(db,u,today) {
    parkBlockedNew(db,u);
    if (db.studies[u]) fail('请先继续或结束已保存的练习');
    const weak=weakWords(db,u), valid=weak.filter(w=>canAsk(w,'review')), ws=valid.slice(0,db.prefs[u].reviewBatchSize);
    if (!ws.length) fail(weak.length?'错词缺少目标词义或词性，请先在词表补全':'目前没有错词');
    makeStudy(db,u,today,'review',0,ws.map(w=>w.id));
    return {selected:ws.length,missing:weak.length-valid.length};
  }
  function beginToday(db,u,today) {
    if (canResumeParked(db,u,today)) restoreParked(db,u);
    if (db.studies[u]) {presentStudy(db,u,today);return {kind:'resume'};}
    const next=todayPlan(db,u,today).next;
    if (next?.kind==='resume') {restoreParked(db,u);presentStudy(db,u,today);}
    else if (next?.kind==='review') beginReview(db,u,today);
    else if (next?.kind==='stage') beginStage(db,u,today,next.level,next.stage);
    return next;
  }
  function settleStudy(db,u,today,expectedId) {
    const s=db.studies[u];if (!s) fail('没有保存中的练习');
    if (expectedId && s.id!==expectedId) fail('本批已经结算，请继续当前练习');
    if (s.mode!=='review') {
      if (s.first.length!==s.items.length) fail('首轮尚未完成，请继续；中途退出会自动保留进度');
      const schedule=db.prefs[u].schedules[s.level], phase=schedule[s.mode], ws=inLevel(db,u,s.level);
      if (completed(phase)) fail('该正式阶段已有完成记录');
      if (!phase.availableOn || phase.availableOn>today) fail('正式阶段尚未解锁');
      if (ws.length && (s.mode!=='d1' || ws.every(w=>w.stage>=1))) {
        const ids=new Set(ws.map(w=>w.id));
        if (s.mode==='d3' && schedule.d3Ids?.length===0) phase.skipped=true;
        else phase.doneOn=s.mode==='d1'?db.events.filter(e=>e.userId===u && e.mode==='d1' && e.first && ids.has(e.wid)).reduce((date,e)=>date>e.date?date:e.date,s.startedOn):today;
        if (s.mode==='d2') {
          schedule.d3Ids=ws.filter(w=>w.key).map(w=>w.id);
          if (!schedule.d3Ids.length) schedule.d3.skipped=true;
        }
      }
    }
    const result={mode:s.mode,level:s.level,first:s.first.length,correct:s.first.filter(r=>r.ok).length,retries:s.attempts-s.first.length,remaining:s.queue.length,stageDone:s.mode!=='review' && completed(db.prefs[u].schedules[s.level][s.mode])};
    delete db.studies[u];
    if (s.mode!=='review') syncSchedules(db,u,today);
    return result;
  }
  function stable(w,today) { return w.stage>=2 && !w.unresolved && w.reviewDays.length>=3 && w.interval>=15 && w.due>today; }
  function grade(w, ok, today, mode, first) {
    const wasDue=isDue(w,today);
    w.seen=true; w.last=today; w.lastQ=ok?(mode==='d1'?4:5):1;
    if (!ok) {
      if (w.failedOn!==today) { w.ef=Math.max(1.3,Number((w.ef-0.2).toFixed(2))); w.lapses++; }
      w.failedOn=today; w.reps=0; w.interval=0; w.due=today; w.unresolved=true; w.errAt=today; w.key=true; w.reviewDays=[];
      return;
    }
    w.unresolved=false;
    if (w.failedOn===today) {
      w.due=addDays(today,1); w.interval=1; w.lastAdvance=today;
      return;
    }
    if (w.lastAdvance===today) return;
    w.reps++;
    w.interval=w.reps===1?1:w.reps===2?6:Math.min(36500,Math.max(1,Math.round(w.interval*w.ef*(w.lastQ===5?1.3:1))));
    const q=w.lastQ;
    w.ef=Math.min(100,Math.max(1.3,Number((w.ef+(0.1-(5-q)*(0.08+(5-q)*0.02))).toFixed(2))));
    w.due=addDays(today,w.interval); w.lastAdvance=today;
    if (mode==='review' && first && wasDue && !w.reviewDays.includes(today)) w.reviewDays.push(today);
  }
  function newWord(userId,level,data,today) {
    return {id:uid('w'),userId,level,term:term(data.term),meaning:String(data.meaning||'').trim(),phonetic:String(data.phonetic||'').trim(),
      example:String(data.example||'').trim(),posCn:String(data.posCn||'').trim(),targetMeaning:String(data.targetMeaning||'').trim(),targetPos:String(data.targetPos||'').trim(),audio:String(data.audio||'').trim(),en:String(data.en||'').trim(),pending:false,
      created:new Date().toISOString(),stage:0,key:false,errS1:false,errS2:false,errAt:'',ef:2.5,reps:0,interval:0,due:'',lapses:0,seen:false,lastQ:null,last:'',
      unresolved:false,lastAdvance:'',failedOn:'',reviewDays:[],sourceIds:[]};
  }
  function safeKeys(value) {
    if (!value || typeof value!=='object') return;
    for (const k of Object.keys(value)) {
      if (['__proto__','prototype','constructor'].includes(k)) fail('备份含保留字段');
      safeKeys(value[k]);
    }
  }
  function readWord(w,version,today) {
    object(w,'单词记录');
    const base={id:id(w.id),userId:id(w.userId),level:number(w.level,'关卡',1,100000),term:term(w.term)};
    for (const k of ['meaning','phonetic','example','posCn','audio','en','created']) base[k]=text(w[k]===undefined && version===3?'':w[k],k,k==='created'?64:4000);
    for (const k of ['targetMeaning','targetPos']) base[k]=text(w[k]===undefined && version<5?'':w[k],k);
    if (base.created && !Number.isFinite(Date.parse(base.created))) fail('录入时间格式错误');
    if (base.audio && !/^https?:\/\//i.test(base.audio)) fail('音频须为 http(s) 地址');
    for (const k of ['pending','key','errS1','errS2','seen']) base[k]=bool(w[k]===undefined && version===3?false:w[k],k);
    for (const [k,min,max] of [['stage',0,3],['reps',0,100000],['interval',0,36500],['lapses',0,10000000]]) base[k]=number(w[k]===undefined && version===3?0:w[k],k,min,max);
    base.ef=number(w.ef===undefined && version===3?2.5:w.ef,'ef',1.3,100,false);
    for (const k of ['errAt','due','last']) base[k]=day(w[k]===undefined && version===3?'':w[k]);
    base.lastQ=w.lastQ===null || w.lastQ===undefined && version===3?null:number(w.lastQ,'lastQ',0,5);
    base.sourceIds=w.sourceIds===undefined?[]:array(w.sourceIds,'来源词条标识',1000).map(id);
    if (new Set(base.sourceIds).size!==base.sourceIds.length) fail('来源词条标识重复');
    if (version===3) {
      base.seen=base.seen || base.stage>0 || !!base.last || !!base.errAt;
      base.unresolved=base.seen && (base.lastQ!==null && base.lastQ<3 || !!base.errAt && base.reps===0 && (!base.last || base.last<=base.errAt));
      base.lastAdvance=base.lastQ>=3?base.last:''; base.failedOn=base.lastQ!==null && base.lastQ<3?base.last||base.errAt:''; base.reviewDays=[];
      if (base.unresolved) base.due=base.due && base.due<=today?base.due:today;
      else if (base.seen && !base.due) base.due=addDays(today,1);
    } else {
      base.unresolved=bool(w.unresolved,'待重学');
      base.lastAdvance=day(w.lastAdvance); base.failedOn=day(w.failedOn);
      base.reviewDays=array(w.reviewDays,'复习日期',100000).map(d=>day(d,false));
      if (new Set(base.reviewDays).size!==base.reviewDays.length || base.reviewDays.some((d,i)=>i>0 && d<=base.reviewDays[i-1])) fail('复习日期须按不同自然日递增');
      if (base.unresolved && (!base.seen || !base.due || base.reps!==0 || base.reviewDays.length)) fail('待重学记录与复习进度矛盾');
      if (!base.seen && (base.stage || base.due || base.reps || base.last || base.reviewDays.length)) fail('未练词含学习或复习进度');
      if (base.seen && !base.due) fail('已练词缺少到期日期');
    }
    return base;
  }
  function readPhase(v) {
    object(v,'阶段日程');
    const p={doneOn:day(v.doneOn),legacyDone:bool(v.legacyDone,'旧阶段'),anchorOn:day(v.anchorOn),availableOn:day(v.availableOn),skipped:bool(v.skipped,'免考阶段')};
    if (p.legacyDone && !p.anchorOn || p.doneOn && p.legacyDone) fail('旧阶段日期标记矛盾');
    return p;
  }
  function readPrefs(raw,version,words,today,events) {
    object(raw,'设置');
    const p=defaultPrefs();
    p.levelSize=number(raw.levelSize===undefined && version===3?20:raw.levelSize,'每关词数',5,200);
    p.dailyNewLimit=number(raw.dailyNewLimit===undefined && version<5?20:raw.dailyNewLimit,'每日新词上限',0,200);
    p.reviewBatchSize=number(raw.reviewBatchSize===undefined && version<5?20:raw.reviewBatchSize,'每批复习词数',1,30);
    const sealed=raw.sealed===undefined && version===3?{}:object(raw.sealed,'封关设置');
    for (const [k,v] of Object.entries(sealed)) { if (!/^[1-9]\d{0,5}$/.test(k) || Number(k)>100000) fail('封关关卡错误'); p.sealed[k]=bool(v,'封关'); }
    p.startDate=day(raw.startDate===undefined && version===3?'':raw.startDate);
    if (raw.lastBigReview!==undefined) day(raw.lastBigReview);
    if (version===3) {
      p.migratedOn=today;
      p.migrationNote='旧版阶段保留为已练，原完成日期未知；未完成的后续阶段以迁移日为保守起点，至少隔一个自然日。旧记录不计为稳定掌握证据。';
      for (const lv of new Set(words.map(w=>w.level))) {
        const ws=words.filter(w=>w.level===lv), s=blankSchedule();
        for (const st of [1,2]) if (ws.every(w=>w.stage>=st)) s['d'+st]={...blankPhase(),legacyDone:true,anchorOn:today};
        if (completed(s.d2)) {
          s.d3Ids=ws.filter(w=>w.key).map(w=>w.id);
          if (!s.d3Ids.length) s.d3.skipped=true;
          else if (ws.filter(w=>w.key).every(w=>w.stage>=3)) s.d3={...blankPhase(),legacyDone:true,anchorOn:today};
        }
        p.schedules[lv]=s;
      }
      return p;
    }
    p.migratedOn=day(raw.migratedOn); p.migrationNote=text(raw.migrationNote,'迁移说明',1000);
    const schedules=object(raw.schedules,'阶段日程');
    for (const [k,v] of Object.entries(schedules)) {
      if (!/^[1-9]\d{0,5}$/.test(k) || Number(k)>100000) fail('日程关卡错误');
      object(v,'关卡日程');
      const s={d1:readPhase(v.d1),d2:readPhase(v.d2),d3:readPhase(v.d3),d3Ids:v.d3Ids===null?null:array(v.d3Ids,'听写词表',MAX_WORDS).map(id)};
      if (s.d1.skipped || s.d2.skipped || completed(s.d2) && !completed(s.d1) || completed(s.d3) && !completed(s.d2)) fail('阶段顺序错误');
      if (s.d1.doneOn && s.d2.doneOn && s.d2.doneOn<addDays(s.d1.doneOn,1) || s.d2.doneOn && s.d3.doneOn && s.d3.doneOn<addDays(s.d2.doneOn,1)) fail('同关正式阶段至少隔一个自然日');
      if (s.d3Ids && (new Set(s.d3Ids).size!==s.d3Ids.length || s.d3Ids.some(wid=>!words.some(w=>w.id===wid && w.level===Number(k))))) fail('听写词表引用错误');
      if (completed(s.d2) && s.d3Ids===null || s.d3.skipped && (!s.d3Ids || s.d3Ids.length)) fail('听写日程错误');
      const ws=words.filter(w=>w.level===Number(k));
      if (version===5 && s.d1.doneOn && p.sealed[k] && ws.length && ws.every(word=>!word.seen && !word.stage) && !s.d3Ids?.length) {
        const liveIds=new Set(words.map(word=>word.id)),levelIds=new Set(ws.map(word=>word.id));
        const deletedBatch=events.some(event=>event.mode==='d1' && event.first && event.date===s.d1.doneOn && !liveIds.has(event.wid));
        if (deletedBatch && !events.some(event=>levelIds.has(event.wid))) {
          p.schedules[k]=blankSchedule();delete p.sealed[k];continue;
        }
      }
      if (completed(s.d1) && ws.some(w=>w.stage<1) || completed(s.d2) && ws.some(w=>w.stage<2) || completed(s.d3) && !s.d3.skipped && ws.some(w=>s.d3Ids.includes(w.id) && w.stage<3)) fail('正式阶段与单词练习记录矛盾');
      p.schedules[k]=s;
    }
    for (const lv of new Set(words.map(w=>w.level))) if (!p.schedules[lv]) fail('单词缺少阶段日程');
    let previous=null;
    for (const lv of [...new Set(words.map(w=>w.level))].sort((a,b)=>a-b)) {
      const s=p.schedules[lv];
      if (previous && s.d1.doneOn && (!completed(previous.d1) || previous.d1.doneOn && s.d1.doneOn<addDays(previous.d1.doneOn,1))) fail('新关 Day 1 须在上一关 Day 1 完成次日或之后');
      previous=s;
    }
    return p;
  }
  function readLogs(raw) {
    const out=new Map();
    for (const l of array(raw,'历史统计')) {
      object(l,'统计记录'); const row={userId:id(l.userId),date:day(l.date,false),reviews:number(l.reviews,'历史题数',0,10000000)};
      const k=row.userId+':'+row.date;
      if (!out.has(k) || row.reviews>out.get(k).reviews) out.set(k,row);
    }
    return [...out.values()];
  }
  function readEvent(e) {
    object(e,'答题记录');
    const event={id:id(e.id),userId:id(e.userId),wid:id(e.wid),sessionId:id(e.sessionId),date:day(e.date,false),first:bool(e.first,'首轮'),ok:bool(e.ok,'正误'),mode:e.mode};
    if (!MODES.includes(e.mode) || !e.id.startsWith(e.sessionId+':') || !/^[1-9]\d*$/.test(e.id.slice(e.sessionId.length+1))) fail('答题标识或题型错误');
    return event;
  }
  function readStudy(s,words,version) {
    if (s===null) return null;
    object(s,'学习队列');
    if (!MODES.includes(s.mode) || !['ask','feedback','summary','quota'].includes(s.phase)) fail('学习状态错误');
    const out={id:id(s.id),mode:s.mode,level:number(s.level,'练习关卡',0,100000),startedOn:day(s.startedOn,false),phase:s.phase,
      items:array(s.items,'练习词表',200).map(id),queue:array(s.queue,'待答词表',200).map(id),first:[],attempts:number(s.attempts,'答题次数',0,10000000),last:null,revealed:bool(s.revealed===undefined && version<5?false:s.revealed,'显示中文')};
    out.first=array(s.first,'首轮结果',200).map(r=>({wid:id(r.wid),ok:bool(r.ok,'首轮正误')}));
    if (new Set(out.first.map(r=>r.wid)).size!==out.first.length || out.first.some(r=>!out.items.includes(r.wid)) || out.attempts<out.first.length) fail('首轮结果错误');
    if (out.items.some(wid=>!out.first.some(r=>r.wid===wid) && !out.queue.includes(wid))) fail('未完成首轮词缺少待答队列');
    if (new Set(out.items).size!==out.items.length || new Set(out.queue).size!==out.queue.length || out.items.some(wid=>!words.some(w=>w.id===wid) && !out.first.some(r=>r.wid===wid)) || out.queue.some(wid=>!out.items.includes(wid) || !words.some(w=>w.id===wid))) fail('学习词表引用错误');
    if (out.mode==='review' && (out.items.length>30 || out.level!==0) || out.mode!=='review' && (out.level===0 || out.items.some(wid=>words.some(w=>w.id===wid && w.level!==out.level)))) fail('学习关卡或批次错误');
    if (s.last!==null) {object(s.last,'反馈');out.last={wid:id(s.last.wid),ok:bool(s.last.ok,'反馈正误'),input:text(s.last.input,'答案',500),retry:bool(s.last.retry,'重试')};if (!out.items.includes(out.last.wid)) fail('反馈词条错误');}
    if (out.phase==='feedback' && !out.last || ['ask','quota'].includes(out.phase) && !out.queue.length || out.phase==='summary' && (out.queue.length || out.first.length!==out.items.length) || out.phase==='quota' && out.mode!=='d1') fail('队列与阶段矛盾');
    return out;
  }
  function checkBackupSize(bytes) {
    if (bytes>MAX_BACKUP_BYTES) fail('JSON 备份超过 64 MiB');
  }
  function serializeBackup(backup) {
    const body=JSON.stringify(backup);
    checkBackupSize(new TextEncoder().encode(body).byteLength);
    return body;
  }
  function parseBackup(input,today) {
    day(today,false);
    if (typeof input==='string') checkBackupSize(new TextEncoder().encode(input).byteLength);
    const raw=typeof input==='string'?JSON.parse(input):copy(input);
    safeKeys(raw); object(raw,'备份');
    if (raw.app!=='wordisle' || ![3,4,5].includes(raw.version)) fail('仅支持 wordisle 版本3、4或5的备份');
    text(raw.exportedAt,'导出时间',64,false); if (!Number.isFinite(Date.parse(raw.exportedAt))) fail('导出时间错误');
    object(raw.user,'备份用户'); const user={phone:text(raw.user.phone,'本地账号',20,false),created:day(raw.user.created,false)};
    if (!validAccount(user.phone)) fail('本地账号必须是6—20位数字');
    const words=array(raw.words,'词库',MAX_WORDS).map(w=>readWord(w,raw.version,today));
    if (new Set(words.map(w=>w.id)).size!==words.length) fail('词条标识重复');
    const logs=readLogs(raw.logs);
    const events=raw.version>=4?array(raw.events,'答题明细',MAX_EVENTS).map(readEvent):[];
    if (new Set(events.map(e=>e.id)).size!==events.length) fail('答题记录标识重复');
    const sessionEvents=new Map();
    for (const e of events) {
      if (!sessionEvents.has(e.sessionId)) sessionEvents.set(e.sessionId,[]);
      sessionEvents.get(e.sessionId).push(e);
    }
    for (const entries of sessionEvents.values()) {
      const answered=new Set();
      entries.sort((a,b)=>Number(a.id.split(':').pop())-Number(b.id.split(':').pop()));
      entries.forEach((e,index)=>{
        if (Number(e.id.split(':').pop())!==index+1 || e.mode!==entries[0].mode || e.first===answered.has(e.wid)) fail('答题顺序或首轮标记错误');
        answered.add(e.wid);
      });
    }
    const owners=new Set([...words.map(w=>w.userId),...logs.map(l=>l.userId),...events.map(e=>e.userId)]);
    if (owners.size>1) fail('备份混入了多个用户的数据');
    if (raw.version>=4) {
      const evidence=new Set(events.filter(e=>e.mode==='review' && e.first && e.ok).map(e=>e.wid+':'+e.date));
      for (const word of words) if (word.reviewDays.some(date=>!evidence.has(word.id+':'+date))) fail('稳定掌握日期缺少首轮到期复习记录');
    }
    const prefs=readPrefs(raw.prefs,raw.version,words,today,events);
    const study=raw.version>=4?readStudy(raw.study,words,raw.version):null;
    if (study?.mode==='d3' && !study.queue.length && study.items.every(wid=>!words.some(word=>word.id===wid))) {
      const schedule=prefs.schedules[study.level];
      if (schedule?.d3Ids?.length===0 && schedule.d3.skipped) schedule.d3.skipped=false;
    }
    const parkedStudy=raw.version>=5?readStudy(raw.parkedStudy,words,raw.version):null;
    if (parkedStudy && (parkedStudy.mode!=='d1' || !['quota','summary'].includes(parkedStudy.phase) || study?.id===parkedStudy.id)) fail('暂存新词队列错误');
    for (const session of [study,parkedStudy].filter(Boolean)) {
      const study=session,ev=sessionEvents.get(study.id)||[];
      if (ev.length!==study.attempts || ev.filter(e=>e.first).length!==study.first.length || study.first.some(r=>!ev.some(e=>e.first && e.wid===r.wid && e.ok===r.ok))) fail('学习队列与答题明细不一致');
      if (study.mode!=='review' && (!prefs.schedules[study.level] || completed(prefs.schedules[study.level][study.mode]))) fail('学习队列与正式日程矛盾');
      if (ev.length && (!study.last || study.last.wid!==ev[ev.length-1].wid || study.last.ok!==ev[ev.length-1].ok)) fail('反馈与答题明细不一致');
    }
    const introductions=raw.version>=5?array(raw.introductions,'新词首次学习',MAX_INTRODUCTIONS).map(e=>{object(e,'新词事件');return {userId:id(e.userId),wid:id(e.wid),date:day(e.date)};}):[];
    if (new Set(introductions.map(e=>e.wid)).size!==introductions.length || introductions.some(e=>owners.size && !owners.has(e.userId))) fail('新词首次学习记录重复或用户错误');
    if (raw.version<5) {
      const known=new Set();
      for (const e of [...events].sort((a,b)=>a.date.localeCompare(b.date))) if (e.mode==='d1' && e.first && !known.has(e.wid)) {introductions.push({userId:e.userId,wid:e.wid,date:e.date});known.add(e.wid);}
      for (const w of words) if (w.seen && !known.has(w.id)) {introductions.push({userId:w.userId,wid:w.id,date:''});known.add(w.id);}
    } else {
      const intro=new Map(introductions.map(e=>[e.wid,e.date]));
      for (const e of events) if (e.mode==='d1' && (!intro.has(e.wid) || intro.get(e.wid)>e.date)) fail('D1 答题缺少对应首次学习事件');
      if (study?.mode==='d1' && study.phase==='ask' && !intro.has(study.queue[0])) fail('当前新题缺少首次学习事件');
      if (introductions.some(e=>!e.date && words.some(w=>w.id===e.wid && !w.seen))) fail('未知首次日期仅适用于旧版已练词');
    }
    return {app:'wordisle',version:VERSION,exportedAt:raw.exportedAt,user,words,logs,prefs,events,study,parkedStudy,introductions};
  }
  function migrateDB(raw,today) {
    safeKeys(raw); object(raw,'本地数据库');
    if (![3,4,5].includes(raw.v)) fail('本地数据库版本不受支持');
    const db=emptyDB();
    for (const u of array(raw.users,'本地用户',1000)) {
      object(u,'本地用户');
      const user={id:id(u.id),phone:text(u.phone,'本地账号',20,false),salt:text(u.salt,'密码盐',128,false),hash:text(u.hash,'密码摘要',256,false),name:text(u.name||'学习者','用户名',100),created:day(u.created,false)};
      if (!validAccount(user.phone) || !/^(plain:|pbkdf2:)/.test(user.hash) || db.users.some(x=>x.id===user.id || x.phone===user.phone)) fail('本地账号格式错误');
      db.users.push(user);
    }
    const users=new Set(db.users.map(u=>u.id));
    array(raw.words,'本地词库',MAX_WORDS*users.size); array(raw.logs,'本地历史统计',100000*users.size); object(raw.prefs,'本地设置');
    if (raw.words.some(w=>!users.has(w.userId)) || raw.logs.some(l=>!users.has(l.userId))) fail('本地数据库含未知用户记录');
    if (raw.v>=4) {array(raw.events,'本地答题记录',MAX_EVENTS*users.size);object(raw.studies,'本地学习队列');if (raw.events.some(e=>!users.has(e.userId)) || Object.keys(raw.studies).some(u=>!users.has(u))) fail('本地答题记录用户错误');}
    if (raw.v>=5 && array(raw.introductions,'本地新词事件',MAX_INTRODUCTIONS*users.size).some(e=>!users.has(e.userId))) fail('本地新词事件用户错误');
    if (raw.v>=5 && Object.keys(object(raw.parkedStudies,'暂存新词队列')).some(u=>!users.has(u))) fail('暂存队列用户错误');
    for (const u of db.users) {
      const data=parseBackup({app:'wordisle',version:raw.v,exportedAt:new Date().toISOString(),user:u,words:raw.words.filter(w=>w.userId===u.id),
        logs:raw.logs.filter(l=>l.userId===u.id),prefs:raw.prefs[u.id]||{},events:raw.v>=4?raw.events.filter(e=>e.userId===u.id):[],study:raw.v>=4?raw.studies[u.id]||null:null,parkedStudy:raw.v>=5?raw.parkedStudies[u.id]||null:null,introductions:raw.v>=5?raw.introductions.filter(e=>e.userId===u.id):[]},today);
      db.words.push(...data.words);db.logs.push(...data.logs);db.events.push(...data.events);db.introductions.push(...data.introductions);db.prefs[u.id]=data.prefs;
      if (data.study) db.studies[u.id]=data.study;
      if (data.parkedStudy) db.parkedStudies[u.id]=data.parkedStudy;
      syncSchedules(db,u.id,today);
      if (raw.v<5) presentStudy(db,u.id,today);
    }
    if (new Set(db.words.map(w=>w.id)).size!==db.words.length || new Set(db.events.map(e=>e.id)).size!==db.events.length) fail('数据库记录标识重复');
    db.session=raw.session===null?null:id(raw.session);
    if (db.session && !users.has(db.session)) fail('登录用户不存在');
    const revision = raw.revision === undefined ? 0 : number(raw.revision,'数据库修订号',0,1000000000);
    db.revision = revision;
    return db;
  }
  function statsOf(db,u,today) {
    const ws=wordsOf(db,u), events=db.events.filter(e=>e.userId===u), first=events.filter(e=>e.first), legacy=db.logs.filter(l=>l.userId===u);
    const ls=levelsOf(db,u,today);
    const practicedWord=w=>w.stage>=2 && (!(db.prefs[u].schedules[w.level].d3Ids || []).includes(w.id) || w.stage>=3);
    const practiced=ws.filter(practicedWord).length;
    const counts=new Map();
    for (const e of events) counts.set(e.date,(counts.get(e.date)||0)+1);
    for (const l of legacy) if (l.reviews>0) counts.set(l.date,(counts.get(l.date)||0)+l.reviews);
    const countOn=date=>counts.get(date)||0;
    const dates=new Set(counts.keys());
    let cursor=dates.has(today)?today:addDays(today,-1),streak=0;
    while (dates.has(cursor)) { streak++; cursor=addDays(cursor,-1); }
    const buckets=new Map();
    for (const w of ws) { if (!w.seen || !w.due) continue; const date=w.due<=today?today:w.due; buckets.set(date,(buckets.get(date)||0)+1); }
    return {total:ws.length,practiced,learning:ws.filter(w=>w.seen).length-practiced,fresh:ws.filter(w=>!w.seen).length,
      stable:ws.filter(w=>practicedWord(w) && stable(w,today)).length,due:dueWords(db,u,today).length,unresolved:ws.filter(w=>w.unresolved).length,
      doneLevels:ls.filter(l=>l.completed).length,levels:ls.length,
      sessions:new Set(events.map(e=>e.sessionId)).size,answers:events.length,first:first.length,firstCorrect:first.filter(e=>e.ok).length,
      retries:events.length-first.length,legacyAnswers:legacy.reduce((n,l)=>n+l.reviews,0),
      todayAnswers:countOn(today),streak,
      days:Array.from({length:7},(_,i)=>{const date=addDays(today,i-6);return {date,count:countOn(date)};}),
      activity:Array.from({length:35},(_,i)=>{const date=addDays(today,i-34);return {date,count:countOn(date)};}),
      forecast:Array.from({length:7},(_,i)=>{const date=addDays(today,i);return {date,count:buckets.get(date)||0};})};
  }
  class Store {
    constructor(storage,dateProvider=()=>dateString()) {
      this.storage=storage; this.dateProvider=dateProvider; this.corruptRaw=''; this.corruptError='';
      const raw=storage.getItem(DB_KEY);
      if (!raw) { this.value=emptyDB(); this.baseRevision=0; return; }
      let parsed;
      try { parsed=JSON.parse(raw); this.value=migrateDB(parsed,this.today()); }
      catch (error) { this.value=emptyDB(); this.baseRevision=0; this.corruptRaw=raw; this.corruptError=error.message || String(error); return; }
      this.baseRevision=this.value.revision || 0;
      if (parsed.v<VERSION) {
        this.value.revision=this.baseRevision+1;
        try { this.storage.setItem(DB_KEY,JSON.stringify(this.value)); }
        catch (_) { fail('保存失败：存储空间不足或浏览器限制；此次操作未生效，请先导出备份'); }
        this.baseRevision=this.value.revision;
      }
    }
    today() { return day(this.dateProvider(),false); }
    assertHealthy() { if (this.corruptRaw) fail('本地数据损坏，请先使用恢复入口处理'); }
    currentRevision() {
      const raw=this.storage.getItem(DB_KEY);
      if (!raw) return 0;
      let parsed;
      try { parsed=JSON.parse(raw); } catch (_) { fail('本地数据已损坏，请先使用恢复入口处理'); }
      return Number.isInteger(parsed.revision) && parsed.revision>=0 ? parsed.revision : 0;
    }
    persist(db,expectedRevision=this.baseRevision) {
      this.assertHealthy();
      if (this.currentRevision()!==expectedRevision) fail('数据已在其他标签页更新，请刷新页面后再操作');
      const body=JSON.stringify(db);
      if(this.storage.commit) return this.storage.commit(body,expectedRevision);
      try { this.storage.setItem(DB_KEY,body); } catch (_) { fail('保存失败：存储空间不足或浏览器限制；此次操作未生效，请先导出备份'); }
    }
    transaction(change) {
      if(this.pending)return this.pending.then(()=>this.transaction(change));
      this.assertHealthy();
      const expectedRevision=this.baseRevision;
      if (this.currentRevision()!==expectedRevision) fail('数据已在其他标签页更新，请刷新页面后再操作');
      const draft=copy(this.value);
      const result=change(draft,this.today());
      for (const [rows,limit,label] of [[draft.words,MAX_WORDS,'词库'],[draft.events,MAX_EVENTS,'答题明细'],[draft.introductions,MAX_INTRODUCTIONS,'首次学习记录']]) {
        if (rows.length>limit && rows.filter(row=>row.userId===draft.session).length>limit) fail('当前账号的'+label+'超过 '+limit+' 条上限，本次操作未保存');
      }
      draft.revision=expectedRevision+1;
      const saved=this.persist(draft,expectedRevision);
      const commit=()=>{this.value=draft;this.baseRevision=draft.revision;return result;};
      if(saved && typeof saved.then==='function') {
        const pending=saved.then(commit);
        this.pending=pending.then(()=>undefined,()=>undefined);
        const settled=this.pending;
        settled.then(()=>{if(this.pending===settled)this.pending=null;});
        return pending;
      }
      return commit();
    }
    resetCorrupt() {
      if (!this.corruptRaw) return false;
      const saved=typeof this.storage.removeItem==='function'?this.storage.removeItem(DB_KEY):undefined;
      const commit=()=>{this.value=emptyDB();this.baseRevision=0;this.corruptRaw='';this.corruptError='';return true;};
      return saved && typeof saved.then==='function' ? saved.then(commit) : commit();
    }
    user() { return this.corruptRaw ? null : this.value.users.find(u=>u.id===this.value.session)||null; }
    requireUser(db=this.value) { const u=db.users.find(u=>u.id===db.session); if (!u) fail('请先登录'); return u.id; }
    register(user) {
      return this.transaction(db=>{
        if (db.users.some(u=>u.phone===user.phone)) fail('这个手机号已注册，请直接登录');
        if (db.users.length>=1000) fail('本地账号数量已达上限');
        if (!validAccount(user.phone)) fail('本地账号必须是6—20位数字');
        id(user.id); text(user.salt,'密码盐',128,false); text(user.hash,'密码摘要',256,false); day(user.created,false);
        db.users.push(copy(user)); db.prefs[user.id]=defaultPrefs(); db.session=user.id;
      });
    }
    login(userId) { return this.transaction(db=>{if (!db.users.some(u=>u.id===userId)) fail('账号不存在'); db.session=userId;}); }
    logout() { return this.transaction(db=>{db.session=null;}); }
    addWords(rows) {
      return this.transaction((db,today)=>{
        const u=this.requireUser(db), existing=new Set(wordsOf(db,u).map(w=>termKey(w.term))),added=[];
        const p=db.prefs[u], grouped=groupByLevel(db,u);
        let lastLevel=0,lastCount=0,lastStarted=false,lastSealed=false;
        if (grouped.size) {
          lastLevel=Math.max(...grouped.keys());
          const ws=grouped.get(lastLevel);
          lastCount=ws.length;lastStarted=levelStarted(db,u,lastLevel,ws);lastSealed=!!p.sealed[lastLevel];
        }
        const reserved=reservedLevel(db,u);
        if (reserved>lastLevel) {lastLevel=reserved;lastSealed=true;}
        const nextLevel=()=>{
          if (!lastLevel) return lastLevel=1;
          if (lastCount<p.levelSize && !lastSealed && !lastStarted) return lastLevel;
          lastLevel++;lastCount=0;lastStarted=false;lastSealed=false;return lastLevel;
        };
        for (const row of rows) {
          const normalized=term(row.term);
          if (existing.has(termKey(normalized))) continue;
          const w=newWord(u,nextLevel(),{...row,term:normalized},today);
          readWord(w,VERSION,today);db.words.push(w);existing.add(termKey(normalized));added.push(w.id);lastCount++;
        }
        if (added.length) {syncSchedules(db,u,today);if (!p.startDate) p.startDate=today;}
        return added;
      });
    }
    editWord(wid,patch) {
      return this.transaction((db,today)=>{
        const u=this.requireUser(db), w=db.words.find(w=>w.id===wid && w.userId===u); if (!w) fail('单词不存在');
        const next={...w};
        for (const k of ['term','meaning','phonetic','posCn','targetMeaning','targetPos','example','audio','en']) if (patch[k]!==undefined) next[k]=k==='term'?term(patch[k]):text(patch[k],k).trim();
        if (patch.key!==undefined) next.key=bool(patch.key,'重点');
        if (wordsOf(db,u).some(x=>x.id!==wid && termKey(x.term)===termKey(next.term))) fail('词库已有这个单词');
        const active=[db.studies[u],db.parkedStudies[u]].find(s=>s?.items.includes(wid));
        if (active && !canAsk(next,active.mode)) fail('进行中的题目须保留目标词义；中译英和听写题还需词性，请补全后保存');
        Object.assign(w,readWord(next,VERSION,today));
      });
    }
    deleteWord(wid) {
      return this.transaction((db,today)=>{
        const u=this.requireUser(db);
        db.words=db.words.filter(w=>w.userId!==u || w.id!==wid);
        for (const schedule of Object.values(db.prefs[u].schedules)) if (schedule.d3Ids) schedule.d3Ids=schedule.d3Ids.filter(id=>id!==wid);
        for (const s of [db.studies[u],db.parkedStudies[u]].filter(Boolean)) if (s.items.includes(wid)) {
          s.queue=s.queue.filter(id=>id!==wid);
          if (!s.first.some(r=>r.wid===wid)) s.items=s.items.filter(id=>id!==wid);
          if (!s.queue.length && s.phase!=='feedback') s.phase='summary';
        }
        presentStudy(db,u,today);
        for (const l of levelsOf(db,u,today)) {
          if (!completed(l.schedule.d1) && l.d1===l.total && ![db.studies[u],db.parkedStudies[u]].some(s=>s?.mode==='d1' && s.level===l.level)) l.schedule.d1.doneOn=today;
          const activeD3=db.studies[u]?.mode==='d3' && db.studies[u].level===l.level;
          if (!activeD3 && completed(l.schedule.d2) && !completed(l.schedule.d3) && l.schedule.d3Ids?.length===0) l.schedule.d3.skipped=true;
        }
        syncSchedules(db,u,today);
      });
    }
    setLevelSize(n) { number(n,'每关词数',5,200); return this.transaction(db=>{db.prefs[this.requireUser(db)].levelSize=n;}); }
    setLimits(dailyNewLimit,reviewBatchSize) {
      number(dailyNewLimit,'每日新词上限',0,200);number(reviewBatchSize,'每批复习词数',1,30);
      return this.transaction(db=>{Object.assign(db.prefs[this.requireUser(db)],{dailyNewLimit,reviewBatchSize});});
    }
    seal(level) { return this.transaction(db=>{const u=this.requireUser(db);if (!inLevel(db,u,level).length) fail('空关卡暂不封关');db.prefs[u].sealed[level]=true;}); }
    startStage(level,stage) {return this.transaction((db,today)=>beginStage(db,this.requireUser(db),today,level,stage));}
    startReview() {return this.transaction((db,today)=>beginReview(db,this.requireUser(db),today));}
    startWeakReview() {return this.transaction((db,today)=>beginWeakReview(db,this.requireUser(db),today));}
    undoDelete(snapshot,expectedRevision) {
      return this.transaction(db=>{
        if (!snapshot || typeof snapshot!=='object' || Array.isArray(snapshot)) fail('没有可恢复的删除记录');
        if (db.revision!==expectedRevision) fail('数据已变化，无法撤销删除');
        const restored=copy(snapshot);
        for (const key of Object.keys(db)) delete db[key];
        Object.assign(db,restored);
      });
    }
    changePassword(salt,hash) {
      return this.transaction(db=>{
        const u=this.requireUser(db), user=db.users.find(x=>x.id===u);
        text(salt,'密码盐',128,false); text(hash,'密码摘要',256,false);
        if (!/^(plain:|pbkdf2:)/.test(hash)) fail('密码摘要格式错误');
        user.salt=salt; user.hash=hash;
      });
    }
    startToday() {return this.transaction((db,today)=>beginToday(db,this.requireUser(db),today));}
    resume() {return this.transaction((db,today)=>{const u=this.requireUser(db);restoreParked(db,u);presentStudy(db,u,today);});}
    reveal() {return this.transaction(db=>{const s=db.studies[this.requireUser(db)];if (!s || s.mode!=='d1' || s.phase!=='ask') fail('当前不是英中题');s.revealed=true;});}
    restartStudy() {
      return this.transaction((db,today)=>{
        const u=this.requireUser(db),s=db.studies[u];if (!s) fail('没有保存中的练习');
        const ids=new Set(wordsOf(db,u).map(w=>w.id));s.queue=s.items.filter(wid=>ids.has(wid));s.phase='ask';s.revealed=false;presentStudy(db,u,today);
      });
    }
    answer(input={}) {
      return this.transaction((db,today)=>{
        const u=this.requireUser(db),s=db.studies[u]; if (!s || s.phase!=='ask') fail('当前题目已提交');
        const w=db.words.find(w=>w.id===s.queue[0] && w.userId===u); if (!w) fail('题目词条不存在');
        if (!canAsk(w,s.mode)) fail('请先补全当前题目的目标词义和词性');
        const kind=s.mode==='review'?'d2':s.mode;
        const answer=text(input.answer||'','答案',400),pos=text(input.pos||'','词性',80);
        if (kind==='d1' && typeof input.ok!=='boolean' || kind!=='d1' && !answer.trim()) fail('请先作答');
        const ok=kind==='d1'?input.ok:judge(w,answer,pos,kind);
        const first=!s.first.some(r=>r.wid===w.id);
        if (first) s.first.push({wid:w.id,ok});
        s.attempts++;
        const event={id:s.id+':'+s.attempts,userId:u,wid:w.id,sessionId:s.id,date:today,first,ok,mode:s.mode};
        db.events.push(event);
        if (s.mode!=='review') {
          w.stage=Math.max(w.stage,Number(s.mode.slice(1)));
          if (!ok && s.mode==='d1') w.errS1=true;
          if (!ok && s.mode==='d2') w.errS2=true;
        }
        grade(w,ok,today,s.mode,first);
        s.last={wid:w.id,ok,input:answer+(pos?' · '+pos:''),retry:!first};
        s.queue.shift();
        if (!ok) s.queue.push(w.id);
        s.phase='feedback';
        return {ok,first};
      });
    }
    next() {return this.transaction((db,today)=>{const u=this.requireUser(db),s=db.studies[u];if (!s || s.phase!=='feedback') fail('请先提交当前题目');s.phase=s.queue.length?'ask':'summary';s.revealed=false;presentStudy(db,u,today);});}
    finishStudy(expectedId) {return this.transaction((db,today)=>settleStudy(db,this.requireUser(db),today,expectedId));}
    continueToday(expectedId) {return this.transaction((db,today)=>{const u=this.requireUser(db),result=settleStudy(db,u,today,expectedId);return {result,next:beginToday(db,u,today)};});}
    exportBackup() {
      const db=this.value,u=this.user(); if (!u) fail('请先登录');
      return {app:'wordisle',version:VERSION,exportedAt:new Date().toISOString(),user:{phone:u.phone,created:u.created},words:copy(wordsOf(db,u.id)),
        logs:copy(db.logs.filter(l=>l.userId===u.id)),prefs:copy(db.prefs[u.id]),events:copy(db.events.filter(e=>e.userId===u.id)),study:copy(db.studies[u.id]||null),parkedStudy:copy(db.parkedStudies[u.id]||null),introductions:copy(db.introductions.filter(e=>e.userId===u.id))};
    }
    importBackup(input,mode) {
      if (!['restore','merge'].includes(mode)) fail('请选择恢复备份或合并词库');
      const data=parseBackup(input,this.today());
      return this.transaction((db,today)=>{
        const u=this.requireUser(db);
        if (mode==='merge') {
          // Deliberate vocabulary-only merge: schedules, grades, logs and active queues stay local.
          const current=wordsOf(db,u),byTerm=new Map(current.map(w=>[termKey(w.term),w]));
          const sourceIds=new Set(current.flatMap(w=>[w.id,...w.sourceIds]));
          let added=0;
          for (const word of data.words) {
            const origins=[...new Set([word.id,...word.sourceIds])],sameTerm=byTerm.get(termKey(word.term));
            if (sameTerm) {
              sameTerm.sourceIds=[...new Set([...sameTerm.sourceIds,...origins])];
              array(sameTerm.sourceIds,'来源词条标识',1000);
              origins.forEach(origin=>sourceIds.add(origin));
              continue;
            }
            if (origins.some(origin=>sourceIds.has(origin))) continue;
            const merged=newWord(u,targetLevel(db,u),word,today);
            merged.sourceIds=origins;
            array(merged.sourceIds,'来源词条标识',1000);
            db.words.push(merged);byTerm.set(termKey(word.term),merged);origins.forEach(origin=>sourceIds.add(origin));added++;
            syncSchedules(db,u,today);
          }
          return {added,restored:false};
        }
        const otherIds=new Set(db.words.filter(w=>w.userId!==u).map(w=>w.id));
        const map=new Map(data.words.map(w=>[w.id,otherIds.has(w.id)?uid('w'):w.id]));
        const remap=wid=>map.get(wid)||wid;
        db.words=db.words.filter(w=>w.userId!==u).concat(data.words.map(w=>({...w,id:remap(w.id),userId:u})));
        db.logs=db.logs.filter(l=>l.userId!==u).concat(data.logs.map(l=>({...l,userId:u})));
        const otherEvents=new Set(db.events.filter(e=>e.userId!==u).map(e=>e.sessionId));
        const sessionMap=new Map(data.events.map(e=>[e.sessionId,otherEvents.has(e.sessionId)?uid('s'):e.sessionId]));
        db.events=db.events.filter(e=>e.userId!==u).concat(data.events.map(e=>({...e,userId:u,wid:remap(e.wid),sessionId:sessionMap.get(e.sessionId),id:sessionMap.get(e.sessionId)+':'+e.id.split(':').pop()})));
        db.introductions=db.introductions.filter(e=>e.userId!==u).concat(data.introductions.map(e=>({...e,userId:u,wid:remap(e.wid)})));
        db.prefs[u]=data.prefs;
        for (const s of Object.values(db.prefs[u].schedules)) if (s.d3Ids) s.d3Ids=s.d3Ids.map(remap);
        delete db.studies[u];delete db.parkedStudies[u];
        for (const [key,s] of [['studies',data.study],['parkedStudies',data.parkedStudy]]) if (s) {
          s.id=sessionMap.get(s.id)||s.id;s.items=s.items.map(remap);s.queue=s.queue.map(remap);s.first=s.first.map(r=>({...r,wid:remap(r.wid)}));if (s.last) s.last.wid=remap(s.last.wid);db[key][u]=s;
        }
        syncSchedules(db,u,today);
        if (data.study && data.study.phase==='ask' && data.study.mode==='d1' && !db.introductions.some(e=>e.userId===u && e.wid===data.study.queue[0])) presentStudy(db,u,today);
        return {added:data.words.length,restored:true};
      });
    }
    clear() {return this.transaction(db=>{const u=this.requireUser(db);db.words=db.words.filter(w=>w.userId!==u);db.logs=db.logs.filter(l=>l.userId!==u);db.events=db.events.filter(e=>e.userId!==u);db.introductions=db.introductions.filter(e=>e.userId!==u);delete db.studies[u];delete db.parkedStudies[u];db.prefs[u]=defaultPrefs();});}
  }
  return {DB_KEY,VERSION,Store,dateString,addDays,normalizeTerm,termKey,normPos,judge,learningFields,exampleHint,promptOf,newQuota,todayPlan,wordsOf,inLevel,levelsOf,tasksOf,targetLevel,dueWords,isWeak,weakWords,stable,statsOf,checkBackupSize,serializeBackup,parseBackup,uid};
});
