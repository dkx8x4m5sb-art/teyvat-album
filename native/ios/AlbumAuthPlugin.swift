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
        CAPPluginMethod(name: "saveImage", returnType: CAPPluginReturnPromise)
    ]

    private var pendingCall: CAPPluginCall?
    private var loginNav: UINavigationController?
    private var loginWeb: WKWebView?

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
            self.pendingCall = call

            let vc = UIViewController()
            vc.view.backgroundColor = self.bgDark
            vc.title = "米游社登录"

            let nav = UINavigationController(rootViewController: vc)
            nav.modalPresentationStyle = .fullScreen
            nav.navigationBar.barTintColor = self.bgDark
            nav.navigationBar.isTranslucent = false
            nav.navigationBar.tintColor = self.gold
            nav.navigationBar.titleTextAttributes = [.foregroundColor: self.ink]

            let config = WKWebViewConfiguration()
            config.allowsInlineMediaPlayback = true
            let wv = WKWebView(frame: vc.view.bounds, configuration: config)
            wv.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            wv.backgroundColor = self.bgDark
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
        }
    }

    @objc private func cancelTapped() {
        closeLogin {
            self.pendingCall?.resolve(["cookie": "", "reason": "cancelled"])
            self.pendingCall = nil
        }
    }

    @objc private func doneTapped() {
        readCookies { cookie in
            self.closeLogin {
                if cookie.isEmpty {
                    self.pendingCall?.resolve(["cookie": "", "reason": "no_cookie"])
                } else {
                    self.pendingCall?.resolve(["cookie": cookie, "reason": "ok"])
                }
                self.pendingCall = nil
            }
        }
    }

    private func closeLogin(_ completion: @escaping () -> Void) {
        DispatchQueue.main.async {
            self.loginNav?.dismiss(animated: true, completion: completion)
            self.loginNav = nil
            self.loginWeb = nil
        }
    }

    // MARK: - 登录成功自动收尾

    /// 登录成功后通行证会跳回站点页面，此时 Cookie 容器里已带 ltuid，
    /// 直接回传并关闭弹窗，用户不用再点「完成」
    public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard pendingCall != nil else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) { [weak self] in
            guard let self = self, self.pendingCall != nil else { return }
            self.readCookies { cookie in
                guard self.pendingCall != nil else { return }
                if cookie.contains("ltuid") || cookie.contains("ltoken") || cookie.contains("account_id") {
                    self.doneTapped()
                }
            }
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
        let store = WKWebsiteDataStore.default()
        store.httpCookieStore.getAllCookies { cookies in
            for c in cookies where self.isMihoyo(c.domain) {
                store.httpCookieStore.delete(c)
            }
            DispatchQueue.main.async { call.resolve() }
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

    @objc func probe(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            guard let root = self.bridge?.viewController?.view else {
                call.reject("no host view")
                return
            }
            self.probeCall = call

            let cfg = WKWebViewConfiguration()
            cfg.websiteDataStore = .default()
            let wv = WKWebView(frame: CGRect(x: 0, y: 0, width: 1, height: 1), configuration: cfg)
            wv.alpha = 0.01
            wv.isUserInteractionEnabled = false

            let dg = ProbeDelegate()
            dg.onFinish = { [weak self] in
                guard let self = self else { return }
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

            let target = URL(string: "https://act.mihoyo.com/ys/event/e20261204album/index.html?game_biz=hk4e_cn")!
            wv.load(URLRequest(url: target))

            // 20 秒兜底，避免网络异常时调用永久挂起
            DispatchQueue.main.asyncAfter(deadline: .now() + 20) { [weak self] in
                guard let self = self, self.probeCall != nil else { return }
                self.probeCall?.resolve(["ok": false, "message": "probe timeout"])
                self.probeCall = nil
                self.probeWeb?.removeFromSuperview()
                self.probeWeb = nil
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
        guard let data = Data(base64Encoded: b64, options: .ignoreUnknownCharacters),
              let image = UIImage(data: data) else {
            call.reject("DECODE_FAILED")
            return
        }
        let name = call.getString("name") ?? "TeyvatAlbum"

        let write: () -> Void = {
            PHPhotoLibrary.shared().performChanges({
                PHAssetChangeRequest.creationRequestForAsset(from: image)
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
