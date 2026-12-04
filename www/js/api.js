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

  const UA =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) ' +
    'Chrome/126.0.0.0 Mobile Safari/537.36';

  function pick(o, keys) {
    for (let i = 0; i < keys.length; i++) {
      if (o && o[keys[i]] !== undefined && o[keys[i]] !== null) return o[keys[i]];
    }
    return undefined;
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
      if (m && value) pages.push({ index: Number(m[1]) - 1, key, url: value });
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
    const available = pages.length > 0 && (!opensAt || opensAt <= Date.now());

    return {
      id,
      slug,
      title: map.get(`chapter_${id}_title`) || CHAPTER_NAME[slug] || `第 ${id} 卷`,
      subtitle: available ? '设定集' : '尚未开放',
      volume: id === 1 ? '壹' : id === 2 ? '贰' : String(id),
      cover: map.get(`chapter_${id}_cover_1`) || map.get(`chapter_home_cover_${id}`) || '',
      icon: map.get(`chapter_${id}_icon`) || '',
      bgm: map.get(`chapter_bgm_${id}`) || '',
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

    savedCookie: '',

    async request(pathname, params) {
      const qs = new URLSearchParams(Object.assign({ game_biz: 'hk4e_cn' }, params || {})).toString();
      const url = `${API_BASE}${pathname}?${qs}`;
      const headers = {
        accept: 'application/json, text/plain, */*',
        'accept-language': 'zh-CN,zh;q=0.9',
        origin: 'https://act.mihoyo.com',
        referer: 'https://act.mihoyo.com/',
        'user-agent': UA,
        'x-rpc-app_version': '2.34.1',
        'x-rpc-client_type': '5',
        'x-rpc-lang': 'zh-cn',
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
          Object.assign(b, merged, { title: merged.title || b.title, bgm: merged.bgm || b.bgm });
        } catch (e) { /* 忽略 */ }
      }

      books.sort((a, b) => a.id - b.id);
      return books;
    },
  };

  window.Api = Api;
})();
