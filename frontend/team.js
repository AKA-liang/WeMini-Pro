(() => {
  'use strict';
  const html = v=>String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const button=(action,label,id='',style='')=>`<button type="button" data-action="${action}" data-id="${html(id)}" class="${style}">${html(label)}</button>`;
  const box=(key,id,label,checked=false)=>`<label><input type="checkbox" name="${key}" value="${html(id)}" ${checked?'checked':''}> ${html(label)}</label>`;
  const date=t=>t?new Date(t).toLocaleString('zh-CN',{hour12:false}):'尚未恢复';
  const each=(items,fn,empty='暂无记录')=>items.map(fn).join('')||`<p>${empty}</p>`;
  const selected=name=>[...panel.querySelectorAll('input[name='+name+']:checked')].map(n=>n.value);
  const field=id=>panel.querySelector('#wt-'+id);
  const text=id=>field(id).value.trim();
  const title=(label,id,value='',hint='')=>`<label>${label}<input id="wt-${id}" value="${html(value)}" placeholder="${html(hint)}"></label>`;
  const panel=document.createElement('dialog');
  panel.id='wm-team';
  const nav={devices:'设备',library:'软件库',tasks:'任务记录',reviews:'验收',events:'异常历史',limits:'阈值',blocked:'黑名单'};
  const unit={cpu:'CPU 使用率 %',memory:'内存使用率 %',diskGB:'剩余空间 GB',drops:'10 分钟内掉线次数',minutes:'高占用持续分钟',latency:'状态响应毫秒'};
  const chosen=new Set();
  let data, page='devices', plan, notice='', busy=false;
  async function request(action,params={},file) {
    const response=await fetch(file?'/wemini/upload?'+new URLSearchParams(params):'/wemini/team',{
      method:'POST',credentials:'same-origin',headers:{'X-WeMini':'1','Content-Type':file?'application/octet-stream':'application/json'},
      body:file||JSON.stringify({action,...params})
    });
    if (response.status===403) throw Error('请使用公司内网的管理员账号重新登录。');
    const value=await response.json();
    if (!value.ok) throw Error(value.error);
    return value.data;
  }
  function status(d) {
    const m=d.metrics;
    const alerts=Object.keys(d.alerts);
    return `<span class="wt-state ${d.online?'up':''}">${d.online?'在线':'离线'}</span>
      <span>${!d.online?'未连接':d.fault?'状态未知':m.latency>=data.limits.latency?'网络不稳定':'网络正常'}</span>
      <span>${m?'运行 '+Math.floor(m.uptime/3600)+' 小时 '+Math.floor(m.uptime%3600/60)+' 分':'运行时间未知'}</span>
      <span class="${alerts.length?'warn':''}">${html(alerts.join('、')||'—')}</span>`;
  }
  function devices() {
    const groups=[...new Set(data.devices.flatMap(d=>d.groups))];
    return `<div class="wt-bar">${button('all','全选')}${button('clear','清空')}${groups.map(g=>button('group','＋ '+g,g)).join('')}
      <b id="wt-count">已选 ${chosen.size} 台</b></div>
      <div class="wt-list">${each([...data.devices].sort((a,b)=>Object.keys(b.alerts).length-Object.keys(a.alerts).length || a.name.localeCompare(b.name)),d=>`<div class="wt-device">${box('device',d.id,d.name,chosen.has(d.id))}${status(d)}${button('details','详情',d.id)}</div>`,'暂无已验证的团队设备，请在公司内网安装 WeMini。')}</div>
      <footer>${button('install','分发软件','','primary')}${button('command','执行命令')}${button('restart','重启设备')}</footer>`;
  }
  function details(id) {
    const d=data.devices.find(x=>x.id===id), m=d.metrics;
    if (!d) throw Error('设备已移除，请刷新。');
    return `<h2>${html(d.name)}</h2><div class="wt-bar">${status(d)}</div>
      <div class="wt-grid">${title('平台名称','name',d.name)}${title('分组，用逗号分隔','groups',d.groups.join('，'))}</div>
      ${button('save','保存',id,'primary')} ${button('block','移除并加入黑名单',id,'warn')}
      <h3>最近一次采集</h3><p>${m?`CPU ${html(m.cpu)}%　内存 ${html(m.memory)}%　磁盘可用 ${html(m.diskGB)} GB　权限${m.permissions==null?'待核实':m.permissions?'已确认':'缺失'}`:'未收到数据'}</p>
      <h3>远程控制权限</h3>
      <p>请核对屏幕录制和辅助功能。此处仅记录实测结果，无法更改系统授权。</p>
      ${d.permission?'<p>上次人工核对 · '+date(d.permission.time)+'</p>':''}
      ${d.online && m ? button('missing','标记权限缺失',d.id)+ ' ' + button('granted','已核实两项权限',d.id):''}
      <details><summary>已安装应用</summary><p>${html(m?.apps.join('、')||'暂无清单')}</p></details>
      <h3>环境备份</h3>${each(d.backups,b=>`<p>${date(b.time)} ${button('restore','恢复此版本',b.id)}</p>`)}`;
  }
  const apps=()=>each(data.apps,a=>box('app',a.id,a.name+' · '+a.version),'请先在软件库上传安装包。');
  function library() {
    return `<h2>上传 Mac 安装包</h2><p>仅支持系统允许安装的 PKG。同一标识的新包会替换旧包，设备不会自动升级。</p>
      <div class="wt-grid">${title('软件名称','name')}${title('应用标识','bundle','','例如 com.example.Editor')}${title('版本','version','','例如 1.2.0')}</div>
      <div class="wt-bar"><input type="file" id="wt-file" accept=".pkg">${button('upload','上传','','primary')}</div>
      <h2>软件组合</h2><div class="wt-grid">${apps()}</div>
      ${title('组合名称','combo')}<label>新终端的环境变量，每行一个，不填写密码或密钥<textarea id="wt-env" placeholder="APP_MODE=development"></textarea></label>
      ${button('saveCombo','保存组合')}<h3>已保存</h3>${each(data.combos,c=>`<p>${html(c.id)} · ${c.apps.length} 个软件 · ${Object.keys(c.env).length} 项环境变量 ${button('loadCombo','编辑',c.id)}</p>`)}`;
  }
  function install() {
    return `<h2>向 ${chosen.size} 台设备分发软件</h2><div class="wt-bar">${button('selectApps','全选软件')}${data.combos.map(c=>button('loadCombo',c.id,c.id)).join('')}</div>
      <div class="wt-grid">${apps()}</div><input type="hidden" id="wt-combo"><pre id="wt-vars"></pre><footer>${button('planInstall','检查安装状态','','primary')}</footer>`;
  }
  function preview() {
    const count=new Set(plan.rows.map(r=>r.device)).size;
    const command=plan.rows[0]?.command;
    return `<h2>确认操作范围 · ${count} 台</h2>${command?'<pre>'+html(command)+'</pre>':''}
      ${each(plan.rows,r=>`<section><strong>${html(r.name)}　${html(r.label)}</strong>
        <p>${html(r.status)}　${html(r.reason)}</p>
        ${r.env?'<pre>'+html(Object.entries(r.env).map(([k,v])=>k+'='+v).join('\n'))+'</pre>':''}
        ${r.approval?box('approve',r.id,'确认'+r.approval+'，未勾选将跳过'):''}
        ${r.backupFailed?box('approve','without-backup:'+r.id,'若备份仍失败，仍然覆盖'):''}</section>`)}
      <footer>${button('devices','取消')}${button('confirm','确认执行','','primary')}</footer>`;
  }
  function tasks() {
    return each(data.tasks,t=>`<section><h3>${date(t.time)}</h3>
      ${t.rows.map(r=>`<div class="wt-bar">${['失败','未执行','已跳过'].includes(r.status)?box('retry',r.id,r.name):html(r.name)}
        ${html(r.label)} <b class="${r.status==='成功'?'up':'warn'}">${html(r.status)}</b> ${html(r.reason)}</div>`).join('')}
      ${button('retry','重试选中项',t.id)} ${button('review','一键验收',t.id)}</section>`);
  }
  function reviews() {
    return each(data.reviews,v=>`<section><h3>${date(v.time)} · 任务 ${html(v.task.slice(0,8))}</h3>
      ${v.rows.map(r=>`<p>${html(r.name)} · ${html(r.label)} · ${html(r.result)} ${r.permissions?'权限'+html(r.permissions):''} ${html(r.reason)}
        ${[r.result,r.permissions].includes('待人工确认')?button('pass','通过',v.id+'/'+r.id)+button('fail','未通过',v.id+'/'+r.id):''}</p>`).join('')}</section>`);
  }
  function render(view,id='') {
    page=view;
    const views={devices,details,library,tasks,reviews,preview,install,
      command:()=>'<label>在所选设备上执行的命令<textarea id="wt-command"></textarea></label>'+button('planCommand','预览执行范围'),
      events:()=>each(data.events,e=>`<section><b>${html(e.name)} · ${html(e.reason)}</b><p>${date(e.start)} 至 ${date(e.end)}</p></section>`),
      blocked:()=>each(data.blocked,b=>`<p>${html(b.name)}　${date(b.time)}　${button('unblock','解除黑名单',b.id)}</p>`),
      limits:()=>'<div class="wt-grid">'+Object.keys(unit).map(k=>title(unit[k],k,data.limits[k])).join('')+'</div>'+button('saveLimits','保存阈值','','primary')
    };
    panel.dataset.viewId=id;
    panel.innerHTML=`<header><strong>团队管理</strong>${button('close','关闭')}</header>
      <nav>${Object.entries(nav).map(([k,v])=>button(k,v,'',k===page?'active':'')).join('')}</nav>
      <div role="status">${html(notice)}</div><main>${views[view](id)}</main>`;
    notice='';
    if (!panel.open) panel.showModal();
  }
  function sync() {
    for (const b of document.querySelectorAll('#xdevices .DeviceCheckbox')) {
      const d=data.devices.find(x=>x.id===b.value || x.id===b.value.slice(6));
      const card=b.closest('table');
      if (!card) continue;
      const row=card.querySelector('.e2t');
      if (!row) continue;
      let badge=row.querySelector('.wt-summary');
      if (!badge) { badge=document.createElement('span');badge.className='wt-summary';row.append(badge); }
      const info=d ? html(d.name)+' · '+status(d) : '未核实新版身份 · 已保留记录，不参与团队批量任务';
      if (badge.dataset.render!==info) { badge.dataset.render=info; badge.innerHTML=info; }
    }
  }
  async function refresh() {
    data=await request('list');
    for (const id of chosen) if (!data.devices.some(d=>d.id===id)) chosen.delete(id);
    sync();
  }
  async function act(action,id) {
    if (action==='close') return panel.close();
    if (Object.hasOwn(nav,action)) { await refresh();return render(action); }
    const ids=[...chosen];
    const previewPlan=async args=>{plan=await request('plan',{ids,...args});render('preview');};
    const done=async (view,message)=>{await refresh();notice=message;render(view);};
    switch(action) {
      case 'details': return render('details',id);
      case 'group': case 'all': case 'clear':
        if (action==='clear') chosen.clear();
        else data.devices.filter(d=>action==='all'||d.groups.includes(id)).forEach(d=>chosen.add(d.id));
        return render('devices');
      case 'save':
        await request('edit',{id,name:text('name'),groups:text('groups').split(/[,，]/).map(s=>s.trim()).filter(Boolean)});
        return done('devices','已保存平台名称和分组。');
      case 'missing': case 'granted':
        await request('permission',{id,granted:action==='granted'});
        await refresh();return render('details',id);
      case 'block':
        if (!confirm('移除 '+data.devices.find(d=>d.id===id).name+' 并禁止重新登记？')) return;
        await request('block',{id});return done('devices','已移除。可在黑名单中解除限制。');
      case 'unblock': await request(action,{id});return done('blocked','已恢复登记资格。');
      case 'saveLimits':
        await request('limits',{values:Object.fromEntries(Object.keys(unit).map(k=>[k,Number(text(k))]))});
        return done('limits','已保存。下次采集时使用新阈值。');
      case 'upload': {
        const file=field('file').files[0], key=text('bundle');
        if (!file || !file.name.toLowerCase().endsWith('.pkg')) throw Error('请选择 PKG 安装包。');
        if (data.apps.some(a=>a.id===key) && !confirm('替换软件库中的现有安装包？')) return;
        await request('',{id:key,name:text('name'),version:text('version')},file);
        return done('library','上传完成。');
      }
      case 'saveCombo': {
        const env=Object.fromEntries(text('env').split('\n').filter(Boolean).map(line=>{
          const i=line.indexOf('=');
          if(i<1) throw Error('请按 名称=值 填写环境变量。');
          return [line.slice(0,i),line.slice(i+1)];
        }));
        if(data.combos.some(c=>c.id===text('combo')) && !confirm('更新这个组合？')) return;
        await request('combo',{name:text('combo'),apps:selected('app'),env});
        return done('library','已保存组合。');
      }
      case 'loadCombo': case 'selectApps': {
        const combo=data.combos.find(c=>c.id===id);
        field('combo').value=id;
        for (const item of panel.querySelectorAll('[name=app]')) item.checked=!combo || combo.apps.includes(item.value);
        const env=Object.entries(combo?.env||{}).map(([k,v])=>k+'='+v).join('\n');
        if (page==='library') field('env').value=env;
        else field('vars').textContent=env?'同时配置以下环境变量\n'+env:'';
        return;
      }
      case 'install': case 'command': case 'restart':
        if (!ids.length) throw Error('请先勾选设备。');
        return action==='restart'?previewPlan({kind:'restart'}):render(action);
      case 'planInstall':return previewPlan({kind:'install',apps:selected('app'),combo:text('combo')});
      case 'planCommand':return previewPlan({kind:'command',command:text('command')});
      case 'restore':return previewPlan({kind:'restore',ids:[panel.dataset.viewId],backup:id});
      case 'confirm':
        await request('confirm',{token:plan.token,approved:selected('approve')});
        return done('tasks','已记录任务。失败或离线不会自动重试。');
      case 'retry': {
        const rowIds=data.tasks.find(t=>t.id===id).rows.map(r=>r.id);
        plan=await request('retry',{task:id,selected:selected('retry').filter(r=>rowIds.includes(r))});
        return render('preview');
      }
      case 'review':await request('review',{id});return done('reviews','验收仅检查本次任务。');
      case 'pass': case 'fail': {
        const [report,row]=id.split('/');
        await request('manual',{id:report,row,passed:action==='pass'});return done('reviews','已记录人工确认。');
      }
    }
  }
  panel.addEventListener('change',e=>{
    if (e.target.name==='device') {
      if(e.target.checked) chosen.add(e.target.value); else chosen.delete(e.target.value);
      field('count').textContent='已选 '+chosen.size+' 台';
    }
  });
  panel.addEventListener('click',async e=>{
    const b=e.target.closest('button');
    if (!b || busy) return;
    busy=true; b.disabled=true;
    const message=panel.querySelector('[role=status]');
    message.textContent='处理中…';
    try { await act(b.dataset.action,b.dataset.id);message.textContent=''; }
    catch(error) {message.textContent=error.message; }
    finally { b.disabled=false;busy=false; }
  });
  document.addEventListener('DOMContentLoaded',()=>{
    const host=document.querySelector('#p1title');
    if (!host) return;
    document.body.append(panel);
    const open=document.createElement('button');
    open.id='wt-open'; open.textContent='团队管理';
    host.append(open);
    const show=async()=>{
      try {
        await refresh();
        chosen.clear();
        for(const b of document.querySelectorAll('#xdevices .DeviceCheckbox:checked')){
          const d=data.devices.find(x=>x.id===b.value || x.id===b.value.slice(6));
          if(d) chosen.add(d.id);
        }
        render('devices');
      } catch(error) {alert('无法打开团队管理。'+error.message);}
    };
    open.onclick=show;
    document.getElementById('GroupActionButton')?.addEventListener('click',e=>{
      e.preventDefault();e.stopImmediatePropagation();show();
    },true);
    const poll=async()=>{
      if (!document.hidden && panel.open && page==='tasks' && !busy && !selected('retry').length &&
          data.tasks.some(t=>t.rows.some(r=>['待执行','执行中'].includes(r.status)))) {
        try {
          await refresh();
          if (page==='tasks' && panel.open && !busy && !selected('retry').length) render('tasks');
        } catch {panel.querySelector('[role=status]').textContent='结果尚未更新，请重新打开任务记录。';}
      }
      if (!document.hidden && !panel.open && document.body.classList.contains('wm-home')) {
        try {await refresh();} catch {open.title='团队状态未更新，请检查服务器连接。';}
      }
    };
    poll();setInterval(poll,15000);
  });
})();
