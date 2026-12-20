import AppKit
#if LAN6
import CoreWLAN
private let setupHeight: CGFloat = 400
private let serverURL = "wss://127.0.0.1:18447/agent.ashx"
private func wifiIPv6() -> String? {
    guard let nic = CWWiFiClient.shared().interface()?.interfaceName else { return nil }
    var head: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&head) == 0, let first = head else { return nil }
    defer { freeifaddrs(first) }
    var entry: UnsafeMutablePointer<ifaddrs>? = first
    while let item = entry?.pointee {
        entry = item.ifa_next
        guard String(cString:item.ifa_name) == nic, let sa = item.ifa_addr,
              sa.pointee.sa_family == AF_INET6 else { continue }
        var name = [CChar](repeating:0,count:Int(NI_MAXHOST))
        if getnameinfo(sa,socklen_t(sa.pointee.sa_len),&name,socklen_t(name.count),nil,0,NI_NUMERICHOST) == 0,
           let host = String(cString:name).split(separator:"%").first, host.hasPrefix("fe80:") {
            return String(host)
        }
    }
    return nil
}
#else
private let setupHeight: CGFloat = 368
private let serverURL = "wss://192.0.2.120:8444/agent.ashx"
#endif

// A per-user preference controls only the window, never the system permissions.
struct FirstRun {
    let defaults: UserDefaults
    #if TEAM8
    private var key:String {
        let date = try? FileManager.default.attributesOfItem(atPath:agentPath)[.creationDate] as? Date
        return "lanSetup.finished." + String(date?.timeIntervalSince1970 ?? 0)
    }
    #else
    private let key = "lanSetup.finished"
    #endif
    var finished: Bool { defaults.bool(forKey: key) }
    func finish() { defaults.set(true, forKey: key) }
    func showOnLaunch(login: Bool) -> Bool { !login || !finished }
}

@main
final class TeamSetup: NSObject, NSApplicationDelegate {
    static func main() {
        let app = NSApplication.shared
        let controller = TeamSetup()
        app.setActivationPolicy(.accessory)
        app.delegate = controller
        withExtendedLifetime(controller) { app.run() }
    }

    private let setup = FirstRun(defaults: .standard)
    private let id = deviceID()
    private let service = AgentChannel()
    private let queue = DispatchQueue(label: "com.wemini.lan.status")
    private let status = NSTextField(labelWithString: "正在连接公司内网…")
    private let window = NSWindow(contentRect: NSRect(x:0,y:0,width:560,height:setupHeight),
                                  styleMask:[.titled,.closable,.miniaturizable],
                                  backing:.buffered, defer:false)
    private let item = NSStatusBar.system.statusItem(withLength:NSStatusItem.squareLength)
    private var activity: NSObjectProtocol?
    private var pending = false
    private var timer: Timer?
    private var started = Date()
    private var wasConnected = false

