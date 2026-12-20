/* WeMini | MeshCentral 1.3.2 desktop console. Keep native actions and permission checks. */
(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const icons = {
    Devices: 'M3 4h18v12H3zM8 20h8m-4-4v4',
    Account: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21a8 7 0 0 1 16 0',
    Events: 'M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5m4-1v5l4 2',
    Files: 'M2 6a2 2 0 0 1 2-2h6l2 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2zM2 10h20',
    Users: 'M13 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 20a7 6 0 0 1 14 0M17 5a4 4 0 0 1 0 7m1 3a6 6 0 0 1 4 5',
    Server: 'M3 4h18v6H3zM3 14h18v6H3zM7 7h1m-1 10h1',
    Download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
    Document: 'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6m-6 4h6',
    Login: 'M13 4h7v16h-7M3 12h12m-5-5 5 5-5 5',
    Logout: 'M11 4H4v16h7m-2-8h12m-5-5 5 5-5 5',
    Terminal: 'M4 6l6 6-6 6m9 0h7',
    Full: 'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5',
    Restore: 'M4 9h5V4m6 0v5h5M4 15h5v5m6 0v-5h5',
    Fit: 'M2 5h20v14H2zM6 9h4v4m8 2h-4v-4',
    Left: 'M3 5v6h6M3 11a9 9 0 1 1 2 7',
    Right: 'M21 5v6h-6m6 0a9 9 0 1 0-2 7',
    Graph: 'M3 3v17h18M6 14l5-6 4 4 6-7',
    Lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
    Unlock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0M12 14v3',
    Record: 'M3 6h12v12H3zM15 10l6-3v10l-6-3z',
    ClipboardIn: 'M7 5H4v16h16V5h-3M8 3h8v4H8zM12 10v7m-3-3 3 3 3-3',
    ClipboardOut: 'M7 5H4v16h16V5h-3M8 3h8v4H8zM12 17v-7m-3 3 3-3 3 3',
    Picture: 'M3 4h18v16H3zM3 17l5-6 4 4 3-3 6 6M15 8h1',
    Chat: 'M4 4h16v13H9l-5 4zM8 9h8m-8 4h5',
    Bell: 'M4 17h16l-2-4v-3a6 6 0 0 0-12 0v3zM10 20h4',
    Web: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M3 12h18M12 3q-8 9 0 18 8-9 0-18',
    Share: 'M10 5H4v15h15v-6M10 14 20 4m-7 0h7v7',
    Camera: 'M3 7h5l2-3h4l2 3h5v13H3zM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0'
  };
  const icon = name => '<svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' + icons[name] + '"/></svg>';
  function symbol(element, name) {
    if (!element || element.childElementCount) return;
    element.classList.add('wm-symbol');
    element.insertAdjacentHTML('afterbegin', icon(name));
  }

  // MeshCentral regenerates these panels after every inventory response and search.
  function onRender(id, format) {
    const root = byId(id);
    if (!root) return;
    new MutationObserver(() => format(root)).observe(root,{childList:true});
    format(root);
  }

  function setupInventory() {
    const search = byId('p18SearchInput');
    const store = byId('p18ShowStore');
    // 1.3.2 clears the inventory on a same-device status update, leaving rows
    // visible but nothing for its filter. Retain only the displayed response.
    let inventory, owner;
    onRender('p18deviceName', () => {
      const node = window.currentNode;
      if (!node) return;
      store.parentElement.hidden = window.isMacNode(node);
      if (node._id !== owner) {
        inventory = null;
        owner = node._id;
        store.checked = false;
        search.value = '';
      } else if (inventory && !window.installedAppsLoading && !window.installedAppsData.desktop.length) {
        window.installedAppsData = inventory;
        window.showStoreApps = store.checked;
      }
    });
    search.placeholder = '搜索软件名称或发布者';
    search.setAttribute('aria-label', search.placeholder);
    // Listen to edits (including pasted text) rather than navigation keys.
    search.onkeyup = null;
    function filter() {
      if (!inventory || window.installedAppsLoading || owner !== window.currentNode?._id) return;
      window.displayInstalledApps();
      byId('p18info').scrollTop = 0;
    }
    search.addEventListener('input', filter);
    search.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.isComposing || window.xxdialogMode) return;
      search.value = '';
      filter();
    });
    onRender('p18html', root => {
      inventory = root.querySelector('table') ? window.installedAppsData : null;
      if (!inventory) return;
      for (const head of root.querySelectorAll('h4 > span:first-child')) {
        head.replaceChildren();
        symbol(head,'Devices');
      }
      for (const table of root.querySelectorAll('table')) {
        const columns = table.tHead?.rows[0].cells;
        if (!table.querySelector('tbody :is(input,button,a)')) {
          const empty = table.querySelector('td[colspan]');
          if (empty && columns) empty.colSpan = columns.length - 1;
        }
        if (columns?.length !== 6) continue;
        columns[3].title = '由设备上报，可能与实际安装日期不同';
        for (const {cells} of table.tBodies[0].rows) {
          if (cells.length !== 6) continue;
          const raw = cells[2].textContent.trim();
          const clean = raw === 'HUMAN_READABLE_COPYRIGHT' ? '未提供' :
            raw.replace(/\\[rn]|\s+/g,' ').replace(/^(?:copyright\s*)?(?:©|\(c\))\s*\d{4}(?:\s*[-–—]\s*\d{4})?\s*/i,'')
              .replace(/\s*all rights reserved\.?$/i,'').trim();
          if (clean && raw !== clean) {
            cells[2].title = raw;
            cells[2].textContent = clean;
          }
          if (cells[4].textContent === 'system') cells[4].textContent = '系统';
        }
      }
    });
    onRender('p18Status', root => {
      if (root.textContent.endsWith('Installed Store Apps is only supported on Windows devices') && window.currentNode && window.isMacNode(window.currentNode)) {
        root.textContent = store.checked && !store.parentElement.hidden
          ? 'macOS 仅支持普通软件清单，请取消勾选「显示商店应用」后刷新。'
          : 'macOS 仅支持普通软件清单，请点击「刷新」。';
        return;
      }
      const text = root.firstChild;
      if (text?.nodeType === Node.TEXT_NODE) text.data = text.data.replace(/^桌面[:：]/,'桌面应用 ').replace(/商店[:：]/,'商店应用 ');
    });
  }

  function setupDeviceInfo() {
    const labels = new Map(Object.entries({
      'Last Boot Up Time':'上次启动时间','Node ID':'设备标识','Mesh代理':'客户端',
      '首次代理连接':'首次连接','上次代理连接':'最近连接','上次代理地址':'最近连接地址',
      '最后详细信息更新':'信息更新时间','MAC层':'MAC 地址','IPv4层':'IPv4','IPv6层':'IPv6',
      '组':'设备组','活跃用户':'当前用户'
    }));
    function label(cell) {
      const text = cell.textContent.replace(/\s+/g,' ').trim();
      if (labels.has(text) && !cell.querySelector('a,input,button')) cell.textContent = labels.get(text);
      if (text === 'Node ID') cell.nextElementSibling?.classList.add('wm-device-id');
    }
    onRender('p10html', root => {
      root.querySelectorAll('.style7').forEach(label);
      for (const item of root.querySelectorAll('.style9 i')) {
        if (item.textContent.trim() === '没有' && !item.childElementCount) item.textContent = '未设置';
      }
    });
    onRender('p10html3', root => {
      const link = root.querySelector('[onclick^="p10showNodeNetInfoDialog"]');
      if (link) link.textContent = '网络接口';
    });
    onRender('p10html4', root => {
      const empty = root.querySelector('td i:only-child');
      if (empty?.textContent.trim() === '没有拥有特殊设备权限的用户') empty.textContent = '暂无单独授权的用户';
    });
    onRender('p17info2', root => {
      root.querySelectorAll('.DevSt b,td:first-child:not(:only-child):not(:has(table,img))').forEach(label);
      for (const image of root.querySelectorAll(':scope > table > tbody > tr > td:first-child img')) {
        const name = image.getAttribute('src').split('/').pop();
        const kind = {'software64.png':'Devices','meshagent64.png':'Server','networking64.png':'Web'}[name] || 'Document';
        const section = image.closest('table');
        section.querySelector('.DevSt')?.insertAdjacentHTML('afterbegin',icon(kind));
        if (kind === 'Web') section.classList.add('wm-network');
      }
    });
    const input = byId('p15consoleText');
    input.placeholder = '输入控制台指令，按 Enter 发送';
    input.setAttribute('aria-label','控制台指令');
  }

  // A connected relay can still be waiting for the first image. No pixel access.
  function desktopProgress() {
    const note = document.createElement('div');
    note.className = 'wm-frame-wait';
    note.setAttribute('role','status');
    byId('deskarea3x').append(note);
    let engine, timer;
    function done() {
      clearTimeout(timer);
      note.textContent = '';
      if (engine?.onPreDrawImage === done) engine.onPreDrawImage = null;
    }
    return state => {
      const connection = window.desktop;
      const active = state > 0 && connection?.contype === 1 ? connection.m : null;
      if (engine === active) return;
      done();
      engine = active;
      if (!engine || engine.onPreDrawImage != null) return;
      engine.onPreDrawImage = done;
      note.textContent = '正在等待远程画面…';
      timer = setTimeout(() => {
        note.textContent = '尚未收到画面。请检查网络，以及 Mac 的屏幕录制权限和显示状态。';
      }, 8000);
    };
  }

  function setupDevicePages() {
    if (!byId('deskarea0') || !byId('termTable') || !byId('p13toolbar')) return;
    for (const [id, text] of Object.entries({
      MainDev:'概览', MainDevDesktop:'远程桌面', MainDevFiles:'设备文件', MainDevInfo:'设备信息',
      MainDevEvents:'活动记录', MainDevApps:'软件清单', td7meshkvm:'远程桌面'
    })) {
      const item = byId(id);
      if (item && !item.childElementCount) item.textContent = text;
    }
    for (const [id, label] of Object.entries({
      disconnectbutton1:'断开连接',disconnectbutton2:'断开连接',p13Disconnect:'断开连接',
      deskActionsSettings:'桌面设置', deskActionsBtn:'电源操作', termActionsBtn:'电源操作',
      filesActionsBtn:'电源操作', DeskType:'输入文本', DeskWD:'发送', p13FolderUp:'上一级',
      p13ZipButton:'压缩', p13UnzipButton:'解压', p13FindButton:'查找', p13GoToFolderButton:'前往目录'
    })) {
      if (byId(id)) byId(id).value = label;
    }
    for (const [id, label] of Object.entries({
      p16filterevents:'活动类型',p16limitdropdown:'显示条数',p15outputselect:'控制台类型',
      deskkeys:'桌面快捷键', specialkeylist:'终端快捷键', p13sortdropdown:'文件排序',
      p13sizedropdown:'文件大小格式', d7bitmapquality:'图像质量', d7bitmapscaling:'缩放比例',
      d7framelimiter:'帧率', d7encoding:'编码'
    })) byId(id)?.setAttribute('aria-label',label);

    // Retain each native handler, including Shift + full screen and the current rotation direction.
    function tool(selector, glyph, label) {
      const button = document.querySelector(selector);
      if (!button) return;
      button.classList.add('wm-icon-tool');
      button.title = label;
      button.setAttribute('aria-label',label);
      button.setAttribute('role','button');
      button.tabIndex = 0;
      button.insertAdjacentHTML('beforeend',icon(glyph));
      button.addEventListener('keydown', event => {
        if (!['Enter',' '].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) button.click();
      });
    }
    tool('#devListToolbarViewIcons3 [onclick^="refreshDetails"]','Right','刷新设备信息');
    tool('#devListToolbarViewIcons3 [onclick^="deskToggleCpuGraph"]','Graph','显示或收起 CPU 和内存用量');
    tool('#deskarea1 [onclick^="drotate(-1"]','Left','向左旋转');
    tool('#deskarea1 [onclick^="drotate(1"]','Right','向右旋转');
    tool('#deskarea1 [onclick^="toggleAspectRatio"]','Fit','切换画面缩放方式');
    for (const id of ['p11title','p12title']) {
      tool('#' + id + ' .viewSelector','Full','全屏显示，按住 Shift 同时进入浏览器全屏');
    }
    for (const selector of ['#idx_deskFullBtn2','#idx_termFullBtn2']) {
      tool(selector,'Restore','退出全屏');
    }
    for (const [id, glyph] of Object.entries({
      Run:'Terminal', Chat:'Chat', Notify:'Bell', OpenWeb:'Web', GuestShare:'Share',
      SaveImage:'Camera', Refresh:'Right', Lock:'Lock', Record:'Record', Background:'Picture',
      ClipboardIn:'ClipboardIn', ClipboardOut:'ClipboardOut', InputLocked:'Lock', InputUnLocked:'Unlock'
    })) {
      const slot = byId('Desk' + id + 'Button');
      const image = slot?.querySelector('img');
      if (!image) continue;
      image.alt = slot.title;
      slot.classList.add('wm-desk-action');
      slot.insertAdjacentHTML('beforeend',icon(glyph));
    }
    const imageLink = byId('MainComputerImage')?.parentElement;
    if (imageLink) {
      imageLink.title = '更改设备图标';
      imageLink.insertAdjacentHTML('beforeend',icon('Devices'));
    }
    const control = byId('DeskControlSpan')?.lastChild;
    if (control?.nodeType === Node.TEXT_NODE) control.data = '键鼠输入';
    setupInventory();
    setupDeviceInfo();
    const sizeFormat = byId('p13sizedropdown');
    const updateFrame = desktopProgress();
    window.addEventListener('load', () => { byId('DeskType').value = '输入文本'; }, {once:true});
    if (sizeFormat?.options[0]?.value === '0') sizeFormat.options[0].textContent = '自动单位';
    for (const [n, title, statusId, stageId, glyph, hint] of [
      [10,'设备概览'],[11,'远程桌面','deskstatus','deskarea3x','Devices','连接后可查看远程画面'],
      [12,'终端','termstatus','termarea3x','Terminal','连接后可使用设备终端'],
      [13,'设备文件','p13Status','p13filetable','Files','连接后可浏览设备上的文件'],
      [15,'控制台'],[16,'活动记录'],[17,'设备信息'],[18,'软件清单']
    ]) {
      const header = byId('p' + n + 'title')?.querySelector('h1');
      if (header?.firstChild?.nodeType === Node.TEXT_NODE) header.firstChild.data = title;
      onRender('p'+n+'deviceName', root => {
        const node = (root.querySelector('span[onclick]') || root).firstChild;
        if (node?.nodeType === Node.TEXT_NODE) node.data = node.data.replace(/^\s+-\s+/,'');
      });
      if (!statusId) continue;
      const panel = byId('p'+n), state = byId(statusId), stage = byId(stageId);
      const placeholder = document.createElement('div');
      placeholder.className = 'wm-session-hint';
      placeholder.innerHTML = icon(glyph) + '<span>' + hint + '</span>';
      stage.append(placeholder);
      state.setAttribute('role','status');
      const sync = () => {
        const text = state.textContent.trim();
        const index = window.StatusStrs?.findIndex(value => text.startsWith(value)) ?? -1;
        panel.classList.toggle('wm-idle', index === 0);
        panel.classList.toggle('wm-connecting', index === 1 || index === 2);
        panel.classList.toggle('wm-live', index >= 3);
        if (index >= 0 && index < 3 && state.firstChild?.nodeType === Node.TEXT_NODE) {
          const label = ['未连接','正在连接…','正在建立会话…'][index];
          state.firstChild.data = label + state.firstChild.data.slice(window.StatusStrs[index].length);
        }
        if (n === 11) {
          byId('DeskType').value = '输入文本';
          updateFrame(index);
        }
      };
      new MutationObserver(sync).observe(state,{childList:true});
      sync();
    }
    const files = byId('p13files');
    new MutationObserver(() => {
      for (const row of files.querySelectorAll('.filelist')) {
        const glyph = row.querySelector('.fileIcon1,.fileIcon2,.fileIcon3');
        if (!glyph) continue;
        symbol(glyph, glyph.classList.contains('fileIcon3') ? 'Document' : 'Files');
        const checkbox = row.querySelector('.fcb');
        if (checkbox) checkbox.setAttribute('aria-label','选择 ' + checkbox.value);
      }
    }).observe(files,{childList:true});
  }

  function start() {
    const page = byId('p1'), list = byId('xdevices'), search = byId('SearchInput');
    const filter = byId('DevFilterSelect'), batch = byId('GroupActionButton');
    if (!page || !list || !search || !filter || !batch || !byId('LeftMenuMyDevices')) return;
    setupDevicePages();
    const labels = {Devices:'设备管理', Account:'我的账户', Events:'活动记录', Files:'文件管理', Users:'用户管理', Server:'服务器'};
    for (const [id, label] of Object.entries(labels)) {
      const item = byId('LeftMenuMy' + id);
      if (!item) continue;
      item.title = label;
      item.setAttribute('role','button');
      item.insertAdjacentHTML('beforeend','<span class="wm-nav">' + icon(id) + '<span>' + label + '</span></span>');
    }
    for (const [id, label] of Object.entries({
      p1title:labels.Devices, p2title:labels.Account, p3title:labels.Events,
      p4title:labels.Users, p5title:labels.Files, p6title:labels.Server
    })) {
      const title = byId(id)?.querySelector('h1');
      if (title && !title.childElementCount) title.textContent = label;
    }
    const createGroup = byId('p2createMeshLink1')?.querySelector('a');
    if (createGroup) createGroup.textContent = '新建设备组';
    search.placeholder = '设备名称或 ip:地址';
    search.setAttribute('aria-label', '搜索设备');
    filter.setAttribute('aria-label', '筛选设备状态');
    for (const [id, label] of Object.entries({
      UserSearchInput:'搜索用户', p3filterevents:'筛选活动类型', p3limitdropdown:'显示记录数',
      p5sortdropdown:'文件排序', id_dialogclose:'关闭', uiMenuButton:'界面设置'
    })) byId(id)?.setAttribute('aria-label', label);
    for (const [id, label] of Object.entries({
      UsersGroupActionButton:'批量操作', UserNewAccountButton:'新建用户', p5FolderUp:'上一级',
      UsersGroupsGroupActionButton:'批量操作', NewUserGroupButton:'新建用户组'
    })) {
      if (byId(id)) byId(id).value = label;
    }
    const dialog = byId('dialog');
    dialog.setAttribute('role','dialog');
    dialog.setAttribute('aria-labelledby','id_dialogtitle');
    const controls = () => [...dialog.querySelectorAll('input,button,select,textarea,a[href],[tabindex]')]
      .filter(el => el.tabIndex >= 0 && !el.disabled && el.getClientRects().length);
    let opener;
    document.addEventListener('focusin', event => {
      if (dialog.style.display === 'none' && !dialog.contains(event.target)) opener = event.target;
    });
    // Keep keyboard navigation inside the active dialog, without changing its submit or Escape handling.
    dialog.addEventListener('keydown', event => {
      if (event.key !== 'Tab') return;
      const items = controls();
      const first = items[0], last = items.at(-1);
      if (first && event.target === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    });
    const updateDialog = () => {
      if (dialog.style.display === 'none') {
        if (opener?.isConnected && (document.activeElement === document.body || dialog.contains(document.activeElement))) {
          opener.focus({preventScroll:true});
        }
        opener = null;
        return;
      }
      if (!dialog.contains(document.activeElement)) {
        if (document.activeElement !== document.body) opener = document.activeElement;
        const closeIcon = byId('id_dialogclose');
        if (closeIcon.offsetWidth) closeIcon.focus({preventScroll:true});
      }
      const close = byId('idx_dlgCancelButton');
      if (close.value === '关') close.value = '关闭';
      const ok = byId('idx_dlgOkButton');
      if (ok.value === 'OK') ok.value = '确定';
      const repeat = byId('p4hp2');
      if (repeat && repeat.textContent === '密码') repeat.textContent = '确认密码';
      const fileName = byId('p5renameinput');
      if (fileName) {
        const label = byId('id_dialogtitle').textContent === '新建文件夹' ? '文件夹名称' : '新名称';
        fileName.placeholder = label;
        fileName.setAttribute('aria-label', label);
      }
      for (const [input, label] of Object.entries({
        p4name:'p4hname', p4email:'p4hemail', p4pass1:'p4hp1', p4pass2:'p4hp2'
      })) {
        if (byId(label)) byId(input)?.setAttribute('aria-labelledby', label);
      }
    };
    new MutationObserver(updateDialog).observe(dialog, {attributes:true, attributeFilter:['style']});

    // Keep the original diagnostic available, including the files and source URLs.
    const warnings = byId('serverWarnings');
    function explainDownloads() {
      for (const item of warnings.children) {
        const message = item.querySelector(':scope > b');
        if (!message?.textContent.includes('Agent downloads are disabled and ')) continue;
        const details = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = '自动下载已关闭，服务器启动时有客户端文件缺失。查看清单';
        details.append(summary, message);
        item.append(details);
      }
    }
    new MutationObserver(explainDownloads).observe(warnings, {childList:true});
    explainDownloads();

    // Decorate the rows after MeshCentral rebuilds them. Leave event details and exported records intact.
    function formatActivity(activity) {
      const events = activity.id === 'p16events' ? window.currentDeviceEvents : window.events;
      const records = new Map((events || []).map(e => [String(e.h), e]));
      for (const row of activity.querySelectorAll('tr[onclick^="showEventDetails("]')) {
        row.tabIndex = 0;
        const key = row.getAttribute('onclick').match(/^showEventDetails\(([^,]+)/)?.[1];
        const record = records.get(key);
        const cell = row.querySelector('.style10');
        if (!cell || !record) continue;
        const {msgid, msgArgs:args} = record;
        const entryIcon = {1:'Login',2:'Logout',57:'Devices',84:'Devices',107:'Login'}[msgid];
        symbol(row.cells[0].firstElementChild, entryIcon || (record.nodeid ? 'Devices' : 'Events'));
        const first = cell.firstChild;
        const split = first?.nodeType === Node.TEXT_NODE ? first.data.indexOf(' - ') : -1;
        if (split > 0) {
          const time = document.createElement('time');
          time.textContent = first.data.slice(0, split);
          first.deleteData(0, split + 3);
          cell.prepend(time);
        }
        const message = cell.lastChild;
        const template = window.eventsMessageId?.[msgid];
        if (message?.nodeType !== Node.TEXT_NODE || !template || !args) continue;
        const original = template.replace(/\{([012])\}/g, (_, i) => String(args[i]));
        if (msgid === 107) {
          message.data = message.data.replace(original, () =>
            '登录账户 · ' + [args[0] ?? '未知地址',args[1] ?? '未知浏览器',args[2] ?? '未知系统'].join(' · '));
        } else if (msgid === 57 || msgid === 84) {
          message.data = message.data.replace(original, () => '将设备「' + args[0] + '」添加到设备组「' + args[1] + '」');
        }
      }
    }
    for (const id of ['p3events','p16events']) {
      onRender(id, formatActivity);
      byId(id).addEventListener('keydown', event => {
        if (event.key === 'Enter' && event.target.matches('tr[tabindex]')) event.target.click();
      });
    }

    function formatFiles() {
      const path = byId('p5currentpath').querySelectorAll('a');
      if (path[0]) path[0].textContent = '全部文件';
      if (window.filetreelocation?.[0]?.startsWith('user/') && path[1]?.textContent === 'My Files') path[1].textContent = '我的文件';
      const files = byId('p5files');
      for (const row of files.querySelectorAll('.filelist')) {
        const glyph = row.querySelector('[class^=fileIcon]');
        const link = row.querySelector('a');
        if (glyph?.classList.contains('fileIcon1') && link?.textContent === 'My Files') link.textContent = '我的文件';
        symbol(glyph, glyph?.classList.contains('fileIcon3') ? 'Document' : 'Files');
        row.querySelector('.fcb')?.setAttribute('aria-label', '选择' + (link?.textContent || '文件'));
      }
      files.classList.toggle('wm-no-files', path.length > 1 && !files.querySelector('.filelist') && !files.textContent.trim());
    }
    function formatUsers() {
      const users = byId('p3users');
      byId('UsersSelectAllButton').disabled = !users.querySelector('.UserCheckbox:enabled');
      for (const group of users.querySelectorAll('.userTableHeader')) {
        if (group.textContent.trim() === '在线用户') group.classList.add('wm-online');
      }
      for (const row of users.querySelectorAll('tr[tabindex]')) {
        const box = row.querySelector('.UserCheckbox');
        if (!box) continue;
        const name = row.querySelector('.bar span')?.textContent || '用户';
        box.setAttribute('aria-label', '选择' + name);
        if (box.disabled) box.parentElement.title = '当前登录账户不能批量操作';
        symbol(row.querySelector('.baricon > div:only-child'), 'Account');
      }
    }
    for (const [target, render] of [[byId('p5files'),formatFiles],[byId('p3users'),formatUsers]]) {
      new MutationObserver(render).observe(target, {childList:true});
      render();
    }

    // Use MeshCentral's own platform selector, preserving all other platforms.
    list.addEventListener('click', event => {
      if (!event.target.closest('a[onclick*="addAgentToMesh"]')) return;
      const picker = byId('aginsSelect'), panel = byId('agins_osx');
      if (!picker || !panel || !picker.querySelector('option[value="2"]')) return;
      picker.value = '2';
      const heading = byId('id_dialogtitle');
      if (heading) heading.textContent = '添加设备';
      picker.dispatchEvent(new Event('change'));
      const arm = panel.querySelector('a[onclick*="meshosxagent?id=29&"]');
      if (arm) {
        arm.textContent = 'Apple 芯片（M 系列）';
        arm.classList.add('wm-arm');
      }
    });

    function makeEmpty(link) {
      const box = link.closest('i');
      if (!box || box.classList.contains('wm-empty')) return;
      box.className = 'wm-empty';
      box.innerHTML = '<div class="wm-art" aria-hidden="true"><div class="wm-unit"><b></b><b></b><em></em></div></div>' +
        '<strong>接入第一台 Mac</strong><span>在公司内网打开管理员提供的镜像，双击「安装 WeMini」。<br>按引导完成授权后，设备会自动出现在这里。</span>';
    }
    const tabs = document.querySelectorAll('#topbar [id$="SubMenuSpan"]');
    function onboardingStatus(node) {
      if (!(node?.conn & 1)) return '';
      const labels = { starting:'连接中', waiting:'首次设置中', online:'已连接', failed:'连接中断', ready:'已就绪' };
      for (const [name, count] of Object.entries(node.sessions?.app || {})) {
        const match = /^(WM-(?:[A-F0-9]{10}|UNKNOWN)) (starting|waiting|online|failed|ready)$/.exec(name);
        if (match && count > 0) return labels[match[2]] + ' · ' + match[1];
      }
      return '';
    }
    function renderOnboarding(title, box) {
      const node = window.getNodeFromId?.(box.value.slice(6));
      const text = onboardingStatus(node);
      let badge = title.parentElement.querySelector('.wm-onboarding');
      if (!text) { badge?.remove(); return; }
      if (!badge) {
        badge = document.createElement('div');
        badge.className = 'wm-onboarding';
        title.parentElement.append(badge);
      }
      if (badge.textContent !== text) badge.textContent = text;
    }
    function refresh() {
      const shell = document.body.matches('.fullscreen:not(.menu_stack,.arg_hide,.fulldesk)');
      document.body.classList.toggle('wm-app', shell || document.body.matches('.fullscreen.fulldesk:not(.menu_stack,.arg_hide)'));
      document.body.classList.toggle('wm-tabs', shell && Array.from(tabs).some(tab => tab.style.display !== 'none'));
      const active = shell && page.style.display !== 'none' && list.style.display !== 'none';
      document.body.classList.toggle('wm-home', active);
      if (!active) return;
      const count = typeof window.getCheckedDevices === 'function' ? window.getCheckedDevices().length : 0;
      const caption = count ? '批量操作（' + count + '）' : '批量操作';
      if (batch.value !== caption) batch.value = caption;
      for (const card of list.querySelectorAll('table[id=devs]:has(.e2t)')) {
        const title = card.querySelector('.e1t');
        const box = card.querySelector('.DeviceCheckbox');
        if (!box || !title) continue;
        box.setAttribute('aria-label','选择' + title.textContent);
        const glyph = card.querySelector('td[tabindex] > div');
        symbol(glyph, 'Devices');
        const state = title.nextElementSibling;
        for (const part of state?.querySelectorAll('span') || []) {
          if (part.textContent === '代理') {
            part.textContent = '在线';
            part.classList.add('wm-connected');
          }
          if (part.textContent === '有电源') part.textContent = '已开机';
          if (part.nextSibling?.nodeType === Node.TEXT_NODE && part.nextSibling.data === ', ') part.nextSibling.data = ' · ';
        }
        if (glyph?.classList.contains('gray') && state && !state.textContent.trim()) state.textContent = '离线';
        renderOnboarding(title, box);
        const sessions = card.parentElement.querySelector('img[onclick^="showDeviceSessions"]');
        if (sessions) sessions.title = '查看当前会话';
      }
      const empty = !search.value && filter.value === '0' && Array.isArray(window.nodes) && !window.nodes.length;
      if (empty) list.querySelectorAll('i a[onclick*="addAgentToMesh"]').forEach(makeEmpty);
      page.classList.toggle('wm-first', empty && !!list.querySelector('.wm-empty'));
      for (const action of list.querySelectorAll('.DevSt a[onclick*="addAgentToMesh"]')) {
        action.removeAttribute('onclick');
        action.textContent = '如何接入 Mac';
        action.addEventListener('click', event => {
          event.preventDefault();
          alert('请在公司内网打开管理员提供的最新安装镜像，双击「安装 WeMini」，按引导完成授权。');
        });
      }
      list.querySelector('a[onclick*="account_createMesh"]')?.parentElement.classList.add('wm-tools');
    }
    let pending = false;
    function queue() {
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => { pending = false; refresh(); });
    }
    const observer = new MutationObserver(queue);
    observer.observe(document.body, { attributes:true, attributeFilter:['class'] });
    observer.observe(page, { attributes:true, attributeFilter:['style'] });
    tabs.forEach(tab => observer.observe(tab, {attributes:true, attributeFilter:['style']}));
    observer.observe(list, {attributes:true, attributeFilter:['style']});
    // Session notifications and power changes replace an individual device inside its group.
    new MutationObserver(queue).observe(list, {childList:true, subtree:true});
    observer.observe(batch, { attributes:true, attributeFilter:['disabled'] });
    page.addEventListener('click', queue);
    page.addEventListener('change', queue);
    document.addEventListener('keydown', event => {
      if (!document.body.classList.contains('wm-home') || window.xxdialogMode || event.ctrlKey || event.altKey || event.metaKey) return;
      if (event.key === '/' && !event.target.closest('input,textarea,select,[contenteditable]') && search.offsetWidth) {
        event.preventDefault();
        search.focus();
      } else if (event.target === search && event.key === 'Escape' && search.value && typeof window.clearDeviceSearch === 'function') {
        event.preventDefault();
        window.clearDeviceSearch();
      }
    });
    refresh();
  }
  document.addEventListener('DOMContentLoaded', start, {once:true});
})();
