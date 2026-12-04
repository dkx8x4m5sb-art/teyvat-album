/* ==========================================================================
   mock.js —— 演示数据
   未登录 / 浏览器预览时使用。页面为单位置的 SVG，尺寸与真实插图一致（1000×1414），
   用来验证双页跨页、翻页、缩放等交互，不含任何官方美术素材。
   ========================================================================== */
(function () {
  'use strict';

  const W = 1000, H = 1414;

  function hash(n) {
    let x = Math.sin(n * 12.9898) * 43758.5453;
    return x - Math.floor(x);
  }

  function rnd(seed, i) { return hash(seed * 7.13 + i * 3.77); }

  function stars(seed, count) {
    let out = '';
    for (let i = 0; i < count; i++) {
      const x = rnd(seed, i) * W;
      const y = rnd(seed + 1, i) * H * 0.55;
      const r = 0.6 + rnd(seed + 2, i) * 1.7;
      const o = 0.15 + rnd(seed + 3, i) * 0.65;
      out += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(2)}" fill="#f6e8cd" opacity="${o.toFixed(2)}"/>`;
    }
    return out;
  }

  /* 抽象山水：三层折线山脊 */
  function ridges(seed) {
    let out = '';
    const layers = [
      { y: 0.62, amp: 88, col: '#1b2230', op: 0.85 },
      { y: 0.70, amp: 66, col: '#141a26', op: 0.9 },
      { y: 0.78, amp: 44, col: '#0d111a', op: 0.95 },
    ];
    layers.forEach((L, li) => {
      let d = `M0 ${H} L0 ${(H * L.y).toFixed(0)}`;
      const steps = 7;
      for (let i = 1; i <= steps; i++) {
        const x = (W / steps) * i;
        const peak = H * L.y - (rnd(seed + li, i) - 0.35) * L.amp;
        d += ` Q ${(x - W / steps / 2).toFixed(0)} ${peak.toFixed(0)} ${x.toFixed(0)} ${(H * L.y + (rnd(seed + li + 9, i) - 0.5) * 30).toFixed(0)}`;
      }
      d += ` L${W} ${H} Z`;
      out += `<path d="${d}" fill="${L.col}" opacity="${L.op}"/>`;
    });
    return out;
  }

  const PALETTES = [
    ['#101828', '#1d2a3f', '#dbb17d'],
    ['#171325', '#2a2140', '#e8b48c'],
    ['#0f1a18', '#1b2e2a', '#cfe0c4'],
    ['#1c1214', '#33201f', '#e9a25f'],
  ];

  function ornament(cx, cy, r, color, op) {
    return `<g transform="translate(${cx} ${cy})" fill="none" stroke="${color}" stroke-width="1.2" opacity="${op}">
      <circle r="${r}" opacity=".5"/>
      <circle r="${r * 0.72}" opacity=".35"/>
      <path d="M0 ${-r} L${r * 0.42} ${-r * 0.45} L${r * 0.52} ${r * 0.5} L0 ${r} L${-r * 0.52} ${r * 0.5} L${-r * 0.42} ${-r * 0.45} Z" opacity=".8"/>
      <path d="M0 ${-r * 0.55} L${r * 0.3} 0 L0 ${r * 0.55} L${-r * 0.3} 0 Z"/>
    </g>`;
  }

  function corners(color) {
    const o = 34, s = 60;
    const one = (x, y, sx, sy) =>
      `<path d="M${x} ${y + s * sy} L${x + s * sx * 0.35} ${y + s * sy * 0.35}" stroke="${color}" stroke-width="1.1" opacity=".7"/>
       <path d="M${x + s * sx * 0.62} ${y + s * sy * 0.62} L${x + s * sx} ${y + s * sy * 0.62}" stroke="${color}" stroke-width="1.1" opacity=".35"/>`;
    return one(o, o, 1, 1) + one(W - o, o, -1, 1) + one(o, H - o, 1, -1) + one(W - o, H - o, -1, -1);
  }

  function pageSvg(opts) {
    const { index, total, volume, title, seed } = opts;
    const [c1, c2, gold] = PALETTES[seed % PALETTES.length];
    const showScene = index % 2 === 1;
    const label = String(index + 1).padStart(3, '0');

    const scene = showScene
      ? `<g>${stars(seed, 120)}${ridges(seed)}
           <circle cx="${(W * (0.3 + rnd(seed, 4) * 0.4)).toFixed(0)}" cy="${(H * 0.26).toFixed(0)}" r="${(58 + rnd(seed, 5) * 30).toFixed(0)}" fill="#f6e8cd" opacity=".9"/>
           <circle cx="${(W * (0.3 + rnd(seed, 4) * 0.4)).toFixed(0)}" cy="${(H * 0.26).toFixed(0)}" r="${(150 + rnd(seed, 6) * 60).toFixed(0)}" fill="none" stroke="${gold}" stroke-width="1" opacity=".22"/>
           ${ornament(W * 0.74, H * 0.34, 88, gold, 0.5)}
         </g>`
      : `<g>${stars(seed, 60)}
           ${ornament(W / 2, H * 0.4, 150, gold, 0.42)}
           ${ornament(W / 2, H * 0.4, 96, gold, 0.28)}
         </g>`;

    const body = showScene
      ? `<text x="${W / 2}" y="${H * 0.87}" text-anchor="middle" font-family="Georgia, serif" font-size="26" fill="${gold}" opacity=".72" letter-spacing="14">${title}</text>
         <text x="${W / 2}" y="${H * 0.905}" text-anchor="middle" font-family="Georgia, serif" font-size="15" fill="#f6e8cd" opacity=".3" letter-spacing="7">TEYVAT ALBUM</text>`
      : `<text x="${W / 2}" y="${H * 0.66}" text-anchor="middle" font-family="Georgia, serif" font-size="40" fill="#f6e8cd" opacity=".86" letter-spacing="10">${title}</text>
         <line x1="${W / 2 - 90}" y1="${H * 0.685}" x2="${W / 2 + 90}" y2="${H * 0.685}" stroke="${gold}" stroke-width="1" opacity=".45"/>
         <text x="${W / 2}" y="${H * 0.725}" text-anchor="middle" font-family="Georgia, serif" font-size="16" fill="${gold}" opacity=".55" letter-spacing="6">卷 ${volume} · PAGE ${label}</text>`;

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="0.4" y2="1">
          <stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/>
        </linearGradient>
        <radialGradient id="gl" cx="0.5" cy="0.3" r="0.6">
          <stop offset="0" stop-color="${gold}" stop-opacity="0.16"/>
          <stop offset="1" stop-color="${gold}" stop-opacity="0"/>
        </radialGradient>
        <clipPath id="cp"><rect width="${W}" height="${H}"/></clipPath>
      </defs>
      <g clip-path="url(#cp)">
        <rect width="${W}" height="${H}" fill="url(#bg)"/>
        <rect width="${W}" height="${H}" fill="url(#gl)"/>
        ${scene}
        <rect x="26" y="26" width="${W - 52}" height="${H - 52}" fill="none" stroke="${gold}" stroke-width="1" opacity=".3"/>
        <rect x="34" y="34" width="${W - 68}" height="${H - 68}" fill="none" stroke="${gold}" stroke-width="0.6" opacity=".16"/>
        ${corners(gold)}
        ${body}
        <text x="${W - 44}" y="${H - 42}" text-anchor="end" font-family="Georgia, serif" font-size="14" fill="${gold}" opacity=".45" letter-spacing="3">${label} / ${String(total).padStart(3, '0')}</text>
      </g>
    </svg>`;

    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  function buildBooks() {
    const defs = [
      { id: 'traveler', slug: 'traveler', title: '旅行者', volume: '壹', seed: 1, pages: 14, sub: '七国的足迹 · 全彩插图' },
      { id: 'paimon', slug: 'paimon', title: '派蒙', volume: '贰', seed: 2, pages: 10, sub: '最好的伙伴 · 纪念特辑' },
    ];

    return defs.map((d) => {
      const pages = [];
      for (let i = 0; i < d.pages; i++) {
        pages.push({
          index: i,
          url: pageSvg({ index: i, total: d.pages, volume: d.volume, title: d.title, seed: d.seed + i }),
        });
      }
      return {
        id: d.id,
        slug: d.slug,
        title: d.title,
        subtitle: d.sub,
        volume: d.volume,
        pageCount: d.pages,
        pages,
        cover: pages[0].url,
        demo: true,
      };
    });
  }

  window.Mock = { books: buildBooks(), pageSvg };
})();
