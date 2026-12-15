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
    remind:(title,body)=>invoke('show_reminder',{title,body}),
    exportFile:(name,body)=>invoke('export_file',{name,body}),
    lookup:term=>invoke('lookup_word',{term}),
    checkUpdate:()=>invoke('check_update'),
    downloadUpdate:()=>invoke('download_update'),
    autoBackupStatus:account=>invoke('auto_backup_status',{account}),
    chooseBackupDirectory:account=>invoke('choose_backup_directory',{account}),
    runAutoBackup:(body,today,account)=>invoke('run_auto_backup',{body,today,account}),
    disableAutoBackup:()=>invoke('disable_auto_backup')
  };
})(window);
