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
