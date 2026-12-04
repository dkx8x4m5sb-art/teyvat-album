/* ==========================================================================
   mock.js —— 未登录时的演示数据
   --------------------------------------------------------------------------
   重要：这里不再使用任何「页面图」冒充正文。
   活动页的正文页面由接口 chapter_{id}_content_{n} 下发，未登录拿不到，
   因此未登录时每册只展示官方的空白页模板（reader-mobile-frame.png），
   正文位置保持空白，避免让人误以为那就是设定集内容。
   ========================================================================== */
(function () {
  'use strict';

  const A = (f) => 'assets/' + f;

  /** 官方阅读器空白页模板（707×1006，与真实页面同尺寸） */
  const BLANK_PAGE = A('official/reader-mobile-frame.png');

  function blankPages(n) {
    return Array.from({ length: n }, (_, i) => ({ index: i, url: BLANK_PAGE, src: BLANK_PAGE }));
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
        pageCount: 6,
        pages: blankPages(6),
        // 封面以接口 chapter_{id}_cover_1 为准；未登录时留空，不拿无关插画充数
        cover: '',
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
        pageCount: 5,
        pages: blankPages(5),
        cover: '',
        bgm: A('theme.mp3'),
        demo: true,
      },
    ];
  }

  window.Mock = { books: buildBooks() };
})();
