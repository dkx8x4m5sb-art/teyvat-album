/* ==========================================================================
   library.js —— 书库：本地缓存、同步、导出
   ========================================================================== */
(function () {
  'use strict';

  const ROOT = 'library';
  const MANIFEST = ROOT + '/manifest.json';

  function extOf(mime) {
    if (!mime) return 'jpg';
    if (mime.indexOf('png') >= 0) return 'png';
    if (mime.indexOf('webp') >= 0) return 'webp';
    if (mime.indexOf('gif') >= 0) return 'gif';
    if (mime.indexOf('svg') >= 0) return 'svg';
    return 'jpg';
  }

  /** 落盘文件名：优先沿用官方 asset 名，保证导出后与官方命名一致 */
  function fileFor(book, page) {
    const base = page.name || `chapter_${book.id}_content_${(page.index || 0) + 1}`;
    return `${ROOT}/${book.slug}/pages/${base}`;
  }

  const Library = {
    EVENT_PAGE: (window.Api && window.Api.EVENT_PAGE) || '',
    LOGIN_PAGE: (window.Api && window.Api.LOGIN_PAGE) || 'https://user.mihoyo.com/',

    /**
     * 把落盘信息挂到页面对象上，供 UI 直接取 src。
     * 封面这里踩过坑：以前用「第一页本地缓存」直接覆盖 cover，
     * 缓存目录被清掉（或首次安装尚未下载）时本地路径全部失效，
     * 书架整块封面就变成破图。现在官方字段优先，本地只做补充。
     */
    decorate(books) {
      return (books || []).map((b) => {
        const pages = (b.pages || []).map((p) => {
          const src = p.file ? B.fs.toSrc(p.file) : '';
          return Object.assign({}, p, { src });
        });
        const firstLocal = (pages.find((p) => p.src) || {}).src || '';
        const remote = (pages[0] && pages[0].url) || '';
        const cover = b.homeCover || b.cover || firstLocal || remote;
        return Object.assign({}, b, { pages, cover, coverLocal: firstLocal });
      });
    },

    async load() {
      if (!B.isNative) {
        try {
          const raw = localStorage.getItem('ta:manifest');
          return raw ? this.decorate(JSON.parse(raw).books) : [];
        } catch (e) {
          return [];
        }
      }
      const b64 = await B.fs.readBase64(MANIFEST);
      if (!b64) return [];
      try {
        const json = JSON.parse(decodeURIComponent(escape(atob(b64))));
        return this.decorate(json.books || []);
      } catch (e) {
        return [];
      }
    },

    async saveManifest(books) {
      const plain = books.map((b) => ({
        id: b.id, slug: b.slug, title: b.title, subtitle: b.subtitle, volume: b.volume,
        bgm: b.bgm, opensAt: b.opensAt, available: b.available,
        pageCount: b.pageCount,
        cover: b.cover || '', homeCover: b.homeCover || '', icon: b.icon || '',
        pages: b.pages.map((p) => ({
          index: p.index, url: p.url, name: p.name || '', file: p.file || '',
        })),
      }));
      const text = JSON.stringify({ at: Date.now(), books: plain });
      if (!B.isNative) {
        try { localStorage.setItem('ta:manifest', text); } catch (e) { /* 配额 */ }
        return;
      }
      const b64 = btoa(unescape(encodeURIComponent(text)));
      await B.fs.writeBase64(MANIFEST, b64);
    },

    /** 同步：拉接口 + 增量下载图片 */
    async sync(opts) {
      const downloadImages = !opts || opts.downloadImages !== false;
      const onProgress = (opts && opts.onProgress) || (() => {});

      const books = await Api.fetchAlbum();
      if (!books.length) {
        const err = new Error('接口未返回任何卷册');
        err.code = 'EMPTY';
        throw err;
      }

      const prev = await this.load();
      const prevMap = new Map(prev.map((b) => [b.slug, b]));

      let total = 0;
      let done = 0;
      books.forEach((b) => { total += b.pages.length; });
      let updated = false;

      for (const b of books) {
        const old = prevMap.get(b.slug);
        const oldPages = new Map(((old && old.pages) || []).map((p) => [p.url, p.file]));

        for (const p of b.pages) {
          const hit = oldPages.get(p.url);
          if (hit && await B.fs.exists(hit)) {
            p.file = hit;
            done++;
            onProgress({ done, total, book: b.title });
            continue;
          }
          if (!downloadImages) {
            done++;
            onProgress({ done, total, book: b.title });
            continue;
          }
          if (!B.isNative) {
            // 浏览器不落盘，直接用远程地址
            done++;
            onProgress({ done, total, book: b.title });
            continue;
          }
          try {
            const { b64, mime } = await B.fetchBinary(p.url);
            const path = `${fileFor(b, p)}.${extOf(mime)}`;
            await B.fs.writeBase64(path, b64);
            p.file = path;
            updated = true;
          } catch (e) {
            p.file = '';
          }
          done++;
          onProgress({ done, total, book: b.title });
        }
      }

      if (!updated) {
        const changed = books.some((b) => {
          const old = prevMap.get(b.slug);
          return !old || old.pageCount !== b.pageCount || old.title !== b.title;
        });
        updated = changed;
      }

      await this.saveManifest(books);
      return { books: this.decorate(books), updated, total };
    },

    /** 导出若干页到「文件」应用 / 相册 */
    async savePages(book, indexes) {
      if (!B.isNative) return { ok: false, message: '浏览器环境请用下载' };
      const paths = [];
      for (const i of indexes) {
        const p = book.pages[i];
        if (!p) continue;
        let file = p.file;
        if (!file) {
          try {
            const { b64, mime } = await B.fetchBinary(p.url);
            file = `${ROOT}/export/${book.slug}-${String(i + 1).padStart(3, '0')}.${extOf(mime)}`;
            await B.fs.writeBase64(file, b64);
          } catch (e) {
            continue;
          }
        }
        paths.push(file);
      }
      return { ok: paths.length > 0, paths, srcs: paths.map((f) => B.fs.toSrc(f)) };
    },

    /** 整册导出 */
    async exportBook(book) {
      if (!B.isNative) return { ok: false, message: '浏览器环境不支持整册导出' };
      const idx = book.pages.map((_, i) => i);
      return this.savePages(book, idx);
    },

    /**
     * 整册打成一个 zip。
     * 之所以走原生：一本设定集 20 页左右、单页 1–3 MB，
     * 在 JS 里拼 zip 要把所有字节同时读进内存（base64 再膨胀 4/3），
     * 低端机上很容易被系统杀掉。原生是流式写入，内存占用只有一个文件。
     */
    async exportZip(book, onProgress) {
      if (!B.isNative) return { ok: false, message: '浏览器环境不支持打包' };
      if (!book || !book.pages || !book.pages.length) {
        return { ok: false, message: '这本书还没有可导出的页面' };
      }
      const click = typeof onProgress === 'function' ? onProgress : () => {};

      const paths = [];
      for (let i = 0; i < book.pages.length; i++) {
        const p = book.pages[i];
        let file = p.file;
        if (file && !(await B.fs.exists(file))) file = '';
        if (!file) {
          try {
            const { b64, mime } = await B.fetchBinary(p.url);
            file = `${fileFor(book, p)}.${extOf(mime)}`;
            await B.fs.writeBase64(file, b64);
            p.file = file;
          } catch (e) {
            continue;
          }
        }
        paths.push(file);
        click({ done: i + 1, total: book.pages.length });
      }
      if (!paths.length) return { ok: false, message: '原图下载失败，请检查网络或登录状态' };

      // 文件名去掉路径里不允许的字符，中文书名保持可读
      const safe = String(book.title || book.slug || 'album')
        .replace(/[\\/:*?"<>|]/g, '_')
        .trim();
      const name = `${safe}.zip`;
      const r = await B.saveArchive({ paths, name });
      if (!r || !r.ok) return { ok: false, message: (r && r.message) || '打包失败' };
      return { ok: true, path: r.path, name, count: paths.length };
    },

    async clear() {
      if (B.isNative) {
        await B.fs.rmdir(ROOT);
      } else {
        try { localStorage.removeItem('ta:manifest'); } catch (e) { /* 忽略 */ }
      }
    },
  };

  window.Library = Library;
})();
