package com.teyvat.album;

import android.app.Dialog;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * AlbumAuth —— 应用内登录通道（Android）
 *
 * 用全屏 Dialog 承载一个 WebView 打开官方活动页，登录完成后从 CookieManager
 * 读出 mihoyo 域的 Cookie 串回传给 JS。与 iOS 端行为一致。
 */
@CapacitorPlugin(name = "AlbumAuth")
public class AlbumAuthPlugin extends Plugin {

    private Dialog dialog;
    private WebView web;
    private PluginCall pending;

    private static final String HOME = "https://act.mihoyo.com/";

    @PluginMethod
    public void open(PluginCall call) {
        final String url = call.getString("url", HOME);
        pending = call;

        getActivity().runOnUiThread(() -> {
            if (dialog != null && dialog.isShowing()) {
                dialog.dismiss();
            }
            dialog = new Dialog(getActivity(), android.R.style.Theme_Black_NoTitleBar);
            dialog.setCancelable(false);

            LinearLayout root = new LinearLayout(getActivity());
            root.setOrientation(LinearLayout.VERTICAL);
            root.setBackgroundColor(Color.parseColor("#0B0E14"));

            // 顶部操作条
            LinearLayout bar = new LinearLayout(getActivity());
            bar.setOrientation(LinearLayout.HORIZONTAL);
            bar.setGravity(Gravity.CENTER_VERTICAL);
            bar.setPadding(dp(8), dp(6), dp(8), dp(6));
            bar.setBackgroundColor(Color.parseColor("#0B0E14"));

            Button cancel = barButton("取消");
            cancel.setOnClickListener(v -> cancelTapped());

            TextView title = new TextView(getActivity());
            title.setText("米游社登录");
            title.setTextColor(Color.parseColor("#F2ECDE"));
            title.setTextSize(15);
            title.setGravity(Gravity.CENTER);
            LinearLayout.LayoutParams tp =
                    new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
            title.setLayoutParams(tp);

            Button done = barButton("完成");
            done.setOnClickListener(v -> doneTapped());

            bar.addView(cancel);
            bar.addView(title);
            bar.addView(done);

            web = new WebView(getActivity());
            WebSettings s = web.getSettings();
            s.setJavaScriptEnabled(true);
            s.setDomStorageEnabled(true);
            s.setDatabaseEnabled(true);
            s.setLoadWithOverviewMode(true);
            s.setUseWideViewPort(true);
            s.setSupportZoom(false);
            s.setMediaPlaybackRequiresUserGesture(false);
            s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
            s.setUserAgentString(
                    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 " +
                    "(KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36");
            CookieManager.getInstance().setAcceptCookie(true);
            CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);

            web.setWebViewClient(new WebViewClient() {
                @Override
                public void onPageFinished(WebView view, String u) {
                    super.onPageFinished(view, u);
                    // 登录成功后会跳回站点页面，此时 Cookie 里已带 ltuid，
                    // 直接收尾，用户不需要再点「完成」
                    new Handler(Looper.getMainLooper()).postDelayed(
                            () -> autoFinishIfLoggedIn(), 450);
                }
            });
            web.setWebChromeClient(new WebChromeClient());
            web.loadUrl(url);

            LinearLayout.LayoutParams wp =
                    new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f);
            web.setLayoutParams(wp);

            root.addView(bar, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
            root.addView(web);

            dialog.setContentView(root);
            if (dialog.getWindow() != null) {
                dialog.getWindow().setLayout(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT);
                dialog.getWindow().setBackgroundDrawable(new ColorDrawable(Color.BLACK));
            }
            dialog.show();
        });
    }

    @PluginMethod
    public void read(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("cookie", currentCookie());
        call.resolve(ret);
    }

    @PluginMethod
    public void clear(PluginCall call) {
        try {
            CookieManager.getInstance().removeAllCookies(null);
            CookieManager.getInstance().flush();
        } catch (Exception ignored) {
        }
        call.resolve();
    }

    // ---- 内部 ----

    private Button barButton(String text) {
        Button b = new Button(getActivity());
        b.setText(text);
        b.setTextSize(14);
        b.setTextColor(Color.parseColor("#DBB17D"));
        b.setBackgroundColor(Color.TRANSPARENT);
        b.setPadding(dp(14), dp(6), dp(14), dp(6));
        return b;
    }

    private void cancelTapped() {
        closeDialog(() -> {
            if (pending != null) {
                JSObject r = new JSObject();
                r.put("cookie", "");
                r.put("reason", "cancelled");
                pending.resolve(r);
                pending = null;
            }
        });
    }

    private void doneTapped() {
        String cookie = currentCookie();
        closeDialog(() -> {
            if (pending != null) {
                JSObject r = new JSObject();
                r.put("cookie", cookie);
                r.put("reason", cookie.isEmpty() ? "no_cookie" : "ok");
                pending.resolve(r);
                pending = null;
            }
        });
    }

    /** 页面加载完成后检查登录 Cookie，已登录就自动回传并关闭弹窗 */
    private void autoFinishIfLoggedIn() {
        if (pending == null || dialog == null || web == null) return;
        String c = currentCookie();
        if (c == null || c.isEmpty()) return;
        if (c.contains("ltuid") || c.contains("ltoken") || c.contains("account_id")) {
            doneTapped();
        }
    }

    private String currentCookie() {
        try {
            String c1 = CookieManager.getInstance().getCookie("https://act.mihoyo.com");
            String c2 = CookieManager.getInstance().getCookie("https://user.mihoyo.com");
            String c3 = CookieManager.getInstance().getCookie("https://webstatic.mihoyo.com");
            StringBuilder sb = new StringBuilder();
            for (String c : new String[] {c1, c2, c3}) {
                if (c != null && !c.isEmpty()) {
                    if (sb.length() > 0) sb.append("; ");
                    sb.append(c);
                }
            }
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    private void closeDialog(Runnable after) {
        new Handler(Looper.getMainLooper()).post(() -> {
            if (web != null) {
                web.loadUrl("about:blank");
                web.destroy();
                web = null;
            }
            if (dialog != null) {
                dialog.dismiss();
                dialog = null;
            }
            after.run();
        });
    }

    private int dp(int v) {
        return Math.round(v * getActivity().getResources().getDisplayMetrics().density);
    }
}
