'use strict';
// Isolated fixtures for manual browser acceptance; uses the same Store as the app.
const fs=require('node:fs');
const path=require('node:path');
const E=require('../engine.js');
const dir=path.join(__dirname,'fixtures');fs.mkdirSync(dir,{recursive:true});
function prepare(day) {
  const memory=new Map();let today=day;
  const store=new E.Store({getItem:k=>memory.get(k)||null,setItem:(k,v)=>memory.set(k,v)},()=>today);
  store.register({id:'fixture-user',phone:'19900000001',salt:'fixture-salt',hash:'plain:fixture-hash',name:'测试',created:day});
  store.addWords([{term:'apple',meaning:'苹果',posCn:'名词',phonetic:'/ˈæpəl/'},{term:'book',meaning:'书',posCn:'名词'}]);
  store.editWord(E.wordsOf(store.value,'fixture-user')[0].id,{key:true});store.seal(1);
  function complete(stage) {
    store.startStage(1,stage);
    while(store.value.studies['fixture-user'].phase!=='summary'){
      const s=store.value.studies['fixture-user'];
      if(s.phase==='feedback'){store.next();continue;}
      const w=E.wordsOf(store.value,'fixture-user').find(w=>w.id===s.queue[0]);store.answer(stage===1?{ok:true}:{answer:w.term,pos:'名词'});
    }
    store.finishStudy();
  }
  return {store,date:d=>today=d,complete};
}
const today=E.dateString();
const d2=prepare(E.addDays(today,-1));d2.complete(1);d2.date(today);
fs.writeFileSync(path.join(dir,'day2-ready.json'),JSON.stringify(d2.store.exportBackup(),null,2));
const d3=prepare(E.addDays(today,-2));d3.complete(1);d3.date(E.addDays(today,-1));d3.complete(2);d3.date(today);
fs.writeFileSync(path.join(dir,'day3-ready.json'),JSON.stringify(d3.store.exportBackup(),null,2));
const legacy={app:'wordisle',version:3,exportedAt:new Date().toISOString(),user:{phone:'19900000001',created:E.addDays(today,-20)},words:[{id:'legacy-orbit',userId:'fixture-legacy',level:1,term:'orbit',meaning:'轨道',posCn:'名词',phonetic:'',example:'',audio:'',en:'',created:new Date().toISOString(),stage:2,key:false,errS1:true,errS2:false,errAt:E.addDays(today,-15),ef:2.3,reps:0,interval:0,due:E.addDays(today,-15),lapses:1,seen:true,lastQ:1,last:E.addDays(today,-15),pending:false}],logs:[{userId:'fixture-legacy',date:E.addDays(today,-15),reviews:9}],prefs:{levelSize:9,sealed:{1:true},startDate:E.addDays(today,-20)}};
fs.writeFileSync(path.join(dir,'legacy-v3.json'),JSON.stringify(legacy,null,2));
fs.writeFileSync(path.join(dir,'invalid.json'),JSON.stringify({...legacy,version:999},null,2));
console.log('Browser fixtures written for '+today+' to '+dir);
