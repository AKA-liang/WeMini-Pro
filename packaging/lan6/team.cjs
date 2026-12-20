'use strict';
const net = require('node:net');
const os = require('node:os');

function allowed(address, port, iface, scope, admin) {
    const [ip, zone] = (address || '').split('%');
    if (!net.isIPv6(ip) || !ip.startsWith('fe80:') ||
        (zone && zone !== iface && zone !== String(scope))) return false;
    return port === 8443 ? ip === admin : port === 8444;
}

// Never forward to the previous DHCP address once it no longer belongs to this host.
function officeLink(iface,backend,addresses=os.networkInterfaces()) {
    const list=addresses[iface] || [];
    if (!list.some(n=>n.family==='IPv4' && n.address===backend)) return;
    return list.find(n=>n.family==='IPv6' && n.address.startsWith('fe80:'));
}

// Wait for the office Wi-Fi address after a cold boot. Leave a crashed process stopped.
function serve(iface, backend, admin) {
    if (backend !== '192.0.2.120' || !net.isIPv6(admin)) throw Error('Invalid office network');
    let current;
    let servers = [];
    function refresh() {
        const nic = officeLink(iface,backend);
        const host = nic && nic.address.split('%')[0] + '%' + iface;
        if (host === current) return;
        for (const server of servers) server.close();
        current = host;
        if (!host) { servers = []; return; }
        servers = [8443,8444].map(port => net.createServer({pauseOnConnect:true}, socket => {
            if (!allowed(socket.remoteAddress,port,iface,nic.scopeid,admin) ||
                officeLink(iface,backend)?.address !== nic.address) return socket.destroy();
            const upstream = net.connect({host:backend,port,family:4,localAddress:backend});
            function stop() { upstream.destroy(); socket.destroy(); }
            for (const stream of [socket,upstream]) {
                stream.on('error',stop).once('close',stop);
                stream.setKeepAlive(true,15000).setNoDelay(true);
            }
            upstream.setTimeout(8000,stop);
            upstream.once('connect',() => {
                upstream.setTimeout(0);
                socket.pipe(upstream).pipe(socket);
            });
        }).listen({host,port,ipv6Only:true}));
    }
    refresh();
    setInterval(refresh,5000);
}
if (require.main === module) serve(...process.argv.slice(2));
module.exports = {allowed,officeLink};
