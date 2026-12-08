'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const E=require('../engine.js');
function memory(){const data=new Map();return {getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k),data};}
function register(store){store.register({id:'u-safety',phone:'13800138000',salt:'test',hash:'plain:test',name:'test',created:'2026-12-08'});}
test('corrupt local data is preserved and may be reset explicitly',()=>{
  const storage=memory();storage.setItem(E.DB_KEY,'{broken');
  const store=new E.Store(storage,()=> '2026-12-08');
  assert.equal(store.corruptRaw,'{broken');assert.equal(store.user(),null);
  assert.throws(()=>register(store),/损坏/);assert.equal(storage.getItem(E.DB_KEY),'{broken');
  assert.equal(store.resetCorrupt(),true);assert.equal(storage.getItem(E.DB_KEY),null);
  register(store);assert.equal(store.user().id,'u-safety');
});
test('stale tabs cannot overwrite newer records',()=>{
  const storage=memory(),first=new E.Store(storage,()=> '2026-12-08');register(first);
  const second=new E.Store(storage,()=> '2026-12-08');
  first.addWords([{term:'alpha',meaning:'第一'}]);const latest=storage.getItem(E.DB_KEY);
  assert.throws(()=>second.addWords([{term:'beta',meaning:'第二'}]),/其他标签页/);
  assert.equal(storage.getItem(E.DB_KEY),latest);
  const reloaded=new E.Store(storage,()=> '2026-12-08');reloaded.addWords([{term:'beta',meaning:'第二'}]);
  assert.equal(E.wordsOf(reloaded.value,'u-safety').length,2);
});
test('revision increases only for successful transactions',()=>{
  const storage=memory(),store=new E.Store(storage,()=> '2026-12-08');register(store);
  const revision=store.value.revision;assert.ok(revision>0);
  assert.throws(()=>store.setLimits(-1,20));assert.equal(store.value.revision,revision);
  store.addWords([{term:'alpha',meaning:'第一'}]);assert.equal(store.value.revision,revision+1);
});
