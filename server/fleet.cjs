'use strict';
const {DatabaseSync} = require('node:sqlite');
const {randomUUID} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function check(ok, reason='请求内容有误，请刷新后重试') { if (!ok) throw Error(reason); }
function title(s) {
    check(typeof s === 'string' && s.trim() && s.length <= 90 && !/[\x00-\x1f<>]/.test(s),'请填写有效名称');
    return s.trim();
}
function version(current, target) {
    if (current?.running) return '正在运行';
    if (current?.installed === false) return '安装';
    const valid = v => typeof v === 'string' && /^\d+(\.\d+)*$/.test(v);
    if (!valid(current?.version) || !valid(target)) return '覆盖';
    const a=current.version.split('.'), b=target.split('.');
    for (let i=0; i<Math.max(a.length,b.length); i++) {
        const x=BigInt(a[i] || 0), y=BigInt(b[i] || 0);
        if (x !== y) return x > y ? '降级' : '升级';
    }
    return '相同版本';
}
function unique(input) { check(Array.isArray(input)); return [...new Set(input)]; }
const limits = {cpu:90,memory:90,diskGB:10,drops:3,minutes:5,latency:500};
class Fleet {
    constructor(root, driver) {
        fs.mkdirSync(root,{recursive:true,mode:0o700});
        this.root=root;
        this.driver=driver;
        this.db=new DatabaseSync(path.join(root,'team.sqlite'));
        this.db.exec('CREATE TABLE IF NOT EXISTS records (kind TEXT, id TEXT, data TEXT, PRIMARY KEY(kind,id)); CREATE TABLE IF NOT EXISTS numbers (id INTEGER PRIMARY KEY AUTOINCREMENT);');
        this.busy=new Set();
        this.preview=new Map();
        for (const task of this.all('task')) {
            for (const row of task.rows) if (row.status==='执行中' || row.status==='待执行') {
                row.status='结果待核实'; row.reason='管理服务中断，请先核对设备状态';
            }
            this.put('task',task);
        }
        for (const d of this.all('device')) if (d.online) this.offline(d.id);
    }
    get(kind,id) {
        const row=this.db.prepare('SELECT data FROM records WHERE kind=? AND id=?').get(kind,id);
        return row && JSON.parse(row.data);
    }
    all(kind) {
        return this.db.prepare('SELECT data FROM records WHERE kind=? ORDER BY rowid DESC').all(kind).map(r=>JSON.parse(r.data));
    }
    put(kind,item) {
        this.db.prepare('INSERT INTO records VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET data=excluded.data').run(kind,item.id,JSON.stringify(item));
        return item;
    }
    remove(kind,id) { this.db.prepare('DELETE FROM records WHERE kind=? AND id=?').run(kind,id); }
    byKey(key) { return key ? this.all('device').find(d=>d.key===key) : undefined; }
    checkEnrollment(id,key) {
        check(typeof key==='string' && key.length>0,'缺少独立凭证，保留原记录');
        check(!this.get('blocked',key) && !this.get('retired',id),'设备已移除');
        const old=this.byKey(key), same=this.get('device',id);
        check(!same || same.key===key,'设备凭证不匹配');
        if (same) return same;
        check(!old?.online && !this.busy.has(old?.id),'原设备仍在线或有未完成任务，暂不换装');
        return old;
    }
    enroll(id,key) {
        const old=this.checkEnrollment(id,key);
        if (old?.id===id) return old;
        this.db.exec('BEGIN IMMEDIATE');
        try {
            if (old) {
                this.retire(old,'replaced');
            }
            const number=this.db.prepare('INSERT INTO numbers DEFAULT VALUES').run().lastInsertRowid;
            const d=this.put('device',{id,key,name:'Mac-'+String(number).padStart(3,'0'),groups:[],since:Date.now(),online:false,alerts:{},drops:[]});
            this.db.exec('COMMIT');
            return d;
        } catch (e) { this.db.exec('ROLLBACK'); throw e; }
    }
    retire(d,reason='blocked') {
        check(!this.busy.has(d.id),'设备有任务正在执行');
        this.put('retired',{id:d.id,key:d.key,name:d.name,reason});
        this.remove('device',d.id);
        for (const id of Object.values(d.alerts)) {
            const event=this.get('event',id);
            this.put('event',{...event,end:Date.now(),closed:'设备已移除'});
        }
    }
    block(id) {
        const d=this.get('device',id);
        check(d);
        this.retire(d);
        this.put('blocked',{id:d.key,name:d.name,time:Date.now()});
    }
    unblock(key) {
        check(this.get('blocked',key));
        this.remove('blocked',key);
        for (const old of this.all('retired')) if (old.key===key && old.reason==='blocked') this.remove('retired',old.id);
    }
    thresholds(data) {
        for (const k of Object.keys(limits)) check(Number.isInteger(data[k]) && data[k]>=1 && data[k]<=(['cpu','memory'].includes(k)?100:100000),'请填写有效阈值');
        this.put('limits',{id:'all',...Object.fromEntries(Object.keys(limits).map(k=>[k,data[k]]))});
    }
    offline(id,now=Date.now()) {
        const d=this.get('device',id);
        if (!d?.online) return;
        d.online=false;
        delete d.cpuSince; delete d.memorySince;
        d.drops.push(now);
        this.evaluate(d,now);
    }
    permission(id,granted,now=Date.now()) {
        const d=this.get('device',id);
        check(d?.online && d.metrics && typeof granted==='boolean','请先连接设备并核对权限');
        d.permission={granted,time:now};
        d.metrics.permissions=granted;
        this.evaluate(d,now);
    }
    sample(id,metrics,now=Date.now()) {
        const d=this.get('device',id);
        if (!d) return;
        d.online=true; d.last=now;
        if (metrics.ok) {
            if (metrics.permissions==null && d.permission) metrics.permissions=d.permission.granted;
            d.metrics=metrics;
        }
        d.fault=!metrics.ok;
        this.evaluate(d,now);
    }
    evaluate(d,now) {
        const l=this.get('limits','all') || limits;
        const m=d.metrics || {};
        d.drops=d.drops.filter(t=>t>now-600000);
        const active=new Set();
        if (d.drops.length>=l.drops) active.add('频繁掉线');
        if (d.online && d.fault) active.add('管理服务异常');
        if (d.online && !d.fault) {
            if (m.latency>=l.latency) active.add('网络不稳定');
            if (m.diskGB<l.diskGB) active.add('磁盘空间不足');
            if (m.permissions===false) active.add('必要权限缺失');
        }
        for (const k of ['cpu','memory']) {
            if (d.online && !d.fault && m[k]>=l[k]) {
                d[k+'Since'] ??= now;
                if (now-d[k+'Since']>=l.minutes*60000) active.add(k==='cpu'?'CPU 持续过高':'内存持续过高');
            } else delete d[k+'Since'];
        }
        // Going offline does not mean a low disk or missing permission was fixed.
        for (const [reason,id] of Object.entries(d.alerts)) {
            if (active.has(reason) || (!d.online || d.fault) && reason!=='频繁掉线') continue;
            if (reason==='必要权限缺失' && m.permissions!==true) continue;
            this.put('event',{...this.get('event',id),end:now});
            delete d.alerts[reason];
        }
        for (const reason of active) if (!d.alerts[reason]) {
            d.alerts[reason]=this.put('event',{id:randomUUID(),device:d.id,name:d.name,reason,start:now}).id;
        }
        this.put('device',d);
    }
    edit(id,name,groups) {
        const d=this.get('device',id); check(d);
        d.name=title(name); d.groups=unique(groups.map(title));
        this.put('device',d);
    }
    publish(meta,temp,hash) {
        const id=title(meta.id);
        check(/^[a-zA-Z0-9][a-zA-Z0-9.-]+$/.test(id),'请填写应用标识');
        check(/^[a-f0-9]{64}$/.test(hash));
        const old=this.get('app',id);
        const pkg={id,name:title(meta.name),version:title(meta.version),hash};
        fs.renameSync(temp,path.join(this.root,hash+'.pkg'));
        this.put('app',pkg);
        if (old && !this.all('app').some(a=>a.hash===old.hash)) fs.rmSync(path.join(this.root,old.hash+'.pkg'),{force:true});
    }
    combo(name,apps,env) {
        check(apps.length && apps.every(id=>this.get('app',id)));
        check(typeof env==='object' && env && !Array.isArray(env) && JSON.stringify(env).length<8192);
        for (const [k,v] of Object.entries(env)) {
            check(/^[A-Za-z_][A-Za-z_0-9]*$/.test(k) && typeof v==='string' && !/[\r\n\0]/.test(v),'请检查环境变量名称和值');
        }
        this.put('combo',{id:title(name),apps:unique(apps),env});
    }
    snapshot() {
        return {
            devices:this.all('device').map(({key,...d})=>({...d,backups:this.all('backup').filter(b=>b.key===key).map(({id,time})=>({id,time}))})),
            blocked:this.all('blocked'),apps:this.all('app'),combos:this.all('combo'),limits:this.get('limits','all')||limits,
            tasks:this.all('task'),reviews:this.all('review'),events:this.all('event')
        };
    }
}
Object.assign(Fleet.prototype,require('./tasks.cjs')({check,unique,version}));
module.exports={Fleet,check,version};
