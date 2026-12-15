'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const E=require('../engine.js');
function bridge(){let body=null,deny=false;const calls=[];const window={__TAURI__:{core:{invoke:async(command,args)=>{calls.push({command,args});if(command==='load_database')return body;if(command==='save_database'){if(deny)throw Error('磁盘写入失败');const old=body?JSON.parse(body).revision:0;if(old!==args.expectedRevision)throw Error('冲突');body=args.body;}if(command==='reset_database'){if(deny)throw Error('磁盘写入失败');assert.equal(body,args.expectedRaw);body=null;}}}}};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../desktop.js'),'utf8'),{window});return {api:window.BianbeiDesktop,calls,deny:v=>deny=v,raw:()=>body};}
const user={id:'desktop-test',phone:'19900000001',salt:'test',hash:'plain:test',name:'test',created:'2026-12-08'};
test('本地账号支持6到20位数字，不要求短信手机号',async()=>{
  const f=bridge(),store=new E.Store(await f.api.storage(),()=>user.created);
  await store.register({id:'short-account',phone:'123456',salt:'test',hash:'plain:test',name:'test',created:user.created});
  assert.equal(store.user().phone,'123456');
});
test('桌面保存成功后才提交状态，重开从Rust接口加载而非浏览器',async()=>{
  const f=bridge(),storage=await f.api.storage(),store=new E.Store(storage,()=>user.created);
  const saved=store.register(user);assert.equal(store.user(),null);await saved;assert.equal(store.user().id,user.id);
  await store.addWords([{term:'apple',meaning:'苹果',posCn:'名词'}]);await store.seal(1);await store.startToday();await store.reveal();await store.answer({ok:false});
  const reopened=new E.Store(await f.api.storage(),()=>user.created);assert.equal(reopened.value.studies[user.id].phase,'feedback');assert.equal(reopened.value.studies[user.id].first[0].ok,false);assert.equal(reopened.value.words.length,1);
});
test('桌面写入失败回滚内存与磁盘，可重试且并发写入按序处理',async()=>{
  const f=bridge(),store=new E.Store(await f.api.storage(),()=>user.created);await store.register(user);const original=f.raw(),snapshot=JSON.stringify(store.value);
  f.deny(true);await assert.rejects(store.addWords([{term:'apple'}]),/磁盘写入失败/);assert.equal(JSON.stringify(store.value),snapshot);assert.equal(f.raw(),original);
  f.deny(false);await Promise.all([store.addWords([{term:'alpha'}]),store.addWords([{term:'beta'}])]);assert.equal(store.value.words.length,2);assert.equal(JSON.parse(f.raw()).words.length,2);
});
test('桌面备份导入等待持久化，保留旧版词库迁移',async()=>{
  const f=bridge(),store=new E.Store(await f.api.storage(),()=>user.created);await store.register(user);
  const backup=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/legacy-v3.json'),'utf8'));await store.importBackup(backup,'restore');
  const reopened=new E.Store(await f.api.storage(),()=>user.created);assert.equal(reopened.value.words.length,backup.words.length);assert.equal(reopened.corruptRaw,'');
});
test('桌面桥接暴露检查更新与下载更新命令，更新配置字段与 Rust 读取一致',async()=>{
  const f=bridge();
  assert.equal(typeof f.api.checkUpdate,'function');assert.equal(typeof f.api.downloadUpdate,'function');
  await f.api.checkUpdate();await f.api.downloadUpdate();
  assert.deepEqual(f.calls.map(call=>call.command),['check_update','download_update']);
  const config=JSON.parse(fs.readFileSync(path.join(__dirname,'../update-config.json'),'utf8'));
  assert.ok(Array.isArray(config.endpoints));assert.equal(typeof config.public_key,'string');
  assert.equal('publicKey' in config,false);
});
test('package、Cargo、Tauri、前端与 lock 文件版本号一致',()=>{
  const version=require('../scripts/check-version.cjs');
  assert.equal(version,require('../package.json').version);
  assert.match(version,/^\d+\.\d+\.\d+$/);
});
test('桌面桥接暴露自动备份状态、目录选择、执行与关闭命令',async()=>{
  const f=bridge();
  for(const name of ['autoBackupStatus','chooseBackupDirectory','runAutoBackup','disableAutoBackup'])assert.equal(typeof f.api[name],'function',name);
  await f.api.autoBackupStatus(user.id);await f.api.chooseBackupDirectory(user.id);await f.api.runAutoBackup('{}','2026-12-09',user.id);await f.api.disableAutoBackup();
  for(const call of f.calls.slice(0,3))assert.equal(call.args.account,user.id);
  assert.deepEqual(f.calls.map(call=>call.command),['auto_backup_status','choose_backup_directory','run_auto_backup','disable_auto_backup']);
  assert.equal(f.calls[2].args.body,'{}');assert.equal(f.calls[2].args.today,'2026-12-09');
});
test('JSON 按 UTF-8 字节统一限制，超过旧限制的备份可以还原',()=>{
  const limit=64*1024*1024;
  E.checkBackupSize(limit);assert.throws(()=>E.checkBackupSize(limit+1),/64 MiB/);
  const storage=new Map();
  const store=new E.Store({getItem:key=>storage.get(key),setItem:(key,body)=>storage.set(key,body)},()=>user.created);
  store.register(user);store.addWords([{term:'pear',meaning:'梨'}]);
  const backup=E.serializeBackup(store.exportBackup());
  const large=' '.repeat(25000001)+backup;
  store.clear();store.importBackup(large,'restore');assert.equal(store.value.words[0].term,'pear');
  const oversized='梨'.repeat(Math.ceil(limit/3));
  assert.throws(()=>E.serializeBackup({value:oversized}),/64 MiB/);
  assert.throws(()=>E.parseBackup(oversized,user.created),/64 MiB/);
});
