'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const E=require('../engine.js');
const u='u-p1';
function memoryStorage(){let raw=null;return{getItem:()=>raw,setItem:(key,value)=>{raw=value;},removeItem:()=>{raw=null;}};}
const rows=n=>Array.from({length:n},(_,i)=>({term:'term'+String.fromCharCode(97+Math.floor(i/26))+String.fromCharCode(97+i%26),meaning:'释义'+i,posCn:'名词'}));
function fixture(date='2026-12-30',count=0){
  let today=date;const storage=memoryStorage();
  let store=new E.Store(storage,()=>today);
  store.register({id:u,phone:'123456',salt:'test',hash:'plain:test',name:'P1',created:today});
  const f={storage,get store(){return store;},date:d=>{today=d;},today:()=>today,reload:()=>store=new E.Store(storage,()=>today)};
  if(count)store.addWords(rows(count));
  return f;
}
const ws=f=>E.wordsOf(f.store.value,u);
const s=f=>f.store.value.studies[u];
function answer(f,ok=true){const session=s(f),w=ws(f).find(w=>w.id===session.queue[0]);return f.store.answer(session.mode==='d1'?{ok}:{answer:ok?w.term:'wrong',pos:'名词'});}
function drain(f,ok=true){let limit=500;while(s(f)&&s(f).phase!=='summary'&&limit--){if(s(f).phase==='feedback')f.store.next();else answer(f,ok);}assert.ok(limit>0,'drain 未结束');}

test('错词判定：答错即入错词本；错词专项按错误次数优先，未到期也能专项练习且备份可校验',()=>{
  const f=fixture('2026-12-30',3);
  f.store.seal(1);f.store.startToday();
  const firstId=s(f).queue[0];
  answer(f,false);f.store.next();
  drain(f,true);f.store.finishStudy();
  assert.deepEqual(E.weakWords(f.store.value,u).map(w=>w.id),[firstId]);
  assert.equal(E.isWeak(ws(f).find(w=>w.id===firstId)),true);
  assert.equal(ws(f).filter(E.isWeak).length,1);

  f.date('2026-12-31');f.store.startWeakReview();assert.equal(s(f).mode,'review');assert.deepEqual(s(f).items,[firstId]);drain(f);f.store.finishStudy();
  f.date('2027-01-01');f.store.startWeakReview();assert.deepEqual(s(f).items,[firstId]);drain(f);f.store.finishStudy();
  const word=ws(f).find(w=>w.id===firstId);
  assert.equal(word.reps,2);assert.equal(word.interval,6);assert.equal(word.due,'2027-01-07');
  f.date('2027-01-02');
  assert.equal(E.dueWords(f.store.value,u,'2027-01-02').some(w=>w.id===firstId),false,'错词此时尚未到期');
  f.store.startWeakReview();
  assert.equal(s(f).mode,'review');assert.deepEqual(s(f).items,[firstId]);
  assert.doesNotThrow(()=>E.parseBackup(f.store.exportBackup(),'2027-01-02'));
  const result=f.store.answer({answer:word.term,pos:'名词'});assert.equal(result.ok,true);
  f.store.next();const settled=f.store.finishStudy();assert.equal(settled.mode,'review');

  const empty=fixture('2026-12-30',2);
  assert.throws(()=>empty.store.startWeakReview(),/没有错词/);
});

test('错词专项遵守每批上限与进行中练习保护',()=>{
  const f=fixture('2026-12-30',3);f.store.setLimits(20,1);f.store.seal(1);f.store.startToday();
  answer(f,false);f.store.next();drain(f,true);f.store.finishStudy();
  // 在 D2 再造一个不同词的错词
  f.date('2026-12-31');f.store.startStage(1,2);
  answer(f,true);f.store.next();
  f.store.answer({answer:'definitely-wrong',pos:'名词'});f.store.next();
  drain(f,true);f.store.finishStudy();
  const weak=E.weakWords(f.store.value,u);assert.equal(weak.length,2);
  f.store.startWeakReview();assert.equal(s(f).items.length,1,'每批复习词数限制为1');
  assert.throws(()=>f.store.startWeakReview(),/已保存的练习/);
});

