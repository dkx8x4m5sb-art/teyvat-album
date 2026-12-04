/* ==========================================================================
   app.js —— 界面与交互
   ========================================================================== */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const on = (el, ev, fn, opts) => el && el.addEventListener(ev, fn, opts);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  const state = {
    books: [],
    book: null,
    page: 0,
    layout: 'single',
    manualLayout: false,
    themeMode: 'auto',
    slot: 'night',
    settings: {
      musicEnabled: true,
      volume: 0.45,
      quality: 'lossless',
      autoSync: true,
      downloadImages: true,
      orientation: 'portrait',
    },
    syncing: false,
    loggedIn: false,
    loggingIn: false,
    loginAutoOff: false,
    settingsOpen: false,
    /** 最近一次登录诊断结果：{ keys, count, probe } */
    auth: null,
  };

  /* ---------------- 主题 ---------------- */
  const THEME_COLOR = {
    dawn: '#3a2b3f', day: '#8a5b52', dusk: '#4a2a1e', night: '#221419',
  };

  function applyTheme(slot, force) {
    if (state.themeMode !== 'auto' && !force) slot = state.themeMode;
    state.slot = slot;
    document.documentElement.setAttribute('data-theme', slot);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', THEME_COLOR[slot] || '#0b0e14');
    [...document.querySelectorAll('#segTheme button')].forEach((b) => {
      const v = b.dataset.theme;
      b.classList.toggle('is-on', v === 'auto' ? state.themeMode === 'auto' : (state.themeMode !== 'auto' && state.themeMode === slot));
    });
  }

  /* ---------------- Toast ---------------- */
  let toastTimer = null;
  function toast(msg, ms) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('is-on'), ms || 2400);
  }

  /* ---------------- 书架 ---------------- */

  function coverFor(b, i) {
    if (b.cover) return b.cover;
    const p = b.pages && b.pages[0];
    const src = p && (p.src || p.url);
    // 空白页模板不能当封面用，宁可留空框
    if (src && src.indexOf('reader-mobile-frame') < 0) return src;
    return '';
  }

  function bookCard(b, i) {
    const el = document.createElement('article');
    el.className = 'book';
    el.style.animationDelay = (i * 80) + 'ms';
    const title = b.title || '未命名';
    const en = String(b.en || b.subtitle || 'TEYVAT ALBUM').toUpperCase().slice(0, 24);
    const cover = coverFor(b, i);
    el.innerHTML = `
      <div class="spine"><b>${title}</b></div>
      <div class="face">
        <div class="face-title">${title}</div>
        <div class="face-en">${en}</div>
        <div class="pic">
          ${cover ? `<img class="shot" src="${cover}" alt="" loading="lazy">` : '<span class="pic-ph"></span>'}
          <img class="frame" src="assets/card-frame.png" alt="">
        </div>
      </div>
      <i class="cnr a"></i><i class="cnr b"></i><i class="cnr c"></i><i class="cnr d"></i>`;
    el.addEventListener('click', () => openBook(b));
    return el;
  }

  /** 官方锁定封面（book-cover-locked.png）做的未开放卷册卡 */
  function lockedCard(text, note, i) {
    const el = document.createElement('article');
    el.className = 'book locked';
    el.style.animationDelay = ((i || 0) * 80) + 'ms';
    el.innerHTML = `
      <div class="spine"><b>「未开放」</b></div>
      <div class="face">
        <div class="face-title">${text}</div>
        <div class="face-en">COMING SOON</div>
        <div class="lock-note">${note}</div>
      </div>
      <i class="cnr a"></i><i class="cnr b"></i><i class="cnr c"></i><i class="cnr d"></i>`;
    el.addEventListener('click', () => toast('这一卷官方还没开放，先看看已上架的卷册吧', 2600));
    return el;
  }

  /* ---------------- 阅读进度 ---------------- */
  function saveProgress(b, page) {
    if (!b) return;
    try {
      localStorage.setItem('progress', JSON.stringify({
        slug: b.slug, title: b.title, page: page || 0, at: Date.now(),
      }));
    } catch (e) { /* 隐私模式忽略 */ }
    updateContinue();
  }

  function readProgress() {
    try { return JSON.parse(localStorage.getItem('progress') || 'null'); } catch (e) { return null; }
  }

  function updateContinue() {
    const p = readProgress();
    const btn = $('btnContinue');
    if (!btn) return;
    const hit = p && state.books.some((b) => b.slug === p.slug);
    const any = state.books.length > 0;
    btn.classList.toggle('hide', !(hit || any));
    const label = btn.querySelector('span');
    if (label) label.textContent = hit ? '继续阅读' : '开始阅读';
    btn.title = hit ? `《${p.title}》第 ${p.page + 1} 页` : '从第一卷开始';
  }

  function renderShelf() {
    const grid = $('shelfGrid');
    grid.innerHTML = '';
    $('bookCount').textContent = String(state.books.length);

    if (!state.books.length) {
      const empty = document.createElement('div');
      empty.className = 'shelf-empty';
      empty.innerHTML = `<p>书架还空着</p><small>登录后点右上角同步，<br>拉取《果壳里的提瓦特》纪念册</small>`;
      grid.appendChild(empty);
    } else {
      state.books.forEach((b, i) => grid.appendChild(bookCard(b, i)));
      grid.appendChild(lockedCard('下一卷', '2027 年 1 月 6 日 20:00 开启', state.books.length));
    }

    $('shelfNote').textContent = state.books.length
      ? `— 共 ${state.books.length} 卷 · 下滑查看 —`
      : '— 还没有卷册 —';
    updateContinue();
  }

  /* ---------------- 阅读器 ---------------- */
  function pageSrc(p) {
    if (!p) return '';
    return p.src || p.url || '';
  }

  function isSpread() {
    return state.layout === 'spread' && window.innerWidth > window.innerHeight;
  }

  function renderPages(animate) {
    try {
      renderPagesInner(animate);
    } catch (e) {
      // 兜底：任何字段缺失都不该让阅读器停在一张空白页上
      console.error('[reader] renderPages failed', e);
      toast('这一页渲染失败：' + ((e && e.message) || e), 3600);
    }
  }

  function renderPagesInner(animate) {
    const b = state.book;
    if (!b) return;
    const spread = isSpread();
    const pagesEl = $('pages');
    const imgL = $('pageL').querySelector('img');
    const imgR = $('pageR').querySelector('img');

    $('pageL').style.display = '';
    $('pageR').style.display = spread ? '' : 'none';
    $('pageL').classList.toggle('is-single', !spread);

    const left = b.pages[state.page] || null;
    const right = spread ? (b.pages[state.page + 1] || null) : null;

    const setImg = (img, p, idx) => {
      const fig = img.parentElement;
      if (!p) {
        img.removeAttribute('src');
        fig.style.opacity = '.35';
        return;
      }
      fig.style.opacity = '';
      img.onerror = () => {
        if (p.url && img.src !== p.url) img.src = p.url;
      };
      const src = pageSrc(p);
      if (img.getAttribute('src') !== src) {
        if (!animate) img.style.animation = 'none';
        img.src = src;
        if (!animate) requestAnimationFrame(() => { img.style.animation = ''; });
      }
      img.dataset.index = String(idx);
    };

    setImg(imgL, left, state.page);
    setImg(imgR, right, state.page + 1);

    const total = b.pageCount;
    $('pageTotal').textContent = `共 ${total} 页`;
    const from = state.page + 1;
    const to = spread ? Math.min(state.page + 2, total) : from;
    $('pageLabel').textContent = from === to ? `第 ${from} 页` : `${from}–${to}`;

    const slider = $('pageSlider');
    slider.max = String(Math.max(0, total - (spread ? 2 : 1)));
    slider.value = String(clamp(state.page, 0, Number(slider.max)));

    $('btnPrev').disabled = state.page <= 0;
    $('btnNext').disabled = state.page + (spread ? 1 : 0) >= total - 1;
    $('readerMeta').textContent = `卷 ${b.volume || '壹'} · ${total} 页`;
    $('readerName').textContent = b.title || '';
  }

  function goPage(i, animate) {
    const b = state.book;
    if (!b) return;
    const spread = isSpread();
    let v = clamp(i, 0, b.pageCount - 1);
    if (spread) v -= v % 2;
    state.page = v;
    renderPages(animate !== false);
    saveProgress(state.book, v);
  }

  function step(n) {
    const spread = isSpread() ? 2 : 1;
    goPage(state.page + n * spread);
  }

  function openBook(b, startPage) {
    if (!b) return;
    // 接口偶尔会给出 pageCount 与 pages 不一致的卷（例如首页接口只返回骨架），
    // 这里统一按真实页数校正，否则 clamp 会算出 NaN、阅读器白屏。
    if (!Array.isArray(b.pages)) b.pages = [];
    if (!b.pageCount) b.pageCount = b.pages.length;
    if (!b.pageCount) {
      toast(`《${b.title || '本书'}》暂无可用页面，请先点右上角同步`, 3200);
      return;
    }
    state.book = b;
    state.page = clamp(Number(startPage) || 0, 0, Math.max(0, (b.pageCount || 1) - 1));
    document.body.classList.add('is-reading');
    $('viewShelf').classList.remove('is-active');
    $('viewReader').classList.add('is-active');
    $('viewReader').scrollTop = 0;
    // 竖屏单页 / 横屏双页
    state.layout = window.innerWidth > window.innerHeight ? 'spread' : 'single';
    renderPages(false);
    saveProgress(b, state.page);
    if (b.demo) toast('未登录：当前是空白页模板，登录后才会加载本书正文', 3600);
    if (b.bgm) Music.play({ chapterSrc: b.bgm, chapterName: b.title });
    else Music.play({});
  }

  function closeBook() {
    document.body.classList.remove('is-reading');
    $('viewReader').classList.remove('is-active');
    $('viewShelf').classList.add('is-active');
    state.book = null;
    if (state.settings.musicEnabled) Music.play({});
    updateContinue();
  }

  async function exportWholeBook() {
    const b = state.book;
    if (!b) return;
    if (!B.isNative) {
      toast('浏览器环境请逐页下载，或使用 App 导出整卷');
      return;
    }
    toast(`正在整理《${b.title}》共 ${b.pageCount} 页，请稍候…`, 3000);
    const r = await Library.exportBook(b);
    if (r && r.ok) {
      toast('已导出，正在打开分享面板');
      B.shareFile(r.paths[0], `《${b.title}》设定集`);
    } else {
      toast('导出失败：' + ((r && r.message) || '未知错误'), 3200);
    }
  }

  /* ---------------- 图片查看器 ---------------- */
  const lb = {
    open: false,
    pages: [],
    i: 0,
    scale: 1,
    tx: 0,
    ty: 0,
    pts: new Map(),
    startDist: 0,
    startScale: 1,
    startX: 0,
    startY: 0,
    lastTap: 0,
    dragging: false,

    show(pages, index) {
      this.pages = pages || [];
      this.i = index || 0;
      this.open = true;
      this.reset();
      $('lightbox').classList.add('is-open');
      $('lightbox').setAttribute('aria-hidden', 'false');
      this.render();
    },

    render() {
      const p = this.pages[this.i];
      const img = $('lbImg');
      img.classList.remove('is-loaded');
      if (!p) return;
      img.onload = () => img.classList.add('is-loaded');
      img.onerror = () => {
        if (p.url && img.src !== p.url) img.src = p.url;
      };
      img.src = pageSrc(p);
      $('lbIndex').textContent = `${this.i + 1} / ${this.pages.length}`;
      $('lbPrev').disabled = this.i <= 0;
      $('lbNext').disabled = this.i >= this.pages.length - 1;
      this.reset();
    },

    reset() {
      this.scale = 1; this.tx = 0; this.ty = 0;
      this.apply();
    },

    apply() {
      $('lbImg').style.transform = `translate(${this.tx}px, ${this.ty}px) scale(${this.scale})`;
      $('lbHint').style.opacity = this.scale > 1 ? '0' : '';
    },

    zoom(factor, cx, cy) {
      const prev = this.scale;
      this.scale = clamp(this.scale * factor, 1, 6);
      if (this.scale === 1) { this.tx = 0; this.ty = 0; }
      else if (cx != null) {
        const r = $('lbStage').getBoundingClientRect();
        const ox = cx - r.left - r.width / 2;
        const oy = cy - r.top - r.height / 2;
        const k = this.scale / prev;
        this.tx = ox - (ox - this.tx) * k;
        this.ty = oy - (oy - this.ty) * k;
      }
      this.apply();
    },

    prev() { if (this.i > 0) { this.i--; this.render(); } },
    next() { if (this.i < this.pages.length - 1) { this.i++; this.render(); } },
    close() {
      this.open = false;
      $('lightbox').classList.remove('is-open');
      $('lightbox').setAttribute('aria-hidden', 'true');
    },

    bind() {
      const stage = $('lbStage');

      stage.addEventListener('pointerdown', (e) => {
        stage.setPointerCapture(e.pointerId);
        this.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this.pts.size === 2) {
          const [a, b] = [...this.pts.values()];
          this.startDist = Math.hypot(a.x - b.x, a.y - b.y);
          this.startScale = this.scale;
          this.dragging = false;
        } else if (this.pts.size === 1) {
          this.startX = e.clientX - this.tx;
          this.startY = e.clientY - this.ty;
          this.dragging = this.scale > 1;
        }
      });

      stage.addEventListener('pointermove', (e) => {
        if (!this.pts.has(e.pointerId)) return;
        this.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });

        if (this.pts.size === 2 && this.startDist) {
          const [a, b] = [...this.pts.values()];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          const next = clamp(this.startScale * (d / this.startDist), 1, 6);
          const r = $('lbStage').getBoundingClientRect();
          this.zoom(next / this.scale, (a.x + b.x) / 2, (a.y + b.y) / 2);
          this.apply();
        } else if (this.pts.size === 1 && this.dragging) {
          const r = stage.getBoundingClientRect();
          const maxX = (r.width * (this.scale - 1)) / 2 + 40;
          const maxY = (r.height * (this.scale - 1)) / 2 + 40;
          this.tx = clamp(e.clientX - this.startX, -maxX, maxX);
          this.ty = clamp(e.clientY - this.startY, -maxY, maxY);
          this.apply();
        }
      });

      const up = (e) => {
        const wasSingle = this.pts.size === 1;
        this.pts.delete(e.pointerId);
        if (this.pts.size < 2) this.startDist = 0;
        if (wasSingle && !this.dragging) {
          const now = Date.now();
          if (now - this.lastTap < 280) {
            this.zoom(this.scale > 1 ? 0.001 : 2.2, e.clientX, e.clientY);
            this.lastTap = 0;
          } else {
            this.lastTap = now;
          }
        }
        if (this.pts.size === 0) this.dragging = false;
      };
      stage.addEventListener('pointerup', up);
      stage.addEventListener('pointercancel', up);
      on(stage, 'wheel', (e) => {
        e.preventDefault();
        this.zoom(e.deltaY < 0 ? 1.12 : 0.89, e.clientX, e.clientY);
      }, { passive: false });

      on($('lbClose'), 'click', () => this.close());
      on($('lbPrev'), 'click', () => this.prev());
      on($('lbNext'), 'click', () => this.next());
      on($('lbZoomIn'), 'click', () => this.zoom(1.4));
      on($('lbZoomOut'), 'click', () => this.zoom(0.7));
      on($('lbSave'), 'click', () => saveCurrent());
    },
  };

  /* ---------------- 保存 ---------------- */
  async function saveCurrent() {
    const p = lb.pages[lb.i];
    const b = state.book || (state.books[0] || {});
    if (!p) return;
    if (!B.isNative) {
      const a = document.createElement('a');
      a.href = pageSrc(p);
      a.download = `${b.title || 'page'}-${String(lb.i + 1).padStart(3, '0')}.png`;
      a.target = '_blank';
      a.click();
      toast('已开始下载（浏览器）');
      return;
    }
    toast('正在保存原图…');
    const r = await Library.savePages(b, [lb.i]);
    if (r && r.ok) {
      toast('原图已导出，可在分享面板里存到相册');
      if (r.paths && r.paths[0]) B.shareFile(r.paths[0], '保存图片');
    } else {
      toast('保存失败：' + ((r && r.message) || '未知错误'));
    }
  }

  /* ---------------- 阅读器手势 ---------------- */
  function bindReaderGestures() {
    const body = $('readerBody');
    let sx = 0, sy = 0, tracking = false, moved = false;

    on(body, 'touchstart', (e) => {
      if (e.touches.length !== 1) { tracking = false; return; }
      tracking = true; moved = false;
      sx = e.touches[0].clientX;
      sy = e.touches[0].clientY;
    }, { passive: true });

    on(body, 'touchmove', (e) => {
      if (!tracking) return;
      const dx = e.touches[0].clientX - sx;
      const dy = e.touches[0].clientY - sy;
      if (Math.abs(dx) > 12 || Math.abs(dy) > 12) moved = true;
    }, { passive: true });

    on(body, 'touchend', (e) => {
      if (!tracking) return;
      tracking = false;
      const t = e.changedTouches[0];
      const dx = t.clientX - sx;
      const dy = t.clientY - sy;
      if (Math.abs(dx) > 46 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        step(dx < 0 ? 1 : -1);
        return;
      }
      if (moved) return;
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) {
        const rect = body.getBoundingClientRect();
        const x = t.clientX - rect.left;
        if (x > rect.width * 0.28 && x < rect.width * 0.72) {
          const img = (t.clientX < rect.left + rect.width / 2) ? $('pageL').querySelector('img') : $('pageR').querySelector('img');
          const idx = Number(img && img.dataset.index);
          if (!Number.isNaN(idx) && state.book && state.book.pages[idx]) {
            lb.show(state.book.pages, idx);
          }
        }
      }
    }, { passive: true });

    // 桌面端：滚轮翻页（预览用）
    on(body, 'wheel', (e) => {
      if (Math.abs(e.deltaY) < 20) return;
      e.preventDefault();
      step(e.deltaY > 0 ? 1 : -1);
    }, { passive: false });
  }

  /* ---------------- 设置面板 ---------------- */
  function openSheet() {
    state.settingsOpen = true;
    $('sheet').classList.add('is-open');
    $('sheetMask').classList.add('is-open');
    refreshSettingsUI();
  }
  function closeSheet() {
    state.settingsOpen = false;
    $('sheet').classList.remove('is-open');
    $('sheetMask').classList.remove('is-open');
  }

  function refreshSettingsUI() {
    $('acctState').textContent = state.loggedIn ? '已登录' : '未登录';
    $('qualityState').textContent = { standard: '标准', high: '高', lossless: '无损' }[state.settings.quality] || '无损';
    $('orientState').textContent = state.settings.orientation === 'auto' ? '自动旋转' : '竖屏优先';
    $('swMusic').checked = state.settings.musicEnabled;
    $('swAutoSync').checked = state.settings.autoSync;
    $('swImages').checked = state.settings.downloadImages;
    $('volume').value = String(Math.round(state.settings.volume * 100));

    [...document.querySelectorAll('#segTheme button')].forEach((b) => {
      b.classList.toggle('is-on', b.dataset.theme === state.themeMode);
    });
    [...document.querySelectorAll('#segOrient button')].forEach((b) => {
      b.classList.toggle('is-on', b.dataset.o === state.settings.orientation);
    });
    [...document.querySelectorAll('#segQuality button')].forEach((b) => {
      b.classList.toggle('is-on', b.dataset.q === state.settings.quality);
    });
  }

  async function persistSettings() {
    await B.kv.set('settings', JSON.stringify(state.settings));
    await B.kv.set('themeMode', state.themeMode);
  }

  /* ---------------- 同步 ---------------- */
  function setSyncLine(pct) {
    const el = $('syncLine');
    if (pct == null) {
      el.classList.remove('is-on');
      setTimeout(() => { el.style.width = '0%'; }, 500);
      return;
    }
    el.classList.add('is-on');
    el.style.width = Math.round(pct) + '%';
  }

  async function doSync(silent) {
    if (state.syncing) return;
    state.syncing = true;
    $('btnSync').classList.add('is-busy');
    $('syncState').textContent = '正在同步…';
    setSyncLine(4);

    try {
      const report = await Library.sync({
        downloadImages: state.settings.downloadImages,
        onProgress: (p) => {
          setSyncLine(4 + (p.done / Math.max(1, p.total)) * 92);
          $('syncState').textContent = `下载 ${p.done}/${p.total}`;
        },
      });
      setSyncLine(100);
      state.books = report.books || [];
      renderShelf();
      $('syncState').textContent = report.updated ? '已更新' : '已是最新';
      if (!silent) toast(report.updated ? `同步完成，${state.books.length} 卷` : '已是最新版本');
      if (!state.books.length) fallbackDemo();
    } catch (e) {
      setSyncLine(null);
      $('syncState').textContent = '同步失败';
      handleSyncError(e, silent);
    } finally {
      state.syncing = false;
      $('btnSync').classList.remove('is-busy');
      setTimeout(() => setSyncLine(null), 700);
    }
  }

  function fallbackDemo() {
    if (state.books.length) return;
    state.books = Mock.books;
    renderShelf();
    $('syncState').textContent = '演示数据';
  }

  function handleSyncError(e, silent) {
    const msg = (e && (e.message || e.reason)) || String(e);
    if (msg.indexOf('NO_LOGIN') >= 0 || /登录/.test(msg)) {
      // 已经有凭证却仍被判未登录 —— 这时候再说「需要先登录」会与面板上的「已登录」自相矛盾，
      // 直接说明真实情况并跑一次探针，把结论落在具体环节上。
      if (state.loggedIn) {
        if (!silent) toast('已取得登录凭证，但接口仍判定未登录，正在诊断…', 3000);
        openSheet();
        runProbe(true);
      } else {
        if (!silent) toast('需要先登录米游社账号', 2600);
        openSheet();
      }
    } else if (msg.indexOf('NO_ACCESS') >= 0) {
      toast('账号已登录，但尚未参与该活动。请到官方页面点「参与」后再同步', 4600);
    } else if (msg.indexOf('OFFLINE') >= 0) {
      toast('网络不可用，已显示本地书库', 2600);
    } else if (!silent) {
      toast('同步失败：' + msg, 3600);
    }
    if (!state.books.length) fallbackDemo();
  }

  /* ---------------- 登录诊断 ---------------- */
  const AUTH_KEYS = ['ltuid_v2', 'ltoken_v2', 'ltmid_v2', 'account_id', 'cookie_token_v2'];

  async function runProbe(quiet) {
    const val = $('authDiag');
    const note = $('authDiagNote');
    if (val) val.textContent = '检测中…';

    const info = await B.auth.inspect();
    const missing = AUTH_KEYS.filter((k) => info.keys.indexOf(k) < 0);
    const structural = info.keys.length
      ? `Cookie ${info.count} 项，${missing.length ? '缺 ' + missing.join('/') : '关键项齐全'}`
      : '本地没有 Cookie';

    const p = await B.auth.probe();
    state.auth = { keys: info.keys, count: info.count, probe: p };

    let verdict;
    if (!p.supported) verdict = '原生层不支持探针';
    else if (p.ok === false) verdict = '探针未跑通';
    else if (Number(p.retcode) === 0) verdict = '接口可读';
    else if (Number(p.retcode) === -100) verdict = '接口判定未登录';
    else verdict = `retcode ${p.retcode}`;

    if (val) val.textContent = verdict;
    if (note) {
      const dot = info.keys.length ? '·' : '·';
      note.textContent = `${dot} ${structural}${p.ok === false ? '；' + (p.message || '') : ''}`;
    }
    if (!quiet) {
      toast(`诊断：${verdict}（${structural}）`, 4200);
    }
    return state.auth;
  }

  /* ---------------- 登录 ---------------- */
  async function doLogin(opts) {
    const auto = !!(opts && opts.auto);
    if (!B.auth.available) {
      // 浏览器 / 未集成原生登录通道：只能跳出应用打开官方页
      if (!auto) {
        B.openExternal(Library.EVENT_PAGE);
        toast('已打开官方活动页，登录后返回本应用', 3200);
      }
      return false;
    }
    if (state.loggingIn) return false;
    state.loggingIn = true;
    try {
      const r = await B.auth.login(Library.LOGIN_PAGE);
      if (r.ok) {
        Api.savedCookie = r.cookie || '';
        state.loggedIn = true;
        refreshSettingsUI();
        $('uidText').textContent = '已连接米游社';
        toast('登录成功，开始同步');
        closeSheet();
        doSync();
        return true;
      }
      if (r.reason === 'cancelled') {
        state.loginAutoOff = true;
        if (!auto) toast('已取消');
      } else {
        toast('登录未完成：' + (r.message || r.reason || '未知原因'), 3200);
      }
      return false;
    } finally {
      state.loggingIn = false;
    }
  }

  /**
   * 启动时确认登录状态。
   * 原生环境下先读一次 Cookie 容器：有有效 Cookie 就静默复用；
   * 没有就拉起米哈游通行证登录弹窗。
   * 用户主动取消后本次会话不再自动打扰，仍可从设置或顶栏手动登录。
   */
  async function ensureLogin() {
    if (!B.isNative || state.loggedIn) return false;
    const c = await B.auth.peek();
    if (c && c.length > 8) {
      Api.savedCookie = c;
      state.loggedIn = true;
      refreshSettingsUI();
      return true;
    }
    if (!B.auth.available || state.loginAutoOff) return false;
    return doLogin({ auto: true });
  }

  async function doLogout() {
    await B.auth.logout();
    Api.savedCookie = '';
    state.loggedIn = false;
    refreshSettingsUI();
    toast('已退出登录');
  }

  /* ---------------- 绑定 ---------------- */
  function bindUI() {
    // 顶栏
    on($('btnSync'), 'click', () => doSync());
    on($('btnSyncHero'), 'click', () => doSync());
    on($('btnSettings'), 'click', openSheet);
    on($('btnCloseSheet'), 'click', closeSheet);
    on($('sheetMask'), 'click', closeSheet);
    on($('btnOpenWeb'), 'click', () => B.openExternal(Library.EVENT_PAGE));

    // 右侧圆钮
    on($('btnContinue'), 'click', () => {
      const p = readProgress();
      const b = (p && state.books.find((x) => x.slug === p.slug)) || state.books[0];
      if (b) openBook(b, p && p.slug === b.slug ? p.page : 0);
      else toast('书架还是空的，先点右上角同步', 2400);
    });
    on($('btnHelp'), 'click', () =>
      toast('第一步：设置里登录米游社。第二步：回书架点右上角同步。第三步：点书卡开始阅读。', 5200));
    on($('btnMusic'), 'click', () => {
      if (Music.playing) { Music.pause(); toast('音乐已暂停', 1600); }
      else { Music.resume(); toast('音乐已恢复', 1600); }
      $('btnMusic').classList.toggle('is-off', !Music.playing);
    });
    on($('btnAbout'), 'click', () => {
      openSheet();
      setTimeout(() => {
        const body = document.querySelector('.sheet-body');
        if (body) body.scrollTo({ top: body.scrollHeight, behavior: 'smooth' });
      }, 420);
    });
    on($('btnSoundNow'), 'click', () => {
      const name = Music.trackName || '未播放';
      toast(`正在播放：${name} · ${Music.qualityLabel}`, 2600);
    });

    // 阅读器
    on($('btnBack'), 'click', closeBook);
    on($('btnPrev'), 'click', () => step(-1));
    on($('btnNext'), 'click', () => step(1));
    on($('btnExport'), 'click', exportWholeBook);
    on($('btnLayout'), 'click', () => {
      state.layout = state.layout === 'single' ? 'spread' : 'single';
      state.manualLayout = true;
      if (state.layout === 'spread' && window.innerWidth < window.innerHeight) {
        toast('当前为竖屏，双页已按缩放显示');
      }
      renderPages();
    });
    on($('pageSlider'), 'input', (e) => {
      if (!state.book) return;
      let v = Number(e.target.value);
      if (isSpread()) v -= v % 2;
      state.page = v;
      renderPages(false);
    });

    // 设置
    [...document.querySelectorAll('#segTheme button')].forEach((b) => {
      on(b, 'click', () => {
        state.themeMode = b.dataset.theme;
        applyTheme(Music.pickSlot());
        persistSettings();
        refreshSettingsUI();
      });
    });
    [...document.querySelectorAll('#segOrient button')].forEach((b) => {
      on(b, 'click', async () => {
        state.settings.orientation = b.dataset.o;
        await B.orientation.lock(b.dataset.o);
        refreshSettingsUI();
        persistSettings();
      });
    });
    [...document.querySelectorAll('#segQuality button')].forEach((b) => {
      on(b, 'click', () => {
        state.settings.quality = b.dataset.q;
        Music.setQuality(b.dataset.q);
        refreshSettingsUI();
        persistSettings();
      });
    });
    on($('swMusic'), 'change', (e) => {
      state.settings.musicEnabled = e.target.checked;
      Music.enabled = e.target.checked;
      if (e.target.checked) Music.play({ chapterSrc: state.book && state.book.bgm });
      else Music.pause();
      persistSettings();
    });
    on($('swAutoSync'), 'change', (e) => { state.settings.autoSync = e.target.checked; persistSettings(); });
    on($('swImages'), 'change', (e) => { state.settings.downloadImages = e.target.checked; persistSettings(); });
    on($('volume'), 'input', (e) => {
      state.settings.volume = Number(e.target.value) / 100;
      Music.setVolume(state.settings.volume);
    });
    on($('volume'), 'change', persistSettings);
    on($('btnMusicOfficial'), 'click', () =>
      B.openExternal('https://music.apple.com/cn/album/genshin-impact-main-theme/1519189626?i=1519189629'));
    on($('btnLogin'), 'click', doLogin);
    on($('btnLogout'), 'click', doLogout);
    on($('btnDiag'), 'click', () => runProbe(false));
    on($('btnClearCache'), 'click', async () => {
      await Library.clear();
      state.books = [];
      renderShelf();
      toast('缓存已清理');
    });

    lb.bind();
    bindReaderGestures();
  }

  /* ---------------- 尺寸变化 ---------------- */
  function handleResize() {
    const landscape = window.innerWidth > window.innerHeight;
    if (state.book) {
      const next = landscape ? 'spread' : 'single';
      if (!state.manualLayout && next !== state.layout) {
        state.layout = next;
        renderPages(false);
      } else {
        renderPages(false);
      }
    }
    document.documentElement.style.setProperty('--vh', window.innerHeight + 'px');
  }

  /* ---------------- 启动 ---------------- */
  async function boot() {
    const hint = $('bootHint');
    const bar = $('bootBar');
    const step = (pct, text) => {
      if (bar) bar.style.width = pct + '%';
      if (text && hint) hint.textContent = text;
    };
    step(10, '正在读取设置…');

    // 设置
    try {
      const raw = await B.kv.get('settings');
      if (raw) Object.assign(state.settings, JSON.parse(raw));
      const tm = await B.kv.get('themeMode');
      if (tm) state.themeMode = tm;
    } catch (e) { /* 忽略 */ }

    Music.init({ volume: state.settings.volume, enabled: state.settings.musicEnabled });
    Music.setQuality(state.settings.quality);
    state.slot = Music.pickSlot();
    applyTheme(state.slot);

    step(38, '正在展开书架…');
    bindUI();
    handleResize();

    // 登录态：把容器里的 Cookie 取出来，显式挂到接口请求上
    if (B.isNative) {
      const c = await B.auth.peek();
      if (c && c.length > 8) {
        Api.savedCookie = c;
        state.loggedIn = true;
      }
    }

    // 本地库
    step(62, '正在取出卷册…');
    state.books = await Library.load();
    renderShelf();
    if (!state.books.length) {
      step(78, '正在准备示例内容…');
      fallbackDemo();
    }

    refreshSettingsUI();

    // 音乐
    if (state.settings.musicEnabled) setTimeout(() => Music.play({}), 260);
    Music.watch((s) => applyTheme(s));

    // 横竖屏
    on(window, 'resize', handleResize);
    on(window, 'orientationchange', () => setTimeout(handleResize, 220));

    if (B.isNative) {
      await B.orientation.lock(state.settings.orientation);
      B.on('appStateChange', ({ isActive }) => {
        if (isActive && state.settings.musicEnabled) Music.resume();
        if (!isActive) Music.pause();
      });
    }

    step(100, '准备就绪');
    setTimeout(async () => {
      $('boot').classList.add('is-off');
      $('storageState').textContent = B.isNative ? '本地存储' : '浏览器预览';
      updateContinue();

      // 启动即校验登录态：未登录直接拉起米哈游通行证登录弹窗
      const wasLoggedIn = state.loggedIn;
      await ensureLogin();
      const justLoggedIn = !wasLoggedIn && state.loggedIn;

      $('uidText').textContent = state.loggedIn ? '已连接米游社' : (B.isNative ? '未登录' : '预览模式');

      // 自动同步：已经因登录触发过就跳过，避免重复请求
      if (!justLoggedIn && state.settings.autoSync && B.isNative && state.loggedIn) {
        setTimeout(() => doSync(true), 400);
      }
    }, 1200);
  }

  document.addEventListener('DOMContentLoaded', boot);

  // 供调试 / 测试使用
  window.__app = { state, goPage, openBook, closeBook, lb, doSync, applyTheme };
})();
