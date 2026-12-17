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
    loggingOut: false,
    probing: false,
    loginAutoOff: false,
    settingsOpen: false,
    /** 最近一次登录诊断结果：{ keys, count, probe } */
    auth: null,
  };

  /** 从 `k=v; k2=v2` 形式的 Cookie 串取出键值表（只看键名，不改值） */
  function cookieMap(str) {
    const m = Object.create(null);
    String(str || '').split(';').forEach((part) => {
      const i = part.indexOf('=');
      if (i <= 0) return;
      const k = part.slice(0, i).trim();
      const v = part.slice(i + 1).trim();
      if (k && v) m[k] = v;
    });
    return m;
  }

  /**
   * 关键登录凭据是否齐全：ltuid + ltoken + (ltmid 或 account_id)。
   * 只看「有没有 Cookie」不够——登录页在验证中途就可能写入零星 Cookie，
   * 拿它当登录成功会提前收尾，接口仍返回 -100，用户被迫再验证一遍。
   */
  function hasAuthCookie(str) {
    const m = cookieMap(str);
    const hasUid = !!(m.ltuid_v2 || m.ltuid);
    const hasToken = !!(m.ltoken_v2 || m.ltoken);
    const hasMid = !!(m.ltmid_v2 || m.ltmid || m.account_id || m.account_id_v2);
    return hasUid && hasToken && hasMid;
  }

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

  /** 图片地址统一补全：相对路径在 capacitor:// 下会解析成 app 自己的域，必然 404 */
  function absSrc(u) {
    if (!u) return '';
    if (window.Api && Api.absUrl) return Api.absUrl(u);
    return u;
  }

  /**
   * 随包内置的官方封面。
   * 官方接口只给「最新一卷」下发 home_cover，老卷两个封面键可能都空；
   * 这时不能用第一页顶替（第一页是角色立绘，不是封面），
   * 直接退回随包内置的官方封面图，离线也有封面。
   * 接口一旦给了封面，仍然以接口为准。
   */
  const LOCAL_COVER = {
    traveler: 'assets/covers/traveler.jpg',
    paimon: 'assets/covers/paimon.jpg',
  };

  function coverFor(b) {
    const local = LOCAL_COVER[b && b.slug] || '';
    const pages = (b && b.pages) || [];
    const pageUrls = new Set(pages.map((p) => p.url).filter(Boolean));

    /**
     * 这两卷的官方整本封面已随包内置，直接用它——它是活动页书架上那张图的同一份。
     * 接口只在「最新一卷」下发 chapter_home_cover_{id}（活动页源码里 r 只赋给 open_time 最大的那卷），
     * 老卷这个键为空，chapter_{id}_cover_1 拿到的是书封上的**邮戳插画**（横构图小图），
     * 铺进竖版封面位就只剩中间一块画框、右侧留黑。既然内置图就是官方封面，就以内置为准。
     * 没有内置封面的新卷，才回落到接口字段。
     */
    if (local) return local;

    const home = absSrc(b && b.homeCover);
    if (home && !pageUrls.has(home) && home !== absSrc(b && b.cover)) return home;

    const c = absSrc(b && b.cover);
    return (c && !pageUrls.has(c)) ? c : '';
  }

  /** 卷册标签：卷号 · 页数 · 已读进度（读过的卷才显示进度） */
  function bookMeta(b, extra) {
    const total = b.pageCount || (b.pages && b.pages.length) || 0;
    const cn = { 1: '壹', 2: '贰', 3: '叁', 4: '肆' }[Number(b.id)] || '';
    const vol = `卷 ${b.volume || cn || ''}`.trim();
    const parts = [`<b>${vol}</b>`, '<i></i>', `<span>${total} 页</span>`];
    if (extra) parts.push('<i></i>', `<em>${extra}</em>`);
    return `<div class="book-meta">${parts.join('')}</div>`;
  }

  function bookCard(b, i) {
    const el = document.createElement('div');
    el.className = 'book-item';
    el.dataset.slug = b.slug || '';
    el.style.animationDelay = Math.min(i, 5) * 55 + 'ms';
    const title = b.title || '未命名';
    const cover = coverFor(b);
    const fallback = LOCAL_COVER[b && b.slug] || '';
    // 封面就是官方那张整本封面，不叠画框、不叠纸面——
    // 书脊只负责给书架上一本书的"厚度"，其余交给封面本身。
    el.innerHTML = `
      <article class="book" role="button" aria-label="${title}">
        <div class="spine"><b>${title}</b></div>
        <div class="face">
          ${cover
            ? `<img class="cover" src="${cover}" alt="${title}" decoding="async">`
            : '<span class="cover-ph"></span>'}
        </div>
      </article>
      ${bookMeta(b, progressLabel(b))}`;
    const book = el.querySelector('.book');
    const img = el.querySelector('img.cover');
    if (img) {
      // 接口给了地址但取不到（CDN 换域名 / 防盗链）：退回随包封面，别留破图
      img.addEventListener('error', () => {
        if (fallback && img.getAttribute('src') !== fallback) {
          img.src = fallback;
          return;
        }
        img.classList.add('is-broken');
      });
    }
    book.addEventListener('click', () => openBook(b));
    return el;
  }

  /** 已读进度文案，未读过返回空串 */
  function progressLabel(b) {
    try {
      const p = JSON.parse(localStorage.getItem('progress') || 'null');
      if (!p || !b || p.slug !== b.slug) return '';
      const total = b.pageCount || (b.pages && b.pages.length) || 0;
      if (!total) return '';
      const at = Math.min(total, (Number(p.page) || 0) + 1);
      return at >= total ? '已读完' : `读到 ${at}/${total}`;
    } catch (e) {
      return '';
    }
  }

  /** 官方锁定封面（book-cover-locked.png）做的未开放卷册卡 */
  function lockedCard(text, note, i) {
    const el = document.createElement('div');
    el.className = 'book-item';
    el.style.animationDelay = ((i || 0) * 55) + 'ms';
    el.innerHTML = `
      <article class="book locked" role="button" aria-label="${text}">
        <div class="spine"><b>未开放</b></div>
        <div class="face">
          <img class="cover" src="assets/book-cover-locked.png" alt="未开放" decoding="async">
          ${note ? `<span class="lock-note">${note}</span>` : ''}
        </div>
      </article>
      <div class="book-meta"><b>${text}</b><i></i><span>待开放</span></div>`;
    el.querySelector('.book').addEventListener('click', () =>
      toast('这一卷官方还没开放，先看看已上架的卷册吧', 2600));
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
    return absSrc(p.src || p.url);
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
    // 每次重排页面（翻页、旋转、单双页切换）都按当前容器重算基准尺寸并复位缩放
    if (typeof rz !== 'undefined') rz.reset();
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
        const alt = absSrc(p.url || '');
        if (!alt || img.getAttribute('src') === alt || img.dataset.fb === '1') return;
        img.dataset.fb = '1';
        img.src = alt;
      };
      img.onload = () => { img.dataset.fb = ''; if (typeof rz !== 'undefined') rz.calibrate(); };
      const src = pageSrc(p);
      if (img.getAttribute('src') !== src) {
        img.dataset.fb = '';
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
    rz.reset();
    renderPages(false);
    saveProgress(b, state.page);
    if (b.demo) toast('当前是官方空白页模板，接口连通后会自动加载本书正文', 3600);
    if (b.bgm) Music.play({ chapterSrc: b.bgm, chapterName: b.title });
    else Music.play({});
  }

  function closeBook() {
    const last = state.book;
    document.body.classList.remove('is-reading');
    $('viewReader').classList.remove('is-active');
    $('viewShelf').classList.add('is-active');
    rz.reset();
    state.book = null;
    // 刚读完的那卷，书架上的「读到 x/y」跟着更新（不整表重绘，免得闪一下）
    if (last && last.slug) {
      const item = document.querySelector(`.book-item[data-slug="${last.slug}"]`);
      const meta = item && item.querySelector('.book-meta');
      if (meta) meta.outerHTML = bookMeta(last, progressLabel(last));
    }
    if (state.settings.musicEnabled) Music.play({});
    updateContinue();
  }

  async function exportWholeBook() {
    const b = state.book;
    if (!b) return;
    if (!B.isNative) {
      toast('浏览器环境请逐页下载，或使用 App 打包整卷');
      return;
    }
    if (!b.pages || !b.pages.length) {
      toast('这本书还没有可导出的页面');
      return;
    }
    toast(`正在打包《${b.title}》共 ${b.pageCount} 页，请保持前台…`, 60000);
    const r = await Library.exportZip(b, (p) => {
      if (p && p.total) toast(`正在打包 ${p.done}/${p.total}…`, 60000);
    });
    if (r && r.ok) {
      toast(`已生成 ${r.name}（${r.count} 张），正在打开分享面板`, 3200);
      B.shareFile(r.path, `《${b.title}》设定集`);
    } else {
      toast('打包失败：' + ((r && r.message) || '未知错误'), 3600);
    }
  }

  /* ---------------- 图片查看器 ---------------- */
  const lb = {
    open: false,
    pages: [],
    i: 0,
    /** 总显示倍率（相对 fit 后的基准尺寸） */
    scale: 1,
    /** 已烘焙进 width/height 的倍率；scale 与它的差值只靠 transform 临时补足 */
    baked: 1,
    tx: 0,
    ty: 0,
    baseW: 0,
    baseH: 0,
    renderScale: 1,
    maxScale: 4,

    show(pages, index) {
      this.pages = pages || [];
      this.i = index || 0;
      this.open = true;
      this.reset();
      $('lightbox').classList.add('is-open');
      $('lightbox').setAttribute('aria-hidden', 'false');
      this.render();
    },

    /**
     * 按「原图像素」而不是「屏幕宽度」来定显示尺寸。
     * 以前是 max-width:100% + object-fit:contain，等于把整张图拉伸到屏幕，
     * 一张 1080 宽的图在 393pt@3x 的屏上被拉到 1179 物理像素，天生就虚；
     * 再放大就是拿插值结果继续放大，只会更糊。
     * 这里让 CSS 尺寸 = 原图物理像素 / devicePixelRatio，
     * 显示面积不超过屏幕，但一个 CSS 像素始终对应一个物理像素。
     */
    fit() {
      const img = $('lbImg');
      const stage = $('lbStage');
      const nw = img.naturalWidth || 0;
      const nh = img.naturalHeight || 0;
      if (!nw || !nh) return;
      const r = stage.getBoundingClientRect();
      const dpr = Math.max(1, Math.min(4, window.devicePixelRatio || 1));
      const w = nw / dpr;
      const h = nh / dpr;
      // 只缩小不放大：图比屏幕小就按 1:1 摆着，别拉大
      const k = Math.min(1, r.width / w, r.height / h);
      this.baseW = Math.max(1, Math.round(w * k));
      this.baseH = Math.max(1, Math.round(h * k));
      // 记下显示尺寸，手势里算边界直接用，不再每帧读 clientWidth（那会强制同步布局）
      this._rect = null;
      this.renderScale = k;            // 相对原图的显示比例
      // 放大上限：原图 1:1，同时限制单图层纹理面积（≤16M 物理像素）防爆内存
      const fitPx = (this.baseW * dpr) * (this.baseH * dpr);
      const areaScale = Math.sqrt(16e6 / Math.max(1, fitPx));
      this.maxScale = Math.max(1.2, Math.min(1 / k, areaScale));
      this.natural = { w: nw, h: nh };
      // 初始布局尺寸就是基准尺寸：此时 baked = scale = 1，纯平移不用缩放
      this.scale = 1;
      this.baked = 1;
      this.tx = 0;
      this.ty = 0;
      img.style.transition = '';
      img.style.width = this.baseW + 'px';
      img.style.height = this.baseH + 'px';
      this._pct = -1;
      const hint = $('lbHint');
      if (hint) hint.textContent = `原图 ${nw} × ${nh} · 双指缩放 · 双击放大`;
    },

    /** 舞台尺寸缓存：电容层不会在手势中途改变，只在开局取一次 */
    stageRect() {
      if (!this._rect) this._rect = $('lbStage').getBoundingClientRect();
      return this._rect;
    },

    render() {
      const p = this.pages[this.i];
      const img = $('lbImg');
      const hint = $('lbHint');
      img.classList.remove('is-loaded');
      if (!p) return;
      this.renderScale = 1;
      this.maxScale = 4;
      let loaded = false;
      let triedFallback = false;
      const done = () => {
        if (loaded) return;
        loaded = true;
        this.fit();
        this.apply();
        img.classList.add('is-loaded');
      };
      img.onload = () => done();
      img.onerror = () => {
        // 本地缓存文件缺失/损坏时退回官方地址，只试一次，避免把同一坏地址写成死循环
        const alt = absSrc(p.url || '');
        if (!triedFallback && alt && img.getAttribute('src') !== alt) {
          triedFallback = true;
          img.src = alt;
          return;
        }
        // 两条路都失败：给出提示，而不是留一块黑板
        if (hint) hint.textContent = '图片加载失败，请检查网络或返回同步';
      };
      const src = pageSrc(p);
      if (!src) {
        if (hint) hint.textContent = '这一页没有可显示的图片';
        triedFallback = true;
      } else if (img.getAttribute('src') === src && img.complete && img.naturalWidth) {
        // 同一地址重复打开时 WebKit 可能不再派发 load，按已加载直接收尾
        done();
      } else {
        img.src = src;
      }
      $('lbIndex').textContent = `${this.i + 1} / ${this.pages.length}`;
      $('lbPrev').disabled = this.i <= 0;
      $('lbNext').disabled = this.i >= this.pages.length - 1;
      this.reset();
    },

    reset() {
      // 不在这里改 baked/width：要等新图 onload 的 fit() 一起重置，
      // 否则布局尺寸和 baked 会短暂对不上
      this.scale = 1; this.tx = 0; this.ty = 0;
      this.apply();
    },

    /**
     * 每帧只写一个 transform，别的什么都不做。
     * 元素以左上角为原点绝对定位：显示宽高 = base * scale，
     * 但真正光栅化的尺寸 = width/height（已烘焙的 baked 倍率）。
     * 拖动时 scale === baked，rel = 1，只有 translate3d —— 合成器平移，
     * 不重排、不重光栅化，清晰度和静止时一致；捏合过程中才用 scale(rel) 补差。
     */
    apply() {
      const img = $('lbImg');
      if (!img || !this.baseW) return;
      const r = this.stageRect();
      const s = this.scale;
      const rel = s / (this.baked || 1);
      const w = this.baseW * s;
      const h = this.baseH * s;
      const x = (r.width - w) / 2 + this.tx;
      const y = (r.height - h) / 2 + this.ty;
      img.style.transform = rel === 1
        ? `translate3d(${x}px, ${y}px, 0)`
        : `translate3d(${x}px, ${y}px, 0) scale(${rel})`;
    },

    /**
     * 把当前 scale 烘焙进布局宽高。
     * 之前一直用 transform: scale() 做大图缩放，WebKit 会按原始 layout 尺寸
     * 光栅化图层（层是低清的），放大后看着糊；拖动时又在动画中不重绘，
     * 抬手静止才重新按放大后的尺寸光栅化（「停一下才变清晰」）。
     * 烘焙后图层本身就有放大后的分辨率，拖动只是 translate3d，全程都清晰。
     */
    bake() {
      const img = $('lbImg');
      if (!img || !this.baseW) return;
      const s = this.scale;
      if (Math.abs(s - (this.baked || 1)) < 1e-4) return;
      const prev = img.style.transition;
      // 切换布局尺寸和矩阵必须同一帧瞬时完成，否则会被 .2s 的 transform 过渡动画化
      img.style.transition = 'none';
      this.baked = s;
      img.style.width = (this.baseW * s) + 'px';
      img.style.height = (this.baseH * s) + 'px';
      this.apply();
      void img.offsetWidth;
      img.style.transition = prev || '';
    },

    /** 双击 / 按钮 / 滚轮缩放结束后再烘焙，过渡动画照常走 */
    scheduleBake() {
      clearTimeout(this._bakeTimer);
      this._bakeTimer = setTimeout(() => {
        if (this.open && this.baked !== this.scale) this.bake();
      }, 230);
    },

    /** 百分比标签按 100ms 节流，且只在数字变化时改 DOM */
    syncTag(force) {
      const tag = $('lbZoomTag');
      if (!tag) return;
      const hint = $('lbHint');
      const on = this.scale > 1.02;
      if (hint && this._hintOn !== on) {
        this._hintOn = on;
        hint.style.opacity = on ? '0' : '';
      }
      const now = performance.now();
      if (!force && on && now - (this._tagAt || 0) < 100) return;
      this._tagAt = now;
      const real = this.scale * (this.renderScale || 1);
      const pct = Math.round(real * 100);
      if (this._pct !== pct) {
        this._pct = pct;
        tag.textContent = pct + '%';
      }
      tag.classList.toggle('is-on', on);
      tag.classList.toggle('is-max', real >= 0.999);
    },

    zoom(factor, cx, cy) {
      const prev = this.scale;
      const max = this.maxScale || 4;
      this.scale = clamp(this.scale * factor, 1, max);
      if (this.scale === 1) { this.tx = 0; this.ty = 0; }
      else if (cx != null) {
        const r = this.stageRect();
        const ox = cx - r.left - r.width / 2;
        const oy = cy - r.top - r.height / 2;
        const k = this.scale / prev;
        this.tx = ox - (ox - this.tx) * k;
        this.ty = oy - (oy - this.ty) * k;
      }
      if (this.scale > 1) {
        const r = this.stageRect();
        const mx = Math.max(0, (this.baseW * this.scale - r.width) / 2);
        const my = Math.max(0, (this.baseH * this.scale - r.height) / 2);
        this.tx = clamp(this.tx, -mx, mx);
        this.ty = clamp(this.ty, -my, my);
      }
      this.apply();
      this.syncTag(true);
      this.scheduleBake();
    },

    prev() { if (this.i > 0) { this.i--; this.render(); } },
    next() { if (this.i < this.pages.length - 1) { this.i++; this.render(); } },
    close() {
      this.open = false;
      $('lightbox').classList.remove('is-open');
      $('lightbox').setAttribute('aria-hidden', 'true');
    },

    /**
     * WKWebView 对多指 pointer events 支持不稳定（第二根手指常被系统手势吃掉），
     * 这里统一改用 touch events：touchstart/touchmove 拿到的是真实的触点列表。
     * 缩放锚点取双指中点，平移用「起点 + 位移」计算，避免累计误差。
     */
    bind() {
      const stage = $('lbStage');
      const img = $('lbImg');
      let mode = 0;                 // 0 空闲 1 单指 2 双指
      let startDist = 0, startScale = 1;
      let baseTx = 0, baseTy = 0, sx = 0, sy = 0;
      let moved = false, lastTap = 0;
      let holdTimer = null;

      const rel = (t) => {
        const r = this.stageRect();
        return { x: t.clientX - r.left - r.width / 2, y: t.clientY - r.top - r.height / 2 };
      };

      const limit = () => {
        const r = this.stageRect();
        const iw = (this.baseW || img.clientWidth) * this.scale;
        const ih = (this.baseH || img.clientHeight) * this.scale;
        return {
          x: Math.max(0, (iw - r.width) / 2),
          y: Math.max(0, (ih - r.height) / 2),
        };
      };

      const settle = () => {
        const m = limit();
        this.tx = clamp(this.tx, -m.x, m.x);
        this.ty = clamp(this.ty, -m.y, m.y);
        this.apply();
      };

      const clearHold = () => { clearTimeout(holdTimer); holdTimer = null; };

      stage.addEventListener('touchstart', (e) => {
        // 每次落指重新量一次舞台（旋转、键盘收起都会改变尺寸），手势过程中不再读
        this._rect = null;
        clearTimeout(this._bakeTimer);
        // 上一个缩放动画还没烘焙就先瞬时落到终值，手势中途不再切布局尺寸
        if (this.baked !== this.scale) this.bake();
        img.style.transition = 'none';
        if (e.touches.length === 2) {
          clearHold();
          const [a, b] = e.touches;
          const ra = rel(a), rb = rel(b);
          startDist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1;
          startScale = this.scale;
          baseTx = this.tx; baseTy = this.ty;
          this._mid = { x: (ra.x + rb.x) / 2, y: (ra.y + rb.y) / 2 };
          this._baseTx = baseTx; this._baseTy = baseTy;
          mode = 2; moved = true;
          if (e.cancelable) e.preventDefault();
          return;
        }
        if (e.touches.length === 1) {
          const p = rel(e.touches[0]);
          sx = p.x; sy = p.y; baseTx = this.tx; baseTy = this.ty;
          mode = 1; moved = false;
          // 长按 520ms 且未移动时，弹自己的动作表（系统菜单已被 CSS 关闭）
          clearHold();
          holdTimer = setTimeout(() => {
            if (mode === 1 && !moved && this.scale <= 1.02) {
              openHold(this.i);
              holdTimer = null;
            }
          }, 520);
        }
      }, { passive: false });

      stage.addEventListener('touchmove', (e) => {
        if (mode === 2 && e.touches.length === 2) {
          const [a, b] = e.touches;
          const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
          const next = clamp(startScale * (d / startDist), 1, this.maxScale || 4);
          const ra = rel(a), rb = rel(b);
          const mid = { x: (ra.x + rb.x) / 2, y: (ra.y + rb.y) / 2 };
          const k = next / startScale;
          this.scale = next;
          this.tx = mid.x - (this._mid.x - this._baseTx) * k;
          this.ty = mid.y - (this._mid.y - this._baseTy) * k;
          if (this.scale <= 1.001) {
            this.scale = 1; this.tx = 0; this.ty = 0;
          } else {
            const m = limit();
            this.tx = clamp(this.tx, -m.x, m.x);
            this.ty = clamp(this.ty, -m.y, m.y);
          }
          // 直接写，不再绕 rAF：少一帧排队延迟，更跟手
          this.apply();
          this.syncTag();
          if (e.cancelable) e.preventDefault();
          return;
        }
        if (mode === 1) {
          const p = rel(e.touches[0]);
          const dx = p.x - sx, dy = p.y - sy;
          if (!moved && Math.abs(dx) + Math.abs(dy) > 6) { moved = true; clearHold(); }
          if (this.scale > 1) {
            const m = limit();
            this.tx = clamp(baseTx + dx, -m.x, m.x);
            this.ty = clamp(baseTy + dy, -m.y, m.y);
            this.apply();
          } else if (moved && (Math.abs(dx) > 46 || Math.abs(dy) > 46)) {
            // 未放大时左右滑动切图
            if (Math.abs(dx) > Math.abs(dy) * 1.2) {
              mode = 0;
              if (dx < 0) this.next(); else this.prev();
            }
          }
          if (e.cancelable) e.preventDefault();
        }
      }, { passive: false });

      const up = (e) => {
        clearHold();
        if (mode === 2) {
          if (e.touches.length < 2) {
            settle();
            this.bake();
            if (this.scale > 1 && e.touches.length === 1) {
              // 还有一根手指在屏上：保持无过渡，接着拖动不会被 .2s 过渡拖出迟滞
              mode = 1;
              const p = rel(e.touches[0]);
              sx = p.x; sy = p.y; baseTx = this.tx; baseTy = this.ty;
            } else {
              mode = 0;
              img.style.transition = '';
            }
          }
          return;
        }
        if (mode === 1) {
          if (!moved) {
            const now = Date.now();
            if (now - lastTap < 280) {
              lastTap = 0;
              mode = 0;
              img.style.transition = '';
              this.zoom(this.scale > 1 ? 0.001 : 2.4, e.changedTouches[0].clientX, e.changedTouches[0].clientY);
              return;
            } else {
              lastTap = now;
            }
          }
          settle();
          this.bake();
          mode = 0;
          img.style.transition = '';
        }
        if (e.touches.length === 0) img.style.transition = '';
      };
      stage.addEventListener('touchend', up);
      stage.addEventListener('touchcancel', up);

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
  function mimeOf(path) {
    const m = String(path || '').toLowerCase().match(/\.([a-z0-9]+)(?:\?|$)/);
    const ext = m ? m[1] : 'jpg';
    if (ext === 'png') return 'image/png';
    if (ext === 'webp') return 'image/webp';
    if (ext === 'gif') return 'image/gif';
    if (ext === 'heic') return 'image/heic';
    return 'image/jpeg';
  }

  /**
   * 统一把一页变成 data URL。
   * 优先读本地缓存文件（离线可用、不耗流量），没有再从官方 CDN 取。
   * 走 data URL 而不是文件路径，是为了避开 Capacitor 的 DATA / DOCUMENTS 目录映射差异，
   * iOS 与 Android 用同一份入参。
   */
  async function pageDataUrl(p) {
    if (!p) throw new Error('页面不存在');
    let b64 = '';
    let mime = 'image/jpeg';
    if (p.file) {
      mime = mimeOf(p.file);
      b64 = (await B.fs.readBase64(p.file)) || '';
    }
    if (!b64 && p.url) {
      const r = await B.fetchBinary(p.url);
      b64 = r.b64;
      mime = r.mime || mime;
    }
    if (!b64) throw new Error('原图读取失败');
    return `data:${mime};base64,${b64}`;
  }

  /**
   * 导出文件名。
   * 官方活动下发的图片本身就有规范命名（chapter_1_content_1.png 这类），
   * 直接沿用；拿不到再退回章节键名。原生侧会按文件头补扩展名，
   * 所以这里只给基名，避免把 .jpg 的字节塞进 .png 里。
   */
  function exportBaseName(b, p, i) {
    const raw = (p && p.name) || `chapter_${(b && b.id) || 1}_content_${i + 1}`;
    return String(raw).replace(/[\\/:*?"<>|]/g, '_').trim() || `page_${i + 1}`;
  }

  function extFrom(p) {
    const s = String((p && (p.file || p.url)) || '').split('?')[0];
    const m = s.match(/\.(png|jpe?g|webp|gif)$/i);
    return m ? m[1].toLowerCase() : 'png';
  }

  async function savePageIndex(i) {
    const b = state.book || {};
    const p = (b.pages || [])[i] || lb.pages[i];
    if (!p) { toast('这一页还没有内容'); return false; }
    const base = exportBaseName(b, p, i);

    if (!B.isNative) {
      const url = pageSrc(p);
      if (!url) { toast('这一页还没有可保存的原图'); return false; }
      const a = document.createElement('a');
      a.href = url;
      a.download = base + '.' + extFrom(p);
      a.target = '_blank';
      a.rel = 'noopener';
      a.click();
      toast('已开始下载（浏览器）');
      return true;
    }

    toast('正在保存原图…', 6000);
    try {
      const dataUrl = await pageDataUrl(p);
      const r = await B.saveImage({ dataUrl, name: base });
      if (r && r.ok) {
        toast('已保存到相册', 2200);
        return true;
      }
      const reason = (r && r.reason) || '';
      if (reason === 'DENIED') toast('没有相册权限：请到 设置 → 隐私与安全性 → 照片 里允许本应用添加照片', 5200);
      else if (reason === 'DECODE') toast('原图解码失败，换一页试试', 3200);
      else toast('保存失败：' + ((r && r.message) || '未知错误'), 3600);
      return false;
    } catch (e) {
      toast('保存失败：' + ((e && e.message) || '读取原图出错'), 3600);
      return false;
    }
  }

  function saveCurrent() {
    return savePageIndex(lb.i);
  }

  function exportPage() {
    const b = state.book;
    if (!b) return;
    const spread = isSpread();
    const i = state.page;
    if (spread) {
      // 双页时把当前跨页两张都存下来
      savePageIndex(i).then((ok) => { if (ok) setTimeout(() => savePageIndex(i + 1), 420); });
    } else {
      savePageIndex(i);
    }
  }

  /* ---------------- 长按动作表 ---------------- */
  let holdIndex = 0;

  function openHold(i) {
    const b = state.book;
    if (!b || !b.pages || !b.pages[i]) return;
    holdIndex = i;
    $('holdTitle').textContent = `第 ${i + 1} 页`;
    $('holdSub').textContent = b.title || '';
    $('holdMask').classList.add('is-open');
    $('holdMenu').classList.add('is-open');
    if (navigator.vibrate) { try { navigator.vibrate(12); } catch (e) { /* 忽略 */ } }
  }

  function closeHold() {
    $('holdMask').classList.remove('is-open');
    $('holdMenu').classList.remove('is-open');
  }

  function bindHold() {
    on($('holdMask'), 'click', closeHold);
    on($('holdCancel'), 'click', closeHold);
    on($('holdSave'), 'click', async () => {
      closeHold();
      await savePageIndex(holdIndex);
    });
    on($('holdShare'), 'click', async () => {
      const b = state.book;
      const p = b && b.pages && b.pages[holdIndex];
      closeHold();
      if (!p) return;
      if (!B.isNative) { savePageIndex(holdIndex); return; }
      const r = await Library.savePages(b, [holdIndex]);
      if (r && r.ok && r.paths[0]) B.shareFile(r.paths[0], '分享原图');
      else toast('分享失败：原图还没落地', 3200);
    });
    on($('holdZip'), 'click', async () => {
      closeHold();
      await exportWholeBook();
    });
  }

  /* ---------------- 阅读器手势 ---------------- */
  /**
   * 阅读页缩放。和查看器同一套思路：
   * - 放大结束后把倍率烘焙进 .pages 的 width/height，图层按放大后的尺寸光栅化，
   *   拖动只剩 translate3d，不会出现「拖的时候低清、停下才恢复清晰」；
   * - 双指捏合过程中用临时 scale(rel) 补差，抬手立刻烘焙；
   * - 缩放上限按原图 1:1 算，超过原图像素只是插值拉大。
   */
  const rz = {
    scale: 1, tx: 0, ty: 0, max: 4,
    /** 已烘焙进 .pages 宽高的倍率 */
    baked: 1,
    /** 基准显示尺寸（readerZoom 内容区） */
    baseW: 0, baseH: 0,
    _zw: 0, _zh: 0,
    _rect: null,
    _bakeTimer: null,

    apply() {
      const el = $('pages');
      if (!el || !this.baseW) return;
      const W = this._zw || this.baseW;
      const H = this._zh || this.baseH;
      const s = this.scale;
      const rel = s / (this.baked || 1);
      const w = this.baseW * s;
      const h = this.baseH * s;
      const x = (W - w) / 2 + this.tx;
      const y = (H - h) / 2 + this.ty;
      el.style.transform = rel === 1
        ? `translate3d(${x}px, ${y}px, 0)`
        : `translate3d(${x}px, ${y}px, 0) scale(${rel})`;
    },

    /** 当前的平移边界（显示尺寸超出可视区的部分） */
    limit() {
      const W = this._zw || this.baseW;
      const H = this._zh || this.baseH;
      return {
        x: Math.max(0, (this.baseW * this.scale - W) / 2),
        y: Math.max(0, (this.baseH * this.scale - H) / 2),
      };
    },

    /** 把当前 scale 烘焙进 .pages 的布局宽高，图层按新尺寸重绘一次后保持清晰 */
    bake() {
      const el = $('pages');
      if (!el || !this.baseW) return;
      const s = this.scale;
      if (Math.abs(s - (this.baked || 1)) < 1e-4) return;
      const prev = el.style.transition;
      el.style.transition = 'none';
      this.baked = s;
      el.style.width = (this.baseW * s) + 'px';
      el.style.height = (this.baseH * s) + 'px';
      this.apply();
      void el.offsetWidth;
      el.style.transition = prev || '';
    },

    scheduleBake() {
      clearTimeout(this._bakeTimer);
      this._bakeTimer = setTimeout(() => {
        if (this.baked !== this.scale) this.bake();
      }, 230);
    },

    /** 手势中量一次就够，别每帧 getBoundingClientRect（会强制同步布局） */
    rect() {
      if (!this._rect) this._rect = $('readerBody').getBoundingClientRect();
      return this._rect;
    },
    /**
     * 把放大上限定在原图 1:1：
     * 布局宽度 × devicePixelRatio 就是这块区域实际占用的物理像素，
     * 超过它再放大只是把已有像素插值拉大，观感就是「糊」。
     * 烘焙后 offsetWidth 已放大 baked 倍，换算回基准尺寸再算。
     */
    calibrate() {
      const imgs = [...document.querySelectorAll('#pages img')].filter((i) => i.naturalWidth && i.offsetWidth);
      if (!imgs.length) return;
      const dpr = Math.max(1, Math.min(4, window.devicePixelRatio || 1));
      const b = this.baked || 1;
      let m = 4;
      imgs.forEach((i) => {
        m = Math.min(m, i.naturalWidth / ((i.offsetWidth / b) * dpr));
      });
      this.max = clamp(Math.max(1, m), 1, 4);
      if (this.scale > this.max) {
        this.scale = this.max;
        if (this.scale <= 1.001) { this.scale = 1; this.tx = 0; this.ty = 0; }
        this.apply();
        this.bake();
      }
    },
    /** 以当前容器尺寸为基准复位（打开书、旋转、切换单双页、点「适应屏幕」） */
    reset() {
      const z = $('readerZoom');
      const el = $('pages');
      if (!z || !el) return;
      clearTimeout(this._bakeTimer);
      const zw = z.clientWidth;
      const zh = z.clientHeight;
      const bw = Math.max(1, zw - 20);   // reader-zoom 左右各留 10px
      const bh = Math.max(1, zh);
      this._zw = zw; this._zh = zh;
      this.baseW = bw; this.baseH = bh;
      this.scale = 1; this.baked = 1; this.tx = 0; this.ty = 0;
      const prev = el.style.transition;
      el.style.transition = 'none';
      el.style.width = bw + 'px';
      el.style.height = bh + 'px';
      this.apply();
      void el.offsetWidth;
      el.style.transition = prev || '';
      this._rect = null;
      // 旋转 / 切单双页后页框尺寸变了，缩放上限要按新尺寸重算
      // （图片没重新加载，onload 不会再触发 calibrate）
      this.calibrate();
    },
    zoomAt(next, mx, my) {
      next = clamp(next, 1, this.max);
      const k = next / this.scale;
      this.tx = mx - (mx - this.tx) * k;
      this.ty = my - (my - this.ty) * k;
      this.scale = next;
      if (next <= 1.001) { this.scale = 1; this.tx = 0; this.ty = 0; }
      if (this.scale > 1) {
        const m = this.limit();
        this.tx = clamp(this.tx, -m.x, m.x);
        this.ty = clamp(this.ty, -m.y, m.y);
      }
      this.apply();
      this.scheduleBake();
    },
  };

  function bindReaderGestures() {
    const body = $('readerBody');
    if (!body) return;

    let mode = 0;                 // 0 空闲 1 单指 2 双指
    let sx = 0, sy = 0, baseTx = 0, baseTy = 0;
    let startDist = 0, startScale = 1;
    let anchor = null, baseAx = 0, baseAy = 0;
    let moved = false, lastTap = 0, holdTimer = null, tapTimer = null;

    const rel = (t) => {
      const r = rz.rect();
      return { x: t.clientX - r.left - r.width / 2, y: t.clientY - r.top - r.height / 2 };
    };

    const settle = () => {
      const m = rz.limit();
      rz.tx = clamp(rz.tx, -m.x, m.x);
      rz.ty = clamp(rz.ty, -m.y, m.y);
      rz.apply();
    };

    const clearHold = () => { clearTimeout(holdTimer); holdTimer = null; };

    const onImage = (t) => {
      let n = t;
      while (n && n !== body) {
        if (n.tagName === 'IMG') return true;
        n = n.parentNode;
      }
      return false;
    };

    body.addEventListener('touchstart', (e) => {
      rz._rect = null;
      clearTimeout(rz._bakeTimer);
      // 上一个缩放动画还没烘焙就先瞬时落到终值，手势中途不再切布局尺寸
      if (rz.baked !== rz.scale) rz.bake();
      const pagesEl = $('pages');
      if (pagesEl) pagesEl.style.transition = 'none';
      if (e.touches.length === 2) {
        clearHold();
        clearTimeout(tapTimer);
        const [a, b] = e.touches;
        const ra = rel(a), rb = rel(b);
        startDist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1;
        startScale = rz.scale;
        anchor = { x: (ra.x + rb.x) / 2, y: (ra.y + rb.y) / 2 };
        baseAx = rz.tx; baseAy = rz.ty;
        mode = 2; moved = true;
        if (e.cancelable) e.preventDefault();
        return;
      }
      if (e.touches.length === 1) {
        const t = e.touches[0];
        const p = rel(t);
        sx = p.x; sy = p.y; baseTx = rz.tx; baseTy = rz.ty;
        mode = 1; moved = false;
        clearHold();
        // 只在图片上、且未放大时长按，才唤出保存动作表
        if (onImage(t.target) && rz.scale <= 1.02) {
          holdTimer = setTimeout(() => {
            if (mode === 1 && !moved) openHold(state.page);
            holdTimer = null;
          }, 520);
        }
      }
    }, { passive: false });

    body.addEventListener('touchmove', (e) => {
      if (mode === 2 && e.touches.length === 2) {
        const [a, b] = e.touches;
        const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        const next = clamp(startScale * (d / startDist), 1, rz.max);
        const ra = rel(a), rb = rel(b);
        const mid = { x: (ra.x + rb.x) / 2, y: (ra.y + rb.y) / 2 };
        const k = next / startScale;
        rz.scale = next;
        rz.tx = mid.x - (anchor.x - baseAx) * k;
        rz.ty = mid.y - (anchor.y - baseAy) * k;
        if (next <= 1.001) {
          rz.scale = 1; rz.tx = 0; rz.ty = 0;
        } else {
          const m = rz.limit();
          rz.tx = clamp(rz.tx, -m.x, m.x);
          rz.ty = clamp(rz.ty, -m.y, m.y);
        }
        rz.apply();
        if (e.cancelable) e.preventDefault();
        return;
      }
      if (mode === 1) {
        const p = rel(e.touches[0]);
        const dx = p.x - sx, dy = p.y - sy;
        if (!moved && Math.abs(dx) + Math.abs(dy) > 6) { moved = true; clearHold(); }
        if (rz.scale > 1) {
          const m = rz.limit();
          rz.tx = clamp(baseTx + dx, -m.x, m.x);
          rz.ty = clamp(baseTy + dy, -m.y, m.y);
          rz.apply();
          if (e.cancelable) e.preventDefault();
        }
      }
    }, { passive: false });

    const up = (e) => {
      clearHold();
      const pagesEl = $('pages');
      const restoreTrans = () => { if (e.touches.length === 0 && pagesEl) pagesEl.style.transition = ''; };
      if (mode === 2) {
        if (e.touches.length < 2) {
          settle();
          rz.bake();
          if (rz.scale > 1.02 && e.touches.length === 1) {
            // 还有一根手指在屏上：保持无过渡，接着拖动不会被 .2s 过渡拖出迟滞
            mode = 1;
            const p = rel(e.touches[0]);
            sx = p.x; sy = p.y; baseTx = rz.tx; baseTy = rz.ty;
          } else {
            if (rz.scale <= 1.02) rz.reset();
            mode = 0;
            restoreTrans();
          }
        }
        return;
      }
      if (mode !== 1) { restoreTrans(); return; }

      const t = e.changedTouches[0];
      // 把坐标先落成数字：WKWebView 里 Touch 对象出了回调就可能读不到 clientX，
      // 后面的 setTimeout 里再用 t.clientX 会得到 0，点击判定直接失效。
      const cx = t.clientX, cy = t.clientY;
      const rect = rz.rect();
      const px = cx - rect.left - rect.width / 2;
      const py = cy - rect.top - rect.height / 2;
      const dx = px - sx;
      const dy = py - sy;
      mode = 0;

      // 已放大：拖动后不触发翻页/点开，抬手把倍率烘焙进布局尺寸
      if (rz.scale > 1.02) {
        settle();
        rz.bake();
        restoreTrans();
        return;
      }

      if (Math.abs(dx) > 46 && Math.abs(dx) > Math.abs(dy) * 1.3) {
        clearTimeout(tapTimer);
        step(dx < 0 ? 1 : -1);
        restoreTrans();
        return;
      }
      if (moved) { restoreTrans(); return; }

      // 单击：延时，给双击留出判定窗口
      const now = Date.now();
      if (now - lastTap < 280) {
        lastTap = 0;
        clearTimeout(tapTimer);
        const p = rel(t);
        restoreTrans();
        rz.zoomAt(2.4, p.x, p.y);
        return;
      }
      lastTap = now;
      clearTimeout(tapTimer);
      restoreTrans();
      tapTimer = setTimeout(() => {
        const r2 = rz.rect();
        const x = cx - r2.left;
        if (x > r2.width * 0.24 && x < r2.width * 0.76) {
          // 单页模式下 pageR 里没有 img，点右半边要能回落到左页，否则中间区域点了没反应
          const li = $('pageL').querySelector('img');
          const ri = $('pageR').querySelector('img');
          // pageR 里可能只是空白占位（没有 data-index），必须按「有没有真实页」来选
          const okR = !!(ri && ri.dataset.index != null);
          const img = (cx >= r2.left + r2.width / 2 && okR) ? ri : li;
          const idx = Number(img && img.dataset.index);
          if (!Number.isNaN(idx) && state.book && state.book.pages[idx]) {
            lb.show(state.book.pages, idx);
          }
        }
      }, 250);
    };
    body.addEventListener('touchend', up);
    body.addEventListener('touchcancel', up);

    // 桌面端：滚轮翻页（预览用）
    on(body, 'wheel', (e) => {
      if (Math.abs(e.deltaY) < 20) return;
      e.preventDefault();
      step(e.deltaY > 0 ? 1 : -1);
    }, { passive: false });
  }

  /* ---------------- 菜单抽屉 ---------------- */
  function openMenu() {
    $('menu').classList.add('is-open');
    $('menuMask').classList.add('is-open');
  }
  function closeMenu() {
    const m = $('menu');
    if (!m) return;
    m.classList.remove('is-open');
    $('menuMask').classList.remove('is-open');
  }

  /* ---------------- 设置面板 ---------------- */
  function openSheet() {
    closeMenu();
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
    const acctDot = document.querySelector('.menu-status');
    if (acctDot) acctDot.classList.toggle('is-on', !!state.loggedIn);
    $('qualityState').textContent = { standard: '标准', high: '高', lossless: '无损' }[state.settings.quality] || '无损';
    $('orientState').textContent = state.settings.orientation === 'auto' ? '自动旋转' : '竖屏优先';
    const tState = $('themeState');
    if (tState) {
      tState.textContent = { auto: '跟随时间', dawn: '黎明', day: '白昼', dusk: '黄昏', night: '夜晚' }[state.themeMode] || '跟随时间';
    }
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

  async function doSync(silent, opts) {
    if (state.syncing) return { ok: false, code: 'BUSY' };
    const quiet = !!(opts && opts.quiet);
    state.syncing = true;
    $('btnSync').classList.add('is-busy');
    if (!quiet) $('syncState').textContent = '正在同步…';
    setSyncLine(4);

    try {
      const report = await Library.sync({
        downloadImages: state.settings.downloadImages,
        onProgress: (p) => {
          setSyncLine(4 + (p.done / Math.max(1, p.total)) * 92);
          if (!quiet) $('syncState').textContent = `下载 ${p.done}/${p.total}`;
        },
      });
      setSyncLine(100);
      state.books = report.books || [];
      renderShelf();
      watchUnlocks();
      // 接口已经返回 retcode 0，顺手把设置页的「接口校验」更新掉，
      // 不让用户还得自己点一次「诊断登录状态」才知道结果
      if (state.loggedIn) markInterfaceReadable();
      $('syncState').textContent = report.updated ? '已更新' : '已是最新';
      if (!silent) toast(report.updated ? `同步完成，${state.books.length} 卷` : '已是最新版本');
      if (!state.books.length) fallbackDemo();
      return { ok: true, report };
    } catch (e) {
      setSyncLine(null);
      if (!quiet) $('syncState').textContent = '同步失败';
      handleSyncError(e, silent || quiet, quiet);
      return { ok: false, code: (e && e.code) || '', error: e };
    } finally {
      state.syncing = false;
      $('btnSync').classList.remove('is-busy');
      setTimeout(() => setSyncLine(null), 700);
    }
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /**
   * 登录之后不能只试一次。
   * 米游社通行证登录完成后，凭据要先落到 Cookie 容器、活动接口再认这个会话，
   * 这两步之间常有几百毫秒到几秒的空窗；一次失败就判"未登录"会让用户反复手动点同步。
   * 这里固定节奏重试：每轮先重新读一次 Cookie 容器（登录页刚写入的值可能下一轮才可见），
   * 再打接口，直到 retcode 归零。全程不清 Cookie、不退出登录。
   */
  async function syncWithRetry(opts) {
    const tries = Math.max(1, (opts && opts.tries) || 8);
    const waits = [0, 1200, 2000, 3000, 4500, 6000, 8000, 10000, 12000];
    let last = null;
    for (let i = 0; i < tries; i++) {
      if (waits[i]) await sleep(waits[i]);
      if (B.isNative) {
        const c = await B.auth.peek();
        if (c && c.length > 8) Api.savedCookie = c;
      }
      last = await doSync(true, { quiet: true });
      if (last.ok) {
        if (i > 0) {
          setSyncLine(100);
          $('syncState').textContent = '已同步';
          toast(`第 ${i + 1} 次尝试连通，已同步 ${state.books.length} 卷`, 2600);
        }
        return last;
      }
      // 网络整体不可用就没必要密集重试，拉长间隔交给下一轮
      $('syncState').textContent = `接口未就绪 · 重试 ${i + 1}/${tries}`;
      if (i === 0 && last.code === 'OFFLINE') {
        await sleep(2500);
      }
    }
    if (last && last.code === 'NO_LOGIN') {
      $('syncState').textContent = '接口仍判定未登录';
      toast('登录凭据已保存，但接口仍判定未登录。已保留登录状态，稍后会自动重试', 5200);
      openSheet();
      runProbe(true, { rounds: 3 });
    } else if (last && last.code === 'OFFLINE') {
      toast('网络不可用，已显示本地书库', 3000);
    } else {
      $('syncState').textContent = '同步失败';
      toast('同步未完成，下次回到应用会自动重试', 3600);
    }
    return last || { ok: false };
  }

  /* ---------------- 到点自动下载 ----------------
     未解锁的卷在接口里就带着 open_time。到点之后不必等用户点同步：
     挂一个定时器，到点立刻拉一次接口并落盘；同时每 60 秒核对一次时间戳，
     系统休眠、应用被挂起导致定时器错过时，回到前台也能补上。 */
  const unlockTimers = [];
  let lastUnlockAt = 0;

  function clearUnlockTimers() {
    while (unlockTimers.length) clearTimeout(unlockTimers.pop());
  }

  async function onUnlockDue(book) {
    const t = (book && book.title) || '新卷';
    $('syncState').textContent = `《${t}》已开放，正在下载…`;
    toast(`《${t}》开放时间已到，开始下载设定集`, 4800);
    const r = await syncWithRetry({ tries: 5 });
    if (!r || !r.ok) return;
    const nb = state.books.find((x) => x.slug === book.slug);
    if (nb && nb.available) {
      toast(`《${nb.title}》已下载 ${nb.pageCount} 页，可离线保存到相册`, 4200);
    }
  }

  function watchUnlocks() {
    clearUnlockTimers();
    if (!B.isNative) return;
    const now = Date.now();
    state.books.forEach((b) => {
      if (b.available || !b.opensAt || b.opensAt <= now) return;
      const id = setTimeout(() => {
        const k = unlockTimers.indexOf(id);
        if (k >= 0) unlockTimers.splice(k, 1);
        // setTimeout 最大约 24.8 天，超过 6 小时就分段续挂
        const left = b.opensAt - Date.now();
        if (left > 60000) { watchUnlocks(); return; }
        onUnlockDue(b);
      }, Math.min(b.opensAt - now, 6 * 3600 * 1000));
      unlockTimers.push(id);
    });
  }

  /** 兜底核对：定时器可能在挂起期间被丢弃，按时间戳补一次（5 分钟内不重复触发） */
  function checkUnlocks() {
    if (!state.loggedIn || state.syncing) return;
    const now = Date.now();
    const due = state.books.find((b) => b.opensAt && !b.available && b.opensAt <= now);
    if (due) {
      if (now - lastUnlockAt > 5 * 60 * 1000) {
        lastUnlockAt = now;
        onUnlockDue(due);
      }
      return;
    }
    watchUnlocks();
  }

  function fallbackDemo() {
    if (state.books.length) return;
    state.books = Mock.books;
    renderShelf();
    $('syncState').textContent = '演示数据';
  }

  function handleSyncError(e, silent, quiet) {
    const msg = (e && (e.message || e.reason)) || String(e);
    if (quiet) {
      // 重试链路里不打断用户，结论由 syncWithRetry 统一给出；
      // 但书架不能空着，至少让本地库/演示数据撑住界面
      if (!state.books.length) fallbackDemo();
      return;
    }
    if (msg.indexOf('NO_LOGIN') >= 0 || /登录/.test(msg)) {
      // 已经有凭证却仍被判未登录 —— 这时候再说「需要先登录」会与面板上的「已登录」自相矛盾，
      // 直接说明真实情况并跑一次探针，把结论落在具体环节上。
      if (state.loggedIn) {
        if (!silent) toast('已取得登录凭证，但接口仍判定未登录，正在诊断…', 3000);
        openSheet();
        runProbe(true, { rounds: 3 });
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
  const DIAG_HINT = '登录在米游社官方页面完成，凭据不经过本应用，只在本地保存会话 Cookie。';

  function structuralNote(info) {
    const missing = AUTH_KEYS.filter((k) => info.keys.indexOf(k) < 0);
    return info.keys.length
      ? `Cookie ${info.count} 项，${missing.length ? '缺 ' + missing.join('/') : '关键项齐全'}`
      : '本地没有 Cookie';
  }

  /** 同步成功后由接口结果直接标记状态，不必再跑一轮探针 */
  async function markInterfaceReadable() {
    let info = { keys: [], count: 0 };
    try { info = await B.auth.inspect(); } catch (e) { /* 忽略 */ }
    if (!info || !info.keys) return;
    state.auth = {
      keys: info.keys,
      count: info.count,
      probe: { supported: true, ok: true, retcode: 0 },
    };
    const val = $('authDiag');
    if (val) val.textContent = '接口可读';
    const note = $('authDiagNote');
    if (note) note.textContent = '· ' + structuralNote(info);
  }

  /**
   * 登录诊断。
   * 一次探针失败不代表登录无效——登录页关闭的瞬间凭据可能还没同步到
   * 网络栈的 Cookie 容器，活动接口据此判 -100。默认连探 3 轮（间隔递增），
   * 任意一轮拿到 retcode 0 即判定接口可读。
   */
  async function runProbe(quiet, opts) {
    // 上一次还没结束就忽略重复点击，避免并发探针互相覆盖、前一个永不回包
    if (state.probing) return state.auth;
    state.probing = true;
    const btn = $('btnDiag');
    if (btn) btn.disabled = true;
    const rounds = Math.max(1, (opts && opts.rounds) || 1);
    const val = $('authDiag');
    const note = $('authDiagNote');

    try {
      if (val) val.textContent = rounds > 1 ? `检测中 1/${rounds}…` : '检测中…';

      let info = { keys: [], count: 0, cookie: '' };
      let p = { supported: false, ok: false, retcode: -1 };
      for (let i = 0; i < rounds; i++) {
        if (i) await sleep(800 * i);
        info = await B.auth.inspect();
        p = await B.auth.probe();
        if (Number(p.retcode) === 0) break;
        if (val && rounds > 1) val.textContent = `检测中 ${i + 2 > rounds ? rounds : i + 2}/${rounds}…`;
      }

      const structural = structuralNote(info);
      state.auth = { keys: info.keys, count: info.count, probe: p };

      let verdict;
      if (!p.supported) verdict = '原生层不支持探针';
      else if (p.ok === false) verdict = '探针未跑通';
      else if (Number(p.retcode) === 0) verdict = '接口可读';
      else if (Number(p.retcode) === -100) verdict = '接口判定未登录';
      else verdict = `retcode ${p.retcode}`;

      if (val) val.textContent = verdict;
      if (note) {
        note.textContent = `· ${structural}${p.ok === false ? '；' + (p.message || '') : ''}`;
      }
      if (!quiet) {
        toast(`诊断：${verdict}（${structural}）`, 4200);
      }
      return state.auth;
    } finally {
      state.probing = false;
      if (btn) btn.disabled = false;
    }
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
    const btn = $('btnLogin');
    if (btn) btn.disabled = true;
    try {
      const r = await B.auth.login(Library.LOGIN_PAGE);
      if (r.ok) {
        const cookie = r.cookie || '';
        if (!hasAuthCookie(cookie)) {
          if (!auto) toast('登录尚未完成，请重新登录', 3000);
          return false;
        }
        Api.savedCookie = cookie;
        state.loggedIn = true;
        state.auth = null;
        const val = $('authDiag');
        if (val) val.textContent = '验证中…';
        refreshSettingsUI();
        $('uidText').textContent = '已连接米游社';
        toast('登录成功，正在验证接口…');
        closeSheet();
        // 登录框关掉的那一刻，活动接口未必已经认这个会话，必须多轮探到通为止；
        // 同步有结论后顺手刷新「接口校验」，用户不用再手动点诊断。
        syncWithRetry({ tries: 8 }).then((res) => {
          if (!state.loggedIn) return;
          if (res && res.ok) markInterfaceReadable();
          else runProbe(true, { rounds: 2 });
        });
        return true;
      }
      if (r.reason === 'cancelled') {
        state.loginAutoOff = true;
        if (!auto) toast('已取消');
      } else if (r.reason === 'busy') {
        if (!auto) toast('登录页已经打开');
      } else if (r.reason === 'no_cookie' || r.reason === 'not_ready') {
        toast('还没有完成登录，请在登录页里完成账号验证', 3400);
      } else {
        toast('登录未完成：' + (r.message || r.reason || '未知原因'), 3200);
      }
      return false;
    } finally {
      state.loggingIn = false;
      if (btn) btn.disabled = false;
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
    if (hasAuthCookie(c)) {
      Api.savedCookie = c;
      state.loggedIn = true;
      refreshSettingsUI();
      return true;
    }
    if (!B.auth.available || state.loginAutoOff) return false;
    return doLogin({ auto: true });
  }

  async function doLogout() {
    if (state.loggingOut) return;
    state.loggingOut = true;
    const btn = $('btnLogout');
    if (btn) btn.disabled = true;
    try {
      await B.auth.logout();
      Api.savedCookie = '';
      state.loggedIn = false;
      state.auth = null;
      clearUnlockTimers();
      refreshSettingsUI();
      $('uidText').textContent = B.isNative ? '未登录' : '预览模式';
      const val = $('authDiag');
      if (val) val.textContent = '未检测';
      const note = $('authDiagNote');
      if (note) note.textContent = DIAG_HINT;
      toast('已退出登录');
    } finally {
      state.loggingOut = false;
      if (btn) btn.disabled = false;
    }
  }

  /* ---------------- 绑定 ---------------- */
  function bindUI() {
    // 关掉系统长按菜单：iOS 的「存储到照片」在缺权限描述时会直接杀进程，
    // 统一改由自定义动作表接管。CSS 的 -webkit-touch-callout 只关气泡，
    // WKWebView 仍可能派发 contextmenu，这里再拦一道。
    document.addEventListener('contextmenu', (e) => {
      if (e.target && e.target.tagName === 'IMG') e.preventDefault();
    });
    document.addEventListener('dragstart', (e) => {
      if (e.target && e.target.tagName === 'IMG') e.preventDefault();
    });

    // 顶栏
    on($('btnSync'), 'click', () => (state.loggedIn ? syncWithRetry({ tries: 6 }) : doSync()));
    on($('btnSyncHero'), 'click', () => doSync());
    on($('btnMenu'), 'click', openMenu);
    on($('btnMenuClose'), 'click', closeMenu);
    on($('menuMask'), 'click', closeMenu);
    on($('btnSettings'), 'click', () => {
      closeMenu();
      // 等抽屉滑出再推设置页，两段转场不叠在一起
      setTimeout(openSheet, 180);
    });
    on($('btnCloseSheet'), 'click', closeSheet);
    on($('sheetMask'), 'click', closeSheet);
    on($('btnOpenWeb'), 'click', () => B.openExternal(Library.EVENT_PAGE));
    on($('btnOpenWeb2'), 'click', () => {
      closeMenu();
      B.openExternal(Library.EVENT_PAGE);
    });

    // 右侧圆钮
    on($('btnContinue'), 'click', () => {
      const p = readProgress();
      const b = (p && state.books.find((x) => x.slug === p.slug)) || state.books[0];
      if (b) openBook(b, p && p.slug === b.slug ? p.page : 0);
      else toast('书架还是空的，先点右上角同步', 2400);
    });
    on($('btnHelp'), 'click', () => {
      closeMenu();
      setTimeout(() => toast('① 菜单 → 设置 → 登录米游社　② 回书架点右上角同步　③ 点书卡阅读，长按图片可保存或打包', 6400), 160);
    });
    on($('btnMusic'), 'click', () => {
      if (Music.playing) { Music.pause(); toast('音乐已暂停', 1600); }
      else { Music.resume(); toast('音乐已恢复', 1600); }
      $('btnMusic').classList.toggle('is-off', !Music.playing);
    });
    on($('btnAbout'), 'click', () => {
      closeMenu();
      setTimeout(() => {
        openSheet();
        const body = document.querySelector('.sheet-body');
        if (body) body.scrollTo({ top: body.scrollHeight, behavior: 'smooth' });
      }, 220);
    });
    on($('btnSoundNow'), 'click', () => {
      const name = Music.trackName || '未播放';
      toast(`正在播放：${name} · ${Music.qualityLabel}`, 2600);
    });

    // 阅读器
    on($('btnBack'), 'click', closeBook);
    on($('btnPrev'), 'click', () => step(-1));
    on($('btnNext'), 'click', () => step(1));
    on($('btnExport'), 'click', exportPage);
    on($('btnArchive'), 'click', exportWholeBook);
    on($('btnFit'), 'click', () => {
      if (rz.scale > 1.02) { rz.reset(); toast('已恢复适应屏幕'); }
      else { rz.zoomAt(2, 0, 0); toast('已放大到 200%，双指可继续缩放'); }
    });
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
    on($('btnDiag'), 'click', async () => {
      // 连探 3 轮；只要有一轮接口可读，立刻接着同步，不用用户再点一次
      const r = await runProbe(false, { rounds: 3 });
      if (r && r.probe && Number(r.probe.retcode) === 0) {
        await sleep(300);
        syncWithRetry({ tries: 4 });
      }
    });
    let clearArm = 0;
    on($('btnClearCache'), 'click', async () => {
      // 已下载的设定集是用户唯一能离线保存的原图，别让一次误触就清空
      if (Date.now() - clearArm > 4000) {
        clearArm = Date.now();
        toast('再点一次「清理缓存」才会删除已下载的设定集原图', 4200);
        return;
      }
      clearArm = 0;
      await Library.clear();
      state.books = [];
      renderShelf();
      toast('缓存已清理');
    });

    lb.bind();
    bindHold();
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
    // 横竖屏切换后左右/上下安全区会变，重新取一次
    applySafeArea();
  }

  /* ---------------- 启动 ---------------- */
  /* ---------------- 安全区 ----------------
     capacitor.config.json 里 ios.contentInset = never 会让 WKWebView
     不参与安全区计算，env(safe-area-inset-*) 在页面里全部为 0。
     结果就是顶栏按钮顶到状态栏底下（截图里「继续阅读」压着时间）。
     这里向原生要真实数值，只在 CSS 自己没算出来时才写 CSS 变量，
     避免出现「env 有值 + 注入值」叠加成双倍留白。 */
  function envPx(name) {
    const d = document.createElement('div');
    d.style.cssText = 'position:fixed;left:0;top:0;width:0;height:env(' + name + ',0px);'
      + 'visibility:hidden;pointer-events:none';
    document.body.appendChild(d);
    const h = d.getBoundingClientRect().height || 0;
    d.remove();
    return h;
  }

  async function applySafeArea() {
    if (!B.isNative || typeof B.metrics !== 'function') return;
    let m = null;
    try {
      // 加超时：原生若因为 bridge 未就绪而不回包，不能让启动流程一直挂着
      m = await Promise.race([
        B.metrics(),
        new Promise((resolve) => setTimeout(() => resolve(null), 1500)),
      ]);
    } catch (e) { return; }
    if (!m) return;
    const root = document.documentElement;
    const list = [
      ['--sat', 'safe-area-inset-top', m.top],
      ['--sab', 'safe-area-inset-bottom', m.bottom],
      ['--sal', 'safe-area-inset-left', m.left],
      ['--sar', 'safe-area-inset-right', m.right],
    ];
    let changed = false;
    for (const [v, envName, px] of list) {
      const want = Math.round(Number(px) || 0);
      const cur = root.style.getPropertyValue(v);
      if (want > 0) {
        if (envPx(envName) > 0) {
          if (cur) { root.style.removeProperty(v); changed = true; }
          continue;
        }
        if (cur !== want + 'px') {
          root.style.setProperty(v, want + 'px');
          changed = true;
        }
      } else if (cur) {
        // 横屏转回竖屏时左右安全区归零，必须把上一轮注入的值撤掉，
        // 否则页面会一直留着 59px 的左右留白
        root.style.removeProperty(v);
        changed = true;
      }
    }
    if (m.dpr) root.style.setProperty('--dpr', String(m.dpr));
    // 安全区变化会改变阅读区宽度，已打开的书要按新宽度重算页框
    if (changed && state.book) renderPages(false);
  }

  async function boot() {
    const hint = $('bootHint');
    const bar = $('bootBar');
    const step = (pct, text) => {
      if (bar) bar.style.width = pct + '%';
      if (text && hint) hint.textContent = text;
    };
    // 先补安全区，再渲染，避免首帧闪一下
    await applySafeArea();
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
      if (hasAuthCookie(c)) {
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
        // 回到前台：挂起期间错过的开放时间、断掉的同步都在这里补
        if (isActive) checkUnlocks();
      });

      // 每 60 秒核对一次「该开放但还没下载」的卷
      setInterval(() => {
        if (document.visibilityState === 'visible') checkUnlocks();
      }, 60000);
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

      // 有登录态就先跑多轮同步：刚登录时接口常常还没认这个会话，
      // 单次失败不能让书架空着，更不能把登录态丢掉。
      if (B.isNative && state.loggedIn) {
        watchUnlocks();
        setTimeout(() => {
          if (justLoggedIn) syncWithRetry({ tries: 8 });
          else if (state.settings.autoSync) syncWithRetry({ tries: 5 });
        }, 400);
      }
    }, 1200);
  }

  document.addEventListener('DOMContentLoaded', boot);

  // 供调试 / 测试使用
  window.__app = { state, goPage, openBook, closeBook, lb, rz, doSync, applyTheme, renderShelf, applySafeArea };
})();
