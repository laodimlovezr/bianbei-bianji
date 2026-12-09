'use strict';
// Rebuild the bundled exam subsets from the pinned, unmodified ECDICT CSV.
// Usage: node scripts/build-wordbooks.cjs /path/to/ecdict.csv
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const root=path.resolve(__dirname,'..');
const commit='39cfb9672c0906b63569e0453c2e6abfb9ab182a';
const blob='0e527e22e0e0d22f012b0ed251a8dddd5891773b';
const POS={n:'名词',v:'动词',vt:'动词',vi:'动词',a:'形容词',adj:'形容词',ad:'副词',adv:'副词',prep:'介词',pron:'代词',conj:'连词',num:'数词',int:'感叹词',interj:'感叹词',art:'冠词',det:'限定词',aux:'助动词',modal:'情态动词'};
function* csv(text){
  let row=[],field='',quoted=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(c==='"'){if(quoted&&text[i+1]==='"'){field+='"';i++;}else quoted=!quoted;}
    else if(c===','&&!quoted){row.push(field);field='';}
    else if(c==='\n'&&!quoted){row.push(field.replace(/\r$/,''));yield row;row=[];field='';}
    else field+=c;
  }
  if(quoted)throw Error('CSV contains an unclosed quoted field');
  if(field||row.length){row.push(field.replace(/\r$/,''));yield row;}
}
const source=fs.readFileSync(process.argv[2]||'ecdict.csv');
if(createHash('sha1').update(Buffer.from('blob '+source.length+'\0')).update(source).digest('hex')!==blob)throw Error('ECDICT source differs from the pinned Git blob');
const books=[['cet4','大学英语四级参考词本'],['cet6','大学英语六级参考词本'],['ky','考研英语参考词本'],['gk','高考英语参考词本'],['ielts','雅思参考词本'],['toefl','托福参考词本']].map(([id,name])=>({id,name,entries:[]}));
const selected=new Map();let header,examRows=0,filtered=0;
for(const row of csv(source.toString('utf8'))){
  if(!header){header=row;continue;}
  const item=Object.fromEntries(header.map((name,index)=>[name,row[index]||'']));
  const tags=item.tag.split(/\s+/),matching=books.filter(book=>tags.includes(book.id));
  if(!matching.length)continue;examRows++;
  const term=item.word.trim().replace(/\s+/g,' '),meaning=item.translation.replace(/\\n/g,'\n').trim();
  const posCodes=[...meaning.matchAll(/(?:^|[\s;；])([a-z]+)\./gi)].map(match=>match[1].toLowerCase());
  const posCn=[...new Set([...posCodes,...item.pos.split('/').map(value=>value.split(':')[0])].map(code=>POS[code]).filter(Boolean))].join(' / ');
  if(!/^[A-Za-z][A-Za-z'. -]{0,39}$/.test(term)||!/[\u3400-\u9fff]/.test(meaning)||meaning.length>4000||!posCn){filtered++;continue;}
  const key=term.toLowerCase(),rank=Number(item.bnc)>0?Number(item.bnc):Number(item.frq)>0?Number(item.frq):100000000;
  if(!selected.has(key))selected.set(key,{term,meaning,posCn,phonetic:item.phonetic?'/'+item.phonetic.replace(/^\/+|\/+$/g,'')+'/':'',rank,tags:new Set()});
  const entry=selected.get(key);matching.forEach(book=>entry.tags.add(book.id));
}
const ordered=[...selected.values()].sort((a,b)=>a.rank-b.rank||a.term.localeCompare(b.term,'en'));
const entries=ordered.map(({rank,tags,...entry},index)=>{books.filter(book=>tags.has(book.id)).forEach(book=>book.entries.push(index));return entry;});
if(books.some(book=>book.entries.length<1000))throw Error('Unexpectedly small exam subset');
const sourceInfo={name:'ECDICT 英汉词典',url:'https://github.com/skywind3000/ECDICT',commit,blob,sha256:createHash('sha256').update(source).digest('hex'),license:'MIT',licenseText:fs.readFileSync(path.join(root,'assets/wordbooks/LICENSE-ECDICT.txt'),'utf8')};
const catalog={source:sourceInfo,books,entries};
const output='window.WordbookCatalog='+JSON.stringify(catalog)+';\n';
fs.writeFileSync(path.join(root,'assets/wordbooks/catalog.js'),output);
const report={source:sourceInfo.url,commit,sourceSha256:sourceInfo.sha256,sourceBytes:source.length,examRows,filtered,uniqueEntries:entries.length,missingPhonetic:entries.filter(entry=>!entry.phonetic).length,books:books.map(({id,name,entries})=>({id,name,count:entries.length})),catalogBytes:Buffer.byteLength(output),catalogSha256:createHash('sha256').update(output).digest('hex'),transform:'Filter exact exam tags; normalize/deduplicate word forms; require Chinese translation and recognizable POS; sort by positive BNC rank then FRQ fallback; retain phonetic if present. No audio or examples bundled.'};
fs.writeFileSync(path.join(root,'assets/wordbooks/provenance.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
