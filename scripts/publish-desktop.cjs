'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const root=path.resolve(__dirname,'..');
const {version}=require('../package.json');
const config=JSON.parse(fs.readFileSync(path.join(root,'src-tauri','tauri.conf.json'),'utf8'));
if(config.version!==version)throw Error('桌面配置与 package.json 版本不一致');
const release=path.join(root,'release');
const setup='边贝边记_'+version+'_x64-setup.exe';
const files=[
  {source:path.join(root,'src-tauri','target','release','bianbei-bianji.exe'),name:'边贝边记.exe'},
  {source:path.join(root,'src-tauri','target','release','bundle','nsis',setup),name:setup}
];
const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
// Inspect both inputs before replacing any published file.
const inputs=files.map(file=>({...file,bytes:fs.statSync(file.source).size,sha256:hash(file.source)}));
fs.mkdirSync(release,{recursive:true});
// Remove the old completion marker so an interrupted copy cannot look successful.
for(const name of ['checksums.json','交付信息.txt'])fs.rmSync(path.join(release,name),{force:true});
const artifacts=[];
for(const file of inputs){
  const target=path.join(release,file.name);
  fs.copyFileSync(file.source,target);
  const stat=fs.statSync(target);
  if(stat.size!==file.bytes||hash(target)!==file.sha256)throw Error('发布文件校验失败：'+target);
  artifacts.push({name:file.name,bytes:stat.size,sha256:file.sha256,modifiedAt:stat.mtime.toISOString()});
}
const manifest={version,publishedAt:new Date().toISOString(),files:artifacts};
fs.writeFileSync(path.join(release,'checksums.json'),JSON.stringify(manifest,null,2)+'\n');
fs.writeFileSync(path.join(release,'交付信息.txt'),'边贝边记 '+version+'\n生成时间：'+new Date().toLocaleString('zh-CN',{hour12:false})+'\n\n请先关闭旧客户端，再打开本目录的 边贝边记.exe。\n使用安装版快捷方式的用户，请运行 '+setup+' 更新。\n登录页面应显示“桌面版 '+version+'”。\n原账号和学习数据库继续使用，无需重新注册或删除数据。\n\n'+artifacts.map(file=>file.name+'\n大小：'+file.bytes+' 字节\nSHA-256：'+file.sha256).join('\n\n')+'\n');
console.log(JSON.stringify(manifest,null,2));
