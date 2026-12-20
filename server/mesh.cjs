'use strict';
const crypto = require('node:crypto');
const {check} = require('./fleet.cjs');
const dir='/usr/local/mesh_services/meshagent/meshagent/';
const tool=dir+'team-tools.sh ';
const nonce=()=>crypto.randomBytes(32).toString('hex');
const encode=s=>Buffer.from(s).toString('base64');
const quote=s=>"'"+s.replaceAll("'","'\\''")+"'";

function proof(challenge,line) {
    const parts=line.trim().split(' ');
    check(parts.length===2,'未收到设备证明');
    const [pub,signature]=parts.map(s=>Buffer.from(s,'base64'));
    check(pub.length===32 && signature.length===64,'凭证格式不正确');
    const key=crypto.createPublicKey({key:{kty:'OKP',crv:'Ed25519',x:pub.toString('base64url')},format:'jwk'});
    check(crypto.verify(null,Buffer.from('WeMini-v8/'+challenge),key,signature),'设备验证失败');
    return crypto.createHash('sha256').update(pub).digest('hex');
}
function fragment(env) {
    return encode(['# WeMini environment','# '+encode(JSON.stringify(env)),
        ...Object.entries(env).map(([k,v])=>{
            check(/^[A-Za-z_][A-Za-z_0-9]*$/.test(k) && !/[\r\n\0]/.test(v));
            return 'export '+k+'='+quote(v);
        }),''].join('\n'));
}
class Mesh {
    constructor(web,group) {
        this.web=web;
        this.group=group;
        this.pending=new Map();
        this.tickets=new Map();
        this.live=new Map();
    }
    accepts(agent) {
        return agent?.dbMeshKey===this.group && agent.agentInfo?.agentId===29 && !(agent.agentInfo.capabilities & 0x40);
    }
    reply(agent,msg) {
        if (msg.type!=='runcommands') return false;
        const request=this.pending.get(msg.responseid);
        if (!request || request.agent!==agent) return false;
        request.finish(String(msg.result || ''));
        return true;
    }
    run(agent,command,timeout=30000) {
        const id=agent?.dbNodeKey;
        check(this.accepts(agent) && this.web.wsagents[id]===agent && agent.authenticated===2,'设备已离线');
        check(![...this.pending.values()].some(p=>p.agent===agent),'设备正在执行任务');
        const responseid='wm-'+nonce();
        const marker='WM_RESULT_'+nonce();
        const cmds='(\n'+command+'\n)\nprintf "\\n'+marker+'%s\\n" "$?"';
        return new Promise((resolve,reject)=>{
            const timer=setTimeout(()=>{
                this.pending.delete(responseid);
                reject(Object.assign(Error('未收到执行回执，请先核实结果'),{uncertain:true}));
            },timeout);
            this.pending.set(responseid,{agent,finish:result=>{
                clearTimeout(timer);
                this.pending.delete(responseid);
                const i=result.lastIndexOf(marker);
                const output=result.slice(0,i).trim();
                if (i<0) reject(Object.assign(Error('回执不完整'),{uncertain:true}));
                else if (result.slice(i+marker.length).trim()!=='0') reject(Error(output.slice(-600)||'执行失败'));
                else resolve(output);
            }});
            agent.send(JSON.stringify({action:'runcommands',type:3,cmds,runAsUser:0,reply:true,responseid}));
        });
    }
    async identify(agent) {
        const challenge=nonce();
        const answer=await this.run(agent,'test -x '+dir+'team-tools.sh && '+dir+'WeMiniLAN6 --identity '+challenge);
        return proof(challenge,answer);
    }
    async acknowledge(agent) {
        await this.run(agent,tool+'registered');
    }
    async inventory(id) {
        const start=Date.now();
        const result=await this.run(this.live.get(id),tool+'inventory');
        const [first,...apps]=result.split('\n');
        const metrics=first.split(' ').map(Number);
        check(metrics.length===4 && metrics.every(Number.isFinite),'未取得状态');
        const [uptime,diskGB,cpu,memory]=metrics;
        return {ok:true,uptime,diskGB,cpu,memory,apps,latency:Date.now()-start,permissions:null};
    }
    async read(id,app) {
        const agent=this.live.get(id);
        if (!app) {
            const text=await this.run(agent,tool+'read-env');
            check(/^[A-Za-z0-9+/]+=*$/.test(text),'无法读取原有环境配置');
            const data=JSON.parse(Buffer.from(text,'base64').toString('utf8'));
            check(data && typeof data==='object' && !Array.isArray(data) && text.length<=48000,'环境备份无法读取');
            for (const [k,v] of Object.entries(data)) check(/^[A-Za-z_][A-Za-z_0-9]*$/.test(k) && typeof v==='string' && !/[\r\n\0]/.test(v),'环境内容不可用');
            return data;
        }
        const line=await this.run(agent,tool+'inspect '+quote(app.id));
        if (line==='absent') return {installed:false};
        if (line==='running') return {installed:true,running:true};
        if (line==='unknown') return {};
        check(line.startsWith('installed '),'软件状态查询失败');
        return {installed:true,version:line.slice(10)};
    }
    async execute(id,row) {
        const agent=this.live.get(id);
        switch (row.action) {
            case 'install': {
                const token=nonce();
                this.tickets.set(token,{agent,hash:row.pkg.hash,until:Date.now()+60000});
                try {
                    await this.run(agent,tool+'install '+token+' '+row.pkg.hash,1800000);
                    return {message:'安装器已完成'};
                } finally { this.tickets.delete(token); }
            }
            case 'env':
                await this.run(agent,tool+'apply-env '+fragment(row.env));
                return {message:'新建终端后生效'};
            case 'restart':
                await this.run(agent,'/sbin/shutdown -r +1');
                return {message:'已提交重启，请核对重新上线情况',pending:true};
            case 'command':
                return {message:(await this.run(agent,row.command,300000)).slice(-4000)};
            default: throw Error('无法识别的操作');
        }
    }
}
module.exports={Mesh,proof,fragment};
