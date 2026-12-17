import Foundation
import Capacitor
import WebKit
import Photos
import UIKit

/**
 * AlbumAuth —— 应用内登录通道
 *
 * 米游社的登录只能在自己的 Web 页面里完成，而 WKWebView 的 Cookie 又不会自动
 * 出现在 URLSession 的请求里。这个插件做三件事：
 *   1. 用模态 WKWebView 加载官方活动页，让用户在应用内登录；
 *   2. 登录完成后读取 WKWebsiteDataStore 中 mihoyo / hoyoverse 域的 Cookie；
 *   3. 把 Cookie 串回传给 JS，由 JS 显式拼进后续接口请求。
 *
 * 之所以要显式回传而不是依赖自动携带：CapacitorHttp 走 URLSession，
 * 与 WKWebView 的 Cookie 容器并不互通。
 */
@objc(AlbumAuthPlugin)
public class AlbumAuthPlugin: CAPPlugin, CAPBridgedPlugin, WKNavigationDelegate {

    /// CI 在 AppDelegate 里注册本插件时用来防止重复注册
    static var registered = false

    public let identifier = "AlbumAuthPlugin"
    public let jsName = "AlbumAuth"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "probe", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveImage", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveArchive", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "metrics", returnType: CAPPluginReturnPromise)
    ]

    private var pendingCall: CAPPluginCall?
    private var loginNav: UINavigationController?
    private var loginWeb: WKWebView?
    private var loginTimer: Timer?
    /// 打开弹窗前 Cookie 的签名，用来区分「本次登录新写入」与「旧会话残留」
    private var loginBaseline = ""
    private var loginFinishing = false

    private let gold = UIColor(red: 0.86, green: 0.69, blue: 0.49, alpha: 1)
    private let ink = UIColor(red: 0.95, green: 0.90, blue: 0.84, alpha: 1)
    private let bgDark = UIColor(red: 0.043, green: 0.055, blue: 0.078, alpha: 1)

    // MARK: - 打开登录页

    @objc func open(_ call: CAPPluginCall) {
        guard let str = call.getString("url"), let url = URL(string: str) else {
            call.reject("invalid url")
            return
        }
        DispatchQueue.main.async { [weak self] in
            guard let self = self, let root = self.bridge?.viewController else {
                call.reject("no host view controller")
                return
            }
            // 已经有一个登录弹窗在跑时不要再叠一个：第二个弹窗会把 pendingCall
            // 顶掉，前一个请求永远不 resolve，JS 侧的 loggingIn 也会一直卡住。
            if self.pendingCall != nil || self.loginNav != nil {
                call.resolve(["cookie": "", "reason": "busy"])
                return
            }
            self.pendingCall = call
            // 先读一次基线再展示弹窗。已登录状态下再点「登录账号」时，
            // 旧 Cookie 本身也满足登录条件，必须等这次登录真正改写了凭据才自动收尾。
            self.readCookiePairs { pairs, _ in
                DispatchQueue.main.async {
                    self.presentLogin(url: url, root: root, baseline: self.authSignature(pairs))
                }
            }
        }
    }

    private func presentLogin(url: URL, root: UIViewController, baseline: String) {
        loginBaseline = baseline
        loginFinishing = false

        let vc = UIViewController()
        vc.view.backgroundColor = bgDark
        vc.title = "米游社登录"

        let nav = UINavigationController(rootViewController: vc)
        nav.modalPresentationStyle = .fullScreen
        nav.navigationBar.barTintColor = bgDark
        nav.navigationBar.isTranslucent = false
        nav.navigationBar.tintColor = gold
        nav.navigationBar.titleTextAttributes = [.foregroundColor: ink]

        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        // 明确使用持久化容器：登录拿到的 Cookie 要在下次启动时仍然可用
        config.websiteDataStore = .default()
        let wv = WKWebView(frame: vc.view.bounds, configuration: config)
        wv.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        wv.backgroundColor = bgDark
        wv.isOpaque = false
        wv.allowsBackForwardNavigationGestures = true
        wv.customUserAgent =
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 " +
            "(KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
        wv.load(URLRequest(url: url))
        wv.navigationDelegate = self
        vc.view.addSubview(wv)

        vc.navigationItem.leftBarButtonItem = UIBarButtonItem(
            title: "取消", style: .plain, target: self, action: #selector(self.cancelTapped))
        vc.navigationItem.rightBarButtonItem = UIBarButtonItem(
            title: "完成", style: .done, target: self, action: #selector(self.doneTapped))

        self.loginNav = nav
        self.loginWeb = wv
        root.present(nav, animated: true, completion: nil)

        // 登录页是 SPA，验证码/短信通过后往往只走 XHR、不会再有新的页面导航，
        // 单靠 didFinish 会永远等不到自动收尾。这里持续轮询 Cookie 容器，
        // 直到检测到「本次新写入且关键项齐全」的凭据。
        stopLoginTimer()
        loginTimer = Timer.scheduledTimer(withTimeInterval: 0.8, repeats: true) { [weak self] _ in
            self?.autoFinishIfLoggedIn()
        }
    }

    /** 关键登录 Cookie 是否齐全：ltuid + ltoken + (ltmid 或 account_id) */
    private func authReady(_ pairs: [(String, String)]) -> Bool {
        var names = Set<String>()
        for (k, v) in pairs where !v.isEmpty { names.insert(k) }
        let hasUid = names.contains("ltuid_v2") || names.contains("ltuid")
        let hasToken = names.contains("ltoken_v2") || names.contains("ltoken")
        let hasMid = names.contains("ltmid_v2") || names.contains("ltmid") || names.contains("account_id") || names.contains("account_id_v2")
        return hasUid && hasToken && hasMid
    }

    private func authSignature(_ pairs: [(String, String)]) -> String {
        var map: [String: String] = [:]
        for (k, v) in pairs { map[k] = v }
        let keys = ["ltuid_v2", "ltuid", "ltoken_v2", "ltoken", "ltmid_v2", "ltmid",
                    "account_id", "account_id_v2", "cookie_token_v2", "cookie_token"]
        return keys.map { "\($0)=\(map[$0] ?? "")" }.joined(separator: "|")
    }

    private func stopLoginTimer() {
        loginTimer?.invalidate()
        loginTimer = nil
    }

    /// 登录完成后只收尾一次，避免轮询与 didFinish 同时触发两次 resolve
    private func finishLogin(cookie: String, reason: String) {
        guard !loginFinishing, pendingCall != nil else { return }
        loginFinishing = true
        stopLoginTimer()
        closeLogin {
            self.pendingCall?.resolve(["cookie": cookie, "reason": reason])
            self.pendingCall = nil
            self.loginFinishing = false
        }
    }

    @objc private func cancelTapped() {
        guard !loginFinishing, pendingCall != nil else { return }
        loginFinishing = true
        stopLoginTimer()
        closeLogin {
            self.pendingCall?.resolve(["cookie": "", "reason": "cancelled"])
            self.pendingCall = nil
            self.loginFinishing = false
        }
    }

    @objc private func doneTapped() {
        guard !loginFinishing, pendingCall != nil else { return }
        readCookiePairs { pairs, _ in
            DispatchQueue.main.async {
                guard self.pendingCall != nil, !self.loginFinishing else { return }
                guard self.authReady(pairs) else {
                    // 凭据还没齐就点「完成」：不要关掉弹窗让用户从头再来，
                    // 留在当前页面等验证码/跳转完成即可。
                    self.showNotReadyAlert()
                    return
                }
                self.finishLogin(cookie: self.join(pairs), reason: "ok")
            }
        }
    }

    private func showNotReadyAlert() {
        guard let host = self.loginNav, host.presentedViewController == nil else { return }
        let alert = UIAlertController(
            title: "还没有完成登录",
            message: "请先在页面里完成米游社账号验证；登录成功后会自动返回，稍等几秒也可以再点「完成」。",
            preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "知道了", style: .default, handler: nil))
        (host.topViewController ?? host).present(alert, animated: true, completion: nil)
    }

    private func closeLogin(_ completion: @escaping () -> Void) {
        DispatchQueue.main.async {
            self.loginNav?.dismiss(animated: true, completion: completion)
            self.loginNav = nil
            self.loginWeb = nil
        }
    }

    // MARK: - 登录成功自动收尾

    /// 只在「本次登录写入了完整凭据」时自动关闭；旧 Cookie 残留不会误触发。
    private func autoFinishIfLoggedIn() {
        guard pendingCall != nil, !loginFinishing else { return }
        readCookiePairs { pairs, _ in
            DispatchQueue.main.async {
                guard self.pendingCall != nil, !self.loginFinishing else { return }
                guard self.authReady(pairs) else { return }
                let sig = self.authSignature(pairs)
                guard sig != self.loginBaseline else { return }
                self.finishLogin(cookie: self.join(pairs), reason: "ok")
            }
        }
    }

    public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === self.loginWeb, pendingCall != nil, !loginFinishing else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { [weak self] in
            self?.autoFinishIfLoggedIn()
        }
    }

    // MARK: - 读取 / 清除 Cookie

    @objc func read(_ call: CAPPluginCall) {
        readCookiePairs { pairs, keys in
            call.resolve([
                "cookie": self.join(pairs),
                "keys": keys,
                "count": pairs.count
            ])
        }
    }

    @objc func clear(_ call: CAPPluginCall) {
        // CapacitorHttp（URLSession）与 WKWebView 各自维护一套 Cookie 容器：
        // 只清 WK 侧的话，退出登录后接口请求仍可能带着旧会话，必须两边都清。
        if let shared = HTTPCookieStorage.shared.cookies {
            for c in shared where self.isMihoyo(c.domain) {
                HTTPCookieStorage.shared.deleteCookie(c)
            }
        }
        let store = WKWebsiteDataStore.default()
        store.httpCookieStore.getAllCookies { cookies in
            let targets = cookies.filter { self.isMihoyo($0.domain) }
            guard !targets.isEmpty else {
                DispatchQueue.main.async { call.resolve() }
                return
            }
            // delete 是异步的：必须等每一项删完再回包，否则刚退出就点登录
            // 会读回还没删掉的旧 Cookie，表现为「退不干净、要退好几次」。
            let group = DispatchGroup()
            for c in targets {
                group.enter()
                store.httpCookieStore.delete(c) { group.leave() }
            }
            group.notify(queue: .main) { call.resolve() }
        }
    }

    private func isMihoyo(_ domain: String) -> Bool {
        domain.contains("mihoyo") || domain.contains("hoyoverse") || domain.contains("miyoushe")
    }

    /// 活动接口在 act-hk4e-api.mihoyo.com 下，只认 *.mihoyo.com 这条链上的 Cookie。
    /// .miyoushe.com 上的同名键（例如 ltuid_v2）对米哈游主域无效，混进来会顶掉正确值。
    private func isActivityDomain(_ domain: String) -> Bool {
        let d = domain.hasPrefix(".") ? String(domain.dropFirst()) : domain
        return d == "mihoyo.com" || d.hasSuffix(".mihoyo.com")
    }

    /// 按「父域 → 子域、短 path → 长 path」排序后写入字典，
    /// 让更具体的 Cookie 覆盖更宽泛的，等同于浏览器的匹配优先级。
    private func readCookiePairs(_ completion: @escaping ([(String, String)], [String]) -> Void) {
        WKWebsiteDataStore.default().httpCookieStore.getAllCookies { cookies in
            let pool = cookies.filter { self.isMihoyo($0.domain) }
            let sorted = pool.sorted { a, b in
                if a.domain.count != b.domain.count { return a.domain.count < b.domain.count }
                return a.path.count < b.path.count
            }
            var merged: [String: String] = [:]
            var order: [String] = []
            for c in sorted where self.isActivityDomain(c.domain) {
                if merged[c.name] == nil { order.append(c.name) }
                merged[c.name] = c.value
            }
            // 主域一个都没取到时，退回全部 mihoyo/miyoushe 域，至少别让用户空手而归
            if merged.isEmpty {
                for c in sorted {
                    if merged[c.name] == nil { order.append(c.name) }
                    merged[c.name] = c.value
                }
            }
            let pairs = order.map { ($0, merged[$0] ?? "") }
            DispatchQueue.main.async { completion(pairs, order) }
        }
    }

    private func join(_ pairs: [(String, String)]) -> String {
        pairs.map { "\($0.0)=\($0.1)" }.joined(separator: "; ")
    }

    private func readCookies(_ completion: @escaping (String) -> Void) {
        readCookiePairs { pairs, _ in completion(self.join(pairs)) }
    }

    // MARK: - 诊断探针
    //
    // 关键区别：这里让 **WebView 自己**发请求，Cookie 由 WebKit 按同源规则自动携带，
    // 包括 JS 读不到、手动拼也拼不全的 HttpOnly 项。返回的 retcode 可以直接区分：
    //   0    -> 登录态有效，问题在 JS 层拼接/请求头
    //   -100 -> Cookie 或账号本身不行（未登录 / 未参与活动）
    // 这样就不必靠猜。

    private var probeWeb: WKWebView?
    private var probeCall: CAPPluginCall?
    private var probeDelegate: ProbeDelegate?
    private var probeSeq = 0

    @objc func probe(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            guard let root = self.bridge?.viewController?.view else {
                call.reject("no host view")
                return
            }
            // 上一次探针还没结束时不叠加新 WebView：并发探针会互相覆盖
            // probeCall，前一个调用永远不回包（表现就是「诊断要点好几次」）。
            if self.probeCall != nil || self.probeWeb != nil {
                call.resolve(["ok": false, "message": "probe busy"])
                return
            }
            self.probeCall = call
            self.probeSeq += 1
            let seq = self.probeSeq

            let cfg = WKWebViewConfiguration()
            cfg.websiteDataStore = .default()
            let wv = WKWebView(frame: CGRect(x: 0, y: 0, width: 1, height: 1), configuration: cfg)
            wv.alpha = 0.01
            wv.isUserInteractionEnabled = false

            let dg = ProbeDelegate()
            dg.onFinish = { [weak self] in
                guard let self = self, self.probeSeq == seq else { return }
                let js = """
                (function(){
                  var x = new XMLHttpRequest();
                  x.open('GET', 'https://act-hk4e-api.mihoyo.com/event/e20261204album/index?game_biz=hk4e_cn', false);
                  x.withCredentials = true;
                  try { x.send(null); } catch (e) { return JSON.stringify({err: String(e)}); }
                  var t = x.responseText || '';
                  var j = null;
                  try { j = JSON.parse(t); } catch (e) {}
                  return JSON.stringify({
                    status: x.status,
                    retcode: j ? j.retcode : null,
                    message: j ? j.message : null,
                    head: t.slice(0, 160)
                  });
                })();
                """
                wv.evaluateJavaScript(js) { result, error in
                    guard self.probeSeq == seq else { return }
                    var payload: [String: Any] = [:]
                    if let error = error {
                        payload = ["ok": false, "message": error.localizedDescription]
                    } else if let str = result as? String,
                              let data = str.data(using: .utf8),
                              let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
                        payload = obj
                        payload["ok"] = true
                    } else {
                        payload = ["ok": false, "message": "empty result"]
                    }
                    self.probeCall?.resolve(payload)
                    self.probeCall = nil
                    wv.removeFromSuperview()
                    self.probeWeb = nil
                    self.probeDelegate = nil
                }
            }
            self.probeDelegate = dg
            wv.navigationDelegate = dg
            self.probeWeb = wv
            root.addSubview(wv)

            // 探针只需要 https://act.mihoyo.com 这个源，不需要把整张活动页
            // （大量图片/脚本）加载完。以前等活动页 didFinish，资源慢时会拖到
            // 20 秒超时被误判成「探针未跑通」。这里改成一个极小的同源文档，
            // 几百毫秒就能发接口请求。
            let target = URL(string: "https://act.mihoyo.com/robots.txt")!
            wv.load(URLRequest(url: target))

            // 15 秒兜底，避免网络异常时调用永久挂起
            DispatchQueue.main.asyncAfter(deadline: .now() + 15) { [weak self] in
                guard let self = self, self.probeSeq == seq, self.probeCall != nil else { return }
                self.probeCall?.resolve(["ok": false, "message": "probe timeout"])
                self.probeCall = nil
                self.probeWeb?.removeFromSuperview()
                self.probeWeb = nil
                self.probeDelegate = nil
            }
        }
    }

    // MARK: - 保存到相册
    //
    // 为什么不用 WKWebView 自带的长按「存储到照片」：
    //   1. 缺 NSPhotoLibraryAddUsageDescription 时，系统会在写入那一刻直接杀掉进程
    //      （不是抛异常，是 crash，JS 侧完全看不到），这就是「点保存就闪退」的原因；
    //   2. 该菜单依赖 WebKit 内部实现，拿不到成功/失败结果，也没法提示权限被拒。
    // 这里改为显式走 PHPhotoLibrary，失败原因可以逐条回传。
    @objc func saveImage(_ call: CAPPluginCall) {
        guard let dataUrl = call.getString("dataUrl"), !dataUrl.isEmpty else {
            call.reject("EMPTY_IMAGE")
            return
        }
        guard let comma = dataUrl.firstIndex(of: ",") else {
            call.reject("BAD_DATA_URL")
            return
        }
        let b64 = String(dataUrl[dataUrl.index(after: comma)...])
        guard let data = Data(base64Encoded: b64, options: .ignoreUnknownCharacters) else {
            call.reject("DECODE_FAILED")
            return
        }
        // 只做一次解码校验；实际写盘用原始 data，不经过 UIImage 重编码
        guard UIImage(data: data) != nil else {
            call.reject("DECODE_FAILED")
            return
        }
        let rawName = call.getString("name") ?? "TeyvatAlbum"
        let name = AlbumAuthPlugin.fileName(rawName, data: data)

        let write: () -> Void = {
            PHPhotoLibrary.shared().performChanges({
                /**
                 * 关键改动：以前是 creationRequestForAsset(from: UIImage)，
                 * UIImage 会先解码再重新编码，等于把 CDN 原图过了一遍有损压缩，
                 * 分辨率与画质都会掉。
                 * 现在用 PHAssetCreationRequest.addResource 直接写原始字节，
                 * 并用 originalFilename 指定文件名 —— 相册里保存下来的就是
                 * 与官方 CDN 完全一致的文件（含官方命名）。
                 */
                let req = PHAssetCreationRequest.forAsset()
                let opt = PHAssetResourceCreationOptions()
                opt.originalFilename = name
                req.addResource(with: .photo, data: data, options: opt)
            }) { ok, err in
                DispatchQueue.main.async {
                    if ok {
                        call.resolve(["ok": true, "name": name])
                    } else {
                        call.reject("WRITE_FAILED: " + (err?.localizedDescription ?? "unknown"))
                    }
                }
            }
        }

        // 工程 deployment target 是 iOS 13，addOnly 授权枚举是 iOS 14 才有的，
        // 必须分两条路走，否则编译期就会报 availability 错误。
        if #available(iOS 14, *) {
            let status = PHPhotoLibrary.authorizationStatus(for: .addOnly)
            switch status {
            case .authorized, .limited:
                write()
            case .notDetermined:
                PHPhotoLibrary.requestAuthorization(for: .addOnly) { s in
                    DispatchQueue.main.async {
                        if s == .authorized || s == .limited { write() }
                        else { call.reject("PHOTO_DENIED") }
                    }
                }
            default:
                call.reject("PHOTO_DENIED")
            }
        } else {
            let status = PHPhotoLibrary.authorizationStatus()
            switch status {
            case .authorized:
                write()
            case .notDetermined:
                PHPhotoLibrary.requestAuthorization { s in
                    DispatchQueue.main.async {
                        if s == .authorized { write() }
                        else { call.reject("PHOTO_DENIED") }
                    }
                }
            default:
                call.reject("PHOTO_DENIED")
            }
        }
    }

    // MARK: - 安全区

    /**
     * 把 UIKit 算出来的真实安全区交回 JS。
     *
     * capacitor.config.json 里设了 ios.contentInset = never，
     * WKWebView 的 scrollView 不再参与安全区调整，副作用是
     * env(safe-area-inset-*) 在页面里全部求值为 0 —— CSS 里那些
     * calc(var(--sat) + ...) 等于没写，顶栏就顶到了状态栏底下。
     * 这里直接读 UIView.safeAreaInsets，由 JS 写进 CSS 变量。
     */
    @objc func metrics(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let wv = self.bridge?.webView
            let view = self.bridge?.viewController?.view
            var ins = wv?.safeAreaInsets ?? .zero
            // WebView 若被内缩过，它自己的 insets 是 0，此时要看宿主 view
            if ins.top <= 0, let v = view { ins = v.safeAreaInsets }
            var ret: [String: Any] = [:]
            ret["top"] = Double(ins.top)
            ret["bottom"] = Double(ins.bottom)
            ret["left"] = Double(ins.left)
            ret["right"] = Double(ins.right)
            ret["dpr"] = Double(UIScreen.main.scale)
            ret["width"] = Double(wv?.bounds.width ?? 0)
            ret["height"] = Double(wv?.bounds.height ?? 0)
            call.resolve(ret)
        }
    }

    // MARK: - 打包

    /// 把若干张已落盘的图装进一个 zip，返回相对 DATA 目录的路径，交给分享面板。
    @objc func saveArchive(_ call: CAPPluginCall) {
        // Capacitor 6 里 JSArray 就是 [JSValue]，没有 getString，只能逐个 as? String
        let arr = call.getArray("paths") ?? []
        var rels: [String] = []
        for item in arr {
            if let s = item as? String, !s.isEmpty { rels.append(s) }
        }
        guard !rels.isEmpty else {
            call.reject("EMPTY_LIST")
            return
        }
        let rawName = call.getString("name") ?? "album.zip"
        let name = rawName.hasSuffix(".zip") ? rawName : rawName + ".zip"

        DispatchQueue.global(qos: .userInitiated).async {
            do {
                let fm = FileManager.default
                let entries: [(String, URL)] = rels.compactMap { rel in
                    guard let u = AlbumAuthPlugin.resolve(rel) else { return nil }
                    return (u.lastPathComponent, u)
                }
                guard !entries.isEmpty else {
                    call.reject("NO_FILES")
                    return
                }
                let root = try AlbumAuthPlugin.dataRoot()
                let dir = root.appendingPathComponent("exports", isDirectory: true)
                try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
                let dest = dir.appendingPathComponent(name)
                try? fm.removeItem(at: dest)
                try AlbumAuthPlugin.writeZip(entries: entries, to: dest)
                let attrs = try? fm.attributesOfItem(atPath: dest.path)
                let size = (attrs?[.size] as? Int) ?? 0
                DispatchQueue.main.async {
                    // 混类型字典字面量会让 Swift 类型检查超时（实测报
                    // "unable to type-check in reasonable time"），拆开赋值
                    var ret: [String: Any] = [:]
                    ret["path"] = "exports/" + name
                    ret["name"] = name
                    ret["count"] = entries.count
                    ret["size"] = size
                    call.resolve(ret)
                }
            } catch {
                call.reject("ZIP_FAILED: " + error.localizedDescription)
            }
        }
    }

    enum ArchiveError: Error {
        case cannotCreate
        case writeFailed
    }

    /// Capacitor 的 Directory.Data 在 iOS 上落在 Library 目录
    static func dataRoot() throws -> URL {
        let fm = FileManager.default
        if let u = fm.urls(for: .libraryDirectory, in: .userDomainMask).first { return u }
        if let u = fm.urls(for: .documentDirectory, in: .userDomainMask).first { return u }
        throw ArchiveError.cannotCreate
    }

    /// JS 侧给的是相对路径，两个根都试一下，兼容 DIRECTORY 取值变化
    static func resolve(_ rel: String) -> URL? {
        let fm = FileManager.default
        var roots: [URL] = []
        if let a = fm.urls(for: .libraryDirectory, in: .userDomainMask).first { roots.append(a) }
        if let b = fm.urls(for: .documentDirectory, in: .userDomainMask).first { roots.append(b) }
        let clean = rel.hasPrefix("/") ? String(rel.dropFirst()) : rel
        for r in roots {
            let u = r.appendingPathComponent(clean)
            if fm.fileExists(atPath: u.path) { return u }
        }
        return nil
    }

    /// 按文件头补扩展名，保证相册里的文件名是完整的
    static func fileName(_ raw: String, data: Data) -> String {
        var n = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if n.isEmpty { n = "TeyvatAlbum" }
        if !n.contains(".") {
            let head = [UInt8](data.prefix(4))
            if head.count == 4, head[0] == 0x89, head[1] == 0x50 {
                n += ".png"
            } else if head.count == 4, head[0] == 0x52, head[1] == 0x49 {
                n += ".webp"
            } else {
                n += ".jpg"
            }
        }
        return n
    }

    private static let crcTable: [UInt32] = (0..<256).map { i -> UInt32 in
        var c = UInt32(i)
        for _ in 0..<8 {
            c = (c & 1) != 0 ? (0xEDB88320 ^ (c >> 1)) : (c >> 1)
        }
        return c
    }

    static func crc32(_ data: Data) -> UInt32 {
        var crc: UInt32 = 0xFFFF_FFFF
        data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
            let p = raw.bindMemory(to: UInt8.self)
            for i in 0..<p.count {
                crc = crcTable[Int((crc ^ UInt32(p[i])) & 0xFF)] ^ (crc >> 8)
            }
        }
        return crc ^ 0xFFFF_FFFF
    }

    /// MS-DOS 时间戳（zip 头里用的那个）。
    /// 所有位运算都先落到 Int 再截断——写成一行嵌套表达式会让
    /// Swift 的类型检查器超时（error: unable to type-check in reasonable time）。
    static func dosStamp(_ d: Date) -> (time: UInt16, date: UInt16) {
        let c = Calendar(identifier: .gregorian)
            .dateComponents([.year, .month, .day, .hour, .minute, .second], from: d)
        let y: Int = max(1980, c.year ?? 2024) - 1980
        let mo: Int = (c.month ?? 1) & 0xF
        let dy: Int = (c.day ?? 1) & 0x1F
        let dateBits: Int = (y << 9) | (mo << 5) | dy
        let date = UInt16(truncatingIfNeeded: dateBits)

        let hh: Int = (c.hour ?? 0) & 0x1F
        let mi: Int = (c.minute ?? 0) & 0x3F
        let ss: Int = ((c.second ?? 0) / 2) & 0x1F
        let timeBits: Int = (hh << 11) | (mi << 5) | ss
        let time = UInt16(truncatingIfNeeded: timeBits)
        return (time, date)
    }

    private static func put(_ s: OutputStream, _ d: Data) throws {
        guard !d.isEmpty else { return }
        var written = 0
        try d.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
            guard let base = raw.bindMemory(to: UInt8.self).baseAddress else { return }
            while written < d.count {
                let n = s.write(base + written, maxLength: d.count - written)
                if n <= 0 { throw ArchiveError.writeFailed }
                written += n
            }
        }
    }

    /**
     * 手写 store 模式 zip（不压缩）。
     * 图片本身已经是压缩格式，deflate 一遍几乎省不下空间，反而要额外 CPU；
     * iOS 也没有内置的 zip 打包 API，引第三方库不如直接写容器。
     * 一个文件一个文件地流式写，内存峰值只有单张图。
     */
    static func writeZip(entries: [(String, URL)], to dest: URL) throws {
        guard let stream = OutputStream(url: dest, append: false) else {
            throw ArchiveError.cannotCreate
        }
        stream.open()
        defer { stream.close() }

        var central = Data()
        var offset: UInt32 = 0
        let stamp = dosStamp(Date())

        for (name, url) in entries {
            let data = try Data(contentsOf: url)
            let nameData = Data(name.utf8)
            let crc = crc32(data)
            let size = UInt32(data.count)

            var lh = Data()
            lh.append(contentsOf: [0x50, 0x4B, 0x03, 0x04])
            lh.taAppend16(20)          // version needed
            lh.taAppend16(0x0800)      // bit 11: 文件名为 UTF-8
            lh.taAppend16(0)           // method 0 = store
            lh.taAppend16(stamp.time)
            lh.taAppend16(stamp.date)
            lh.taAppend32(crc)
            lh.taAppend32(size)
            lh.taAppend32(size)
            lh.taAppend16(UInt16(nameData.count))
            lh.taAppend16(0)           // extra length
            try put(stream, lh)
            try put(stream, nameData)
            try put(stream, data)

            central.append(contentsOf: [0x50, 0x4B, 0x01, 0x02])
            central.taAppend16(20)     // version made by
            central.taAppend16(20)     // version needed
            central.taAppend16(0x0800)
            central.taAppend16(0)
            central.taAppend16(stamp.time)
            central.taAppend16(stamp.date)
            central.taAppend32(crc)
            central.taAppend32(size)
            central.taAppend32(size)
            central.taAppend16(UInt16(nameData.count))
            central.taAppend16(0)      // extra
            central.taAppend16(0)      // comment
            central.taAppend16(0)      // disk
            central.taAppend16(0)      // internal attrs
            central.taAppend32(0)      // external attrs
            central.taAppend32(offset)
            central.append(nameData)

            offset += UInt32(lh.count + nameData.count + data.count)
        }

        let cdStart = offset
        try put(stream, central)

        var eocd = Data()
        eocd.append(contentsOf: [0x50, 0x4B, 0x05, 0x06])
        eocd.taAppend16(0)
        eocd.taAppend16(0)
        eocd.taAppend16(UInt16(entries.count))
        eocd.taAppend16(UInt16(entries.count))
        eocd.taAppend32(UInt32(central.count))
        eocd.taAppend32(cdStart)
        eocd.taAppend16(0)
        try put(stream, eocd)
    }

    // MARK: - 安装

    /// 由 AppDelegate 在启动早期调用，把插件实例挂到 bridge 上。
    ///
    /// registerPluginInstance 内部用 JSExport 往 WKUserContentController 追加脚本，
    /// 而 user script 只对「之后开始加载」的页面生效。一旦调用晚于 WebView 首次加载，
    /// JS 侧就看不到 Cap.Plugins.AlbumAuth —— 表现就是登录按钮报插件不可用。
    /// 因此注册完成后如果发现 WebView 已经加载过，主动 reload 一次。
    static func install() {
        if registered { return }
        guard let scene = UIApplication.shared.connectedScenes
                .compactMap({ $0 as? UIWindowScene }).first,
              let root = scene.windows.first(where: { $0.isKeyWindow })?.rootViewController
                        as? CAPBridgeViewController,
              let bridge = root.bridge else { return }

        bridge.registerPluginInstance(AlbumAuthPlugin())
        registered = true
        print("[AlbumAuth] registered")

        // ProMotion 由 Info.plist 的 CADisableMinimumFrameDurationOnPhone 解锁，
        // WKWebView 自身会跟随系统刷新率。
        // 注意：UIScrollView.preferredFrameRateRange 在部分 SDK 上并不存在，
        // 直接设置会编译失败，这里不再尝试。

        if let wv = root.webView, wv.url != nil {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) {
                if wv.url != nil { wv.reload() }
            }
        }
    }
}


/// 探针用的独立导航代理，避免和登录页共用 pendingCall 状态
final class ProbeDelegate: NSObject, WKNavigationDelegate {
    var onFinish: (() -> Void)?
    private var fired = false

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard !fired else { return }
        fired = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self] in
            self?.onFinish?()
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        guard !fired else { return }
        fired = true
        onFinish?()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        guard !fired else { return }
        fired = true
        onFinish?()
    }
}

// zip 容器里所有多字节整数都是小端
extension Data {
    mutating func taAppend16(_ v: UInt16) {
        append(UInt8(v & 0xFF))
        append(UInt8((v >> 8) & 0xFF))
    }

    mutating func taAppend32(_ v: UInt32) {
        append(UInt8(v & 0xFF))
        append(UInt8((v >> 8) & 0xFF))
        append(UInt8((v >> 16) & 0xFF))
        append(UInt8((v >> 24) & 0xFF))
    }
}
