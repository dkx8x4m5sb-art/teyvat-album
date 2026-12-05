/* ==========================================================================
   api.js —— 官方活动接口
   接口与字段命名来自活动页包（e20261204album）内的实调用：
     GET {API_BASE}/index          -> 卷册列表
     GET {API_BASE}/chapter/list   -> 单卷正文（?chapter_id=N）
   页面键：chapter_{id}_content_{n}；另有 _title / _cover_1 / _icon / chapter_bgm_{id}
   ========================================================================== */
(function () {
  'use strict';

  const API_BASE = 'https://act-hk4e-api.mihoyo.com/event/e20261204album';

  const EVENT_PAGE =
    'https://act.mihoyo.com/ys/event/e20261204album/index.html' +
    '?game_biz=hk4e_cn&mhy_presentation_style=fullscreen&mhy_auth_required=true' +
    '&mhy_landscape=true&mhy_hide_status_bar=true';

  /** 米哈游通行证登录页：应用内登录弹窗的入口 */
  const LOGIN_PAGE = 'https://user.mihoyo.com/';

  const CHAPTER_SLUG = { 1: 'traveler', 2: 'paimon' };
  const CHAPTER_NAME = { traveler: '旅行者', paimon: '派蒙' };

  /**
   * 活动页自身用 axios（baseURL 指向 act-hk4e-api.mihoyo.com，withCredentials: true），
   * 请求拦截器只做 authkey 注入，**不设任何自定义头**。
   * 因此这里也必须是纯浏览器请求头：一旦带上 x-rpc-client_type: 5 / x-rpc-app_version，
   * 服务端会判定来源是米游社客户端并校验 DS 签名，签名缺失即返回 -100「请先登录」。
   */
  const UA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 ' +
    '(KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1';

  function pick(o, keys) {
    for (let i = 0; i < keys.length; i++) {
      if (o && o[keys[i]] !== undefined && o[keys[i]] !== null) return o[keys[i]];
    }
    return undefined;
  }

  /* ---------------- 资源地址归一化 ----------------
     接口里的图片地址有三种写法：完整 URL、协议相对（//webstatic...）、
     站内绝对路径（/ys/event/...）。后两种在 capacitor://localhost 下会被
     解析到 app 自己的虚拟域，结果是 404 + WebKit 的破图图标。
     统一补成绝对地址，顺便剥掉 CDN 的缩略参数，保证拿到的是原图。 */

  const EVENT_ORIGIN = 'https://act.mihoyo.com';
  const EVENT_DIR = '/ys/event/e20261204album/';

  /** 只剥离明确表示「缩放/压缩」的查询参数，路径里的 @2x 之类命名保持原样 */
  function hiRes(url) {
    const u = String(url || '');
    if (!u || u.indexOf('?') < 0) return u;
    const [base, query] = u.split('?');
    const drop = /^(x-oss-process|imageMogr2|imageView2|imageslim|thumbnail|resize|w|h|quality|q)$/i;
    const kept = query.split('&').filter((kv) => kv && !drop.test(kv.split('=')[0]));
    return kept.length ? base + '?' + kept.join('&') : base;
  }

  function absUrl(raw) {
    let s = String(raw == null ? '' : raw).trim();
    if (!s) return '';
    // 已经是可直接使用的地址（内联数据 / 本地文件 / Capacitor 虚拟域）
    if (/^(data|blob|file|capacitor):/i.test(s)) return s;
    // 应用内自带的资源（assets/…）不能拼到活动域名上，否则必然 404
    if (/^assets\//i.test(s)) return s;
    s = hiRes(s);
    if (s.indexOf('//') === 0) return 'https:' + s;
    if (/^https?:\/\//i.test(s)) return s;
    if (s.charAt(0) === '/') return EVENT_ORIGIN + s;
    // 裸域名：webstatic.mihoyo.com/xxx.png
    if (/^[\w-]+(\.[\w-]+)+\//.test(s)) return 'https://' + s;
    return EVENT_ORIGIN + EVENT_DIR + s.replace(/^\.\//, '');
  }

  /**
   * 官方资源名：活动页下发的文件名本身就是规范命名
   * （chapter_1_content_1.png / bk_neiye_mob.d2cd5c53..png 这类）。
   * 取到就用它，取不到再退回 chapter_{id}_content_{n}。
   * 注意去掉 CDN 哈希段，否则同一张图每次导出名字都不同。
   */
  function officialName(url, fallback) {
    const u = String(url || '');
    if (!u) return fallback;
    let name = u.split('?')[0].split('#')[0];
    name = name.substring(name.lastIndexOf('/') + 1);
    if (!name) return fallback;
    try { name = decodeURIComponent(name); } catch (e) { /* 保持原样 */ }
    // 米哈游 CDN 形如 name.8f3a2b1c..png / name@2x.png
    name = name.replace(/\.([0-9a-f]{6,12})\.\./, '.');
    name = name.replace(/\.(png|jpe?g|webp|gif)$/i, '');
    if (!/^[\w\u4e00-\u9fa5.@-]{2,80}$/.test(name)) return fallback;
    return name;
  }

  /** 深度找出「章节数组」：元素含 chapter_id 或 contents 的数组 */
  function findChapterArray(root) {
    const seen = new Set();
    const queue = [root];
    let guard = 0;
    while (queue.length && guard++ < 400) {
      const cur = queue.shift();
      if (!cur || typeof cur !== 'object' || seen.has(cur)) continue;
      seen.add(cur);
      if (Array.isArray(cur)) {
        if (cur.some((it) => it && typeof it === 'object' && ('chapter_id' in it || 'contents' in it))) {
          return cur;
        }
        for (const it of cur) queue.push(it);
      } else {
        for (const k in cur) queue.push(cur[k]);
      }
    }
    return [];
  }

  function contentMap(contents) {
    const m = new Map();
    (contents || []).forEach((c) => {
      if (c && typeof c.key === 'string') m.set(c.key, c.value == null ? '' : String(c.value));
    });
    return m;
  }

  function pad2(n) { return String(n).padStart(2, '0'); }

  function formatCN(ts) {
    const d = new Date(ts);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  /** 原始章节 -> 书籍 */
  function normalizeChapter(raw) {
    const id = Number(pick(raw, ['chapter_id', 'chapterId', 'id']) || 0);
    const contents = pick(raw, ['contents', 'content_list', 'contentList']) || [];
    const map = contentMap(contents);
    const slug = CHAPTER_SLUG[id] || `chapter-${id}`;

    const pages = [];
    const re = new RegExp(`^chapter_${id}_content_([1-9]\\d*)$`);
    map.forEach((value, key) => {
      const m = key.match(re);
      if (m && value) {
        pages.push({
          index: Number(m[1]) - 1,
          key,
          url: absUrl(value),
          name: officialName(value, `chapter_${id}_content_${m[1]}`),
        });
      }
    });
    pages.sort((a, b) => a.index - b.index);

    const openRaw = pick(raw, ['open_time', 'openTime']);
    let opensAt = 0;
    if (openRaw !== undefined && openRaw !== null && openRaw !== '') {
      if (/^\d+$/.test(String(openRaw))) {
        const n = Number(openRaw);
        opensAt = n > 1e12 ? n : n * 1000;
      } else {
        const t = Date.parse(String(openRaw).replace(/-/g, '/'));
        if (!Number.isNaN(t)) opensAt = t;
      }
    }
    /**
     * 与活动页的判定保持一致（chapter_ 相关代码里的 g / y 两个变量）：
     *   g = 页数 > 0 且**每一页都有值**
     *   y = open_time 时间戳
     * 只有当 g 成立、且 open_time 已到达时，这一卷才可读。
     * 之前只看「页数 > 0」，会出现「书能点开、里面全是空页」的情况。
     */
    const everyPageFilled = pages.length > 0 && pages.every((p) => !!p.url);
    const available = everyPageFilled && (!opensAt || opensAt <= Date.now());

    /**
     * 封面字段。活动页把「书架封面」和「内页封面」分成两个键：
     *   chapter_home_cover_{id}   —— 书架/首页封面（活动页的 homeCoverImage）
     *   chapter_{id}_cover_1      —— 打开书本后的第一页
     * 实测只有最新一卷会带 home_cover，老卷可能两个键都空，
     * 于是旧代码回落到「第一页」，书架上的旅行者卷就变成了内页角色图。
     * 这里按优先级逐个试，并把「封面恰好等于某一页」判为无效——
     * 宁可让 UI 用内置的官方封面，也不要拿内页冒充封面。
     */
    const COVER_KEYS = [
      `chapter_home_cover_${id}`,
      `chapter_${id}_home_cover`,
      `chapter_${id}_cover_1`,
      `chapter_${id}_cover`,
      `chapter_cover_${id}`,
    ];
    let homeRaw = '';
    let pageCoverRaw = '';
    for (const k of COVER_KEYS) {
      const v = map.get(k) || '';
      if (!v) continue;
      if (k.indexOf('home') >= 0) { if (!homeRaw) homeRaw = v; }
      else if (!pageCoverRaw) pageCoverRaw = v;
    }
    const homeAbs = absUrl(homeRaw);
    const pageCoverAbs = absUrl(pageCoverRaw);
    // 封面 URL 与正文某页相同 => 官方没给真封面，交给本地兜底
    const coverIsPage = [homeAbs, pageCoverAbs].some((u) => u && pages.some((p) => p.url === u));
    // home_cover 只认 home 键本身。不能回落到 cover_1：
    // cover_1 是书封上的邮戳插画（横构图），当封面用会只剩中间一块画框。
    const homeIsReal = !!homeAbs && homeAbs !== pageCoverAbs;

    return {
      id,
      slug,
      title: map.get(`chapter_${id}_title`) || CHAPTER_NAME[slug] || `第 ${id} 卷`,
      subtitle: available ? '设定集' : '尚未开放',
      volume: id === 1 ? '壹' : id === 2 ? '贰' : String(id),
      cover: coverIsPage ? '' : pageCoverAbs,
      homeCover: (coverIsPage || !homeIsReal) ? '' : homeAbs,
      coverIsPage,
      icon: absUrl(map.get(`chapter_${id}_icon`) || ''),
      bgm: absUrl(map.get(`chapter_bgm_${id}`) || ''),
      opensAt,
      available,
      unlockTip: available ? '' : `尚未解锁${opensAt ? '，将于 ' + formatCN(opensAt) + ' 开放' : ''}`,
      pages,
      pageCount: pages.length,
    };
  }

  const Api = {
    API_BASE,
    EVENT_PAGE,
    LOGIN_PAGE,
    CHAPTER_NAME,
    normalizeChapter,
    absUrl,
    hiRes,
    officialName,

    savedCookie: '',

    async request(pathname, params) {
      const qs = new URLSearchParams(Object.assign({ game_biz: 'hk4e_cn' }, params || {})).toString();
      const url = `${API_BASE}${pathname}?${qs}`;
      const headers = {
        accept: 'application/json, text/plain, */*',
        'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
        origin: 'https://act.mihoyo.com',
        referer: 'https://act.mihoyo.com/ys/event/e20261204album/index.html',
        'user-agent': UA,
      };
      if (this.savedCookie) headers.cookie = this.savedCookie;

      let res;
      try {
        res = await B.request({ url, method: 'GET', headers });
      } catch (e) {
        const err = new Error('网络不可用');
        err.code = 'OFFLINE';
        throw err;
      }

      if (res.status === 401 || res.status === 403) {
        const err = new Error('登录状态已失效');
        err.code = 'NO_LOGIN';
        throw err;
      }
      if (res.status < 200 || res.status >= 300) {
        const err = new Error(`HTTP ${res.status}`);
        err.code = 'HTTP';
        throw err;
      }

      let json;
      try {
        json = typeof res.body === 'string' ? JSON.parse(res.body) : res.body;
      } catch (e) {
        const err = new Error('返回内容不是 JSON');
        err.code = 'BAD_JSON';
        throw err;
      }

      const retcode = Number(json.retcode);
      if (retcode === 0) return json.data;

      const err = new Error(json.message || `接口错误 ${retcode}`);
      err.retcode = retcode;
      if (retcode === -100) err.code = 'NO_LOGIN';
      if (retcode === -5003) err.code = 'BANNED';
      if (retcode === 1034 || retcode === -3101) err.code = 'CAPTCHA';
      throw err;
    },

    fetchIndex() { return this.request('/index'); },

    fetchChapter(id) { return this.request('/chapter/list', { chapter_id: String(id) }); },

    /** 拉整本纪念册 */
    async fetchAlbum() {
      const index = await this.fetchIndex();
      const raws = findChapterArray(index);
      let books = raws.map(normalizeChapter);

      if (!books.length) {
        const ids = Object.keys(CHAPTER_SLUG).map(Number);
        for (const id of ids) {
          try {
            const detail = await this.fetchChapter(id);
            const list = findChapterArray(detail);
            const one = list.find((r) => Number(pick(r, ['chapter_id', 'id']) || 0) === id);
            const raw = one || (detail && Array.isArray(detail.contents) ? detail : null);
            if (raw) books.push(normalizeChapter(Object.assign({ chapter_id: id }, raw)));
          } catch (e) { /* 单卷失败不影响整体 */ }
        }
      }

      // /index 只给骨架时补详情
      const need = books.filter((b) => b.pageCount === 0);
      for (const b of need) {
        try {
          const detail = await this.fetchChapter(b.id);
          const dRaws = findChapterArray(detail);
          let dRaw = dRaws.find((r) => Number(pick(r, ['chapter_id', 'id']) || 0) === b.id);
          if (!dRaw && detail && Array.isArray(detail.contents)) dRaw = detail;
          dRaw = dRaw || { contents: [] };
          const merged = normalizeChapter({
            chapter_id: b.id,
            open_time: pick(dRaw, ['open_time', 'openTime']) || b.opensAt,
            contents: pick(dRaw, ['contents', 'content_list']) || [],
          });
          // 详情接口只给正文，通常不带封面；直接 Object.assign 会把 /index 里
          // 已经拿到的封面覆盖成空串，书架随即退回第一页。这里逐项取"非空者优先"。
          Object.assign(b, merged, {
            title: merged.title || b.title,
            bgm: merged.bgm || b.bgm,
            cover: merged.cover || b.cover,
            homeCover: merged.homeCover || b.homeCover,
            icon: merged.icon || b.icon,
          });
        } catch (e) { /* 忽略 */ }
      }

      books.sort((a, b) => a.id - b.id);
      return books;
    },
  };

  window.Api = Api;
})();
