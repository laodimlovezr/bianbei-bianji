/* Rust desktop bridge. Browser mode continues to use its existing storage. */
(function(root){
  'use strict';
  const invoke=root.__TAURI__?.core?.invoke;
  if(!invoke)return;
  root.BianbeiDesktop={
    invoke,
    async storage(){
      let raw=await invoke('load_database');
      return {
        getItem(){return raw;},
        async commit(body,expectedRevision){
          await invoke('save_database',{body,expectedRevision});
          raw=body;
        },
        async removeItem(){await invoke('reset_database',{expectedRaw:raw});raw=null;}
      };
    },
    confirm:message=>invoke('confirm_action',{message}),
    exportFile:(name,body)=>invoke('export_file',{name,body}),
    lookup:term=>invoke('lookup_word',{term}),
    checkUpdate:()=>invoke('check_update'),
    downloadUpdate:()=>invoke('download_update')
  };
})(window);
