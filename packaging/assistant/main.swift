import AppKit
import CryptoKit

private func label(_ text:String, _ size:CGFloat, _ weight:NSFont.Weight = .regular,
                   color:NSColor = .labelColor) -> NSTextField {
    let v = NSTextField(labelWithString:text)
    v.font = .systemFont(ofSize:size,weight:weight)
    v.textColor = color
    return v
}

private final class Setup: NSObject, NSApplicationDelegate, NSWindowDelegate {
    let id = deviceID()
    let channel = AgentChannel()
    let queue = DispatchQueue(label:"WeMini.connection")
    var server = ""
    var checkKey = ""
    var pending = false
    var start = Date()
    var state = Snapshot()
    var token:NSObjectProtocol?
    var window:NSWindow!
    var item:NSStatusItem!
    var timer:Timer?
    var challenge = ""
    let connection = label("",13)
    let badge = label("初始化中",13,.semibold,color:.systemBlue)
    let note = label("",12,color:.secondaryLabelColor)
    let prompt = label("",14,.medium)
    let field = NSTextField()
    let check = NSButton()
    let done = NSButton()
    let enroll = NSButton()
    var publicCode = ""

    func loadEnrollment() {
        guard let line = try? String(contentsOfFile:"/Library/WeMiniContinuity/enrollment.pub",encoding:.utf8) else { return }
        let fields = line.split(separator:" ")
        guard fields.count >= 2, fields[0] == "ssh-ed25519",
              let key = Data(base64Encoded:String(fields[1])), key.count == 51 else { return }
        let hex = key.suffix(32).map {String(format:"%02X",$0)}.joined()
        let check = SHA256.hash(data:key).prefix(4).map {String(format:"%02X",$0)}.joined()
        publicCode = id+" "+hex+" "+check
    }
    @objc func showEnrollment(){
        guard !publicCode.isEmpty else { return }
        let alert = NSAlert()
        alert.messageText = "登记这台 Mac"
        alert.informativeText = "发给公司管理员核对，可复制或拍下此窗口。登记码只含设备编号和公钥。登记完成后会自动连接。"
        let pieces = publicCode.split(separator:" ").map(String.init)
        let key = pieces[1]
        let text = label(pieces[0]+"    核对码 "+pieces[2]+"\n"+key.prefix(32)+"\n"+key.suffix(32),16)
        text.font = .monospacedSystemFont(ofSize:17, weight:.medium)
        text.maximumNumberOfLines = 3
        text.isSelectable = true
        text.frame = NSRect(x:0,y:0,width:398,height:78)
        alert.accessoryView = text
        alert.addButton(withTitle:"复制登记码")
        alert.addButton(withTitle:"关闭")
        if alert.runModal() == .alertFirstButtonReturn {
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(publicCode,forType:.string)
        }
    }

    var verified:Bool {
        get { !checkKey.isEmpty && UserDefaults.standard.bool(forKey:checkKey) }
        set { if !checkKey.isEmpty { UserDefaults.standard.set(newValue,forKey:checkKey) } }
    }

