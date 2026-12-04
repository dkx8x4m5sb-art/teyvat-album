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

  function fileFor(book, page) {
    return `${ROOT}/${book.slug}/pages/${String(page.index + 1).padStart(3, '0')}`;
  }

  const Library = {
    EVENT_PAGE: (window.Api && window.Api.EVENT_PAGE) || '',
    LOGIN_PAGE: (window.Api && window.Api.LOGIN_PAGE) || 'https://user.mihoyo.com/',

    /** 把落盘信息挂到页面对象上，供 UI 直接取 src */
    decorate(books) {
      return (books || []).map((b) => {
        const pages = (b.pages || []).map((p) => {
          const src = p.file ? B.fs.toSrc(p.file) : '';
          return Object.assign({}, p, { src });
        });
        const coverPage = pages.find((p) => p.src) || pages[0];
        return Object.assign({}, b, {
          pages,
          cover: (coverPage && (coverPage.src || coverPage.url)) || b.cover,
        });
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
        pages: b.pages.map((p) => ({ index: p.index, url: p.url, file: p.file || '' })),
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
