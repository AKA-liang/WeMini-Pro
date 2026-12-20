'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {Fleet,version}=require('./fleet.cjs');
const {allowed}=require('../packaging/lan6/team.cjs');
const {Mesh,proof,fragment}=require('./mesh.cjs');
function fixture(t) {
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'wm-'));
    const ops=[];
    const states=new Map();
    const driver={
        read:async (id,app)=>states.get(id+'-'+(app?.id||'env')) || (app?{installed:false}:{}),
        execute:async(id,row)=>{
            ops.push([id,row.label]);
            if (row.pkg?.id==='fail') throw Error('未通过系统检查');
            states.set(id+'-'+(row.pkg?.id||'env'),row.env || {installed:true,version:row.pkg?.version});
            return {};
        }
    };
    const f=new Fleet(root,driver);
    t.after(()=>{f.db.close();fs.rmSync(root,{recursive:true});});
    const add=(id,key=id)=>{f.enroll(id,key);f.sample(id,{ok:true});};
    function pkg(id,v='2') {
        const temp=path.join(root,'temp');
        fs.writeFileSync(temp,id+v);
        f.publish({id,name:id,version:v},temp,crypto.createHash('sha256').update(id+v).digest('hex'));
    }
    return {f,root,ops,states,driver,add,pkg};
}
test('office only, Wi-Fi scope and separate admin entrance',()=>{
    const admin='fe80::1';
    const permit=(ip,p)=>allowed(ip,p,'en1',9,admin);
    assert.ok(permit('fe80::2%en1',8444));assert.ok(permit('fe80::1%9',8443));
    for(const ip of ['fe80::2%en2','fe80::1%8','::1','2001:db8::2','::ffff:10.1.1.1']) assert.ok(!permit(ip,8444));
    assert.ok(!permit('fe80::2%9',8443));
});
test('proof is bound to fresh server challenge',()=>{
    const pair=crypto.generateKeyPairSync('ed25519'), c='1'.repeat(64);
    const pub=Buffer.from(pair.publicKey.export({format:'jwk'}).x,'base64url').toString('base64');
    const sig=crypto.sign(null,Buffer.from('WeMini-v8/'+c),pair.privateKey).toString('base64');
    assert.equal(proof(c,pub+' '+sig).length,64);
    assert.throws(()=>proof('2'.repeat(64),pub+' '+sig));
});
test('same-machine replacement, automatic retirement distinct from admin block',t=>{
    const {f,add}=fixture(t);
    add('a','key'); add('b','other');
    assert.throws(()=>add('new','key'));
    f.offline('a'); add('new','key');
    assert.equal(f.all('device').length,2); assert.ok(!f.get('device','a'));assert.throws(()=>add('a','key'));
    f.block('new'); assert.throws(()=>add('next','key'));
    f.unblock('key'); add('next','key');
    assert.equal(f.get('device','next').name,'Mac-004');
});
test('24 Macs, dedup by device, offline never queued, manual retry, no double submit',async t=>{
    const {f,add,ops}=fixture(t);
    for(let i=1;i<=24;i++){const id='d'+i;add(id);f.edit(id,id,i%2?['A','B']:['A']);}
    f.offline('d6');
    const p=await f.plan({kind:'restart',ids:['d1'],groups:['A','B']});
    assert.equal(ops.length,0);assert.equal(p.rows.length,24);
    f.sample('d6',{ok:true});
    const task=await f.confirm(p.token,[]);
    assert.equal(ops.length,23);
    await assert.rejects(f.confirm(p.token,[]));
    const retry=await f.retry(task.id,task.rows.filter(r=>r.status==='未执行').map(r=>r.id));
    assert.equal(retry.rows.length,1);
    await f.confirm(retry.token,[]);assert.equal(ops.length,24);
});
test('install policy: version, running, unknown, change after preview, failure does not stop others',async t=>{
    for (const [value,expected] of [['1.99','升级'],['2.0','相同版本'],['2.0.1','降级'],['v2','覆盖'],[undefined,'覆盖']]) assert.equal(version({version:value},'2'),expected);
    const {f,states,ops,add,pkg}=fixture(t); add('a');
    const apps=['equal','busy','higher','unknown','older','fail','good','changed'];
    apps.forEach(id=>pkg(id));
    states.set('a-equal',{version:'2'});states.set('a-busy',{running:true});
    states.set('a-higher',{version:'3'});states.set('a-unknown',{});states.set('a-older',{version:'1'});
    const p=await f.plan({kind:'install',ids:['a'],apps});
    states.set('a-changed',{running:true});
    const task=await f.confirm(p.token,[p.rows[2].id,p.rows[4].id]);
    assert.deepEqual(task.rows.map(x=>x.status),['已跳过','已跳过','成功','已跳过','成功','失败','成功','未执行']);
    assert.equal(ops.length,4);
    assert.equal(f.all('review').length,0);
    const report=await f.review(task.id);
    assert.equal(report.rows.length,8);
    f.manual(report.id,report.rows[6].id,true);
    assert.equal(f.get('review',report.id).rows[6].permissions,'人工通过');
});
test('latest package per combination, backup before overwrite, link only on reinstall, manual restore',async t=>{
    const {f,root,add,pkg,states}=fixture(t); add('a','key');
    pkg('editor'); f.combo('dev',['editor'],{MODE:'new'});pkg('editor','3');
    assert.equal(fs.readdirSync(root).filter(x=>x.endsWith('.pkg')).length,1);
    states.set('a-env',{MODE:'old'});
    const p=await f.plan({kind:'install',ids:['a'],combo:'dev'});
    assert.equal(p.rows[0].pkg.version,'3');
    await f.confirm(p.token,[p.rows[1].id]);
    assert.deepEqual(f.all('backup')[0].env,{MODE:'old'});
    f.offline('a');add('b','key');
    assert.equal(states.get('b-env'),undefined);
    const backup=f.snapshot().devices[0].backups[0].id;
    const restore=await f.plan({kind:'restore',ids:['b'],backup});
    await f.confirm(restore.token,[]);
    assert.deepEqual(states.get('b-env'),{MODE:'old'});
    add('c');await assert.rejects(f.plan({kind:'restore',ids:['c'],backup}));
});
test('failed server backup stops, only explicit override can proceed',async t=>{
    const {f,states,add,pkg}=fixture(t);add('a');pkg('editor');
    states.set('a-env',{K:'old'});f.combo('dev',['editor'],{K:'new'});
    const p=await f.plan({kind:'install',ids:['a'],combo:'dev'});
    f.db.exec("CREATE TRIGGER backup_failure BEFORE INSERT ON records WHEN NEW.kind='backup' BEGIN SELECT RAISE(ABORT,'full'); END;");
    const task=await f.confirm(p.token,[p.rows[1].id]);
    assert.equal(task.rows[1].status,'未执行');assert.equal(states.get('a-env').K,'old');
    const retry=await f.retry(task.id,[task.rows[1].id]);
    await f.confirm(retry.token,[retry.rows[0].id,'without-backup:'+retry.rows[0].id]);
    assert.equal(states.get('a-env').K,'new');
});
test('alert thresholds, unknown permissions, durable recovery and no automatic execution after restart',t=>{
    const {f,root,driver,add,ops}=fixture(t);add('a');
    f.thresholds({cpu:50,memory:60,diskGB:12,drops:2,minutes:1,latency:300});
    const high={ok:true,diskGB:2,cpu:70,memory:88,latency:500,permissions:false};
    f.sample('a',high,10);f.sample('a',high,60011);
    assert.equal(f.all('event').length,5);
    f.sample('a',{ok:true,permissions:null},61000);assert.equal(f.all('event').filter(e=>!e.end).length,1);
    f.sample('a',{ok:true,permissions:true},62000);
    f.offline('a',62001);f.sample('a',{ok:false},62002);f.offline('a',62003);
    f.put('task',{id:'pending',rows:[{status:'执行中'}]});
    const next=new Fleet(root,driver);
    assert.equal(next.get('task','pending').rows[0].status,'结果待核实');
    assert.equal(ops.length,0);
    assert.equal(next.all('event').length,7);next.db.close();
});
test('native response belongs to the same agent and has completed status',async()=>{
    const web={wsagents:{}}, mesh=new Mesh(web,'team');
    let msg;
    const agent=web.wsagents.a={authenticated:2,dbNodeKey:'a',dbMeshKey:'team',agentInfo:{agentId:29},send:x=>msg=JSON.parse(x)};
    const value=mesh.run(agent,'true');
    const result={responseid:msg.responseid,type:'runcommands',result:'ok\n'+msg.cmds.match(/WM_RESULT_[a-f0-9]+/)[0]+'0\n'};
    assert.ok(!mesh.reply({},result));assert.ok(mesh.reply(agent,result));assert.equal(await value,'ok');
    assert.throws(()=>fragment({'bad key':'test'}));
});
test('manual privacy check is scoped to this registration and survives measurements',t=>{
    const {f,add}=fixture(t);
    add('original','key');
    f.permission('original',false);
    f.sample('original',{ok:true,permissions:null});
    assert.ok(f.get('device','original').alerts['必要权限缺失']);
    f.permission('original',true);
    assert.ok(f.all('event')[0].end);
    f.offline('original'); add('new','key');
    assert.equal(f.get('device','new').permission,undefined);
});
test('team registration requires verified native reply, blocks same identity on a new node',async t=>{
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'wm-link-'));
    const http={post(){},get(){}};
    const web={app:http,agentapp:http,bodyParser:{json(){}},wsagents:{},db:{Get(id,fn){fn(null,[]);}}};
    const {fleet}=require('./index.cjs').attach(web,root,'team');
    t.after(()=>{web.wemini.close();fs.rmSync(root,{recursive:true});});
    const key=crypto.generateKeyPairSync('ed25519');
    const pub=Buffer.from(key.publicKey.export({format:'jwk'}).x,'base64url').toString('base64');
    function device(id) {
        const responses=[];
        const a=web.wsagents[id]={dbNodeKey:id,dbMeshKey:'team',agentInfo:{agentId:29},authenticated:2,
            close(){a.closed=true;web.wemini.disconnect(a);delete web.wsagents[id];},
            send(str){
                const {cmds,responseid}=JSON.parse(str);
                const c=cmds.match(/--identity ([a-f0-9]{64})/);
                const answer=c?pub+' '+crypto.sign(null,Buffer.from('WeMini-v8/'+c[1]),key.privateKey).toString('base64'):
                    cmds.includes(' inventory')?'600 64 13 75\nEditor':'';
                responses.push(cmds);
                const marker=cmds.match(/WM_RESULT_[a-f0-9]+/)[0];
                setImmediate(()=>web.wemini.reply(a,{type:'runcommands',responseid,result:answer+'\n'+marker+'0\n'}));
            },responses};
        return a;
    }
    const one=device('one');await web.wemini.connect(one);
    assert.ok(fleet.get('device','one').online);assert.equal(one.responses.length,3);
    one.close();
    const two=device('two');await web.wemini.connect(two);
    assert.ok(!fleet.get('device','one'));assert.ok(web.wemini.retired(one));
    assert.ok(web.wemini.nativeRemoval('two'));two.close();
    const third=device('three');await web.wemini.connect(third);
    assert.equal(third.closed,true);assert.equal(third.responses.length,1);
    assert.equal(fleet.all('device').length,0);
});
test('legacy devices and failed replacements survive until an acknowledged same-key registration',async t=>{
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'wm-old-'));
    const http={post(){},get(){}},removed=[];
    const web={app:http,agentapp:http,bodyParser:{json(){}},wsagents:{},
        db:{Get(id,fn){fn(null,[{_id:id,meshid:'team',name:'Mac mini',host:'shared'}]);},Remove(id){removed.push(id);}},
        parent:{DispatchEvent(){}},CreateNodeDispatchTargets(){}};
    const {fleet,mesh}=require('./index.cjs').attach(web,root,'team');
    t.after(()=>{web.wemini.close();fs.rmSync(root,{recursive:true});});
    const register=async(id,key)=>{
        const a=web.wsagents[id]={dbNodeKey:id,dbMeshKey:'team',agentInfo:{agentId:29},authenticated:2,
            name:'Mac mini',host:'shared',close(){web.wemini.disconnect(a);delete web.wsagents[id];}};
        mesh.identify=async()=>key;
        await web.wemini.connect(a);
        return a;
    };
    mesh.inventory=async()=>({ok:true});
    mesh.acknowledge=async()=>{};
    const legacy=await register('legacy',null);legacy.close();
    assert.ok(!web.wemini.retired(legacy));
    const first=await register('first','stable');first.close();
    mesh.acknowledge=async()=>{throw Error('no receipt');};
    const failed=await register('failed','stable');failed.close();
    assert.ok(fleet.get('device','first'));assert.deepEqual(removed,[]);
    mesh.acknowledge=async()=>{};
    await register('new','stable');
    assert.ok(removed.includes('first'));assert.ok(!removed.includes('legacy'));
    assert.ok(!web.wemini.retired(legacy));assert.ok(web.wemini.nativeRemoval('legacy'));
    assert.equal(fleet.all('blocked').length,0);
    fleet.block('new');fleet.unblock('stable');
    assert.ok(web.wemini.retired(first));
    assert.ok(!web.wemini.retired(web.wsagents.new));
});
test('office entrance waits for both Wi-Fi addresses, stops on reassignment and recovers',()=>{
    const {officeLink}=require('../packaging/lan6/team.cjs');
    const local={family:'IPv6',address:'fe80::101',scopeid:7};
    const v4={family:'IPv4',address:'192.0.2.120'};
    const select=nics=>officeLink('en1',v4.address,nics);
    assert.equal(select({}),undefined);
    assert.equal(select({en1:[local],en0:[v4]}),undefined);
    assert.equal(select({en1:[v4]}),undefined);
    assert.equal(select({en1:[v4,local]}),local);
    assert.equal(select({en1:[{...v4,address:'192.0.2.125'},local]}),undefined);
    assert.equal(select({en1:[local,v4]}),local);
});
