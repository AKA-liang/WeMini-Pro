import Foundation
import Network

// The legacy agent speaks TLS on loopback. Only the existing WeMini host is
// reachable. Do not terminate TLS here or share an agent identity.
let queue = DispatchQueue(label: "com.wemini.lan6")
let monitor = NWPathMonitor(requiredInterfaceType: .wifi)
var wifi: NWInterface?
var links = [UUID: Link]()

final class Link {
    let id = UUID()
    let local: NWConnection
    let peer: NWConnection
    var closed = false
    init?(_ source: NWConnection, _ nic: NWInterface) {
        guard let ip = IPv6Address("fe80::120%" + nic.name) else { return nil }
        local = source
        let opt = NWProtocolTCP.Options()
        opt.noDelay = true
        opt.enableKeepalive = true
        opt.keepaliveIdle = 15
        opt.keepaliveInterval = 5
        opt.keepaliveCount = 3
        opt.connectionTimeout = 8
        let params = NWParameters(tls:nil, tcp:opt)
        params.requiredInterface = nic
        peer = NWConnection(host:.ipv6(ip),port:8444,using:params)
    }
    func start() {
        links[id] = self
        for c in [local,peer] {
            c.stateUpdateHandler = { [weak self] state in
                switch state {
                case .failed, .cancelled, .waiting: self?.close()
                default: break
                }
            }
            c.start(queue:queue)
        }
        pump(local,peer)
        pump(peer,local)
    }
    func close() {
        if closed { return }
        closed = true
        local.cancel()
        peer.cancel()
        links.removeValue(forKey:id)
    }
    func pump(_ input:NWConnection,_ output:NWConnection) {
        input.receive(minimumIncompleteLength:1,maximumLength:65536) { [weak self] data,_,done,error in
            guard let self, !self.closed else { return }
            guard let data, !data.isEmpty else { self.close(); return }
            output.send(content:data,completion:.contentProcessed { [weak self] err in
                guard let self, !self.closed else { return }
                if done || error != nil || err != nil { self.close() }
                else { self.pump(input,output) }
            })
        }
    }
}
monitor.pathUpdateHandler = { path in
    wifi = path.availableInterfaces.first { $0.type == .wifi }
    if path.status != .satisfied {
        wifi = nil
        for link in Array(links.values) { link.close() }
    }
}
monitor.start(queue:queue)
let params = NWParameters.tcp
params.requiredLocalEndpoint = .hostPort(host:"127.0.0.1",port:18447)
let listener = try NWListener(using:params)
listener.stateUpdateHandler = { if case .failed = $0 { exit(1) } }
listener.newConnectionHandler = { source in
    guard links.count < 8, let wifi, let link = Link(source,wifi) else { source.cancel(); return }
    link.start()
}
listener.start(queue:queue)
dispatchMain()