    func applicationDidFinishLaunching(_ notification:Notification) {
        guard getuid() >= 500 else { NSApp.terminate(nil); return }
        let config = (try? String(contentsOfFile:agentPath+".msh",encoding:.utf8)) ?? ""
        server = config.components(separatedBy:.newlines)
            .first(where:{$0.hasPrefix("MeshServer=")}).map{String($0.dropFirst(11))} ?? ""
        if let binary = try? Data(contentsOf:URL(fileURLWithPath:agentPath),options:.mappedIfSafe),
           !config.isEmpty, !server.isEmpty {
            var hash = SHA256()
            hash.update(data:binary)
            hash.update(data:Data((config+id).utf8))
            checkKey = "verified." + hash.finalize().prefix(12).map{String(format:"%02x",$0)}.joined()
        }
        token = ProcessInfo.processInfo.beginActivity(options:[.idleSystemSleepDisabled],
            reason:"WeMini 在登录期间保持 Mac 可供远程管理，显示器仍可休眠。")
        item = NSStatusBar.system.statusItem(withLength:NSStatusItem.squareLength)
        item.button?.image = NSImage(systemSymbolName:"desktopcomputer",accessibilityDescription:"WeMini")
        let menu = NSMenu()
        menu.addItem(withTitle:"打开 WeMini · "+id,action:#selector(show),keyEquivalent:"").target = self
        menu.addItem(withTitle:"退出向导并恢复自动睡眠",action:#selector(exitSetup),keyEquivalent:"").target = self
        item.menu = menu
        if server == "wss://127.0.0.1:18445/agent.ashx" { loadEnrollment() }
        build()
        if !verified || !CommandLine.arguments.contains("--login") { show() }
        refresh()
        timer = Timer.scheduledTimer(withTimeInterval:3,repeats:true){[weak self] _ in self?.refresh()}
    }
    func applicationShouldHandleReopen(_ sender:NSApplication,hasVisibleWindows flag:Bool)->Bool {
        show(); return true
    }
    func applicationWillTerminate(_ notification:Notification) {
        if let token = token { ProcessInfo.processInfo.endActivity(token) }
    }
    @objc func exitSetup(){ NSApp.terminate(nil) }
    @objc func show(){
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
        refresh()
    }
    @objc func hide(){ window.orderOut(nil) }
    @objc func retry(){
        if verified && state.connected { verified = false; challenge = "" }
        start = Date()
        refresh()
    }
    @objc func permission(_ sender:NSButton) {
        let panels = ["Privacy_ScreenCapture","Privacy_Accessibility","Privacy_AllFiles"]
        let url = URL(string:"x-apple.systempreferences:com.apple.preference.security?"+panels[sender.tag])!
        if !NSWorkspace.shared.open(url) {
            NSWorkspace.shared.open(URL(fileURLWithPath:"/System/Applications/System Settings.app"))
        }
        NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath:agentPath)])
    }
    @objc func copyPath(){
        let p = NSPasteboard.general
        p.clearContents()
        p.setString(agentPath,forType:.string)
        note.stringValue = "已复制路径。在添加窗口按 ⇧⌘G，粘贴并按回车。"
    }
    func refresh(){
        if pending { return }
        pending = true
        let wasVerified = verified
        let expired = Date().timeIntervalSince(start) >= 45
        let expected = server
        queue.async { [weak self] in
            guard let self = self else { return }
            let next = self.channel.inspect(expected:expected,id:self.id,verified:wasVerified,expired:expired)
            DispatchQueue.main.async {
                self.pending = false
                guard wasVerified == self.verified else { self.refresh();return }
                self.update(next)
            }
        }
    }
    func update(_ next:Snapshot) {
        if !next.connected && state.connected { start = Date() }
        state = next
        let names:[Stage:(String,NSColor)] = [.starting:("初始化中",.systemBlue),.failed:("初始化失败",.systemRed),
                                              .waiting:("等待授权与验证",.systemOrange),.ready:("已就绪",.systemGreen)]
        let (caption,color) = names[next.stage]!
        badge.stringValue = caption; badge.textColor = color
        connection.stringValue = next.detail
        if !publicCode.isEmpty {
            if next.connected {
                UserDefaults.standard.set(true,forKey:"enrolled."+publicCode)
            } else if !UserDefaults.standard.bool(forKey:"enrolled."+publicCode) {
                badge.stringValue = "等待登记"
                badge.textColor = .systemOrange
                connection.stringValue = "点击「登记码」发给管理员，核对后将自动连接。"
            } else {
                connection.stringValue = "正在重新连接管理端，请保持网络畅通。"
            }
        }
        item.button?.toolTip = id+" · "+caption
        done.title = next.stage == .ready ? "完成" : "稍后继续"
        check.title = verified && next.connected ? "重新验证" : "重新检测"
        if !next.desktop || !next.connected || verified {
            challenge = "";field.stringValue = ""
        }
        field.isEnabled = next.desktop && next.connected && !verified
        if next.stage == .ready {
            prompt.stringValue = "画面、点击和键盘输入已验证。"
        } else if !next.connected {
            prompt.stringValue = "连上管理端后即可验证。未上线请向管理员提供上方编号。"
        } else if !next.desktop {
            prompt.stringValue = "请管理员在 WeMini 中连接这台 Mac 的「桌面」。"
        } else {
            if challenge.isEmpty { challenge = String(Int.random(in:100...999)) }
            prompt.stringValue = "请在远程桌面点击右侧输入框，输入 "+challenge+" 并回车。"
        }
    }
    @objc func confirm() {
        guard field.isEnabled, state.desktop, !challenge.isEmpty, field.stringValue == challenge else {
            field.stringValue = ""; NSSound.beep(); return
        }
        // An operator check, not a claim that macOS has granted every permission.
        let expected = server
        let answer = challenge
        field.isEnabled = false
        queue.async {
            let live = self.channel.inspect(expected:expected,id:self.id,verified:false,expired:false)
            DispatchQueue.main.async {
                guard live.connected,live.desktop,self.challenge == answer,!self.checkKey.isEmpty else {
                    self.update(live);return
                }
                self.verified = true
                self.challenge = ""
                self.field.stringValue = ""
                self.refresh()
            }
        }
    }
    func build(){
        let width:CGFloat = 628, height:CGFloat = 556
        window = NSWindow(contentRect:NSRect(x:0,y:0,width:width,height:height),
                          styleMask:[.titled,.closable,.miniaturizable],backing:.buffered,defer:false)
        window.title = "WeMini · 首次设置"
        window.isReleasedWhenClosed = false
        window.center()
        let root = window.contentView!
        func place(_ v:NSView,_ x:CGFloat,_ y:CGFloat,_ w:CGFloat,_ h:CGFloat){
            v.frame = NSRect(x:x,y:height-y-h,width:w,height:h)
            root.addSubview(v)
        }
        func button(_ title:String,_ action:Selector,_ x:CGFloat,_ y:CGFloat,_ w:CGFloat, _ b:NSButton = NSButton()) {
            b.bezelStyle = .rounded; b.title = title; b.target = self;b.action = action
            place(b,x,y,w,32)
        }
        func divider(_ y:CGFloat) {
            let v = NSBox();v.boxType = .separator;place(v,28,y,width-56,1)
        }
        place(label("设置远程协助",25,.bold),28,20,360,36)
        badge.alignment = .right;place(badge,402,27,196,24)
        let address = publicCode.isEmpty ? server.replacingOccurrences(of:"wss://",with:"").replacingOccurrences(of:"/agent.ashx",with:"") : "公司管理后台 · 阿里云中转"
        place(label(id+"   ·   "+address,13,.medium,color:.secondaryLabelColor),30,62,566,20)
        place(connection,30,87,publicCode.isEmpty ? 568 : 440,22)
        if !publicCode.isEmpty {
            button("登记码",#selector(showEnrollment),476,78,126,enroll)
        }
        divider(121)
        let rows = [("屏幕与系统音频录制","允许管理端查看这台 Mac 的屏幕。"),
                    ("辅助功能","允许管理端操作鼠标和键盘。"),
                    ("完全磁盘访问权限  ·  可选","仅在需要管理受保护的文件时开启。")]
        for (i,row) in rows.enumerated(){
            let top = CGFloat(133+i*59)
            place(label(row.0,15,.semibold),30,top,406,22)
            place(label(row.1,13,color:.secondaryLabelColor),30,top+24,410,19)
            let b = NSButton();b.tag = i
            button(i==2 ? "按需设置" : "前往设置",#selector(permission(_:)),476,top+5,126,b)
        }
        divider(313)
        place(label("只给 meshagent 授权。列表里没有时，点「+」添加。",13,.medium),30,327,441,21)
        button("复制路径",#selector(copyPath),476,321,126)
        note.stringValue = "如系统提示重新打开，请按提示操作，再让管理员断开并重连桌面。"
        place(note,30,352,567,20)
        divider(387)
        place(label("验证远程控制",16,.semibold),30,400,390,24)
        place(prompt,30,432,460,26)
        field.placeholderString = "三位数字"
        field.alignment = .center;field.font = .monospacedDigitSystemFont(ofSize:15,weight:.medium)
        field.isEnabled = false;field.target = self;field.action = #selector(confirm)
        place(field,497,429,98,29)
        divider(478)
        place(label("登录期间防休眠。可从菜单栏退出向导。",12,color:.secondaryLabelColor),30,505,333,21)
        button("重新检测",#selector(retry),362,499,114,check)
        button("稍后继续",#selector(hide),480,499,121,done)
        done.bezelColor = .controlAccentColor
    }
}
let app = NSApplication.shared
private let delegate = Setup()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
