// Run next to the staged client on a Mac. Exercise the upstream DAIPC handlers
// with a local socket and simulated MeshAgent native connection/session state.
const fs = require('node:fs'), net = require('node:net'), vm = require('node:vm');
const assert = require('node:assert/strict');
const {execFile} = require('node:child_process');
const source = fs.readFileSync(process.argv[2], 'utf8');
const start = source.indexOf('obj.DAIPC._daipc = [];');
const end = source.indexOf('// Send current sessions to registered apps', start);
assert(start > 0 && end > start);
const DAIPC = net.createServer(), labels = [], tunnelUserCount = {desktop:{}};
const mesh = {ConnectedServer:'wss://192.0.2.120:8444/agent.ashx', SendCommand(message) {
  assert.equal(message.type,'app');
  const name = Object.keys(message.value)[0];
  labels.push(name);
  if (name.endsWith(' waiting')) tunnelUserCount.desktop.operator = 1;
}};
vm.runInNewContext(source.slice(start,end), {
  obj:{DAIPC}, Buffer, mesh, tunnelUserCount, meshServerConnectionState:1, amt:null,
  require(name){assert.equal(name,'MeshAgent');return mesh;}, removeRegisteredApp(){}
});
const path = process.cwd() + '/test-' + process.pid;
DAIPC.listen(path, () => execFile('./CheckChannel',[path],{timeout:20000},(err,out,stderr)=>{
  DAIPC.close();
  if (err) throw Error(stderr.slice(0,600) || err.message);
  assert.deepEqual(labels,['starting','waiting','ready','failed'].map(s=>'WM-0123456789 '+s));
  console.log(out.trim(),'and app status updates passed');
}));
