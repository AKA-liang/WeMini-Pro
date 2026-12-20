'use strict';
// Generate an isolated overlay. This script never writes into the running MeshCentral installation.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {check}=require('./fleet.cjs');

function stage(source,out,msh) {
    const pkg=JSON.parse(fs.readFileSync(path.join(source,'package.json')));
    check(pkg.version==='1.3.2','需要复核 MeshCentral 版本');
    const config=fs.readFileSync(msh,'utf8');
    const group=/^MeshID=0x([a-f0-9]{96})$/im.exec(config)?.[1];
    check(group,'请使用团队安装包的组配置');
    const groupId='mesh//'+Buffer.from(group,'hex').toString('base64').replaceAll('+','@').replaceAll('/','$');
    const scripts={
        'webserver.js':['227d30751c6a7bd79c81feffd6e309aac9efd8de86e7a806dcbc603cebb1606a',[
            ['function setupHTTPHandlers() {',`function setupHTTPHandlers() {
            require('./wemini/index.cjs').attach(obj,require("node:path").join(parent.datapath,"wemini-team"),${JSON.stringify(groupId)});`]
        ]],
        'meshagent.js':['5671c74da342f9f09bce24240d3a9320b7cab3f0a9f94d9f52bb40f8db25aba4',[
            ['obj.pendingCompleteAgentConnection = true;', 'if (parent.wemini?.retired(obj)) { obj.close(); return; }\n        obj.pendingCompleteAgentConnection = true;'],
            ['// Remove this agent from the webserver list','parent.wemini?.disconnect(obj);\n        // Remove this agent from the webserver list'],
            ['// Route a message\n                        parent.routeAgentCommand(command, obj.domain.id, obj.dbNodeKey, obj.dbMeshKey);',
             'if (parent.wemini?.reply(obj, command)) break;\n                        parent.routeAgentCommand(command, obj.domain.id, obj.dbNodeKey, obj.dbMeshKey);'],
            ['// Sent by the agent to update agent information','setImmediate(() => parent.wemini?.connect(obj));\n                        // Sent by the agent to update agent information']
        ]],
        'meshuser.js':['a11b1ec5ffa5253767e6a143ae9068cb8e29ba27d574d57c7e7444f3abc58d21',[
            ['// Delete this node including network interface information, events and timeline',
             'if (!parent.wemini?.nativeRemoval(nodeid)) { removeDevicesDone(); return; }\n                            // Delete this node including network interface information, events and timeline']
        ]]
    };
    fs.mkdirSync(out,{mode:0o700});
    for (const [file,[hash,changes]] of Object.entries(scripts)) {
        const bytes=fs.readFileSync(path.join(source,file));
        check(crypto.createHash('sha256').update(bytes).digest('hex')===hash,file+' 已变化，停止整合');
        let text=bytes.toString().replaceAll('\r\n','\n');
        for (const [before,after] of changes) {
            check(text.split(before).length===2,'无法确定 '+file+' 接口 '+before.slice(0,26));
            text=text.replace(before,()=>after);
        }
        new (require('node:vm').Script)(text);
        fs.writeFileSync(path.join(out,file),text);
    }
    const dest=path.join(out,'wemini');
    fs.mkdirSync(dest);
    for (const file of ['index.cjs','mesh.cjs','fleet.cjs','tasks.cjs'])
        fs.copyFileSync(path.join(__dirname,file),path.join(dest,file));
    for (const ext of ['js','css']) {
        const files=['custom','team'].map(name=>fs.readFileSync(path.join(__dirname,'../frontend',name+'.'+ext),'utf8'));
        fs.writeFileSync(path.join(out,'custom.'+ext),files.join('\n'));
    }
}
if (require.main===module) stage(...process.argv.slice(2));
module.exports={stage};
