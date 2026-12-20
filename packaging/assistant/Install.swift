import AppKit
import CryptoKit

// The app never asks for a password. macOS Installer handles administrator approval.
@main struct InstallWeMini {
    static func main() {
        let app = NSApplication.shared
        app.setActivationPolicy(.regular)
        app.activate(ignoringOtherApps:true)
        let fm = FileManager.default
        func alert(_ title:String, _ message:String, action:String? = nil) -> Bool {
            let dialog = NSAlert()
            dialog.messageText = title
            dialog.informativeText = message
            dialog.alertStyle = action == nil ? .warning : .informational
            dialog.addButton(withTitle:action ?? "知道了")
            if action != nil { dialog.addButton(withTitle:"取消").keyEquivalent = "\u{1b}" }
            return dialog.runModal() == .alertFirstButtonReturn
        }
        #if !TEAM8
        let installed = "/Applications/WeMini.app"
        if fm.fileExists(atPath:installed) || fm.fileExists(atPath:"/Library/LaunchDaemons/meshagent.plist")
            || fm.fileExists(atPath:"/usr/local/mesh_services/meshagent/meshagent") {
            _ = alert("这台 Mac 已有管理程序", "已保留原有配置。如需重新设置，请在「应用程序」中查找 WeMini。")
            return
        }
        #endif
        guard let package = Bundle.main.url(forResource:"WeMini",withExtension:"pkg"),
              let data = try? Data(contentsOf:package,options:.mappedIfSafe),
              SHA256.hash(data:data).map({String(format:"%02x",$0)}).joined() == expectedPackageHash else {
            _ = alert("安装文件不完整", "请退出并重新获取公司提供的 WeMini 安装镜像。")
            return
        }
        #if TEAM8
        let destination = "公司内网的 WeMini。换装会移除旧版管理组件并重新登记，仅保留本机识别凭证。若安装失败，请重新安装，并通过访达 ⇧⌘G 打开 /var/log/wemini-install.log 获取日志"
        #elseif LAN6
        let destination = "旧 Mac 的 WeMini（同一 Wi-Fi，IPv6 测试）"
        #else
        let destination = "公司内网的 WeMini（192.0.2.120）"
        #endif
        guard alert("为这台 Mac 设置远程协助",
            "这台 Mac 会在开机后自动连接\(destination)。管理员能运行命令和传输文件。经你授权后，还能查看屏幕和操作键盘、鼠标。\n\n请在系统安装器中确认安装，再按向导开启屏幕录制和辅助功能。",action:"打开系统安装器") else { return }
        let installer = URL(fileURLWithPath:"/System/Library/CoreServices/Installer.app")
        NSWorkspace.shared.open([package],withApplicationAt:installer,configuration:.init()) { _,error in
            DispatchQueue.main.async {
                if let error = error {
                    _ = alert("系统安装器未能打开",error.localizedDescription + "\n请保留提示截图并联系管理员。")
                }
                app.terminate(nil)
            }
        }
        app.run()
    }
}
