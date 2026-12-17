/* ==========================================================================
   platform.js —— 运行环境适配层
   原生（Capacitor）与浏览器共用同一套 UI，差异全部收敛在此处。
   ========================================================================== */
(function () {
  'use strict';

  const Cap = window.Capacitor;
  const isNative = !!(Cap && typeof Cap.isNativePlatform === 'function' && Cap.isNativePlatform());
  const P = (Cap && Cap.Plugins) || {};

  /**
   * 插件代理。
   * AlbumAuth 是编译期注入的本地方案：iOS 的 registerPluginInstance 发生在
   * WebView 已加载之后，JSExport 追加的 user script 对当前页面不会重跑，
   * 因此 Cap.Plugins.AlbumAuth 可能缺席。此时用 Capacitor.registerPlugin 造一个
   * 同名代理，调用仍会按 pluginId 落到原生已注册的实例上。
   */
  const LATE_PLUGINS = { AlbumAuth: 1 };

  const canLateRegister = (name) =>
    isNative && LATE_PLUGINS[name] === 1 && Cap && typeof Cap.registerPlugin === 'function';

  // has 与 plug 必须一致：出现过 has=true 而 plug 返回 undefined，
  // 结果 login 里 plug().open 直接抛 "undefined is not an object"
  const has = (name) => Boolean(P[name]) || canLateRegister(name);
  const plug = (name) => {
    if (P[name]) return P[name];
    if (canLateRegister(name)) {
      try { return Cap.registerPlugin(name); } catch (e) { return undefined; }
    }
    return undefined;
  };

  /* ---------------- 键值存储 ---------------- */
  const kv = {
    async get(key, fallback) {
      try {
        if (has('Preferences')) {
          const r = await plug('Preferences').get({ key });
          return r && r.value != null ? r.value : fallback;
        }
        const v = localStorage.getItem('ta:' + key);
        return v == null ? fallback : v;
      } catch (e) {
        return fallback;
      }
    },
    async set(key, value) {
      try {
        if (has('Preferences')) return await plug('Preferences').set({ key, value: String(value) });
        localStorage.setItem('ta:' + key, String(value));
      } catch (e) { /* 忽略 */ }
    },
    async del(key) {
      try {
        if (has('Preferences')) return await plug('Preferences').remove({ key });
        localStorage.removeItem('ta:' + key);
      } catch (e) { /* 忽略 */ }
    },
  };

  /* ---------------- 网络 ----------------
     原生走 CapacitorHttp：由系统 HTTP 栈发出，不受 WebView 的 CORS 限制，
     并且与 WebView 共用 Cookie 容器（iOS URLSession / Android OkHttp CookieJar）。
     浏览器下退化为 fetch + credentials:include。                          */
  async function request(opts) {
    const { url, method = 'GET', headers = {}, data, timeout = 20000 } = opts;
    if (has('CapacitorHttp')) {
      const r = await plug('CapacitorHttp').request({
        url, method, headers, data,
        connectTimeout: timeout,
        readTimeout: timeout,
        responseType: 'text',
      });
      return { status: r.status, body: r.data, headers: r.headers || {} };
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(url, {
        method, headers,
        body: method === 'GET' ? undefined : data,
        credentials: 'include',
        signal: ctrl.signal,
      });
      const body = await res.text();
      return { status: res.status, body, headers: Object.fromEntries(res.headers) };
    } finally {
      clearTimeout(timer);
    }
  }

  async function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => {
        const s = String(fr.result || '');
        resolve(s.slice(s.indexOf(',') + 1));
      };
      fr.onerror = reject;
      fr.readAsDataURL(blob);
    });
  }

  /** 取二进制资源，统一返回 { b64, mime } */
  async function fetchBinary(url, timeout = 30000) {
    if (has('CapacitorHttp')) {
      const r = await plug('CapacitorHttp').request({
        url, method: 'GET', responseType: 'blob',
        connectTimeout: timeout, readTimeout: timeout,
      });
      const d = r.data;
      if (typeof d === 'string') {
        const mime = (r.headers && (r.headers['content-type'] || r.headers['Content-Type'])) || 'image/jpeg';
        return { b64: d, mime };
      }
      return { b64: await blobToBase64(d), mime: (d && d.type) || 'image/jpeg' };
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(url, { credentials: 'include', signal: ctrl.signal });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const blob = await res.blob();
      return { b64: await blobToBase64(blob), mime: blob.type || 'image/jpeg' };
    } finally {
      clearTimeout(timer);
    }
  }

  /* ---------------- 文件 ---------------- */
  const FS = () => plug('Filesystem');
  const DIR = () => (isNative && FS() ? 'DATA' : 'DOCUMENTS');

  const srcCache = Object.create(null);
  const fs = {
    async ensureDir(dir) {
      if (!isNative || !FS()) return;
      try {
        await FS().mkdir({ path: dir, directory: DIR(), recursive: true });
      } catch (e) { /* 已存在 */ }
    },
    /** 以 base64 写入；浏览器下抛错，由调用方跳过 */
    async writeBase64(path, b64) {
      if (!isNative || !FS()) throw new Error('NO_FS');
      const slash = path.lastIndexOf('/');
      if (slash > 0) await this.ensureDir(path.slice(0, slash));
      await FS().writeFile({ path, data: b64, directory: DIR(), recursive: true });
      return path;
    },
    async readBase64(path) {
      if (!isNative || !FS()) return null;
      try {
        const r = await FS().readFile({ path, directory: DIR() });
        return r.data;
      } catch (e) {
        return null;
      }
    },
    async exists(path) {
      if (!isNative || !FS()) return false;
      try {
        await FS().stat({ path, directory: DIR() });
        return true;
      } catch (e) {
        return false;
      }
    },
    async remove(path) {
      if (!isNative || !FS()) return;
      try {
        await FS().deleteFile({ path, directory: DIR() });
      } catch (e) { /* 忽略 */ }
    },
    async rmdir(path) {
      if (!isNative || !FS()) return;
      try {
        await FS().rmdir({ path, directory: DIR(), recursive: true });
      } catch (e) { /* 忽略 */ }
    },
    /**
     * 本地路径 → 可直接放进 <img src> 的 URL（异步）。
     *
     * Capacitor 6 的 convertFileSrc 只认以 /、file://、content:// 开头的绝对路径，
     * 传 Filesystem 的相对路径（library/xxx/pages/xxx.png）会被原样返回；
     * 再被 absUrl 当成站内相对地址拼到活动域名下，变成 404。
     * 所以先用 Filesystem.getUri 取出带 DATA/DOCUMENTS 目录前缀的 file://
     * 绝对地址，再交给 convertFileSrc 换成 WebView 本地服务地址。
     */
    async resolveSrc(path) {
      const key = String(path || '');
      if (!key) return '';
      if (srcCache[key] !== undefined) return srcCache[key];
      if (!isNative || !FS() || !Cap.convertFileSrc) return '';
      let out = '';
      try {
        const r = await FS().getUri({ path: key, directory: DIR() });
        const uri = (r && r.uri) || '';
        if (uri) {
          const u = String(Cap.convertFileSrc(uri) || '');
          if (/^(capacitor|https?|file|content):/i.test(u)) out = u;
        }
      } catch (e) {
        out = '';
      }
      // 转换失败不缓存：文件稍后补下载成功时还能再算
      if (out) srcCache[key] = out;
      return out;
    },
    /** 同步版本：只接受已经是绝对路径的输入（相对路径无法确定目录，返回空由调用方回退） */
    toSrc(path) {
      if (!isNative || !Cap.convertFileSrc) return '';
      const p = String(path || '');
      if (!/^(\/|file:\/\/|content:\/\/)/.test(p)) return '';
      const out = String(Cap.convertFileSrc(p, DIR()) || '');
      return /^(capacitor|https?|file|content):/i.test(out) ? out : '';
    },
    async usage() {
      if (!isNative || !FS()) return null;
      try {
        const r = await FS().readdir({ path: '', directory: DIR() });
        return r.files.length;
      } catch (e) {
        return null;
      }
    },
  };

  /* ---------------- 账号 ---------------- */
  const auth = {
    /** 是否具备应用内登录通道（原生插件 AlbumAuth） */
    get available() {
      return Boolean(plug('AlbumAuth'));
    },
    /**
     * 打开应用内登录页，用户登录后由原生层回传 cookie 串。
     * 返回 { ok, cookie } 或 { ok:false, reason }
     */
    async login(url) {
      const p = plug('AlbumAuth');
      if (!p || typeof p.open !== 'function') return { ok: false, reason: 'unsupported' };
      try {
        const r = await p.open({ url });
        return { ok: !!(r && r.cookie), cookie: r && r.cookie, reason: r && r.reason };
      } catch (e) {
        return { ok: false, reason: 'error', message: e && e.message };
      }
    },
    async logout() {
      const p = plug('AlbumAuth');
      if (!p || typeof p.clear !== 'function') return { ok: true };
      try {
        await p.clear();
      } catch (e) { /* 忽略 */ }
      return { ok: true };
    },
    /** 从原生 Cookie 容器里直接读一次（用于启动时判断已登录） */
    async peek() {
      const p = plug('AlbumAuth');
      if (!p || typeof p.read !== 'function') return '';
      try {
        const r = await p.read();
        return (r && r.cookie) || '';
      } catch (e) {
        return '';
      }
    },
    /**
     * 读 Cookie 的元信息（键名列表，不含值），用于诊断。
     * 只关心「有没有 ltoken_v2 / ltuid_v2」这类结构性信息，不涉及凭据本身。
     */
    async inspect() {
      const p = plug('AlbumAuth');
      if (!p || typeof p.read !== 'function') return { cookie: '', keys: [], count: 0 };
      try {
        const r = await p.read();
        return {
          cookie: (r && r.cookie) || '',
          keys: (r && r.keys) || [],
          count: (r && r.count) || 0,
        };
      } catch (e) {
        return { cookie: '', keys: [], count: 0 };
      }
    },
    /**
     * 让 WebView 自己发一次活动接口请求（Cookie 由 WebKit 按同源规则携带，含 HttpOnly）。
     * 返回值里的 retcode 可以直接区分：
     *   0    -> 登录态有效，问题在请求头或 Cookie 拼接
     *   -100 -> Cookie / 账号本身不行
     */
    async probe() {
      const p = plug('AlbumAuth');
      if (!p || typeof p.probe !== 'function') {
        return { ok: false, supported: false, message: '当前原生层不支持诊断探针' };
      }
      try {
        const r = await p.probe();
        return Object.assign({ supported: true }, r || {});
      } catch (e) {
        return { ok: false, supported: true, message: (e && e.message) || 'probe failed' };
      }
    },
  };

  /* ---------------- 相册 ----------------
     写入相册必须走原生：WKWebView 的图片长按菜单在缺少
     NSPhotoLibraryAddUsageDescription 时会被系统直接杀进程，
     这里统一换成插件内的 PHPhotoLibrary（iOS）/ MediaStore（Android）。 */
  async function saveImage(opts) {
    const { dataUrl, name } = opts || {};
    const p = plug('AlbumAuth');
    if (!p || typeof p.saveImage !== 'function') {
      return { ok: false, reason: 'UNSUPPORTED', message: '当前原生层不支持写入相册' };
    }
    try {
      const r = await p.saveImage({ dataUrl, name });
      return Object.assign({ ok: true }, r || {});
    } catch (e) {
      const msg = String((e && e.message) || e || '');
      let reason = 'ERROR';
      if (/DENIED|not authorized|权限/i.test(msg)) reason = 'DENIED';
      else if (/DECODE|data url/i.test(msg)) reason = 'DECODE';
      return { ok: false, reason, message: msg };
    }
  }

  /* ---------------- 打包 ----------------
     原生侧把若干张图装进一个 zip（iOS 手写 store 模式、Android 走 ZipOutputStream），
     返回沙箱内的文件路径，交给分享面板「存储到文件」。 */
  async function saveArchive(opts) {
    const { paths, name } = opts || {};
    const p = plug('AlbumAuth');
    if (!p || typeof p.saveArchive !== 'function') {
      return { ok: false, reason: 'UNSUPPORTED', message: '当前原生层不支持打包' };
    }
    try {
      const r = await p.saveArchive({ paths: paths || [], name: name || 'album.zip' });
      return Object.assign({ ok: true }, r || {});
    } catch (e) {
      return { ok: false, reason: 'ERROR', message: String((e && e.message) || e || '打包失败') };
    }
  }

  /* ---------------- 安全区 ----------------
     原生把 UIView.safeAreaInsets 回传上来，JS 写进 CSS 变量。
     只有 ios.contentInset = never 时才需要，Web 端返回 null。 */
  async function metrics() {
    const p = plug('AlbumAuth');
    if (!p || typeof p.metrics !== 'function') return null;
    try {
      const r = await p.metrics();
      return r || null;
    } catch (e) {
      return null;
    }
  }

  /* ---------------- 其他 ---------------- */
  async function openExternal(url) {
    if (!/^https?:\/\//i.test(String(url))) return;
    try {
      if (has('Browser')) return await plug('Browser').open({ url });
      if (isNative && Cap.openExternal) return await Cap.openExternal(url);
      window.open(url, '_blank', 'noopener');
    } catch (e) {
      window.open(url, '_blank', 'noopener');
    }
  }

  const orientation = {
    async lock(mode) {
      // mode: 'portrait' | 'auto'
      try {
        if (has('ScreenOrientation')) {
          if (mode === 'auto') await plug('ScreenOrientation').unlock();
          else await plug('ScreenOrientation').lock({ orientation: 'portrait' });
          return true;
        }
      } catch (e) { /* 忽略 */ }
      return false;
    },
  };

  async function shareFile(path, title) {
    try {
      if (has('Share')) {
        const uri = await FS().getUri({ path, directory: DIR() });
        await plug('Share').share({ title, url: uri.uri, dialogTitle: title });
        return true;
      }
    } catch (e) { /* 忽略 */ }
    return false;
  }

  const info = {
    platform: isNative ? (Cap.getPlatform && Cap.getPlatform()) : 'web',
    native: isNative,
    version: '0.1.0',
  };

  function on(event, cb) {
    if (!isNative || !has('App')) return () => {};
    try {
      const h = plug('App').addListener(event, cb);
      return () => h && h.remove && h.remove();
    } catch (e) {
      return () => {};
    }
  }

  window.B = {
    isNative,
    info,
    kv,
    request,
    fetchBinary,
    fs,
    auth,
    saveImage,
    saveArchive,
    metrics,
    openExternal,
    orientation,
    shareFile,
    on,
    has,
  };
})();
