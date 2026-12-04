import Foundation
import Capacitor
import WebKit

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
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise)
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
        readCookies { cookie in
            call.resolve(["cookie": cookie])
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

    private func readCookies(_ completion: @escaping (String) -> Void) {
        WKWebsiteDataStore.default().httpCookieStore.getAllCookies { cookies in
            let list = cookies.filter { self.isMihoyo($0.domain) }
            let str = list.map { "\($0.name)=\($0.value)" }.joined(separator: "; ")
            DispatchQueue.main.async { completion(str) }
        }
    }
}
