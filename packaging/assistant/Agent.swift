import Foundation
import Darwin
import CryptoKit
import IOKit

let agentPath = "/usr/local/mesh_services/meshagent/meshagent/meshagent"
let channelPath = "/usr/local/mesh_services/meshagent/meshagent/DAIPC"
enum Stage: String { case starting, waiting, ready, failed }
struct Snapshot {
    var stage: Stage = .starting
    var detail = "正在连接本机管理服务…"
    var desktop = false
    var connected = false
}

func deviceID() -> String {
    let entry = IOServiceGetMatchingService(kIOMainPortDefault, IOServiceMatching("IOPlatformExpertDevice"))
    if entry != 0 {
        defer { IOObjectRelease(entry) }
        if let raw = IORegistryEntryCreateCFProperty(entry, "IOPlatformUUID" as CFString, kCFAllocatorDefault, 0)?.takeRetainedValue() as? String, !raw.isEmpty {
            return "WM-" + SHA256.hash(data: Data(("WeMini/" + raw).utf8)).prefix(5).map { String(format:"%02X", $0) }.joined()
        }
    }
    return "WM-UNKNOWN"
}

// MeshCentral 1.3.2 agents/meshcore.js, DAIPC. Length includes the four-byte prefix.
final class AgentChannel {
    typealias Message = [String:Any]
    private var fd: Int32 = -1
    private var registration = ""
    private var active = false
    private var desktop = false
    enum Fault: Error { case unavailable, malformed, timeout }
    deinit { closeChannel() }
    func closeChannel() {
        if fd >= 0 { Darwin.close(fd) }
        fd = -1
        registration = ""
        active = false
        desktop = false
    }
    func openChannel(_ path:String) throws {
        fd = socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { throw Fault.unavailable }
        var flag:Int32 = 1
        var limit = timeval(tv_sec: 2, tv_usec: 0)
        guard setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &flag, 4) == 0,
              setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &limit, socklen_t(MemoryLayout<timeval>.size)) == 0,
              setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &limit, socklen_t(MemoryLayout<timeval>.size)) == 0
        else { throw Fault.unavailable }
        var a = sockaddr_un()
        a.sun_family = sa_family_t(AF_UNIX)
        let bytes = path.utf8CString
        guard bytes.count <= MemoryLayout.size(ofValue: a.sun_path) else { throw Fault.malformed }
        a.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
        withUnsafeMutableBytes(of: &a.sun_path) { buf in
            for i in bytes.indices { buf[i] = UInt8(bitPattern:bytes[i]) }
        }
        let ok = withUnsafePointer(to:&a) { ptr in
            ptr.withMemoryRebound(to:sockaddr.self,capacity:1) {
                Darwin.connect(fd,$0,socklen_t(MemoryLayout<sockaddr_un>.size))
            }
        }
        guard ok == 0 else { throw Fault.unavailable }
    }
    private func readCount(_ total:Int) throws -> Data {
        var result = Data(count:total)
        try result.withUnsafeMutableBytes { (buf:UnsafeMutableRawBufferPointer) in
            var i = 0
            while i < total {
                let n = Darwin.read(fd,buf.baseAddress!.advanced(by:i),total-i)
                if n < 0 && errno == EINTR { continue }
                guard n > 0 else { throw Fault.timeout }
                i += n
            }
        }
        return result
    }
    private func request(_ message: Message, expect:String) throws -> Message {
        let data = try JSONSerialization.data(withJSONObject:message)
        var size = UInt32(data.count+4).littleEndian
        var frame = Data(bytes:&size,count:4)
        frame.append(data)
        try frame.withUnsafeBytes { buf in
            var i = 0
            while i < buf.count {
                let n = Darwin.write(fd,buf.baseAddress!.advanced(by:i),buf.count-i)
                if n < 0 && errno == EINTR { continue }
                guard n > 0 else { throw Fault.timeout }
                i += n
            }
        }
        for _ in 0..<16 {
            let header = try readCount(4)
            let count = Int(header.withUnsafeBytes { $0.loadUnaligned(as:UInt32.self).littleEndian })
            guard (6...65536).contains(count),
                  let reply = try JSONSerialization.jsonObject(with:readCount(count-4)) as? Message,
                  let cmd = reply["cmd"] as? String else { throw Fault.malformed }
            if cmd == "serverstate" {
                active = (reply["value"] as? Int ?? 0) != 0
                if !active { registration = "" }
            }
            if cmd == "sessions" {
                let info = reply["sessions"] as? Message
                let counts = info?["desktop"] as? [String:Int] ?? [:]
                desktop = counts.values.contains { $0 > 0 }
            }
            if cmd == expect { return reply }
        }
        throw Fault.malformed
    }
    private func register(_ label:String) throws {
        _ = try request(["cmd":"register","value":label],expect:"serverstate")
        registration = active ? label : ""
    }
    // Called on a single serial queue. No requests for remote control or for the user's files.
    func inspect(path:String=channelPath, expected:String, id:String, verified:Bool, expired:Bool, setupFinished:Bool=false) -> Snapshot {
        do {
            if fd < 0 { try openChannel(path) }
            if registration.isEmpty { try register("\(id) starting") }
            let query = try request(["cmd":"query","value":"connection"],expect:"query")
            let url = query["result"] as? String ?? ""
            _ = try request(["cmd":"sessions"], expect:"sessions")
            let connected = active && Self.matches(url,expected)
            let stage:Stage = connected ? (verified ? .ready : .waiting) : (expired ? .failed : .starting)
            // Finishing the local wizard does not prove desktop control.
            let status = connected && setupFinished && !verified ? "online" : stage.rawValue
            let label = "\(id) \(status)"
            if registration != label && active { try register(label) }
            if !connected {
                let why = active && !url.isEmpty ? "管理地址不一致，请联系管理员核对安装包。" : "尚未连上管理端，请检查网络和设备接入范围。"
                return Snapshot(stage:stage, detail:why)
            }
            return Snapshot(stage:stage,detail:"已连接到指定的 WeMini 管理端",desktop:desktop,connected:true)
        } catch {
            closeChannel()
            return Snapshot(stage:expired ? .failed : .starting,detail:expired ? "未收到 MeshAgent 回执，请检查后台服务和接入范围。" : "正在等待管理服务响应…")
        }
    }
    static func matches(_ actual:String,_ expected:String) -> Bool {
        guard let a = URL(string:actual), let e = URL(string:expected), let host=e.host else { return false }
        return a.scheme=="wss" && a.host==host && a.port==e.port && a.path==e.path
    }
}
