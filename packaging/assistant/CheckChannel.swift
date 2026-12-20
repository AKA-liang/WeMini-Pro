import Foundation

@main struct CheckChannel {
    static func main() throws {
        let cfg = try String(contentsOfFile:"meshagent.msh",encoding:.utf8)
        let server = cfg.components(separatedBy:.newlines).first { $0.hasPrefix("MeshServer=") }.map { String($0.dropFirst(11)) }!
        precondition(server == "wss://192.0.2.120:8444/agent.ashx")
        let client = AgentChannel()
        let id = "WM-0123456789"
        let path = CommandLine.arguments[1]
        func test(_ expected:String, _ verified:Bool) -> Snapshot {
            client.inspect(path:path,expected:expected,id:id,verified:verified,expired:true)
        }
        precondition(client.inspect(path:"./absent",expected:server,id:id,verified:true,expired:true).stage == .failed)
        let waiting = test(server,false)
        precondition(waiting.stage == .waiting && waiting.connected && !waiting.desktop)
        let remote = test(server,false)
        precondition(remote.stage == .waiting && remote.desktop)
        let ready = test(server,true)
        precondition(ready.stage == .ready && ready.connected)
        let wrong = test("wss://invalid.example:8444/agent.ashx",true)
        precondition(!wrong.connected && wrong.stage == .failed)
        client.closeChannel()
        print("AgentChannel checks passed")
    }
}
