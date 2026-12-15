'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const E=require('../engine.js');
const clone=x=>JSON.parse(JSON.stringify(x));
function fixture(count=0,date='2026-12-30') {
  const data=new Map();let today=date,deny=false;
  const storage={getItem:k=>data.get(k)||null,setItem:(k,v)=>{if(deny)throw Error('quota');data.set(k,v);}};
  let store=new E.Store(storage,()=>today);
  store.register({id:'u-roundtwo',phone:'19900000001',salt:'test',hash:'plain:test',name:'Round 2',created:today});
  const f={get store(){return store;},date:d=>today=d,today:()=>today,reload:()=>store=new E.Store(storage,()=>today),deny:v=>deny=v,raw:()=>storage.getItem(E.DB_KEY),storage};
  if(count)store.addWords(rows(count));
  return f;
}
const rows=n=>Array.from({length:n},(_,i)=>({term:'term'+String.fromCharCode(97+Math.floor(i/26))+String.fromCharCode(97+i%26),meaning:'测试词义 '+i,posCn:'名词'}));
const u='u-roundtwo';
const ws=f=>E.wordsOf(f.store.value,u);
const s=f=>f.store.value.studies[u];
const p=f=>f.store.value.prefs[u];
const plan=f=>E.todayPlan(f.store.value,u,f.today());
const quota=f=>E.newQuota(f.store.value,u,f.today());
function answer(f,ok=true) {const session=s(f),w=ws(f).find(w=>w.id===session.queue[0]);return f.store.answer(session.mode==='d1'?{ok}:{answer:ok?w.term:'misspelled',pos:E.learningFields(w).pos});}
function drain(f,ok=true) {let limit=1000;while(s(f).phase!=='summary' && limit--){assert.notEqual(s(f).phase,'quota');if(s(f).phase==='feedback')f.store.next();else answer(f,ok);}assert.ok(limit>0);}
function finish(f) {drain(f);return f.store.finishStudy();}
function stage(f,level=1,st=1) {if(st===1)f.store.seal(level);f.store.startStage(level,st);return finish(f);}
test('删空已结算关卡后录入和合并都不继承旧日程，可修复旧版残留',()=>{
  for(const merge of [false,true]) {
    const learner=fixture(1);stage(learner);
    const original=learner.store.exportBackup();learner.store.deleteWord(ws(learner)[0].id);
    assert.equal(p(learner).schedules[1],undefined);assert.equal(p(learner).sealed[1],undefined);
    if(merge)learner.store.importBackup(fixture(1).store.exportBackup(),'merge');else learner.store.addWords(rows(1));
    learner.reload();assert.equal(learner.store.corruptError,'');assert.equal(plan(learner).tasks[0].status,'locked');
    const legacy=learner.store.exportBackup();legacy.prefs=original.prefs;
    learner.store.importBackup(legacy,'restore');learner.reload();assert.equal(learner.store.corruptError,'');
    assert.equal(p(learner).schedules[1].d1.doneOn,'');assert.equal(learner.store.value.events.length,1);
    stage(learner);
  }
});
test('删空待结算的关卡时保留原队列并避免新词占用原关卡',()=>{
  const learner=fixture(1);learner.store.seal(1);learner.store.startToday();learner.store.deleteWord(ws(learner)[0].id);
  assert.equal(E.targetLevel(learner.store.value,u),2);learner.store.addWords(rows(1));learner.reload();
  assert.equal(ws(learner)[0].level,2);learner.store.finishStudy();learner.reload();
  assert.equal(learner.store.corruptError,'');assert.equal(p(learner).schedules[1],undefined);
});
test('D3 删掉最后一个重点词，题目和反馈均能重开、恢复并结算一次',()=>{
  for(const feedback of [false,true]) {
    const learner=fixture(2,'2026-12-28'),keyId=ws(learner)[0].id;
    learner.store.editWord(keyId,{key:true});stage(learner);learner.date('2026-12-29');stage(learner,1,2);
    learner.date('2026-12-30');learner.store.startStage(1,3);if(feedback)answer(learner,false);
    learner.store.deleteWord(keyId);learner.reload();assert.equal(learner.store.corruptError,'');
    const legacy=learner.store.exportBackup();legacy.prefs.schedules[1].d3.skipped=true;
    learner.store.importBackup(legacy,'restore');assert.equal(finish(learner).first,Number(feedback));
    assert.equal(p(learner).schedules[1].d3.skipped,true);assert.throws(()=>learner.store.finishStudy());
    learner.reload();assert.equal(learner.store.corruptError,'');assert.equal(learner.store.value.events.length,4+Number(feedback));
  }
});
function legacyDue(f,count=1,patch={}) {
  const b={app:'wordisle',version:3,exportedAt:new Date().toISOString(),user:{phone:'19900000001',created:'2026-01-01'},
    words:rows(count).map((r,i)=>({id:'legacy'+i,userId:'legacy',level:1,...r,stage:2,seen:true,reps:0,interval:0,due:'2026-01-01',last:'2026-01-01',lastQ:1,errAt:'2026-01-01',...patch})),logs:[],prefs:{levelSize:20,sealed:{1:true},startDate:'2026-01-01'}};
  f.store.importBackup(b,'restore');return b;
}
function asV4(b) {b=clone(b);b.version=4;delete b.introductions;delete b.parkedStudy;delete b.prefs.dailyNewLimit;delete b.prefs.reviewBatchSize;for(const w of b.words){delete w.targetMeaning;delete w.targetPos;}if(b.study)delete b.study.revealed;return b;}

