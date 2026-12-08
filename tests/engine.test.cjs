'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const E = require('../engine.js');
const clone = x=>JSON.parse(JSON.stringify(x));
class MemoryStorage {
  constructor() { this.data=new Map();this.reject=false; }
  getItem(k) {return this.data.get(k)||null;}
  setItem(k,v) {if(this.reject)throw new Error('QuotaExceededError');this.data.set(k,v);}
}
function fixture(date='2026-12-07',count=0) {
  const storage=new MemoryStorage();let today=date;
  let store=new E.Store(storage,()=>today);
  store.register({id:'u-local',phone:'13912345678',salt:'test-salt',hash:'plain:test-hash',name:'测试学习者',created:today});
  const f={storage,get store(){return store;},date:d=>{today=d;},reload:()=>{store=new E.Store(storage,()=>today);return store;},today:()=>today};
  if(count)store.addWords(Array.from({length:count},(_,i)=>({term:'word'+String.fromCharCode(97+Math.floor(i/26))+String.fromCharCode(97+i%26),meaning:'释义'+i,posCn:'名词'})));
  return f;
}
const getStudy=f=>f.store.value.studies['u-local'];
const getWords=f=>E.wordsOf(f.store.value,'u-local');
const tasks=f=>E.tasksOf(f.store.value,'u-local',f.today());
const levels=f=>E.levelsOf(f.store.value,'u-local',f.today());
function start(f,lv=1,stage=1) { if(stage===1)f.store.seal(lv); f.store.startStage(lv,stage); }
function answer(f,ok=true) {
  const s=getStudy(f),w=getWords(f).find(w=>w.id===s.queue[0]);
  f.store.answer(s.mode==='d1'?{ok}:{answer:ok?w.term:'wrongspelling',pos:'名词'});
}
function complete(f,lv=1,stage=1) {
  start(f,lv,stage);
  while(getStudy(f).phase!=='summary'){if(getStudy(f).phase==='ask')answer(f);else f.store.next();}
  return f.store.finishStudy();
}
function v3Backup(words=[{}]) {
  return {app:'wordisle',version:3,exportedAt:'2026-12-06T10:00:00.000Z',user:{phone:'13912345678',created:'2026-11-01'},
    words:words.map((patch,i)=>({id:'old-w'+i,userId:'old-user',level:1,term:'legacy'+String.fromCharCode(97+i),phonetic:'',meaning:'旧释义',example:'',posCn:'名词',audio:'',en:'',pending:false,
      created:'2026-11-01T00:00:00.000Z',stage:0,key:false,errS1:false,errS2:false,errAt:'',ef:2.5,reps:0,interval:0,due:'',lapses:0,seen:false,lastQ:null,last:'',...patch})),
    logs:[{userId:'old-user',date:'2026-12-01',reviews:12}],prefs:{levelSize:10,sealed:{1:true},startDate:'2026-11-01',lastBigReview:'2026-12-01'}};
}
function importDue(f,count=1,patch={}) {
  const b=v3Backup(Array.from({length:count},(_,i)=>({term:'due'+String.fromCharCode(97+Math.floor(i/26))+String.fromCharCode(97+i%26),seen:true,stage:2,reps:2,interval:6,due:'2026-12-01',last:'2026-11-25',lastQ:5,...patch})));
  f.store.importBackup(b,'restore');
}
test('自然日：跨月、跨年、闰年与 DST 都按日历推进',()=>{
  assert.equal(E.addDays('2026-01-31',1),'2026-02-01');assert.equal(E.addDays('2026-12-31',1),'2027-01-01');
  assert.equal(E.addDays('2028-02-28',1),'2028-02-29');assert.equal(E.addDays('2028-02-29',1),'2028-03-01');
  assert.equal(E.addDays('2026-03-08',1),'2026-03-09');assert.equal(E.addDays('2027-01-01',-1),'2026-12-31');
});
test('D1 同日锁 D2，次日解锁；D3 另隔一日，记录正式日期',()=>{
  const f=fixture('2026-12-30',1);f.store.editWord(getWords(f)[0].id,{key:true});complete(f);
  assert.equal(tasks(f).find(t=>t.stage===2).status,'locked');assert.throws(()=>f.store.startStage(1,2),/解锁/);
  f.date('2026-12-31');complete(f,1,2);assert.equal(tasks(f).find(t=>t.stage===3).status,'locked');
  assert.throws(()=>f.store.startStage(1,3),/解锁/);f.date('2027-01-01');complete(f,1,3);
  const s=levels(f)[0].schedule;assert.equal(s.d1.doneOn,'2026-12-30');assert.equal(s.d2.doneOn,'2026-12-31');assert.equal(s.d3.doneOn,'2027-01-01');
});
test('下一关 D1 每天一关，D2 旧关与 D1 新关可同日做',()=>{
  const f=fixture('2026-01-31',10);f.store.setLevelSize(5);
  // Existing grouping is frozen; build a second sealed level without relocating old words.
  f.store.seal(1);f.store.addWords([{term:'nextlevel',meaning:'下一关',posCn:'名词'}]);f.store.seal(2);
  complete(f,1,1);assert.equal(tasks(f).find(t=>t.level===2).date,'2026-02-01');
  assert.throws(()=>f.store.startStage(2,1),/解锁/);f.date('2026-02-01');complete(f,1,2);complete(f,2,1);
  assert.equal(levels(f)[1].schedule.d1.doneOn,'2026-02-01');
});
test('缺席多日后保留进度，仍不得把同关 D2/D3 挤同日',()=>{
  const f=fixture('2026-01-01',1);f.store.editWord(getWords(f)[0].id,{key:true});complete(f);
  f.date('2026-03-15');complete(f,1,2);assert.equal(levels(f)[0].schedule.d1.doneOn,'2026-01-01');
  assert.throws(()=>f.store.startStage(1,3),/解锁/);assert.equal(tasks(f).find(t=>t.stage===3).date,'2026-03-16');
});
test('未练新词不进长期复习，due<=今天可点复习',()=>{
  const f=fixture('2026-12-07',1);assert.equal(E.dueWords(f.store.value,'u-local',f.today()).length,0);
  importDue(f);assert.equal(E.dueWords(f.store.value,'u-local',f.today()).length,1);f.store.startReview();assert.equal(getStudy(f).mode,'review');
});
test('reps=0 与超过7天的未解决错词均留在到期队列',()=>{
  const f=fixture();importDue(f,1,{reps:0,interval:0,lastQ:1,last:'2026-11-01',errAt:'2026-11-01',due:'2026-11-01',key:false});
  const w=getWords(f)[0];assert.equal(w.unresolved,true);assert.equal(w.key,false);f.store.startReview();assert.deepEqual(getStudy(f).items,[w.id]);
});
test('超过一批的复习：默认20词，未选与本批未答词继续待复习',()=>{
  const f=fixture();importDue(f,35);f.store.startReview();assert.equal(getStudy(f).items.length,20);
  answer(f);f.store.next();f.store.finishStudy();assert.equal(E.dueWords(f.store.value,'u-local',f.today()).length,34);
  f.store.startReview();assert.equal(getStudy(f).items.length,20);
});
test('同日多个正式/复习答对也只增长一次间隔',()=>{
  const f=fixture();importDue(f);f.store.startReview();answer(f);const w=clone(getWords(f)[0]);
  f.store.next();f.store.finishStudy();assert.equal(w.reviewDays.length,1);
  // Starting an eligible formal D3 on the same day must not count another review.
  const b=f.store.exportBackup();b.prefs.schedules[1].d3.skipped=false;b.prefs.schedules[1].d3Ids=[b.words[0].id];b.prefs.schedules[1].d3.availableOn='2026-12-07';b.prefs.schedules[1].d2={doneOn:'2026-12-06',legacyDone:false,anchorOn:'',availableOn:'2026-12-06',skipped:false};
  b.prefs.schedules[1].d1={doneOn:'2026-12-05',legacyDone:false,anchorOn:'',availableOn:'2026-12-05',skipped:false};
  f.store.importBackup(b,'restore');f.store.startStage(1,3);answer(f);
  assert.equal(getWords(f)[0].interval,w.interval);assert.equal(getWords(f)[0].reps,w.reps);assert.equal(getWords(f)[0].due,w.due);
});
test('D1 答错立即保存重点/重学，退出刷新保留反馈、首轮和队列',()=>{
  const f=fixture('2026-12-07',3);start(f);answer(f,false);const id=getStudy(f).last.wid;
  f.reload();assert.equal(getWords(f).find(w=>w.id===id).key,true);assert.equal(getWords(f).find(w=>w.id===id).unresolved,true);
  assert.equal(getStudy(f).phase,'feedback');assert.equal(getStudy(f).first.length,1);assert.equal(getStudy(f).queue[2],id);
  assert.equal(E.statsOf(f.store.value,'u-local',f.today()).answers,1);
});
test('D2 答错立即保存，取消重点不取消待重学义务',()=>{
  const f=fixture('2026-12-06',1);complete(f);f.date('2026-12-07');start(f,1,2);answer(f,false);
  const id=getWords(f)[0].id;f.store.editWord(id,{key:false});f.reload();assert.equal(getWords(f)[0].unresolved,true);
  assert.equal(E.dueWords(f.store.value,'u-local',f.today()).length,1);assert.equal(getWords(f)[0].stage,2);
});
test('单词单题：全错可持续重学，错后对清本次重学但首轮不变',()=>{
  const f=fixture('2026-12-07',1);start(f);answer(f,false);f.store.next();answer(f,false);f.store.next();answer(f,true);
  const s=getStudy(f);assert.equal(s.first.length,1);assert.equal(s.first[0].ok,false);assert.equal(s.attempts,3);
  assert.equal(getWords(f)[0].unresolved,false);assert.equal(getWords(f)[0].reps,0);assert.equal(getWords(f)[0].due,'2026-12-08');
  f.store.next();const r=f.store.finishStudy();assert.equal(r.correct,0);assert.equal(r.retries,2);
  const st=E.statsOf(f.store.value,'u-local',f.today());assert.equal(st.sessions,1);assert.equal(st.answers,3);assert.equal(st.firstCorrect,0);
});
test('全部词首轮答错可结算阶段，未解决错词不会被整批吞掉',()=>{
  const f=fixture('2026-12-07',3);start(f);
  for(let i=0;i<3;i++){answer(f,false);f.store.next();}
  const r=f.store.finishStudy();assert.equal(r.first,3);assert.equal(r.correct,0);assert.equal(r.remaining,3);
  assert.equal(E.dueWords(f.store.value,'u-local',f.today()).length,3);assert.equal(levels(f)[0].schedule.d1.doneOn,f.today());
});
test('错后重学与刷新不会重复记账或把首轮错误改成正确',()=>{
  const f=fixture('2026-12-07',1);start(f);answer(f,false);f.reload();
  assert.throws(()=>f.store.answer({ok:true}),/已提交/);f.store.next();answer(f,true);f.reload();f.store.next();f.store.finishStudy();
  const st=E.statsOf(f.store.value,'u-local',f.today());assert.equal(st.sessions,1);assert.equal(st.first,1);assert.equal(st.firstCorrect,0);assert.equal(st.retries,1);
  assert.throws(()=>f.store.finishStudy(),/没有/);
});
test('非重点 D2 完成即计阶段/关卡完成，不当作稳定掌握',()=>{
  const f=fixture('2026-12-06',1);complete(f);f.date('2026-12-07');complete(f,1,2);
  const st=E.statsOf(f.store.value,'u-local',f.today());assert.equal(st.doneLevels,1);assert.equal(st.practiced,1);assert.equal(st.learning,0);assert.equal(st.stable,0);
  assert.equal(levels(f)[0].schedule.d3.skipped,true);
});
test('重点 D3 与普通词阶段统计一致；稳定掌握需3个不同日期真实到期复习',()=>{
  const f=fixture('2026-12-05',1);f.store.editWord(getWords(f)[0].id,{key:true});complete(f);f.date('2026-12-06');complete(f,1,2);
  assert.equal(E.statsOf(f.store.value,'u-local',f.today()).doneLevels,0);f.date('2026-12-07');complete(f,1,3);assert.equal(levels(f)[0].completed,true);
  for(let i=0;i<3;i++){f.date(getWords(f)[0].due);f.store.startReview();answer(f);f.store.next();f.store.finishStudy();}
  assert.equal(getWords(f)[0].reviewDays.length,3);assert.equal(E.statsOf(f.store.value,'u-local',f.today()).stable,1);
  f.date(getWords(f)[0].due);assert.equal(E.statsOf(f.store.value,'u-local',f.today()).stable,0);
});
test('严格拼写与原有词性别名：近似拼写/标点不判对',()=>{
  const w={term:'apple',posCn:'名词 / 动词'};assert.equal(E.judge(w,' Apple ','n.','d3'),true);
  assert.equal(E.judge(w,'appl','noun','d3'),false);assert.equal(E.judge(w,'app!le','noun','d3'),false);
  assert.equal(E.judge(w,'apple','adj','d3'),false);assert.equal(E.judge(w,'apple','','d3'),false);
});
test('缺释义不生成正式题，D3 缺词性可补全后继续',()=>{
  const f=fixture();f.store.addWords([{term:'blank'}]);f.store.seal(1);assert.throws(()=>f.store.startStage(1,1),/补全/);
  f.store.editWord(getWords(f)[0].id,{meaning:'空白',key:true,posCn:'名词'});complete(f);f.date('2026-12-08');complete(f,1,2);f.date('2026-12-09');f.store.editWord(getWords(f)[0].id,{posCn:''});assert.throws(()=>f.store.startStage(1,3),/词性/);
  f.store.editWord(getWords(f)[0].id,{posCn:'名词'});complete(f,1,3);
});
test('真实 v3 DB_KEY 本地数据库迁移，只读该 key 且保留账号和历史阶段',()=>{
  const b=v3Backup([{stage:2,seen:true,lastQ:5,reps:2,interval:6,due:'2026-12-08',last:'2026-12-02'}]),storage=new MemoryStorage();
  storage.setItem(E.DB_KEY,JSON.stringify({v:3,users:[{id:'old-user',phone:b.user.phone,created:b.user.created,name:'学习者',salt:'salt',hash:'plain:test'}],session:'old-user',words:b.words,logs:b.logs,prefs:{'old-user':b.prefs}}));
  storage.setItem('unrelated-db','do-not-read');const reads=[],get=storage.getItem.bind(storage);storage.getItem=k=>{reads.push(k);return get(k);};
  const s=new E.Store(storage,()=> '2026-12-07');assert.deepEqual(reads,[E.DB_KEY]);assert.equal(s.user().id,'old-user');assert.equal(s.value.v,5);
  assert.equal(s.value.words[0].stage,2);assert.equal(s.value.prefs['old-user'].schedules[1].d2.legacyDone,true);assert.equal(s.value.words[0].reviewDays.length,0);
});
test('v3 缺日期保守迁移：不伪造完成日期，后续阶段至少次日',()=>{
  const f=fixture();f.store.importBackup(v3Backup([{stage:1,seen:true,lastQ:4,reps:1,interval:1,due:'2026-12-02',last:'2026-12-01'}]),'restore');
  const p=f.store.value.prefs['u-local'];assert.equal(p.schedules[1].d1.doneOn,'');assert.equal(p.schedules[1].d1.anchorOn,'2026-12-07');assert.equal(tasks(f).find(t=>t.stage===2).date,'2026-12-08');
});
test('新版设置、封关、日程、复习、首轮与中途队列完整往返',()=>{
  const f=fixture('2026-12-07',2);f.store.setLevelSize(7);start(f);answer(f,false);
  const before=f.store.exportBackup();f.store.importBackup(JSON.stringify(before),'restore');const after=f.store.exportBackup();
  delete before.exportedAt;delete after.exportedAt;assert.deepEqual(after,before);f.reload();assert.equal(getStudy(f).attempts,1);assert.equal(f.store.value.prefs['u-local'].levelSize,7);
});
test('同备份重复恢复不增词/日志/答题；旧 logs 同日去重取最大不相加',()=>{
  const f=fixture(),b=v3Backup([{stage:2}]);b.logs.push({...b.logs[0],reviews:8});
  f.store.importBackup(b,'restore');f.store.importBackup(b,'restore');assert.equal(getWords(f).length,1);assert.equal(f.store.value.logs.length,1);assert.equal(f.store.value.logs[0].reviews,12);
  const exported=f.store.exportBackup();f.store.importBackup(exported,'restore');f.store.importBackup(exported,'restore');assert.equal(f.store.value.logs[0].reviews,12);
});
test('合并按当前用户规范化词条去重，不动日程/设置/统计，来源进度不伪装成自己的',()=>{
  const f=fixture('2026-12-07',1);complete(f);const existing=getWords(f)[0],before=clone(f.store.exportBackup());
  const b=v3Backup([{term:'  '+existing.term.toUpperCase()+'  '},{term:'novel',stage:3,seen:true,reps:9,due:'2026-12-20',lastQ:5}]);
  assert.equal(f.store.importBackup(b,'merge').added,1);assert.equal(f.store.importBackup(b,'merge').added,0);
  assert.equal(getWords(f).length,2);assert.deepEqual(f.store.value.prefs['u-local'].schedules[1],before.prefs.schedules[1]);assert.equal(f.store.value.events.length,before.events.length);
  assert.equal(f.store.value.logs.length,0);assert.equal(getWords(f).find(w=>w.term==='novel').seen,false);assert.equal(f.store.value.prefs['u-local'].levelSize,20);
});
test('不同用户同 id 仍按当前用户合并，恢复不覆盖其他账号',()=>{
  const f=fixture('2026-12-07',1),firstId=getWords(f)[0].id;
  f.store.register({id:'u-other',phone:'13812345678',salt:'salt',hash:'plain:test',name:'另一个账号',created:f.today()});
  const b=v3Backup([{id:firstId,term:'separate'}]);f.store.importBackup(b,'restore');assert.equal(f.store.value.words.length,2);
  assert.equal(new Set(f.store.value.words.map(w=>w.id)).size,2);f.store.login('u-local');assert.equal(getWords(f)[0].id,firstId);
});
test('坏 JSON、结构、字段、版本和跨日矛盾原子失败',()=>{
  const f=fixture('2026-12-07',1);const before=f.storage.getItem(E.DB_KEY),snapshot=clone(f.store.value);
  const variants=['{',{}, {...v3Backup(),version:99},{...v3Backup(),words:{}}, {...v3Backup(),logs:null}];
  for(const [key,val]of [['stage',4],['reps',-1],['ef','2.5'],['key','false'],['due','2026-02-30'],['level',0],['meaning',{}],['audio','javascript:alert(1)']]){const b=v3Backup();b.words[0][key]=val;variants.push(b);}
  const v4=f.store.exportBackup();v4.prefs.schedules[1].d1.doneOn='2026-12-07';v4.prefs.schedules[1].d2.doneOn='2026-12-07';variants.push(v4);
  for(const bad of variants){assert.throws(()=>f.store.importBackup(bad,'restore'));assert.deepEqual(f.store.value,snapshot);assert.equal(f.storage.getItem(E.DB_KEY),before);}
});
test('保存失败：逐题、设置、录词、备份导入、登录均回滚而非继续成功',()=>{
  const f=fixture('2026-12-07',1);start(f);const original=f.storage.getItem(E.DB_KEY),state=clone(f.store.value);f.storage.reject=true;
  for(const change of [()=>answer(f,false),()=>f.store.setLevelSize(10),()=>f.store.addWords([{term:'failure',meaning:'失败'}]),()=>f.store.importBackup(v3Backup(),'restore'),()=>f.store.logout()]){
    assert.throws(change,/保存失败/);assert.deepEqual(f.store.value,state);assert.equal(f.storage.getItem(E.DB_KEY),original);
  }
  f.storage.reject=false;answer(f,false);assert.equal(getWords(f)[0].unresolved,true);
});
test('迁移保存失败保留 v3 原件，不覆盖存储',()=>{
  const f=fixture(),b=v3Backup(),raw=JSON.stringify({v:3,users:[{id:'old-user',phone:b.user.phone,created:b.user.created,salt:'s',hash:'plain:h',name:'n'}],words:b.words,logs:b.logs,prefs:{'old-user':b.prefs},session:'old-user'});
  f.storage.setItem(E.DB_KEY,raw);f.storage.reject=true;assert.throws(()=>new E.Store(f.storage,()=>f.today()),/保存失败/);assert.equal(f.storage.getItem(E.DB_KEY),raw);
});
test('多词全错：错词轮转不饿死剩余首轮词，整轮仍可完成',()=>{
  const f=fixture('2026-12-07',8);start(f);
  for(let i=0;i<8;i++){answer(f,false);f.store.next();}
  assert.equal(getStudy(f).first.length,8);assert.equal(getStudy(f).queue.length,8);
  for(let i=0;i<8;i++){answer(f,true);f.store.next();}
  const r=f.store.finishStudy();assert.equal(r.correct,0);assert.equal(r.retries,8);assert.equal(E.dueWords(f.store.value,'u-local',f.today()).length,0);
});
test('D2 结算冻结 D3 词表；取消重点不撤销正式听写或统计要求',()=>{
  const f=fixture('2026-12-05',1);f.store.editWord(getWords(f)[0].id,{key:true});complete(f);f.date('2026-12-06');complete(f,1,2);
  f.store.editWord(getWords(f)[0].id,{key:false});assert.equal(E.statsOf(f.store.value,'u-local',f.today()).practiced,0);
  f.date('2026-12-07');complete(f,1,3);assert.equal(E.statsOf(f.store.value,'u-local',f.today()).practiced,1);
});
test('恢复校验学习明细、日程引用、首轮标记和设置范围，原子保持数据',()=>{
  const f=fixture('2026-12-07',1);start(f);answer(f,false);const base=f.store.exportBackup(),before=f.storage.getItem(E.DB_KEY);
  const mutations=[b=>b.study.first[0].ok=true,b=>b.events[0].first=false,b=>b.events[0].id='bogus',b=>b.prefs.levelSize=201,b=>b.words[0].unresolved='yes',b=>b.prefs.schedules[1].d3Ids=['missing'],b=>b.words[0].reviewDays=['2026-12-06','2026-12-06']];
  for(const mutate of mutations){const bad=clone(base);mutate(bad);assert.throws(()=>f.store.importBackup(bad,'restore'));assert.equal(f.storage.getItem(E.DB_KEY),before);}
});
test('来源记录标识去重：合并后改名、导出恢复再合并同备份仍不加词',()=>{
  const f=fixture(),b=v3Backup([{term:'origin'}]);assert.equal(f.store.importBackup(b,'merge').added,1);
  f.store.editWord(getWords(f)[0].id,{term:'renamed'});const backup=f.store.exportBackup();f.store.importBackup(backup,'restore');
  assert.equal(f.store.importBackup(b,'merge').added,0);assert.equal(getWords(f).length,1);assert.equal(getWords(f)[0].term,'renamed');
});
test('既有同名单词保留来源标识，之后改名也不因重复备份加词',()=>{
  const f=fixture();f.store.addWords([{term:'shared',meaning:'共享'}]);const b=v3Backup([{term:'SHARED'}]);
  f.store.importBackup(b,'merge');f.store.editWord(getWords(f)[0].id,{term:'altered'});assert.equal(f.store.importBackup(b,'merge').added,0);
});
test('稳定掌握日期必须有可还原的真实首轮复习明细',()=>{
  const f=fixture('2026-12-07',1);const b=f.store.exportBackup();Object.assign(b.words[0],{seen:true,stage:2,due:'2026-12-20',interval:20,reps:4,reviewDays:['2026-12-01','2026-12-03','2026-12-05']});
  assert.throws(()=>f.store.importBackup(b,'restore'),/缺少首轮/);
});
test('延后到次日的错词重试不算新一轮到期首答证据',()=>{
  const f=fixture();importDue(f);f.store.startReview();answer(f,false);f.date('2026-12-08');f.store.next();answer(f,true);
  assert.equal(getWords(f)[0].reviewDays.length,0);f.store.next();f.store.finishStudy();
});
test('中途退出编辑也不得把当前队列变成无释义或无词性的正式题',()=>{
  const f=fixture('2026-12-05',1);start(f);const wid=getWords(f)[0].id;
  assert.throws(()=>f.store.editWord(wid,{meaning:''}),/进行中的题目/);assert.notEqual(getWords(f)[0].meaning,'');
  answer(f);f.store.next();f.store.finishStudy();f.store.editWord(wid,{key:true});f.date('2026-12-06');complete(f,1,2);f.date('2026-12-07');start(f,1,3);
  assert.throws(()=>f.store.editWord(wid,{posCn:''}),/还需词性/);f.reload();assert.equal(getStudy(f).mode,'d3');
});
