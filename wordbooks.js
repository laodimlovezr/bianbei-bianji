(function(root,factory){
  'use strict';
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.Wordbooks=api;
})(typeof globalThis==='object'?globalThis:this,function(){
  'use strict';
  const key=value=>String(value||'').trim().replace(/\s+/g,' ').toLowerCase();
  function plan(catalog,bookId,existing=[],limit=100){
    const book=catalog?.books?.find(item=>item.id===bookId);
    if(!book)throw Error('请选择可用的开源词本');
    if(![20,100,500].includes(Number(limit)))throw Error('每次请选择20、100或500词');
    const seen=new Set(existing.map(word=>key(word.term)));
    const candidates=[];let duplicates=0;
    for(const index of book.entries){
      const row=catalog.entries[index];
      if(!row||!row.term||!row.meaning||!row.posCn)throw Error('词本数据不完整，请更新客户端');
      if(seen.has(key(row.term))){duplicates++;continue;}
      seen.add(key(row.term));candidates.push(row);
    }
    return {book,total:book.entries.length,duplicates,remaining:candidates.length,rows:candidates.slice(0,Number(limit)).map(row=>({...row}))};
  }
  return {plan};
});
