import Foundation
import Network

@main enum Network8 {
    static func main() throws {
        if CommandLine.arguments.count > 1 {
            try identityRequest(Array(CommandLine.arguments.dropFirst()))
            return
        }
        var size = 128
        var bytes = [CChar](repeating:0,count:size)
        guard sysctlbyname("kern.bootsessionuuid",&bytes,&size,nil,0) == 0 else { exit(1) }
        let gateway = Gateway(boot:String(cString:bytes))
        try gateway.start()
        dispatchMain()
    }
}

// One control connection owns the retry budget. Desktop and file streams do not consume it.
final class Gateway {
    let queue = DispatchQueue(label:"com.wemini.transport")
    #if TRANSPORT_TEST
    let monitor = NWPathMonitor(requiredInterfaceType:.loopback)
    let receiptPath = "test.receipt"
    let ipcPath = "./test.sock"
    #else
    let monitor = NWPathMonitor(requiredInterfaceType:.wifi)
    let receiptPath = agentPath+".registered"
    let ipcPath = channelPath
    #endif
    var lastReceipt:UUID?
    func receipt() -> UUID? {
        guard let value = try? String(contentsOfFile:receiptPath,encoding:.utf8) else { return nil }
        return UUID(uuidString:value.trimmingCharacters(in:.whitespacesAndNewlines))
    }
    let channel = AgentChannel()
    var state:Retry
    var wifi:NWInterface?
    var control:Link?
    var streams = [UUID: Link]()
    var waiting:NWConnection?
    var listener:NWListener!
    var deadline:TimeInterval = 0
    var inspecting = false
    var now:TimeInterval { Date().timeIntervalSince1970 }
    init(boot:String) {
        state = readState() ?? Retry(boot:boot)
        state.resume(boot:boot,now:now)
        save()
    }
    func save() {
        do {
            try JSONEncoder().encode(state).write(to:stateFile,options:.atomic)
            try FileManager.default.setAttributes([.posixPermissions:0o644],ofItemAtPath:stateFile.path)
        } catch { exit(1) }
    }
    func start() throws {
        monitor.pathUpdateHandler = { path in
            #if TRANSPORT_TEST
            self.wifi = path.availableInterfaces.first { $0.type == .loopback }
            #else
            self.wifi = path.status == .satisfied ? path.availableInterfaces.first { $0.type == .wifi } : nil
            #endif
            if self.wifi == nil { self.control?.close() }
        }
        monitor.start(queue:queue)
        let params = NWParameters.tcp
        #if TRANSPORT_TEST
        params.requiredLocalEndpoint = .hostPort(host:"127.0.0.1",port:.any)
        #else
        params.requiredLocalEndpoint = .hostPort(host:"127.0.0.1",port:18447)
        #endif
        listener = try NWListener(using:params)
        listener.stateUpdateHandler = { state in
            if case .failed = state { exit(1) }
            #if TRANSPORT_TEST
            if case .ready = state, let port = self.listener.port {
                try! String(port.rawValue).write(toFile:"test.port",atomically:true,encoding:.utf8)
            }
            #endif
        }
        listener.newConnectionHandler = { source in
            if self.state.stopped || self.streams.count >= 12 { source.cancel(); return }
            if self.state.online, let nic = self.wifi {
                let link = Link(self,source,nic,false)
                self.streams[link.id] = link
                link.start()
            } else if self.control == nil && self.state.permits(self.now) {
                self.waiting = source
                self.tick()
            } else { source.cancel() }
        }
        listener.start(queue:queue)
        schedule()
    }
    func schedule() {
        queue.asyncAfter(deadline:.now()+1) { self.tick(); self.schedule() }
    }
    func tick() {
        if state.stopped {
            if !state.registered && unlink(manualRequest) == 0 {
                state.manual(); save()
            }
            return
        }
        if let link = control {
            if !state.online && now >= deadline { link.close(); return }
            guard !state.online && !inspecting else { return }
            inspecting = true
            DispatchQueue.global().async {
                let status = self.channel.inspect(path:self.ipcPath,expected:"wss://127.0.0.1:18447/agent.ashx",
                    id:deviceID(),verified:false,expired:false)
                self.queue.async {
                    self.inspecting = false
                    if self.control === link && status.connected,
                       let current = self.receipt(), current != self.lastReceipt {
                        self.state.success()
                        self.save()
                    }
                }
            }
        } else if let source = waiting, state.permits(now) {
            waiting = nil
            guard let nic = wifi else { source.cancel(); state.failed(now); save(); return }
            let link = Link(self,source,nic,true)
            lastReceipt = receipt()
            control = link
            deadline = now+45
            link.start()
        }
    }
    func ended(_ link:Link) {
        streams.removeValue(forKey:link.id)
        if control === link {
            control = nil
            state.failed(now)
            save()
            for other in Array(streams.values) { other.close() }
        }
    }
}

final class Link {
    let id = UUID()
    unowned let owner:Gateway
    let local:NWConnection
    var peer:NWConnection!
    let nic:NWInterface
    var closed = false
    var ready = false
    var usingV6 = false
    let primary:Bool
    init(_ owner:Gateway,_ local:NWConnection,_ nic:NWInterface,_ primary:Bool) {
        self.owner = owner; self.local = local; self.nic = nic; self.primary = primary
    }
    func start() {
        local.stateUpdateHandler = { [weak self] state in
            switch state { case .failed,.cancelled: self?.close(); default: break }
        }
        local.start(queue:owner.queue)
        connect(v6:primary || owner.control?.usingV6 == true)
    }
    func connect(v6:Bool) {
        usingV6 = v6
        let tcp = NWProtocolTCP.Options()
        tcp.noDelay = true; tcp.enableKeepalive = true
        tcp.keepaliveIdle = 15; tcp.keepaliveInterval = 5; tcp.keepaliveCount = 3; tcp.connectionTimeout = 5
        let params = NWParameters(tls:nil,tcp:tcp)
        params.requiredInterface = nic
        #if TRANSPORT_TEST
        let testPort = NWEndpoint.Port(rawValue:UInt16(ProcessInfo.processInfo.environment["TEST_PORT"]!)!)!
        let target = NWConnection(host:v6 ? "::1" : "127.0.0.1",port:testPort,using:params)
        #else
        let host = NWEndpoint.Host(v6 ? "fe80::120%"+nic.name : "192.0.2.120")
        let target = NWConnection(host:host,port:8444,using:params)
        #endif
        peer = target
        target.stateUpdateHandler = { [weak self,weak target] state in
            guard let self, let target, !self.closed, self.peer === target else { return }
            switch state {
            case .ready:
                self.ready = true
                self.pump(self.local,target); self.pump(target,self.local)
            case .failed,.waiting,.cancelled:
                if v6 && !self.ready { target.cancel(); self.connect(v6:false) }
                else { self.close() }
            default: break
            }
        }
        target.start(queue:owner.queue)
    }
    func close() {
        guard !closed else { return }
        closed = true; local.cancel(); peer?.cancel()
        owner.ended(self)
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