test('今日：恢复优先，双击开始不换会话；未解锁阶段不绕过',()=>{
  const f=fixture(2);f.store.seal(1);f.store.startToday();const id=s(f).id;f.store.startToday();assert.equal(s(f).id,id);assert.equal(quota(f).used,1);
  f.reload();f.store.startToday();assert.equal(s(f).id,id);assert.throws(()=>f.store.startStage(1,2),/保存中的练习/);finish(f);
  assert.equal(plan(f).next,null);assert.throws(()=>f.store.startStage(1,2),/解锁/);
});
test('今日：待重学/到期 → D2旧阶段 → 允许的新D1；结算持续下一项',()=>{
  const f=fixture(1,'2026-12-29');stage(f);f.store.addWords([{term:'second',meaning:'第二',posCn:'名词'}]);f.store.seal(2);f.date('2026-12-30');
  assert.equal(plan(f).next.kind,'review');f.store.startToday();assert.equal(s(f).mode,'review');drain(f);f.store.continueToday();assert.equal(s(f).mode,'d2');
  drain(f);f.store.continueToday();assert.equal(s(f).mode,'d1');assert.equal(s(f).level,2);drain(f);const r=f.store.continueToday();assert.equal(r.next,null);
  assert.equal(p(f).schedules[2].d1.doneOn,'2026-12-30');
});
test('今日：全完成、空词库、只旧复习、缺义项/词性均有准确入口',()=>{
  const empty=fixture();assert.equal(plan(empty).next,null);assert.match(plan(empty).message,/录入/);
  legacyDue(empty,1,{meaning:''});assert.equal(plan(empty).next,null);assert.match(plan(empty).message,/缺少/);assert.throws(()=>empty.store.startReview(),/缺少/);
  empty.store.editWord(ws(empty)[0].id,{meaning:'目标',posCn:''});assert.equal(plan(empty).next,null);
  empty.store.editWord(ws(empty)[0].id,{posCn:'名词'});assert.equal(plan(empty).next.kind,'review');assert.match(plan(empty).message,/旧词复习/);
  finish((empty.store.startToday(),empty));assert.equal(plan(empty).next,null);assert.match(plan(empty).message,/全部完成/);
});
test('每日限额0/1/20：录入无限制，仅首次进入D1扣一次，队列不预扣',()=>{
  for(const limit of [0,1,20]) {const f=fixture();f.store.setLevelSize(30);f.store.addWords(rows(25));f.store.seal(1);f.store.setLimits(limit,20);assert.equal(ws(f).length,25);
    if(!limit){assert.equal(plan(f).next,null);assert.throws(()=>f.store.startStage(1,1),/额度/);continue;}
    f.store.startToday();assert.equal(s(f).items.length,limit);assert.equal(quota(f).used,1);drain(f);f.store.finishStudy();assert.equal(quota(f).used,limit);assert.equal(ws(f).filter(w=>w.stage===1).length,limit);assert.equal(p(f).schedules[1].d1.doneOn,'');assert.equal(plan(f).next,null);
  }
});
test('D1分批：超过额度整关未完成，跨月跨年次日重置并按最后首答日正式完成',()=>{
  for(const [before,after] of [['2026-01-31','2026-02-01'],['2026-12-31','2027-01-01']]) {
    const f=fixture(2,before);f.store.setLimits(1,20);f.store.seal(1);f.store.startToday();finish(f);assert.equal(p(f).schedules[1].d1.doneOn,'');assert.equal(p(f).schedules[1].d2.availableOn,'');
    f.date(after);assert.equal(quota(f).used,0);f.store.startStage(1,1);finish(f);assert.equal(p(f).schedules[1].d1.doneOn,after);assert.equal(p(f).schedules[1].d2.availableOn,E.addDays(after,1));assert.throws(()=>f.store.startStage(1,2),/解锁/);
  }
});
test('跨日反馈保留：已见题不扣次日，未见题在实际首次显示当天扣额度',()=>{
  const f=fixture(3,'2026-12-31');f.store.seal(1);f.store.startToday();answer(f);assert.equal(quota(f).used,1);f.date('2027-01-01');f.reload();assert.equal(s(f).phase,'feedback');assert.equal(quota(f).used,0);
  f.store.next();assert.equal(quota(f).used,1);answer(f);f.store.next();assert.equal(quota(f).used,2);answer(f);f.store.next();f.reload();assert.equal(s(f).phase,'summary');f.date('2027-01-02');f.store.finishStudy();assert.equal(p(f).schedules[1].d1.doneOn,'2027-01-01');assert.equal(p(f).schedules[1].d2.availableOn,'2027-01-02');
});
test('降低额度保留当前已见题，未见题暂停不泄漏；提高可恢复同批',()=>{
  const f=fixture(3);f.store.seal(1);f.store.startToday();const id=s(f).id;f.store.setLimits(0,1);assert.equal(s(f).phase,'ask');answer(f);f.store.next();assert.equal(s(f).phase,'quota');assert.equal(quota(f).used,1);f.reload();assert.equal(s(f).id,id);assert.equal(s(f).phase,'quota');
  assert.throws(()=>answer(f),/已提交/);f.store.setLimits(2,1);f.store.resume();assert.equal(s(f).phase,'ask');assert.equal(quota(f).used,2);answer(f);f.store.next();assert.equal(s(f).phase,'quota');f.store.setLimits(3,1);f.store.resume();drain(f);f.store.finishStudy();assert.equal(quota(f).used,3);assert.equal(p(f).schedules[1].d1.doneOn,f.today());
});
test('降低额度后新词队列暂存：0额度仍可复习，刷新恢复、备份往返、次日恢复原批',()=>{
  const f=fixture(1,'2026-12-29');stage(f);f.date('2026-12-30');f.store.addWords([{term:'newone',meaning:'新一',posCn:'名词'},{term:'newtwo',meaning:'新二',posCn:'名词'}]);f.store.seal(2);f.store.startStage(2,1);const id=s(f).id;
  f.store.setLimits(0,1);answer(f);f.store.next();assert.equal(s(f).phase,'quota');f.store.startReview();assert.equal(s(f).mode,'review');assert.equal(f.store.value.parkedStudies[u].id,id);
  const b=f.store.exportBackup();f.store.importBackup(b,'restore');f.reload();assert.equal(f.store.value.parkedStudies[u].id,id);finish(f);assert.equal(f.store.value.parkedStudies[u].id,id);
  f.date('2026-12-31');f.store.setLimits(1,20);f.store.startToday();assert.equal(s(f).id,id);assert.equal(s(f).phase,'ask');assert.equal(quota(f).used,1);finish(f);
});
test('刷新/重试/重开/双提交不重复扣新词额度，首轮成绩稳定',()=>{
  const f=fixture(1);f.store.seal(1);f.store.startToday();f.store.reveal();f.reload();assert.equal(s(f).revealed,true);answer(f,false);const snapshot=clone(s(f));assert.throws(()=>answer(f),/已提交/);assert.deepEqual(s(f),snapshot);
  f.store.restartStudy();assert.equal(s(f).id,snapshot.id);assert.equal(s(f).first[0].ok,false);answer(f);f.store.next();f.reload();assert.equal(s(f).phase,'summary');assert.equal(quota(f).used,1);const result=f.store.finishStudy();assert.equal(result.correct,0);assert.equal(result.retries,1);assert.throws(()=>f.store.finishStudy(),/没有/);
});
test('已显示题跨日未回答：次日恢复不重复扣额，新的下一题才扣次日',()=>{
  const f=fixture(2);f.store.seal(1);f.store.startToday();f.date('2026-12-31');f.reload();f.store.startToday();assert.equal(quota(f).used,0);answer(f);f.store.next();assert.equal(quota(f).used,1);finish(f);
});
test('复习分批1/20/30，超过一批继续且未抽/未答/错词不丢，新词0照常',()=>{
  for(const batch of [1,20,30]) {const f=fixture();legacyDue(f,35);f.store.setLimits(0,batch);f.store.startToday();assert.equal(s(f).items.length,batch);answer(f,false);f.store.next();assert.equal(E.dueWords(f.store.value,u,f.today()).length,35);f.store.finishStudy();assert.equal(plan(f).next.kind,'review');f.store.startToday();assert.equal(s(f).items.length,batch);answer(f);f.store.finishStudy();assert.equal(E.dueWords(f.store.value,u,f.today()).length,34);assert.equal(quota(f).used,0);}
});
test('0新词仍可已解锁D2/D3，D3不暴露词义/词性/例句提示',()=>{
  const f=fixture(1,'2026-12-28');f.store.editWord(ws(f)[0].id,{key:true,example:'TermAA is here.'});stage(f);f.store.setLimits(0,20);f.date('2026-12-29');f.store.startStage(1,2);finish(f);f.date('2026-12-30');f.store.startStage(1,3);assert.deepEqual(E.promptOf(ws(f)[0],'d3'),{meaning:'',pos:'',hint:''});finish(f);assert.equal(quota(f).used,0);
});
test('删除当前/未见/已答反馈词：不死锁、不丢历史首轮统计，可结算与恢复',()=>{
  for(const phase of ['ask','feedback']) {const f=fixture(2);f.store.seal(1);f.store.startToday();const wid=s(f).queue[0];if(phase==='feedback')answer(f,false);f.store.deleteWord(wid);f.reload();if(phase==='feedback'){assert.equal(s(f).phase,'feedback');assert.equal(s(f).first.length,1);f.store.next();}assert.notEqual(s(f).queue[0],wid);drain(f);const b=f.store.exportBackup();f.store.importBackup(b,'restore');const r=f.store.finishStudy();assert.equal(r.first,phase==='feedback'?2:1);assert.equal(p(f).schedules[1].d1.doneOn,f.today());}
  const only=fixture(1);only.store.seal(1);only.store.startToday();only.store.deleteWord(ws(only)[0].id);only.reload();assert.equal(s(only).phase,'summary');only.store.finishStudy();assert.equal(plan(only).next,null);
});
test('目标词义、词性与例句独立编辑，旧词原meaning/example不丢，严格判题',()=>{
  const f=fixture();f.store.addWords([{term:'record',meaning:'记录；唱片',posCn:'名词 / 动词',example:'I RECORD a record.'}]);const id=ws(f)[0].id;
  f.store.editWord(id,{targetMeaning:'记录（动作）',targetPos:'动词'});f.reload();assert.deepEqual(E.learningFields(ws(f)[0]),{meaning:'记录（动作）',pos:'动词'});assert.equal(ws(f)[0].meaning,'记录；唱片');
  const b=f.store.exportBackup();f.store.importBackup(b,'restore');assert.equal(ws(f)[0].example,'I RECORD a record.');assert.equal(E.judge(ws(f)[0],' Record ','v.','d3'),true);assert.equal(E.judge(ws(f)[0],'recorc','v','d3'),false);assert.equal(E.judge(ws(f)[0],'record','noun','d3'),false);assert.equal(E.judge(ws(f)[0],'write','v','d2'),false);
});
test('例句挖空：大小写、多处、正则特殊词、短语空格，原文不泄漏',()=>{
  for(const [term,example,expected] of [['apple','APPLE and apple.','______ and ______.'],['U.S.','The U.S. and u.s. agree.','The ______ and ______ agree.'],["can't","I CAN'T say can't.",'I ______ say ______.'],['look up','We LOOK   UP; look up.','We ______; ______.']]) {const w={term,example,meaning:'含 '+term+' 提示',posCn:'名词'};assert.equal(E.exampleHint(w),expected);const prompt=E.promptOf(w,'d2');assert.equal(prompt.meaning.includes(term),false);assert.equal(prompt.hint,expected);}
});
test('无法可靠挖空的原句只留反馈，词干相同/所有格/缺目标均不作提示',()=>{
  for(const example of ['An pineapple is here.',"The apple's skin.",'A fruit is here.','An apple and pineapple.'])assert.equal(E.exampleHint({term:'apple',example}), '');
  assert.equal(E.exampleHint({term:'apple',example:''}),'');
});
test('新版备份完整往返与重复恢复：目标字段、设置、首次日期及中途显示状态',()=>{
  const f=fixture(2);f.store.setLimits(1,30);f.store.editWord(ws(f)[0].id,{targetMeaning:'明确目标',targetPos:'名词',example:'A termAA.'});f.store.seal(1);f.store.startToday();f.store.reveal();const before=f.store.exportBackup();
  f.store.importBackup(before,'restore');f.store.importBackup(before,'restore');const after=f.store.exportBackup();delete before.exportedAt;delete after.exportedAt;assert.deepEqual(after,before);f.reload();assert.equal(s(f).revealed,true);assert.equal(quota(f).used,1);
});
test('v3/v4兼容：合理默认，旧义项/例句/历史保留，旧已练词不算今天新词',()=>{
  const f=fixture();legacyDue(f,1,{example:'A termAA.'});assert.equal(p(f).dailyNewLimit,20);assert.equal(p(f).reviewBatchSize,20);assert.equal(quota(f).used,0);assert.equal(ws(f)[0].example,'A termAA.');
  const source=fixture(2);source.store.seal(1);source.store.startToday();answer(source);source.store.next();const v4=asV4(source.store.exportBackup());f.store.importBackup(v4,'restore');assert.equal(quota(f).used,2);assert.equal(s(f).phase,'ask');assert.equal(p(f).dailyNewLimit,20);f.reload();assert.equal(quota(f).used,2);
});
test('合并保留当前设置、队列、首次事件；来源目标义项与例句作为新词，重复不增加',()=>{
  const source=fixture(1);source.store.editWord(ws(source)[0].id,{term:'sourceword',targetMeaning:'来源目标',targetPos:'动词',example:'Sourceword works.'});source.store.setLimits(100,30);
  const f=fixture(1);f.store.setLimits(1,1);f.store.seal(1);f.store.startToday();const id=s(f).id,events=clone(f.store.value.introductions);assert.equal(f.store.importBackup(source.store.exportBackup(),'merge').added,1);assert.equal(f.store.importBackup(source.store.exportBackup(),'merge').added,0);
  assert.equal(s(f).id,id);assert.equal(p(f).dailyNewLimit,1);assert.equal(p(f).reviewBatchSize,1);assert.deepEqual(f.store.value.introductions,events);const word=ws(f).find(w=>w.term==='sourceword');assert.equal(word.targetMeaning,'来源目标');assert.equal(word.example,'Sourceword works.');assert.equal(word.seen,false);
});
test('坏新字段/设置/首次事件/暂存队列原子失败；保存失败包括显示新题及连续结算回滚',()=>{
  const f=fixture(2);f.store.seal(1);f.store.startToday();const base=f.store.exportBackup(),original=f.raw(),snapshot=clone(f.store.value);
  const mutators=[b=>b.words[0].targetMeaning={},b=>b.words[0].targetPos=1,b=>delete b.words[0].targetPos,b=>b.prefs.dailyNewLimit=-1,b=>b.prefs.dailyNewLimit='20',b=>b.prefs.reviewBatchSize=31,b=>b.prefs.reviewBatchSize=0,b=>b.introductions.push({...b.introductions[0]}),b=>b.introductions[0].date='2026-02-30',b=>b.introductions[0].date='',b=>b.introductions=[],b=>b.parkedStudy=clone(b.study)];
  for(const mutate of mutators){const b=clone(base);mutate(b);for(const mode of ['restore','merge']){assert.throws(()=>f.store.importBackup(b,mode));assert.equal(f.raw(),original);assert.deepEqual(f.store.value,snapshot);}}
  f.deny(true);for(const change of [()=>f.store.setLimits(0,1),()=>f.store.reveal(),()=>answer(f),()=>f.store.deleteWord(ws(f)[0].id)]){assert.throws(change,/保存失败/);assert.equal(f.raw(),original);assert.deepEqual(f.store.value,snapshot);}f.deny(false);answer(f);const saved=f.raw();f.deny(true);assert.throws(()=>f.store.next(),/保存失败/);assert.equal(f.raw(),saved);f.deny(false);f.store.next();drain(f);const summary=f.raw();f.deny(true);assert.throws(()=>f.store.continueToday(),/保存失败/);assert.equal(f.raw(),summary);
});
test('连续结算重复点击的旧会话标识不会跳过下一批复习',()=>{
  const f=fixture();legacyDue(f,3);f.store.setLimits(0,1);f.store.startToday();const id=s(f).id;drain(f);f.store.continueToday(id);const nextId=s(f).id;assert.notEqual(nextId,id);const original=f.raw();assert.throws(()=>f.store.continueToday(id),/已经结算/);assert.equal(s(f).id,nextId);assert.equal(f.raw(),original);
});
test('坏备份丢掉尚未答过的词会原子失败，而不是恢复成卡住的会话',()=>{
  const f=fixture(2);f.store.seal(1);f.store.startToday();const bad=f.store.exportBackup(),before=f.raw();bad.study.queue.pop();assert.throws(()=>f.store.importBackup(bad,'restore'),/缺少待答/);assert.equal(f.raw(),before);
});
test('真实v4本地数据库自动迁移同一key，保留反馈/剩余队列/旧词例句；迁移保存失败保留原件',()=>{
  const f=fixture(2);f.store.editWord(ws(f)[0].id,{example:'A termAA.'});f.store.seal(1);f.store.startToday();answer(f,false);
  const backup=asV4(f.store.exportBackup()),raw=clone(f.store.value);raw.v=4;raw.words=backup.words;raw.prefs[u]=backup.prefs;raw.studies[u]=backup.study;delete raw.introductions;delete raw.parkedStudies;
  f.storage.setItem(E.DB_KEY,JSON.stringify(raw));const original=f.raw();f.deny(true);assert.throws(()=>new E.Store(f.storage,()=>f.today()),/保存失败/);assert.equal(f.raw(),original);f.deny(false);f.reload();
  assert.equal(f.store.value.v,5);assert.equal(JSON.parse(f.raw()).v,5);assert.equal(s(f).phase,'feedback');assert.equal(s(f).first[0].ok,false);assert.equal(s(f).queue.length,2);assert.equal(ws(f)[0].example,'A termAA.');assert.equal(quota(f).used,1);assert.equal(p(f).dailyNewLimit,20);assert.equal(p(f).reviewBatchSize,20);
});
