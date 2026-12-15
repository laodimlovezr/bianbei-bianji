(async()=>{
  const invoke=window.__TAURI__.core.invoke;
  const wait=async fn=>{for(let n=0;n<300;n++){if(await fn())return;await new Promise(r=>setTimeout(r,100));}throw Error('桌面冒烟测试等待超时：'+fn.toString()+'；页面 '+document.body.innerText.slice(0,600));};
  const db=async()=>JSON.parse(await invoke('load_database')||'null');
  const click=action=>{const el=document.querySelector('[data-act="'+action+'"]');if(!el)throw Error('缺少控件 '+action);el.click();};
  const results=[];
  try{
    await wait(()=>document.querySelector('form')||document.querySelector('[data-act="today"]')||document.querySelector('[data-act="next"]'));
    let data=await db();
    if(!data?.users?.length){
      const authForm=()=>document.querySelector('form.auth-form');
      const submitAuth=()=>{const button=authForm()?.querySelector('button[type="submit"]');if(!button||button.disabled)throw Error('登录或注册按钮仍被禁用');button.click();};
      const fillAuth=(confirmation='desktop-smoke-only')=>{const f=authForm();f.elements.phone.value='13800138000';f.elements.pw.value='desktop-smoke-only';if(f.elements.pw2)f.elements.pw2.value=confirmation;};
      for(const mode of ['reg','login','reg']){
        click('authMode');await wait(()=>document.querySelector('form[data-form="'+mode+'"]')&&!authForm().querySelector('button[type="submit"]').disabled);
      }
      results.push('登录与注册来回切换后，提交按钮可以点击');
      fillAuth('different-password');submitAuth();
      await wait(()=>document.querySelector('[role="alert"]')?.textContent.includes('两次密码不一致')&&!authForm().querySelector('button[type="submit"]').disabled);
      results.push('密码确认错误后显示提示，注册按钮恢复可点击');
      fillAuth();submitAuth();
      await wait(async()=>!!(await db())?.users?.length);await wait(()=>document.querySelector('form[data-form="add"]'));
      location.hash='#/me';await wait(()=>document.querySelector('[data-act="logout"]'));
      click('logout');await wait(()=>document.querySelector('form[data-form="login"]')&&!authForm().querySelector('button[type="submit"]').disabled);
      fillAuth();authForm().elements.pw.value='wrong-password';submitAuth();
      await wait(()=>document.querySelector('[role="alert"]')?.textContent.includes('密码不正确')&&!authForm().querySelector('button[type="submit"]').disabled);
      results.push('密码错误后登录按钮恢复可点击，可再次登录');
      fillAuth();submitAuth();await wait(()=>document.querySelector('form[data-form="add"]'));
      const add=document.querySelector('form[data-form="add"]');add.elements.term.value='apple | 苹果 | /ˈæpəl/ | | 名词';add.requestSubmit();
      await wait(async()=>!!(await db())?.words?.length);await wait(()=>document.querySelector('[data-act="seal"]'));
      click('seal');await wait(async()=>!!(await db())?.prefs?.[(await db()).session]?.sealed?.[1]);
      click('today');await wait(()=>document.querySelector('[data-act="reveal"]'));click('reveal');await wait(()=>document.querySelector('[data-act="self"]'));
      document.querySelector('[data-act="self"][data-ok="0"]').click();
      await wait(async()=>{const d=await db();return d.studies[d.session]?.phase==='feedback';});
      await invoke('finish_smoke',{result:{ok:true,restart:true,results:[...results,'实际客户端点击注册、录词、答错并保存到 SQLite']}});return;
    }
      const appVersion=String(window.__APP_VERSION||'').split('.').map(Number);
      const expectedVersion=(appVersion[0]||0)*10000+(appVersion[1]||0)*100+(appVersion[2]||0);
      if(data.words.length===41&&!data.studies[data.session]&&appVersion[1]===4&&appVersion[2]===2){
        if(!data.prefs[data.session].schedules[1].d1.doneOn||data.words.some(word=>!word.meaning||!word.posCn))throw Error('词本或原学习进度未正确恢复');
        click('wordbooks');await wait(()=>document.querySelector('form[data-form="wordbook"]'));
        if(!document.querySelector('#wordbookPreview').textContent.includes('已收录 40 词'))throw Error('重新启动后词本去重预览错误');
        results.push('再次退出重开，40个词本单词、原词条及原学习进度均保留，词本去重预览正确');
        await invoke('finish_smoke',{result:{ok:true,results}});return;
      }
      if(data.words.length===41&&!data.studies[data.session]&&expectedVersion>=403&&expectedVersion<=599){
        location.hash='#/me';await wait(()=>document.querySelector('[data-act="checkUpdate"]'));
        click('checkUpdate');
        const resultText=()=>document.querySelector('.sheet')?.textContent||'';
        await wait(()=>{const text=resultText();return text.includes('发现新版')||text.includes('已经是最新版')||text.includes('暂时无法检查更新');});
        const text=resultText();
        if(text.includes('is not a function'))throw Error('更新桥接未生效：'+text.slice(0,160));
        results.push('设置页显示手动检查更新入口，点击后经桌面桥接返回结果；未配置更新源或网络异常时不影响离线使用');
        document.querySelector('.sheet [data-act="close"]')?.click();
        await wait(()=>document.querySelector('[data-act="autoBackup"]'));
        click('autoBackup');
        await wait(()=>{const t=document.querySelector('.sheet')?.textContent||'';return t.includes('自动备份')&&t.includes('备份文件夹');});
        const backupText=document.querySelector('.sheet').textContent;
        if(!backupText.includes('选择备份文件夹')||!backupText.includes('尚未开启'))throw Error('自动备份弹层异常：'+backupText.slice(0,160));
        results.push('自动备份入口打开正常，未开启时显示选择文件夹说明');
        document.querySelector('.sheet [data-act="close"]')?.click();
        await wait(()=>document.querySelector('[data-act="exportWords"]'));
        click('exportWords');
        await wait(()=>document.querySelector('[data-act="exportCsv"]')&&document.querySelector('[data-act="exportAnki"]'));
        results.push('设置页提供词表导出入口（CSV / Anki TSV）');
        document.querySelector('.sheet [data-act="close"]')?.click();
        await wait(()=>document.querySelector('[data-act="reminder"]'));
        click('reminder');
        await wait(()=>document.querySelector('form[data-form="reminder"]'));
        const reminderForm=document.querySelector('form[data-form="reminder"]');
        reminderForm.elements.namedItem('enabled').checked=true;reminderForm.elements.namedItem('time').value='21:30';reminderForm.requestSubmit();
        await wait(()=>document.querySelector('[data-act="reminder"]')?.textContent.includes('每天 21:30'));
        results.push('学习提醒可开启并保存时间');
        click('reminder');
        await wait(()=>document.querySelector('form[data-form="reminder"]'));
        const reminderOff=document.querySelector('form[data-form="reminder"]');
        reminderOff.elements.namedItem('enabled').checked=false;reminderOff.requestSubmit();
        await wait(()=>document.querySelector('[data-act="reminder"]')?.textContent.includes('未开启'));
        click('theme');
        await wait(()=>document.documentElement.dataset.theme==='dark');
        click('theme');
        await wait(()=>document.documentElement.dataset.theme==='light');
        results.push('深色模式可切换深/浅并立即生效');
        location.hash='#/all';await wait(()=>document.querySelector('[data-act="quiz"]'));
        click('quiz');
        await wait(()=>document.querySelector('form[data-form="quizStart"]'));
        document.querySelector('form[data-form="quizStart"] .btn.primary').click();
        await wait(()=>location.hash==='#/quiz'&&document.querySelector('.progress-note')?.textContent.includes('自由自测'));
        results.push('单词页可开始自由自测，进入不计入统计的答题界面');
        await invoke('finish_smoke',{result:{ok:true,results}});return;
      }
    results.push('退出客户端后重新启动，账号与词条仍保留');
    if(!document.querySelector('[data-act="next"]'))click('today');await wait(()=>document.querySelector('[data-act="next"]'));
    data=await db();const study=data.studies[data.session];
    if(study.phase!=='feedback'||study.first[0].ok!==false||!data.words[0].unresolved)throw Error('退出重开后反馈或错词状态丢失');
    results.push('真实 WebView 页面在退出重开后恢复答错反馈、首轮结果和待重学状态');
    click('next');await wait(()=>document.querySelector('[data-act="reveal"]'));click('reveal');await wait(()=>document.querySelector('[data-act="self"][data-ok="1"]'));
    document.querySelector('[data-act="self"][data-ok="1"]').click();await wait(()=>document.querySelector('[data-act="next"]'));click('next');await wait(()=>document.querySelector('[data-act="finishContinue"]'));
    click('finishContinue');await wait(async()=>{const d=await db();return !d.studies[d.session]&&!!d.prefs[d.session].schedules[1].d1.doneOn;});
    results.push('错词重试、结算和自然日阶段保存通过');
    const before=await db(),original=JSON.stringify(before.words[0]),doneOn=before.prefs[before.session].schedules[1].d1.doneOn;
    for(const expected of [21,41]){
      click('wordbooks');await wait(()=>document.querySelector('form[data-form="wordbook"]'));
      const form=document.querySelector('form[data-form="wordbook"]');
      if(form.elements.book.options.length!==7)throw Error('高频核心词与六套词本未完整载入');
      if(form.elements.book.options[0].value!=='core'||!form.elements.book.options[0].textContent.includes('高频核心词'))throw Error('默认词本应为高频核心词');
      form.elements.limit.value='20';form.elements.limit.dispatchEvent(new Event('change',{bubbles:true}));
      if(!document.querySelector('#wordbookPreview').textContent.includes('本次添加 20 词'))throw Error('词本预览未随数量更新');
      form.querySelector('button[type="submit"]').click();
      await wait(async()=>{const value=await db();return value.words.length===expected&&!document.querySelector('form[data-form="wordbook"]');});
    }
    const after=await db();
    if(JSON.stringify(after.words[0])!==original||after.prefs[after.session].schedules[1].d1.doneOn!==doneOn)throw Error('词本导入覆盖了原词或进度');
    if(new Set(after.words.map(word=>word.term.toLowerCase())).size!==41)throw Error('重复导入产生重复词条');
    results.push('高频核心词与六套词本离线加载、20词预览、再次导入跳过重复词，原词条与阶段进度保持');
    await invoke('finish_smoke',{result:{ok:true,restart:true,results}});
  }catch(e){await invoke('finish_smoke',{result:{ok:false,error:String(e),results}});}
})();
