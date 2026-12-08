'use strict';
// 本机 /api/lookup：固定上游、字段聚合、校验、超时与缓存。上游用注入的 fetch 夹具，不访问外网。
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createAppServer,lookupWord,normalizeQuery}=require('../server.cjs');

const fixtures={
  youdao:{ec:{word:[{ukphone:'ˈtest',usphone:'ˈtest-us',ukspeech:'test&type=1',trs:[
    {tr:[{l:{i:['n. 名词释义']}}]},{tr:[{l:{i:['v. 动词释义']}}]}]}]}},
  baidu:{data:[{k:'apple',v:'n. 百度释义'},{k:'Ice cream',v:'n. 冰淇淋'}]},
  mymemory:{responseData:{translatedText:'机器翻译'}},
  dictionary:[{phonetic:'/d/',phonetics:[{text:'/d/',audio:'https://audio.test/d.mp3'}],meanings:[{partOfSpeech:'noun'},{partOfSpeech:'verb'}]}]
};
function fakeFetch({fail={}}={}){
  const calls=[];
  const impl=async(url,options={})=>{
    let key='';
    try{
      const parsed=new URL(String(url));
      key=parsed.searchParams.get('q')||parsed.searchParams.get('kw')||decodeURIComponent((parsed.pathname.match(/\/entries\/en\/([^/]+)/)||[])[1]||'');
    }catch(_){}
    calls.push({url,key});
    const name=url.includes('youdao')?'youdao':url.includes('baidu')?'baidu':url.includes('mymemory')?'mymemory':'dictionary';
    if(fail[name])throw Object.assign(new Error('boom'),{name:fail[name]});
    const body=fixtures[name];
    return {ok:true,status:200,text:async()=>JSON.stringify(body)};
  };
  impl.calls=calls;
  return impl;
}
const listen=server=>new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve(server.address().port)));

test('查词输入：只接受英文词/短语，最多40字符',()=>{
  for(const ok of ['apple','Apple','ice cream',"rock'n'roll",'well-known','a.b'])assert.equal(normalizeQuery(' '+ok+' '),ok.replace(/\s+/g,' '),ok);
  for(const bad of ['','   ','苹果','apple1','a'.repeat(41),'apple;rm','http://x','a/b'])assert.equal(normalizeQuery(bad),'',JSON.stringify(bad));
});

test('聚合：优先有道中文义/词性/音标，缺失字段由其他固定源补齐',async()=>{
  const fetchImpl=fakeFetch();
  const data=await lookupWord('apple',{fetchImpl,timeout:500});
  assert.equal(data.meaning,'n. 名词释义；v. 动词释义');
  assert.equal(data.posCn,'名词 / 动词');
  assert.equal(data.phonetic,'/ˈtest/');
  assert.equal(data.audio,'https://dict.youdao.com/dictvoice?audio=apple&type=2');
  assert.deepEqual(data.sources,{youdao:'ok',baidu:'ok',mymemory:'ok',dictionary:'ok'});
  assert.equal(data.usable,true);
  assert.deepEqual(fetchImpl.calls.map(c=>c.key),['apple','apple','apple','apple']);
});

test('聚合：有道失败时用百度/机器翻译，音标音频回退 Free Dictionary',async()=>{
  const fetchImpl=fakeFetch({fail:{youdao:'AbortError'}});
  const data=await lookupWord('apple',{fetchImpl,timeout:500});
  assert.equal(data.sources.youdao,'timeout');
  assert.equal(data.meaning,'n. 百度释义');
  assert.equal(data.posCn,'名词');
  assert.equal(data.phonetic,'/d/');
  assert.equal(data.audio,'https://audio.test/d.mp3');
});

test('HTTP：校验状态、缓存命中不重复打上游、超时返回502',async()=>{
  const fetchImpl=fakeFetch();
  const server=createAppServer({fetchImpl,timeout:500});
  const port=await listen(server);
  try{
    const url='http://127.0.0.1:'+port+'/api/lookup';
    assert.equal((await fetch(url+'?term=apple1')).status,400);
    assert.equal((await fetch(url+'?term='+encodeURIComponent('苹果'))).status,400);
    assert.equal((await fetch(url,{method:'POST'})).status,405);
    assert.equal((await fetch('http://127.0.0.1:'+port+'/nope')).status,404);

    const first=await fetch(url+'?term=apple');assert.equal(first.status,200);
    const one=await first.json();
    assert.equal(one.meaning,'n. 名词释义；v. 动词释义');
    assert.equal(one.posCn,'名词 / 动词');
    assert.equal(fetchImpl.calls.length,4);
    const second=await fetch(url+'?term=Apple');assert.equal(second.status,200);
    assert.equal((await second.json()).meaning,'n. 名词释义；v. 动词释义');
    assert.equal(fetchImpl.calls.length,4,'同一词条应命中缓存');

    const hang=async(url,options={})=>new Promise((resolve,reject)=>{
      options.signal?.addEventListener('abort',()=>reject(Object.assign(new Error('aborted'),{name:'AbortError'})),{once:true});
    });
    const failing=createAppServer({fetchImpl:hang,timeout:30});
    const failPort=await listen(failing);
    try{
      const response=await fetch('http://127.0.0.1:'+failPort+'/api/lookup?term=zzzznotaword');
      assert.equal(response.status,502);
      assert.match((await response.json()).error,/不可用|失败/);
    }finally{failing.close();}
  }finally{server.close();}
});
