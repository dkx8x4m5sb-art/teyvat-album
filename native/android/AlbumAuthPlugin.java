package com.teyvat.album;

import android.app.Dialog;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.util.Base64;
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

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;

import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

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
    private String loginBaseline = "";
    private boolean loginFinishing = false;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final Runnable pollRunnable = new Runnable() {
        @Override
        public void run() {
            if (pending == null || loginFinishing) return;
            autoFinishIfLoggedIn();
            ui.postDelayed(this, 800);
        }
    };

    private static final String HOME = "https://act.mihoyo.com/";

    @PluginMethod
    public void open(PluginCall call) {
        final String url = call.getString("url", HOME);
        if (pending != null) {
            JSObject busy = new JSObject();
            busy.put("cookie", "");
            busy.put("reason", "busy");
            call.resolve(busy);
            return;
        }
        pending = call;

        getActivity().runOnUiThread(() -> {
            loginBaseline = authSignature(currentPairs());
            loginFinishing = false;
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
                    // 登录成功后既可能跳转，也可能只走 XHR。这里除了页面完成时查一次，
                    // 再挂一个 0.8 秒的轮询，直到检测到「本次新写入且关键项齐全」的凭据。
                    ui.postDelayed(() -> autoFinishIfLoggedIn(), 450);
                    ui.removeCallbacks(pollRunnable);
                    ui.postDelayed(pollRunnable, 800);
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
        LinkedHashMap<String, String> pairs = currentPairs();
        JSObject ret = new JSObject();
        ret.put("cookie", join(pairs));
        ret.put("keys", new JSONArray(pairs.keySet()));
        ret.put("count", pairs.size());
        call.resolve(ret);
    }

    @PluginMethod
    public void clear(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                CookieManager cm = CookieManager.getInstance();
                // removeAllCookies 是异步的，等回调再 resolve：否则刚退出就点登录
                // 会读回尚未删掉的旧 Cookie，看起来像退出登录没生效。
                cm.removeAllCookies(value -> {
                    try {
                        cm.removeSessionCookies(null);
                        cm.flush();
                    } catch (Exception ignored) {
                    }
                    call.resolve();
                });
            } catch (Exception e) {
                call.resolve();
            }
        });
    }

    /**
     * 保存 data URL 到系统相册（Pictures/TeyvatAlbum）。
     * 走 MediaStore 而不是直接写文件：Android 10 起分区存储不允许随便往外部目录丢文件，
     * 而且在相册里能被立即索引到。API 29 以下需要 WRITE_EXTERNAL_STORAGE（Manifest 已声明）。
     */
    @PluginMethod
    public void saveImage(PluginCall call) {
        String dataUrl = call.getString("dataUrl");
        String name = call.getString("name", "TeyvatAlbum");
        if (dataUrl == null || dataUrl.isEmpty()) {
            call.reject("EMPTY_IMAGE");
            return;
        }
        int comma = dataUrl.indexOf(',');
        if (comma < 0) {
            call.reject("BAD_DATA_URL");
            return;
        }
        ContentResolver cr = getContext().getContentResolver();
        try {
            byte[] bytes = Base64.decode(dataUrl.substring(comma + 1), Base64.DEFAULT);
            // JS 只传基名，扩展名按文件头补，避免把 jpeg 字节存成 .png
            String ext = "jpg";
            String mime = "image/jpeg";
            if (bytes.length > 3 && (bytes[0] & 0xFF) == 0x89 && bytes[1] == 0x50) {
                ext = "png"; mime = "image/png";
            } else if (bytes.length > 3 && bytes[0] == 0x52 && bytes[1] == 0x49) {
                ext = "webp"; mime = "image/webp";
            }
            String fileName = name.contains(".") ? name : name + "." + ext;
            ContentValues v = new ContentValues();
            v.put(MediaStore.Images.Media.DISPLAY_NAME, fileName);
            v.put(MediaStore.Images.Media.MIME_TYPE, mime);
            if (Build.VERSION.SDK_INT >= 29) {
                v.put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/TeyvatAlbum");
                v.put(MediaStore.Images.Media.IS_PENDING, 1);
            }
            Uri uri = cr.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
            if (uri == null) {
                call.reject("WRITE_FAILED: insert returned null");
                return;
            }
            java.io.OutputStream os = cr.openOutputStream(uri);
            if (os == null) {
                call.reject("WRITE_FAILED: no output stream");
                return;
            }
            os.write(bytes);
            os.flush();
            os.close();
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues done = new ContentValues();
                done.put(MediaStore.Images.Media.IS_PENDING, 0);
                cr.update(uri, done, null, null);
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("name", name);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("WRITE_FAILED: " + e.getMessage());
        }
    }

    // ---- 内部 ----

    /**
     * 把若干张已落盘的图装进一个 zip。
     * Android 的 Directory.Data 就是 filesDir，路径直接拼即可。
     * 用 deflate（图片已是压缩格式，实际收益不大，但比 store 更容易被第三方解压器接受）。
     */
    @PluginMethod
    public void saveArchive(PluginCall call) {
        JSArray arr = call.getArray("paths");
        String name = call.getString("name", "album.zip");
        if (!name.endsWith(".zip")) name = name + ".zip";
        if (arr == null || arr.length() == 0) {
            call.reject("EMPTY_LIST");
            return;
        }
        File base = getContext().getFilesDir();
        File dir = new File(base, "exports");
        if (!dir.exists() && !dir.mkdirs()) {
            call.reject("CANNOT_CREATE_DIR");
            return;
        }
        File dest = new File(dir, name);
        int n = 0;
        try (ZipOutputStream zos = new ZipOutputStream(
                new BufferedOutputStream(new FileOutputStream(dest)))) {
            for (int i = 0; i < arr.length(); i++) {
                String rel = arr.getString(i);
                if (rel == null) continue;
                File f = new File(base, rel);
                if (!f.isFile()) continue;
                ZipEntry entry = new ZipEntry(f.getName());
                entry.setTime(f.lastModified());
                zos.putNextEntry(entry);
                try (FileInputStream in = new FileInputStream(f)) {
                    byte[] buf = new byte[64 * 1024];
                    int r;
                    while ((r = in.read(buf)) > 0) zos.write(buf, 0, r);
                }
                zos.closeEntry();
                n++;
            }
        } catch (Exception e) {
            dest.delete();
            call.reject("ZIP_FAILED: " + e.getMessage());
            return;
        }
        if (n == 0) {
            dest.delete();
            call.reject("NO_FILES");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("path", "exports/" + name);
        ret.put("name", name);
        ret.put("count", n);
        ret.put("size", dest.length());
        call.resolve(ret);
    }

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
        if (pending == null || loginFinishing) return;
        loginFinishing = true;
        ui.removeCallbacks(pollRunnable);
        closeDialog(() -> {
            if (pending != null) {
                JSObject r = new JSObject();
                r.put("cookie", "");
                r.put("reason", "cancelled");
                pending.resolve(r);
                pending = null;
            }
            loginFinishing = false;
        });
    }

    private void doneTapped() {
        if (pending == null || loginFinishing) return;
        LinkedHashMap<String, String> pairs = currentPairs();
        if (!authReady(pairs)) {
            // 凭据还没齐就点「完成」：留在当前页面继续验证，别关掉弹窗让用户重来
            if (getActivity() != null) {
                android.widget.Toast.makeText(getActivity(),
                        "还没有完成登录，请先完成账号验证", android.widget.Toast.LENGTH_SHORT).show();
            }
            return;
        }
        loginFinishing = true;
        ui.removeCallbacks(pollRunnable);
        String cookie = join(pairs);
        try {
            CookieManager.getInstance().flush();
        } catch (Exception ignored) {
        }
        closeDialog(() -> {
            if (pending != null) {
                JSObject r = new JSObject();
                r.put("cookie", cookie);
                r.put("reason", "ok");
                pending.resolve(r);
                pending = null;
            }
            loginFinishing = false;
        });
    }

    /** 关键登录 Cookie 是否齐全：ltuid + ltoken + (ltmid 或 account_id) */
    private boolean authReady(Map<String, String> m) {
        boolean hasUid = nonEmpty(m.get("ltuid_v2")) || nonEmpty(m.get("ltuid"));
        boolean hasToken = nonEmpty(m.get("ltoken_v2")) || nonEmpty(m.get("ltoken"));
        boolean hasMid = nonEmpty(m.get("ltmid_v2")) || nonEmpty(m.get("ltmid"))
                || nonEmpty(m.get("account_id")) || nonEmpty(m.get("account_id_v2"));
        return hasUid && hasToken && hasMid;
    }

    private boolean nonEmpty(String s) {
        return s != null && !s.isEmpty();
    }

    private String authSignature(Map<String, String> m) {
        String[] keys = {"ltuid_v2", "ltuid", "ltoken_v2", "ltoken", "ltmid_v2", "ltmid",
                "account_id", "account_id_v2", "cookie_token_v2", "cookie_token"};
        StringBuilder sb = new StringBuilder();
        for (String k : keys) {
            sb.append(k).append('=').append(m.get(k) == null ? "" : m.get(k)).append('|');
        }
        return sb.toString();
    }

    /** 页面加载完成/轮询时检查：只有本次登录新写入完整凭据才自动收尾 */
    private void autoFinishIfLoggedIn() {
        if (pending == null || dialog == null || web == null || loginFinishing) return;
        LinkedHashMap<String, String> pairs = currentPairs();
        if (!authReady(pairs)) return;
        if (authSignature(pairs).equals(loginBaseline)) return;
        doneTapped();
    }

    /**
     * 三个域的 Cookie 合并且按键去重。
     * 直接拼接会出现同名键重复（ltuid_v2 在 .mihoyo.com 与 .miyoushe.com 各有一份），
     * 服务端取到哪一个不确定，常见的后果就是「本地看起来已登录、接口仍返回 -100」。
     * 这里以网关域（act.mihoyo.com）的值为准，先到先得。
     */
    private LinkedHashMap<String, String> currentPairs() {
        LinkedHashMap<String, String> map = new LinkedHashMap<>();
        String[] urls = {
            "https://act.mihoyo.com",
            "https://user.mihoyo.com",
            "https://webstatic.mihoyo.com",
            "https://act-hk4e-api.mihoyo.com"
        };
        try {
            CookieManager cm = CookieManager.getInstance();
            for (String u : urls) {
                String c = cm.getCookie(u);
                if (c == null || c.isEmpty()) continue;
                for (String part : c.split(";")) {
                    int eq = part.indexOf('=');
                    if (eq <= 0) continue;
                    String k = part.substring(0, eq).trim();
                    String v = part.substring(eq + 1).trim();
                    if (!map.containsKey(k)) map.put(k, v);
                }
            }
        } catch (Exception ignored) {
        }
        return map;
    }

    private String join(Map<String, String> m) {
        StringBuilder sb = new StringBuilder();
        for (Map.Entry<String, String> e : m.entrySet()) {
            if (sb.length() > 0) sb.append("; ");
            sb.append(e.getKey()).append('=').append(e.getValue());
        }
        return sb.toString();
    }

    private String currentCookie() {
        return join(currentPairs());
    }

    private void closeDialog(Runnable after) {
        ui.removeCallbacks(pollRunnable);
        ui.post(() -> {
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
