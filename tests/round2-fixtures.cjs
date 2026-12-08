'use strict';
const fs=require('node:fs');
const path=require('node:path');
const E=require('../engine.js');
const dir=path.join(__dirname,'../evidence-round2/fixtures');fs.mkdirSync(dir,{recursive:true});
const today=E.dateString();
function fixture(day) {
  const data=new Map();let date=day;
  const store=new E.Store({getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v)},()=>date);
  store.register({id:'roundtwo-browser-fixture',phone:'19900000001',salt:'fixture-only',hash:'plain:fixture',name:'隔离验收',created:day});
  store.addWords([{term:'apple',meaning:'苹果；苹果树',posCn:'名词',targetMeaning:'苹果（水果）',targetPos:'名词',example:'An APPLE and an apple are on the table.'},{term:'book',meaning:'书；预订',posCn:'名词 / 动词',targetMeaning:'书籍',targetPos:'名词',example:'This book is mine.'},{term:'U.S.',meaning:'美国',posCn:'名词',example:'The U.S. is large.'}]);
  store.seal(1);store.editWord(store.value.words[0].id,{key:true});
  function complete(stage) {
    store.startStage(1,stage);let guard=100;
    while(store.value.studies[store.user().id].phase!=='summary' && guard--){const s=store.value.studies[store.user().id];if(s.phase==='feedback'){store.next();continue;}const w=store.value.words.find(w=>w.id===s.queue[0]);store.answer(stage===1?{ok:true}:{answer:w.term,pos:E.learningFields(w).pos});}
    store.finishStudy();
  }
  return {store,date:d=>date=d,complete};
}
const d2=fixture(E.addDays(today,-1));d2.complete(1);d2.date(today);d2.store.setLimits(0,1);d2.store.addWords([{term:'future',meaning:'未来',posCn:'名词'}]);d2.store.seal(2);
fs.writeFileSync(path.join(dir,'day2-and-review-v5.json'),JSON.stringify(d2.store.exportBackup(),null,2));
const d3=fixture(E.addDays(today,-2));d3.complete(1);d3.date(E.addDays(today,-1));d3.complete(2);d3.date(today);d3.store.setLimits(0,1);
fs.writeFileSync(path.join(dir,'day3-v5.json'),JSON.stringify(d3.store.exportBackup(),null,2));
const broken=d2.store.exportBackup();broken.words[0].targetMeaning={bad:true};
fs.writeFileSync(path.join(dir,'invalid-target-v5.json'),JSON.stringify(broken,null,2));
console.log('Round 2 isolated fixtures: '+today);
