const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const source = fs.readFileSync(__dirname+'/../../frontend/custom.js','utf8');
const start = source.indexOf('function onboardingStatus(');
const end = source.indexOf('function refresh()',start);
assert(start>0 && end>start);
let badge;
const node = {conn:1,sessions:{}};
const window = {getNodeFromId(id){assert.equal(id,'node//test');return node;}};
const document = {createElement(){return {remove(){badge=null;}};}};
const render = vm.runInNewContext(source.slice(start,end)+';renderOnboarding',{window,document});
const title = {parentElement:{querySelector(){return badge;},append(el){badge=el;}}};
function show(app, expected){
  node.sessions.app=app;
  render(title,{value:'devid_node//test'});
  assert.equal(badge?.textContent || '',expected);
}
show({Other:1},'');
show({'WM-AB12345678 starting':1},'连接中 · WM-AB12345678');
show({'WM-AB12345678 waiting':1},'首次设置中 · WM-AB12345678');
show({'WM-AB12345678 online':1},'已连接 · WM-AB12345678');
show({'WM-AB12345678 ready':1},'已就绪 · WM-AB12345678');
show({'WM-AB12345678 ready':0},'');
show({'WM-AB12345678 failed':1},'连接中断 · WM-AB12345678');
node.conn=0;
show({'WM-AB12345678 ready':1},'');
console.log('Device card status checks passed');
