// Test entrance on the WeMini host. TLS and authentication stay with MeshCentral.
'use strict';
const net = require('node:net');
const os = require('node:os');
const fs = require('node:fs');
const [iface, backend, admin, clients] = process.argv.slice(2);
const link = (os.networkInterfaces()[iface] || []).find(x =>
    x.family === 'IPv6' && x.address.startsWith('fe80:'));
if (!link || !net.isIPv4(backend) || !net.isIPv6(admin)) throw Error('Check LAN settings');
const host = link.address.split('%')[0] + '%' + iface;
function allowed(address, port) {
    if (!address) return false;
    const [ip, zone] = address.split('%');
    if (zone && zone !== iface && zone !== String(link.scopeid)) return false;
    if (ip === admin) return true;
    if (port !== 8444 || !ip.startsWith('fe80:')) return false;
    try {
        return fs.readFileSync(clients, 'utf8').split(/\s+/).includes(ip);
    } catch { return false; }
}
for (const port of [8443, 8444]) {
    net.createServer({pauseOnConnect:true}, socket => {
        if (!allowed(socket.remoteAddress, port)) return socket.destroy();
        const upstream = net.connect({host:backend, port, family:4});
        const start = Date.now();
        let established = false;
        function stop() { socket.destroy(); upstream.destroy(); }
        for (const stream of [socket, upstream]) {
            stream.on('error', stop);
            stream.setKeepAlive(true, 15000);
            stream.setNoDelay(true);
        }
        socket.once('close', () => {
            stop();
            console.log(new Date().toISOString(), port, established, Date.now()-start, socket.bytesRead, socket.bytesWritten);
        });
        upstream.once('close', () => { if (!upstream.readableEnded) stop(); });
        upstream.setTimeout(8000, stop);
        upstream.once('connect', () => {
            established = true;
            upstream.setTimeout(0);
            socket.pipe(upstream).pipe(socket);
        });
    }).listen({host,port,ipv6Only:true}, () => console.log('ready',iface,port));
}
