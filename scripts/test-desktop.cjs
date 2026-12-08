'use strict';
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const exe=path.join(root,'src-tauri','target','release','bianbei-bianji.exe');
if(!fs.existsSync(exe))throw Error('请先运行 npm run desktop:build');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'bianbei-desktop-smoke-'));
const resultFile=path.join(directory,'result.json');
let results=[];
for(let pass=0;pass<2;pass++){
  fs.rmSync(resultFile,{force:true});
  const child=spawnSync(exe,['--smoke-test',directory],{timeout:25000,encoding:'utf8',windowsHide:true});
  if(child.error||!fs.existsSync(resultFile))throw Error('桌面验证失败：'+(child.error?.message||child.stderr||'没有测试回执')+'；隔离目录 '+directory);
  const result=JSON.parse(fs.readFileSync(resultFile,'utf8'));
  results.push(...result.results||[]);
  if(!result.ok||child.status!==0){console.error(JSON.stringify(result,null,2));process.exitCode=1;break;}
  if(!result.restart){console.log(JSON.stringify({ok:true,results},null,2));fs.rmSync(directory,{recursive:true,force:true,maxRetries:4,retryDelay:200});break;}
  if(pass===1)throw Error('客户端重复请求重启，验证未完成');
}
