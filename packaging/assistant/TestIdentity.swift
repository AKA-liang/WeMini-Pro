import Foundation

@main struct TestIdentity {
    static func main() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at:directory,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        defer { try? FileManager.default.removeItem(at:directory) }
        for file in ["first","first","second"] {
            let url = directory.appendingPathComponent(file)
            try identityAction(["--init-identity"],keyFile:url)
            try identityAction(["--identity",CommandLine.arguments[1]],keyFile:url)
        }
    }
}