    func applicationDidFinishLaunching(_ notification:Notification) {
        guard getuid() >= 500 else { NSApp.terminate(nil); return }
        activity = ProcessInfo.processInfo.beginActivity(options:[.idleSystemSleepDisabled],
            reason:"保持 WeMini 可连接，允许显示器休眠。")
        item.button?.image = NSImage(systemSymbolName:"desktopcomputer",accessibilityDescription:"WeMini")
        let menu = NSMenu()
        menu.addItem(withTitle:"打开 WeMini · "+id,action:#selector(show),keyEquivalent:"").target = self
        #if TEAM8
        menu.addItem(withTitle:"显示安装日志",action:#selector(logs),keyEquivalent:"").target = self
        #endif
        menu.addItem(withTitle:"退出向导并恢复自动睡眠",action:#selector(quit),keyEquivalent:"").target = self
        item.menu = menu
        build()
        if setup.showOnLaunch(login:CommandLine.arguments.contains("--login")) { show() }
        refresh()
        timer = Timer.scheduledTimer(withTimeInterval:5,repeats:true) { [weak self] _ in self?.refresh() }
    }
    func applicationShouldHandleReopen(_ sender:NSApplication,hasVisibleWindows flag:Bool)->Bool {
        show()
        return true
    }
    func applicationWillTerminate(_ notification:Notification) {
        timer?.invalidate()
        if let activity = activity { ProcessInfo.processInfo.endActivity(activity) }
    }
    @objc private func quit() { NSApp.terminate(nil) }
    @objc private func show() {
        NSApp.activate(ignoringOtherApps:true)
        window.makeKeyAndOrderFront(nil)
        refresh()
    }
    @objc private func finish() {
        setup.finish()
        window.orderOut(nil)
        refresh()
    }
    @objc private func permission(_ sender:NSButton) {
        let pane = sender.tag == 0 ? "Privacy_ScreenCapture" : "Privacy_Accessibility"
        if let url=URL(string:"x-apple.systempreferences:com.apple.preference.security?"+pane),
           NSWorkspace.shared.open(url) { return }
        NSWorkspace.shared.open(URL(fileURLWithPath:"/System/Applications/System Settings.app"))
    }
    @objc private func locate() {
        NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath:agentPath)])
    }
    #if TEAM8
    private var retryButton:NSButton!
    @objc private func logs() {
        NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath:"/var/log/wemini-install.log")])
    }
    @objc private func retry() {
        let path = manualRequest
        if FileManager.default.createFile(atPath:path,contents:Data(),attributes:nil) {
            retryButton.isEnabled = false
            started = Date()
            status.stringValue = "正在重新连接…"
        } else { status.stringValue = "未能提交重连请求，请联系管理员。" }
    }
    #endif
    private func refresh() {
        if pending { return }
        pending = true
        let finished = setup.finished
        let expired = Date().timeIntervalSince(started) >= 45
        queue.async {
            let current = self.service.inspect(expected:serverURL,
                id:self.id,verified:false,expired:expired,setupFinished:finished)
            DispatchQueue.main.async {
                self.pending = false
                if current.connected != self.wasConnected { self.started = Date() }
                self.wasConnected = current.connected
                #if TEAM8
                let retry = readState()
                self.retryButton.isHidden = current.connected || retry?.stopped != true || retry?.registered == true
                self.retryButton.isEnabled = !self.retryButton.isHidden
                let accepted = current.connected && retry?.online == true
                var text = accepted ? "已登记，已连接公司内网" : "正在连接并核对设备登记…"
                self.status.textColor = accepted ? .systemGreen : .secondaryLabelColor
                if !current.connected, let r = retry {
                    if r.stopped {
                        text = r.registered ? "已连续重试九次。下次开机后再连接。" : "暂未连上，请检查公司网络，点「重新连接」。"
                    } else if r.due > Date().timeIntervalSince1970 {
                        text = "连接中断，下一次尝试时间 " + DateFormatter.localizedString(from:Date(timeIntervalSince1970:r.due),dateStyle:.none,timeStyle:.medium)
                    }
                }
                #else
                let text = current.connected ? "已连接公司内网" :
                    (current.stage == .failed ? "暂未连接，请检查公司网络。系统会自动重试。" : "正在连接公司内网…")
                self.status.textColor = current.connected ? .systemGreen : .secondaryLabelColor
                #endif
                self.status.stringValue = text
                self.item.button?.toolTip = self.id+" · "+text
            }
        }
    }
    private func build() {
        window.title = "WeMini · 团队设备管理"
        window.isReleasedWhenClosed = false
        window.center()
        let root = window.contentView!
        func place(_ view:NSView,_ x:CGFloat,_ y:CGFloat,_ width:CGFloat,_ height:CGFloat) {
            view.frame = NSRect(x:x,y:setupHeight-y-height,width:width,height:height)
            root.addSubview(view)
        }
        func text(_ value:String,_ y:CGFloat,_ size:CGFloat=13,_ bold:Bool=false) {
            let label = NSTextField(labelWithString:value)
            label.font = .systemFont(ofSize:size,weight:bold ? .semibold : .regular)
            if !bold { label.textColor = .secondaryLabelColor }
            place(label,26,y,508,size+8)
        }
        @discardableResult func button(_ name:String,_ action:Selector,_ y:CGFloat)->NSButton {
            let button = NSButton(title:name,target:self,action:action)
            button.bezelStyle = .rounded
            place(button,409,y,128,32)
            return button
        }
        text("设置远程协助",16,23,true)
        let number = NSTextField(labelWithString:id)
        number.font = .monospacedSystemFont(ofSize:12,weight:.medium)
        number.alignment = .right
        place(number,334,24,196,20)
        place(status,26,53,508,21)
        #if TEAM8
        retryButton = button("重新连接",#selector(retry),352)
        retryButton.isHidden = true
        text("安装日志位于 /var/log/wemini-install.log",358,11)
        #elseif LAN6
        if let ip = wifiIPv6() { text("测试机 Wi-Fi · " + ip,356,11) }
        #endif
        text("请在下列两项设置中允许 meshagent。",87,14,true)
        text("1   屏幕录制",127,15,true)
        text("让团队管理员查看这台 Mac 的屏幕。",151)
        button("打开设置",#selector(permission(_:)),131).tag = 0
        text("2   辅助功能",188,15,true)
        text("让团队管理员操作键盘和鼠标。",212)
        button("打开设置",#selector(permission(_:)),192).tag = 1
        text("找不到 meshagent？将它从访达拖入权限列表。",255)
        button("在访达中显示",#selector(locate),248)
        let line=NSBox()
        line.boxType = .separator
        place(line,26,287,508,1)
        text("设置后自动连接。可从菜单栏重新打开。",307)
        text("登录期间防休眠，显示器仍可关闭。",328,12)
        button("完成",#selector(finish),307).bezelColor = .controlAccentColor
    }
}
