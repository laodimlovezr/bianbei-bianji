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
    results.push('退出客户端后重新启动，账号与词条仍保留');
    if(!document.querySelector('[data-act="next"]'))click('today');await wait(()=>document.querySelector('[data-act="next"]'));
    data=await db();const study=data.studies[data.session];
    if(study.phase!=='feedback'||study.first[0].ok!==false||!data.words[0].unresolved)throw Error('退出重开后反馈或错词状态丢失');
    results.push('真实 WebView 页面在退出重开后恢复答错反馈、首轮结果和待重学状态');
    click('next');await wait(()=>document.querySelector('[data-act="reveal"]'));click('reveal');await wait(()=>document.querySelector('[data-act="self"][data-ok="1"]'));
    document.querySelector('[data-act="self"][data-ok="1"]').click();await wait(()=>document.querySelector('[data-act="next"]'));click('next');await wait(()=>document.querySelector('[data-act="finishContinue"]'));
    click('finishContinue');await wait(async()=>{const d=await db();return !d.studies[d.session]&&!!d.prefs[d.session].schedules[1].d1.doneOn;});
    results.push('错词重试、结算和自然日阶段保存通过');
    await invoke('finish_smoke',{result:{ok:true,results}});
  }catch(e){await invoke('finish_smoke',{result:{ok:false,error:String(e),results}});}
})();
