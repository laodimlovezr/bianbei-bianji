'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {plan}=require('../wordbooks.js');
const E=require('../engine.js');
const source=fs.readFileSync(path.join(__dirname,'../assets/wordbooks/catalog.js'),'utf8');
const context={window:{}};vm.runInNewContext(source,context);
const catalog=JSON.parse(JSON.stringify(context.window.WordbookCatalog));
test('两账号可各自导入全部词本，单账号越限时原库不变',()=>{
  let raw=null;
  const storage={getItem:()=>raw,setItem:(key,body)=>{raw=body;}};
  const open=()=>new E.Store(storage,()=> '2026-12-15');
  const store=open();
  for(const phone of ['101010','202020']){
    store.register({id:'student'+phone,phone,salt:'test',hash:'plain:test',created:store.today()});
    store.addWords(catalog.entries);
  }
  const reloaded=open();assert.equal(reloaded.corruptError,'');
  for(const account of reloaded.value.users)assert.equal(E.wordsOf(reloaded.value,account.id).length,catalog.entries.length);
  const before=raw;
  assert.throws(()=>reloaded.addWords(catalog.entries.map(word=>({term:'new '+word.term}))),/20000/);
  assert.equal(raw,before);assert.equal(reloaded.value.words.length,catalog.entries.length*2);
});
test('六套词本来源、大小与可学习字段完整，打包资源校验一致',()=>{
  const provenance=require('../assets/wordbooks/provenance.json');
  assert.equal(createHash('sha256').update(source).digest('hex'),provenance.catalogSha256);
  assert.equal(catalog.source.license,'MIT');assert.match(catalog.source.licenseText,/Permission is hereby granted/);
  assert.deepEqual(catalog.books.map(book=>book.id),['cet4','cet6','ky','gk','ielts','toefl']);
  for(const book of catalog.books){
    assert.ok(book.entries.length>1000);const seen=new Set();
    for(const index of book.entries){
      const row=catalog.entries[index];assert.ok(row);assert.match(row.term,/^[A-Za-z][A-Za-z'. -]{0,39}$/);
      assert.match(row.meaning,/[\u3400-\u9fff]/);assert.ok(row.posCn);assert.ok(row.meaning.length<=4000);
      assert.ok(!seen.has(E.termKey(row.term)));seen.add(E.termKey(row.term));
    }
  }
});
test('批次跳过已有词与交叉词本重叠，不覆盖手写字段、重点、进度和其他账号',()=>{
  let raw=null;const storage={getItem:()=>raw,setItem:(key,value)=>{raw=value;}},store=new E.Store(storage,()=> '2026-12-09');
  store.register({id:'books-test',phone:'123456',salt:'test',hash:'plain:test',name:'test',created:'2026-12-09'});
  const first=plan(catalog,'cet4',[],20);store.addWords(first.rows);
  const edited=store.value.words[0];store.editWord(edited.id,{meaning:'手动选择的目标释义',key:true});
  store.startToday();store.reveal();store.answer({ok:false});
  const beforeWord=JSON.stringify(store.value.words[0]),beforeStudy=JSON.stringify(store.value.studies),beforeEvents=JSON.stringify(store.value.events);
  const next=plan(catalog,'cet4',store.value.words,20);assert.equal(next.duplicates,20);assert.equal(next.rows.length,20);
  store.addWords(next.rows);assert.equal(store.value.words.length,40);
  assert.equal(JSON.stringify(store.value.words[0]),beforeWord);assert.equal(JSON.stringify(store.value.studies),beforeStudy);assert.equal(JSON.stringify(store.value.events),beforeEvents);
  const overlap=plan(catalog,'ky',store.value.words,20);assert.ok(overlap.duplicates>0);
  const prior=new Set(store.value.words.map(word=>E.termKey(word.term)));
  assert.ok(overlap.rows.every(row=>!prior.has(E.termKey(row.term))));
  const all=catalog.books[0].entries.map(index=>catalog.entries[index]);assert.equal(plan(catalog,'cet4',all,20).rows.length,0);
  assert.throws(()=>plan(catalog,'../unknown',[],20));assert.throws(()=>plan(catalog,'cet4',[],10000));
  store.register({id:'books-other',phone:'654321',salt:'test',hash:'plain:test',name:'test',created:'2026-12-09'});
  assert.equal(plan(catalog,'cet4',E.wordsOf(store.value,store.user().id),20).duplicates,0);
  const reopened=new E.Store({getItem:()=>JSON.stringify(store.value),setItem:()=>{}},()=> '2026-12-09');
  assert.equal(reopened.value.words.length,40);assert.deepEqual(reopened.value.studies,JSON.parse(beforeStudy));
});
test('批量导入与逐词导入分关一致，已封关或已开始的关卡不接收新词',()=>{
  const mk=()=>{let raw=null;const storage={getItem:()=>raw,setItem:(key,value)=>{raw=value;}};const store=new E.Store(storage,()=> '2026-12-09');store.register({id:'level-test',phone:'123456',salt:'test',hash:'plain:test',name:'test',created:'2026-12-09'});return store;};
  const enc=n=>{let s='';do{s=String.fromCharCode(97+n%26)+s;n=Math.floor(n/26);}while(n);return 'word'+s;};
  const rows=Array.from({length:47},(_,i)=>({term:enc(i),meaning:'释义'+i,posCn:'名词'}));
  const single=mk(),batch=mk();for(const row of rows)single.addWords([row]);batch.addWords(rows);
  const levelsOf=store=>Object.fromEntries(E.wordsOf(store.value,'level-test').map(word=>[word.term,word.level]));
  assert.deepEqual(levelsOf(batch),levelsOf(single));
  assert.deepEqual([...new Set(Object.values(levelsOf(batch)))].sort((a,b)=>a-b),[1,2,3]);
  batch.seal(3);batch.addWords([{term:'zebra',meaning:'斑马',posCn:'名词'}]);
  assert.equal(levelsOf(batch).zebra,4);
  const started=mk();started.addWords(rows.slice(0,10));started.seal(1);started.startToday();
  started.addWords([{term:'yak',meaning:'牦牛',posCn:'名词'}]);
  assert.equal(levelsOf(started).yak,2);
  const duplicate=mk();duplicate.addWords([{term:'apple',meaning:'苹果',posCn:'名词'},{term:'apple',meaning:'苹果',posCn:'名词'},{term:'banana',meaning:'香蕉',posCn:'名词'}]);
  assert.equal(E.wordsOf(duplicate.value,'level-test').length,2);
});
test('全部开源词本一次导入在合理时间内完成并正确分关',()=>{
  let raw=null;const storage={getItem:()=>raw,setItem:(key,value)=>{raw=value;}};const store=new E.Store(storage,()=> '2026-12-09');
  store.register({id:'scale-test',phone:'123456',salt:'test',hash:'plain:test',name:'test',created:'2026-12-09'});
  const seen=new Set(),all=[];
  for(const book of catalog.books)for(const index of book.entries){const row=catalog.entries[index];if(seen.has(E.termKey(row.term)))continue;seen.add(E.termKey(row.term));all.push(row);}
  const started=Date.now();
  for(let i=0;i<all.length;i+=500)store.addWords(all.slice(i,i+500));
  const elapsed=Date.now()-started;
  assert.equal(E.wordsOf(store.value,'scale-test').length,all.length);
  assert.equal(E.levelsOf(store.value,'scale-test','2026-12-09').length,Math.ceil(all.length/20));
  assert.ok(elapsed<8000,'全部词本导入耗时过长：'+elapsed+'ms');
  assert.equal(E.todayPlan(store.value,'scale-test','2026-12-09').tasks[0].status,'ready');
});
