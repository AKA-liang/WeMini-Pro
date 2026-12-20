'use strict';
// Compile with -D TRANSPORT_TEST in a private build directory. Only loopback endpoints are used.
const net = require('node:net'), fs = require('node:fs'), vm = require('node:vm');
const {once} = require('node:events'), {spawn} = require('node:child_process');
const assert = require('node:assert/strict');
const {randomUUID,randomBytes,createHash} = require('node:crypto');
const {setTimeout:wait} = require('node:timers/promises');
const source=fs.readFileSync(process.argv[2],'utf8');
const i=source.indexOf('obj.DAIPC._daipc = [];'),j=source.indexOf('// Send current sessions to registered apps',i);
assert(i>0 && j>i);
const DAIPC=net.createServer(), mesh={ConnectedServer:'wss://127.0.0.1:18447/agent.ashx',SendCommand(){}};
vm.runInNewContext(source.slice(i,j),{
    obj:{DAIPC},Buffer,mesh,tunnelUserCount:{desktop:{}},meshServerConnectionState:1,amt:null,
    require(name){assert.equal(name,'MeshAgent');return mesh;},removeRegisteredApp(){}
});
let child,port;
const sockets=new Set();
const endpoint=net.createServer(socket=>{
    sockets.add(socket);socket.on('error',()=>{});socket.on('close',()=>sockets.delete(socket));
});
function state(){try{return JSON.parse(fs.readFileSync('state.json','utf8'));}catch{return {};}}
async function until(fn,label,timeout=6000) {
    for(let t=Date.now(); Date.now()-t<timeout;){
        if (child?.exitCode!=null) throw Error('client stopped '+child.exitCode);
        if (fn()) return;
        await wait(40);
    }
    throw Error(label+' '+JSON.stringify(state()));
}
function acknowledge(){fs.writeFileSync('test.receipt',randomUUID()+'\n');}
async function start() {
    fs.rmSync('test.port',{force:true});
    child=spawn('../transport-test',[],{env:{...process.env,TEST_PORT:String(endpoint.address().port)},stdio:'inherit'});
    await until(()=>fs.existsSync('test.port'),'listener missing');
    port=Number(fs.readFileSync('test.port'));
    await wait(700);
}
async function connect() {
    const before=new Set(sockets);
    const client=net.connect(port,'127.0.0.1');client.on('error',()=>{});
    const message=randomBytes(24);client.write(message);
    await until(()=>[...sockets].some(s=>!before.has(s)),'peer missing');
    const server=[...sockets].find(s=>!before.has(s));
    const [hello]=await once(server,'data');
    assert.deepEqual(hello,message);
    return [client,server];
}
async function transfer(from,to) {
    const bytes=randomBytes(16*1024*1024);
    const digest=createHash('sha256');
    const received=new Promise((resolve,reject)=>{
        let count=0;
        function read(chunk) {
            digest.update(chunk);count+=chunk.length;
            if(count===bytes.length){to.off('data',read);resolve();}
        }
        to.on('data',read);to.once('close',()=>reject(Error('short read '+count)));
    });
    from.write(bytes);
    await received;
    assert.equal(digest.digest('hex'),createHash('sha256').update(bytes).digest('hex'));
}
async function run(){
    DAIPC.listen('./test.sock');await once(DAIPC,'listening');
    endpoint.listen(0,'127.0.0.1');await once(endpoint,'listening');
    fs.mkdirSync('requests');
    acknowledge();await start();
    // Drop two consecutive registration attempts without ever issuing a receipt.
    const [,first]=await connect();
    first.destroy();
    await until(()=>state().failures===1,'first failure missing');
    await wait(Math.max(0,1000*state().due-Date.now()+150));
    const [,second]=await connect();
    second.destroy();
    await until(()=>state().failures===2,'automatic retry missing');
    const blocked=net.connect(port,'127.0.0.1');blocked.on('error',()=>{});
    await until(()=>blocked.destroyed,'another attempt was not blocked');
    fs.writeFileSync('requests/reconnect','');
    await until(()=>state().failures===0,'manual reconnect not accepted');
    console.log('PASS initial failure, one automatic retry, stop, manual reconnect');
    const [client,server]=await connect();
    await wait(2400);assert.equal(state().online,false,'stale receipt');
    acknowledge();
    await until(()=>state().online,'no registration');
    console.log('PASS current receipt required, native MeshCore local status, IPv4 fallback');
    const [files,peer]=await connect();
    await transfer(files,peer);await transfer(peer,files);
    files.destroy();await wait(350);
    assert.equal(state().failures,0);
    console.log('PASS concurrent secondary link, 16 MiB in both directions with SHA-256');
    server.destroy();client.destroy();
    await until(()=>state().failures===1,'disconnect not detected');
    const due=state().due;
    const early=net.connect(port,'127.0.0.1');early.on('error',()=>{});
    await until(()=>early.destroyed,'retry before deadline');
    child.kill(); await once(child,'exit');
    await start();assert.equal(state().due,due);
    await wait(Math.max(0,1000*due-Date.now()+150));
    const [after]=await connect();await wait(1400);assert.equal(state().online,false);
    acknowledge();await until(()=>state().online,'reconnect failed');
    assert.equal(state().failures,0);
    console.log('PASS short interruption, 10s retry, persisted delay and new receipt after process restart');
    after.destroy();
}
const watchdog=setTimeout(()=>{child?.kill();process.exit(2);},45000);
run().then(()=>{process.exitCode=0;},e=>{console.error(e);process.exitCode=1;}).finally(()=>{
    clearTimeout(watchdog);child?.kill();for(const s of sockets)s.destroy();DAIPC.close();endpoint.close();
});
