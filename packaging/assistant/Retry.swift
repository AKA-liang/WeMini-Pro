import Foundation

struct Retry: Codable {
    static let delays = [10,30,60,900,900,900,1800,1800,1800]
    var boot: String
    var registered = false
    var failures = 0
    var due: TimeInterval = 0
    var online = false
    var stopped: Bool { failures > (registered ? Self.delays.count : 1) }

    mutating func resume(boot current:String, now:TimeInterval) {
        if current != boot {
            boot = current
            if registered { failures = 0; due = 0 }
            online = false
        } else if online { failed(now) }
    }
    mutating func success() {
        online = true; registered = true; failures = 0; due = 0
    }
    mutating func failed(_ now:TimeInterval) {
        guard !stopped else { return }
        online = false
        failures += 1
        if !stopped { due = now + Double(Self.delays[failures-1]) }
    }
    mutating func manual() {
        if stopped && !registered { failures = 0; due = 0 }
    }
    func permits(_ now:TimeInterval) -> Bool { !stopped && now >= due }
}

#if TRANSPORT_TEST
let stateFile = URL(fileURLWithPath:FileManager.default.currentDirectoryPath).appendingPathComponent("state.json")
#else
let stateFile = URL(fileURLWithPath:"/private/var/db/wemini-network/state.json")
#endif
let manualRequest = stateFile.deletingLastPathComponent().appendingPathComponent("requests/reconnect").path
func readState() -> Retry? {
    guard let data = try? Data(contentsOf:stateFile) else { return nil }
    return try? JSONDecoder().decode(Retry.self,from:data)
}
