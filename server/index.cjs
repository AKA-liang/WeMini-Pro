'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {pipeline}=require('node:stream/promises');
const {Transform}=require('node:stream');
const {Fleet,check}=require('./fleet.cjs');
const {Mesh}=require('./mesh.cjs');

async function verifyPackage(temp) {
    const exec=require('node:util').promisify(require('node:child_process').execFile);
    try {
        await exec('/usr/sbin/pkgutil',['--check-signature',temp],{timeout:30000});
        await exec('/usr/sbin/spctl',['--assess','--type','install',temp],{timeout:60000});
    } catch { throw Error('安装包未通过服务器的签名与安装检查，软件库未替换。'); }
}

function attach(web,root,group,verify=verifyPackage) {
    const mesh=new Mesh(web,group);
    const fleet=new Fleet(root,mesh);
    const running=new Set();
    function admin(req,res,next) {
        const s=req.session;
        const user=s && web.users[s.userid];
        const origin=req.headers.origin;
        if (!user || !s.x || s.loginToken || user.siteadmin!==0xffffffff || user.domain!=='' ||
            web.destroyedSessions[s.userid+'/'+s.x]!=null || web.GetMeshRights(user,group)!==0xffffffff ||
            !req.secure || !['https://127.0.0.1:8443','https://192.0.2.120:8443'].includes(origin) ||
            origin!=='https://'+req.headers.host || req.headers['x-wemini']!=='1') return res.sendStatus(403);
        res.set('Cache-Control','no-store');
        next();
    }
    function hide(id) {
        // Keep event history, only retire the node that was mapped to this installation.
        web.db.Get(id,(err,rows)=>{
            if (err || rows?.length!==1 || rows[0].meshid!==group || fleet.get('device',id) || !fleet.get('retired',id)) return;
            for (const prefix of ['','if','nt','lc','si','al']) web.db.Remove(prefix+id);
            web.parent.DispatchEvent(web.CreateNodeDispatchTargets(group,id),web,
                {etype:'node',action:'removenode',nodeid:id,domain:'',msg:'WeMini 已移除设备'});
        });
    }
    function disconnect(agent) {
        const id=agent.dbNodeKey;
        if (mesh.live.get(id)!==agent) return;
        mesh.live.delete(id);
        fleet.offline(id);
    }
    async function sample(id,agent) {
        if (fleet.busy.has(id) || running.has(id)) return;
        running.add(id);
        try {
            let metrics;
            try { metrics=await mesh.inventory(id); }
            catch { metrics={ok:false}; }
            if (mesh.live.get(id)===agent) fleet.sample(id,metrics);
        } finally { running.delete(id); }
    }
    const timer=setInterval(()=>{for (const [id,agent] of mesh.live) sample(id,agent);},60000);
    timer.unref();
    async function connect(agent) {
        if (!mesh.accepts(agent) || agent.wmChecking) return;
        agent.wmChecking=true;
        const id=agent.dbNodeKey;
        try {
            const key=await mesh.identify(agent);
            if (web.wsagents[id]!==agent) return;
            if (fleet.get('blocked',key)) {
                fleet.put('retired',{id,key,reason:'blocked'}); agent.close(); hide(id); return;
            }
            // Legacy nodes have no verified key. Only an acknowledged same-key replacement retires a node.
            fleet.checkEnrollment(id,key);
            await mesh.acknowledge(agent);
            if (web.wsagents[id]!==agent) return;
            const old=fleet.byKey(key);
            check(!old || old.id===id || !web.wsagents[old.id],'原设备仍连接中');
            fleet.enroll(id,key);
            if (old && old.id!==id) hide(old.id);
            mesh.live.set(id,agent);
            await sample(id,agent);
        } catch {
            agent.wmChecking=false;
            if (fleet.get('device',id) && web.wsagents[id]===agent) agent.close();
            console.warn('WeMini 未确认设备身份，未加入批量管理',id);
        }
    }
    web.wemini={connect,disconnect,
        nativeRemoval:id=>{
            if (!fleet.get("device",id)) return true;
            if (fleet.busy.has(id)) return false;
            fleet.block(id); return true;
        },reply:(a,m)=>mesh.reply(a,m),
        retired:a=>mesh.accepts(a) && Boolean(fleet.get('retired',a.dbNodeKey)),
        close:()=>{clearInterval(timer);fleet.db.close();}};
    web.agentapp.get('/wemini-package/:token',(req,res)=>{
        const grant=mesh.tickets.get(req.params.token);
        if (!grant || grant.until<Date.now() || mesh.live.get(grant.agent.dbNodeKey)!==grant.agent ||
            !fleet.all('app').some(a=>a.hash===grant.hash)) return res.sendStatus(404);
        mesh.tickets.delete(req.params.token);
        res.set('Cache-Control','no-store');
        res.sendFile(path.join(root,grant.hash+'.pkg'),{acceptRanges:false,dotfiles:'allow'});
    });
    web.app.post('/wemini/upload',admin,async(req,res)=>{
        const temp=path.join(root,crypto.randomUUID()+'.partial.pkg');
        try {
            const length=Number(req.headers['content-length']);
            check(req.is('application/octet-stream') && Number.isSafeInteger(length) && length>=28,'请选择有效的 PKG 文件');
            const hash=crypto.createHash('sha256');
            let prefix=Buffer.alloc(0),size=0;
            await pipeline(req,new Transform({transform(chunk,encoding,done) {
                if (prefix.length<4) prefix=Buffer.concat([prefix,chunk.subarray(0,4-prefix.length)]);
                hash.update(chunk); size+=chunk.length; done(null,chunk);
            }}),fs.createWriteStream(temp,{flags:'wx',mode:0o600}));
            check(prefix.toString()==='xar!' && size===length,'PKG 文件格式或大小不正确');
            await verify(temp);
            fleet.publish(req.query,temp,hash.digest('hex'));
            res.json({ok:true});
        } catch(e) {
            fs.rmSync(temp,{force:true});
            res.status(400).json({error:e.code?'软件库写入失败，请检查磁盘':e.message});
        }
    });
    web.app.post('/wemini/team',admin,web.bodyParser.json({limit:'128kb'}),async(req,res)=>{
        try {
            const q=req.body;
            let data;
            switch(q.action) {
                case 'list': data=fleet.snapshot();break;
                case 'permission': fleet.permission(q.id,q.granted);break;
                case 'edit': fleet.edit(q.id,q.name,q.groups);break;
                case 'block': {
                    fleet.block(q.id);
                    const agent=mesh.live.get(q.id);
                    if (agent) {disconnect(agent);agent.close();}
                    hide(q.id);
                    break;
                }
                case 'unblock': fleet.unblock(q.id);break;
                case 'limits': fleet.thresholds(q.values);break;
                case 'combo': fleet.combo(q.name,q.apps,q.env);break;
                case 'plan': data=await fleet.plan(q);break;
                case 'retry': data=await fleet.retry(q.task,q.selected);break;
                case 'confirm':
                    check(fleet.preview.has(q.token),'任务已提交或已过期，请查看任务记录');
                    // The browser may disconnect during a large job. Persist before returning.
                    fleet.confirm(q.token,q.approved).catch(e=>console.error('WeMini 任务中断',q.token,e.code));
                    check(fleet.get('task',q.token),'提交未成功，请核对任务记录');
                    data={task:q.token};break;
                case 'review': data=await fleet.review(q.id);break;
                case 'manual': fleet.manual(q.id,q.row,q.passed);break;
                default: throw Error('未知操作');
            }
            res.json({ok:true,data});
        } catch(e) { res.status(400).json({error:e.code?'无法完成操作，请检查服务器日志':e.message}); }
    });
    return {fleet,mesh};
}
module.exports={attach};
