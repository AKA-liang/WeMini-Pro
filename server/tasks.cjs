'use strict';
const {randomUUID} = require('node:crypto');

module.exports=({check,unique,version})=>({
    async plan(input) {
        const {kind,backup,combo}=input;
        check(['install','restore','command','restart'].includes(kind));
        const groups=unique(input.groups || []);
        const ids=unique([...unique(input.ids || []),...this.all('device').filter(d=>d.groups.some(g=>groups.includes(g))).map(d=>d.id)]);
        check(ids.length,'请选择设备或分组');
        const preset=combo && this.get('combo',combo);
        check(!combo || preset,'组合已变更，请重新选择');
        const apps=kind==='install' ? unique(input.apps ?? preset?.apps ?? []) : [];
        const prompt=kind==='command' ? input.command : '';
        if (kind==='command') check(typeof prompt==='string' && prompt.trim() && prompt.length<=8000 && !prompt.includes('\0'),'请填写命令');
        if (kind==='install') check(apps.length || preset && Object.keys(preset.env).length,'请选择软件');
        const rows=[];
        for (const id of ids) {
            const d=this.get('device',id);
            check(d,'设备已更换，请重新选择');
            const add=(info)=>rows.push({id:randomUUID(),device:id,name:d.name,...info});
            if (kind==='install') {
                for (const app of apps) {
                    const pkg=this.get('app',app); check(pkg,'安装包已被替换，请刷新');
                    add({action:'install',label:pkg.name+' '+pkg.version,pkg});
                }
                if (preset && Object.keys(preset.env).length) add({action:'env',label:'环境配置',env:preset.env});
            } else if (kind==='restore') {
                const b=this.get('backup',backup);
                check(b && b.key===d.key,'只能恢复这台 Mac 的备份');
                add({action:'env',label:'恢复环境配置',env:b.env,restore:true});
            } else add({action:kind,label:kind==='restart'?'重启':'执行命令',command:prompt});
        }
        return this.prepare(rows);
    },
    async prepare(rows) {
        const token=randomUUID();
        for (const row of rows) {
            const d=this.get('device',row.device);
            check(d,'设备已变更，请刷新');
            row.name=d.name;
            row.status='待执行'; row.reason='';
            delete row.approval;
            if (!d.online || this.busy.has(d.id)) {
                row.status='未执行'; row.reason=!d.online?'设备离线':'设备正在执行其他任务'; continue;
            }
            if (row.action==='install' || row.action==='env') {
                try {
                    const app=row.pkg;
                    const state=await this.driver.read(d.id,app);
                    row.before=state;
                    if (app) {
                        const op=version(state,app.version);
                        if (['正在运行','相同版本'].includes(op)) {
                            row.status='已跳过'; row.reason=op;
                        } else if (op!=='安装') {
                            row.approval=op;
                            row.reason=(state.version || '版本或安装状态未知')+' → '+app.version;
                        }
                    } else if (JSON.stringify(state)===JSON.stringify(row.env)) {
                        row.status='已跳过'; row.reason='环境一致';
                    } else if (Object.keys(state).length) row.approval='覆盖环境';
                } catch(e) { row.status='未执行'; row.reason=e.message; }
            }
        }
        const now=Date.now();
        for (const [key,val] of this.preview) if (val.until<now) this.preview.delete(key);
        this.preview.set(token,{rows,until:now+300000});
        return {token,rows};
    },
    retry(taskId,selected) {
        const task=this.get('task',taskId);
        check(task);
        const rows=unique(selected).map(id=>{
            const row=task.rows.find(x=>x.id===id);
            check(row && ['未执行','失败','已跳过'].includes(row.status),'请先核对执行结果');
            if (row.pkg) row.pkg=this.get('app',row.pkg.id);
            check(row.action!=='install'||row.pkg,'请重新选择安装包');
            return {...row,id:randomUUID()};
        });
        check(rows.length);
        return this.prepare(rows);
    },
    async confirm(token,approved) {
        const preview=this.preview.get(token);
        check(preview && preview.until>=Date.now(),'确认已过期或已执行，请查看任务记录');
        this.preview.delete(token);
        const accepted=unique(approved);
        const task={id:token,time:Date.now(),rows:preview.rows};
        for (const row of task.rows) if (row.status==='待执行' && row.approval && !accepted.includes(row.id)) {
            row.status='已跳过'; row.reason=row.approval+'未确认';
        }
        this.put('task',task);
        for (const row of task.rows) {
            if (row.status!=='待执行') continue;
            const d=this.get('device',row.device);
            if (!d?.online || this.busy.has(d.id)) {
                row.status='未执行'; row.reason=d?.online?'设备忙':'设备离线或已更换';
                this.put('task',task); continue;
            }
            this.busy.add(d.id);
            row.status='执行中';
            this.put('task',task);
            try {
                if (row.pkg || row.action==='env') {
                    let latest;
                    try {
                        if (row.pkg) check(this.get('app',row.pkg.id)?.hash===row.pkg.hash,'软件库已更新，请重新确认');
                        latest=await this.driver.read(d.id,row.pkg);
                        check(JSON.stringify(latest)===JSON.stringify(row.before),'设备状态已变化，请重新确认');
                    } catch(e) { e.beforeExecution=true; throw e; }
                    if (!row.pkg && Object.keys(latest).length) {
                        try {
                            this.put('backup',{id:randomUUID(),time:Date.now(),key:d.key,env:latest});
                        } catch {
                            if (!accepted.includes('without-backup:'+row.id) || !row.backupFailed) {
                                row.backupFailed=true;
                                row.status='未执行'; row.reason='备份失败，已停止。可重新选择并确认继续覆盖。';
                                continue;
                            }
                        }
                    }
                }
                const result=await this.driver.execute(d.id,row);
                row.status=result.pending?'结果待核实':'成功'; row.reason=result.message || '';
            } catch(e) {
                row.status=e.uncertain?'结果待核实':e.beforeExecution?'未执行':'失败';
                row.reason=(row.pkg && !e.uncertain?'未安装 · ':'')+e.message;
            } finally {
                this.busy.delete(d.id);
                this.put('task',task);
            }
        }
        return task;
    },
    async review(id) {
        const task=this.get('task',id); check(task);
        const summary={id:randomUUID(),task:id,time:Date.now(),rows:[]};
        for (const row of task.rows) {
            const d=this.get('device',row.device);
            const item={id:row.id,name:row.name,label:row.label,result:'待人工确认'};
            if (d?.online && (row.pkg || row.env)) {
                try {
                    const data=await this.driver.read(d.id,row.pkg);
                    if (row.pkg && data.version) item.result=version(data,row.pkg.version)==='相同版本'?'版本一致':'版本不符';
                    if (row.pkg && data.installed===false) item.result='未安装';
                    if (row.env) item.result=JSON.stringify(data)===JSON.stringify(row.env)?'环境一致':'环境不符';
                } catch(e) { item.reason=e.message; }
            } else if (!d?.online) item.reason='设备离线或已更换';
            if (row.pkg) item.permissions='待人工确认';
            summary.rows.push(item);
        }
        return this.put('review',summary);
    },
    manual(id,row,passed) {
        const report=this.get('review',id);
        const item=report?.rows.find(r=>r.id===row);
        check(item && typeof passed==='boolean');
        const key=item.result==='待人工确认'?'result':'permissions';
        check(item[key]==='待人工确认');
        item[key]=passed?'人工通过':'人工未通过'; item.confirmed=Date.now();
        this.put('review',report);
    }
});
