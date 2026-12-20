'use strict';
// Browser connects to its own loopback. TLS stays between browser and WeMini.
const net = require('node:net');
const os = require('node:os');
const tls = require('node:tls');
const {spawn} = require('node:child_process');
const endpoint = 'https://127.0.0.1:8443/';
const mine = Object.values(os.networkInterfaces()).flat().find(n =>
    n.family === 'IPv6' && n.address.split('%')[0] === 'fe80::15');
function fail(reason) {
    console.error(reason);
    process.exit(1);
}
if (!mine?.scopeid) fail('请检查这台 Windows 电脑是否已连接测试用的办公 Wi-Fi。');
const host = 'fe80::120%' + mine.scopeid;
const peer = {host,port:8443,family:6};
const pin = (process.env.WEMINI_CERT_SHA256 || '').replaceAll(':','').toUpperCase();
if (!/^[0-9A-F]{64}$/.test(pin)) throw Error('请设置已核实的 WEMINI_CERT_SHA256 证书指纹');
const portal = net.createServer({pauseOnConnect:true}, browser => {
    const remote = net.connect(peer);
    const stop = () => { remote.destroy(); browser.destroy(); };
    for (const stream of [browser,remote]) {
        stream.on('error',stop);
        stream.on('close',stop);
        stream.setKeepAlive(true,15000);
        stream.setNoDelay(true);
    }
    remote.setTimeout(8000,stop);
    remote.once('connect', () => {
        remote.setTimeout(0);
        browser.pipe(remote).pipe(browser);
    });
});
portal.on('error',e => fail(e.code === 'EADDRINUSE' ?
    '本机端口已使用。请检查是否已经打开了测试窗口。' : '无法打开本机入口，错误代码 ' + e.code));
portal.listen(8443,'127.0.0.1', () => {
    // No application data is sent by this probe. A browser performs its own TLS checks.
    const probe = tls.connect({host:'127.0.0.1',port:8443,rejectUnauthorized:false});
    probe.on('error',() => fail('旧 Mac 暂时不可达，请检查办公 Wi-Fi 和测试服务。'));
    probe.setTimeout(9000,() => fail('旧 Mac 连接超时。'));
    probe.once('secureConnect',() => {
        const verified = probe.getPeerCertificate().fingerprint256?.replaceAll(':','') === pin;
        probe.destroy();
        if (!verified) fail('服务器证书与旧 Mac 不符，已停止。');
        console.log('已核对旧 Mac 的证书。IPv6 测试入口',endpoint);
        console.log('使用期间请保留此窗口。关闭窗口即可结束测试连接。');
        if (!process.argv.includes('--check')) {
            spawn('explorer.exe',[endpoint],{stdio:'ignore',windowsHide:true}).unref();
        }
    });
});
