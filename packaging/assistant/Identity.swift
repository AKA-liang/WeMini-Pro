import Foundation
import CryptoKit

// The private credential stays on this Mac. Only the public key and a fresh proof leave it.
func identityRequest(_ args: [String]) throws {
    let keyFile = URL(fileURLWithPath:"/Library/Application Support/WeMini/identity.key")
    guard getuid() == 0 else { exit(1) }
    try identityAction(args,keyFile:keyFile)
}

func identityAction(_ args:[String],keyFile:URL) throws {
    if args == ["--init-identity"] && !FileManager.default.fileExists(atPath:keyFile.path) {
        umask(0o077)
        try Curve25519.Signing.PrivateKey().rawRepresentation.write(to:keyFile, options:.withoutOverwriting)
    }
    let key = try Curve25519.Signing.PrivateKey(rawRepresentation:Data(contentsOf:keyFile))
    if args == ["--init-identity"] { return }
    guard args.count == 2, args.first == "--identity", args[1].count == 64,
          args[1].allSatisfy({ $0.isHexDigit }) else { exit(1) }
    let proof = try key.signature(for:Data(("WeMini-v8/" + args[1]).utf8))
    print(key.publicKey.rawRepresentation.base64EncodedString()+" "+proof.base64EncodedString())
}