test('撤销删除：数据未变化时完整恢复词条、日程与进行中队列；数据变化后拒绝',()=>{
  const f=fixture('2026-12-30',3);
  f.store.seal(1);f.store.startToday();answer(f,true);f.store.next();
  const target=ws(f).find(w=>w.stage===0);
  const before=JSON.parse(JSON.stringify(f.store.value));
  const snapshot=JSON.parse(JSON.stringify(f.store.value));
  f.store.deleteWord(target.id);
  const revAfterDelete=f.store.value.revision;
  assert.equal(ws(f).some(w=>w.id===target.id),false);
  assert.notEqual(revAfterDelete,before.revision);
  f.store.undoDelete(snapshot,revAfterDelete);
  const restored=JSON.parse(JSON.stringify(f.store.value));delete restored.revision;
  const expected=JSON.parse(JSON.stringify(before));delete expected.revision;
  assert.deepEqual(restored,expected);
  assert.equal(f.store.value.revision,revAfterDelete+1);
  f.reload();assert.equal(ws(f).some(w=>w.id===target.id),true,'撤销结果已持久化');

  const snap2=JSON.parse(JSON.stringify(f.store.value));
  f.store.deleteWord(target.id);
  const rev2=f.store.value.revision;
  f.store.editWord(ws(f)[0].id,{key:true});
  assert.throws(()=>f.store.undoDelete(snap2,rev2),/无法撤销/);
  assert.equal(ws(f).some(w=>w.id===target.id),false);
});

test('修改密码更新当前账号盐与摘要，不影响其他账号、词库和备份内容',()=>{
  const f=fixture('2026-12-30',2);
  f.store.register({id:'u-other',phone:'654321',salt:'s2',hash:'plain:h2',name:'O',created:'2026-12-30'});
  f.store.login(u);
  const backupBefore=f.store.exportBackup();
  f.store.changePassword('new-salt','pbkdf2:deadbeef');
  const me=f.store.value.users.find(x=>x.id===u),other=f.store.value.users.find(x=>x.id==='u-other');
  assert.equal(me.salt,'new-salt');assert.equal(me.hash,'pbkdf2:deadbeef');
  assert.equal(other.salt,'s2');assert.equal(other.hash,'plain:h2');
  const backupAfter=f.store.exportBackup();
  delete backupBefore.exportedAt;delete backupAfter.exportedAt;
  assert.deepEqual(backupAfter,backupBefore);
  assert.equal(JSON.stringify(backupAfter).includes('deadbeef'),false,'备份不包含密码摘要');
  assert.throws(()=>f.store.changePassword('salt','badhash'),/密码摘要/);
  assert.throws(()=>f.store.changePassword('','pbkdf2:x'),/密码盐/);
  f.reload();
  assert.equal(f.store.value.users.find(x=>x.id===u).hash,'pbkdf2:deadbeef');
  assert.equal(f.store.value.users.find(x=>x.id===u).salt,'new-salt');
});

test('统计：近 5 周热力按答题日聚合，未来 7 天到期预测按到期日分桶',()=>{
  const f=fixture('2026-12-15');
  const terms=['alpha','bravo','charlie','delta','echo','foxtrot','golf'];
  const dues=['2026-12-10','2026-12-15','2026-12-17','2026-12-21','2026-12-23','',''];
  const words=terms.map((term,i)=>{
    const base={id:'legacy'+i,userId:'legacy',level:1,term,meaning:'义'+i,posCn:'名词'};
    return dues[i]===''?{...base,stage:0,seen:false,reps:0,interval:0,due:'',last:'',lastQ:null}:{...base,stage:2,seen:true,reps:2,interval:6,due:dues[i],last:'2026-12-01',lastQ:5};
  });
  const backup={app:'wordisle',version:3,exportedAt:new Date().toISOString(),user:{phone:'123456',created:'2026-01-01'},words,logs:[{userId:'legacy',date:'2026-12-14',reviews:3},{userId:'legacy',date:'2026-12-15',reviews:2}],prefs:{levelSize:20,sealed:{1:true},startDate:'2026-01-01'}};
  f.store.importBackup(backup,'restore');
  const st=E.statsOf(f.store.value,u,'2026-12-15');
  assert.equal(st.activity.length,35);
  assert.deepEqual(st.activity.slice(-2),[{date:'2026-12-14',count:3},{date:'2026-12-15',count:2}]);
  assert.equal(st.activity[0].date,E.addDays('2026-12-15',-34));
  assert.equal(st.forecast.length,7);
  assert.equal(st.forecast[0].date,'2026-12-15');
  assert.equal(st.forecast[0].count,2,'已过期与今天到期计入今天');
  assert.equal(st.forecast[2].count,1);
  assert.equal(st.forecast[6].count,1);
  assert.equal(st.forecast.reduce((n,d)=>n+d.count,0),4,'超过 7 天与未开始的词不计入预测');
  assert.equal(st.days[6].count,2);
  assert.equal(st.todayAnswers,2);
});
