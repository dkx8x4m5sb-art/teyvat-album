/* ==========================================================================
   mock.js —— 演示数据
   未登录 / 浏览器预览时使用。页面直接引用活动页下发的官方画作，
   不生成任何自绘图像，保证预览与真实阅读观感一致。
   ========================================================================== */
(function () {
  'use strict';

  const A = (f) => 'assets/' + f;

  const TRAVELER_PAGES = [
    A('pages/traveler-01.jpg'),
    A('pages/traveler-02.jpg'),
    A('pages/traveler-03.jpg'),
    A('pages/traveler-04.jpg'),
    A('pages/traveler-05.jpg'),
    A('pages/traveler-06.jpg'),
  ];

  const PAIMON_PAGES = [
    A('pages/paimon-01.jpg'),
    A('pages/paimon-02.jpg'),
    A('pages/paimon-03.jpg'),
    A('pages/paimon-04.jpg'),
    A('pages/paimon-05.jpg'),
  ];

  function toPages(list) {
    return list.map((url, i) => ({ index: i, url, src: url }));
  }

  function buildBooks() {
    return [
      {
        id: 'traveler',
        slug: 'traveler',
        title: '旅行者',
        en: 'TRAVELER',
        subtitle: '七国的足迹 · 全彩插图',
        volume: '壹',
        pageCount: TRAVELER_PAGES.length,
        pages: toPages(TRAVELER_PAGES),
        cover: A('art-traveler-b.png'),
        bgm: A('theme.mp3'),
        demo: true,
      },
      {
        id: 'paimon',
        slug: 'paimon',
        title: '派蒙',
        en: 'PAIMON',
        subtitle: '最好的伙伴 · 纪念特辑',
        volume: '贰',
        pageCount: PAIMON_PAGES.length,
        pages: toPages(PAIMON_PAGES),
        cover: A('art-paimon-a.png'),
        bgm: A('theme.mp3'),
        demo: true,
      },
    ];
  }

  window.Mock = { books: buildBooks() };
})();
