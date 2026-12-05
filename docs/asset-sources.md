# 美术资源来源清单

所有界面素材都来自米哈游官方 H5 活动页下发的原图，没有自绘插画或自绘花纹。
文件按用途改名，内容未做二次绘制；仅对尺寸做等比压缩（减少包体）与透明边裁切。

## 一、主活动页

`https://act.mihoyo.com/ys/event/e20261204album/`（「果壳里的提瓦特」纪念册）

| 包内文件 | 线上原路径 | 用途 |
|---|---|---|
| `assets/shelf-wall.jpg` | `images/room_bg.55675808..jpg` | 书架 / 阅读器背景（红墙木柜） |
| `assets/bg-room.jpg` | 同上 | 启动页背景（压暗） |
| `assets/bg-desk.png` | `images/reader-mobile-background.dc1ba396..png` | 阅读器桌面衬底 |
| `assets/official/reader-mobile-frame.png` | `images/reader-mobile-frame.0b6e0492..png` | 演示页纸框（双层棕边 + 四角铜件 + 底部丝带） |
| `assets/paper-panel.png` | `images/panel.cc16a910..png` | 纸面板（备用） |
| `assets/book-cover-cloth.png` | `images/bk_fengming.e37e5e8a..png` | 书封布纹 |
| `assets/book-cover-locked.png` | `images/book-cover-locked.4c9c26eb..png` | 「下一卷」未开放卡 |
| `assets/book-corner.png` | `images/book-corner.f9b2b539..png` | 书卡角饰（331×332，md5 与线上原件一致） |
| `assets/card-frame.png` | 锁定封面左上角裁切抠底 | 书封纸相框 |
| `assets/crest.png` | `images/notifications.90589b10..png` | 圆形徽记 |
| `assets/frame-a/b/c.png` | `images/index_img_a/b/c` | 无封面占位画 |
| `assets/art-traveler-b.png` | `images/main_img_c.df4bacf1..png` | 《旅行者》封面小图 |
| `assets/art-paimon-a.png` | `images/main_img_b.8dca8fb6..png` | 《派蒙》封面小图 |
| `assets/theme.mp3` | `medias/eternal-anamnesis.*.mp3` | 背景音乐 |

## 二、跨活动补充素材

v0.3 的纸张与金线需要更"通用"的材质，从另一场官方活动页取：

`https://act.mihoyo.com/ys/event/e20251203ugc-0315w9/`（千雪度假村）

| 包内文件 | 线上原路径 | 用途 |
|---|---|---|
| `assets/ui/paper-inner.jpg` | `images/card_paper_bg.f5de020c..png` 转白底 JPEG | 纸纹（阅读页 / 面板底） |
| `assets/ui/card-paper.jpg` | 同上，另一份压缩版 | 设置面板、长按动作表的纸底 |
| `assets/ui/gold-rule.png` | `images/loading_bar.5ccad493..png` 裁透明边 | 面板标题下的金线分隔 |

> 该图在活动页里是卡片纸底（淡格纹 + 轻微纸纤维）。本应用只取纹理，不取其中任何角色或文字。


## 三之二、书架封面（v0.5 新增）

`assets/covers/traveler.jpg` / `assets/covers/paimon.jpg` 是活动页下发的**整本封面**
（接口键 `chapter_home_cover_{id}`，即活动页代码里的 `homeCoverImage`），
蓝底 + 右上邮戳画框 + 右下书名，与活动页书架一致。

随包内置的原因：接口只给「最新一卷」保留 `home_cover`，老卷该键为空；
此时若回落到正文第一页，书架上就会出现角色立绘（张冠李戴）。
因此内置一份官方封面做兜底，接口一旦给出封面仍以接口为准。

| 包内文件 | 来源 | 尺寸 | 用途 |
|---|---|---|---|
| `assets/covers/traveler.jpg` | 活动页封面下发图 | 1200×1698 | 书架「旅行者」卷封面 |
| `assets/covers/paimon.jpg` | 活动页封面下发图 | 1200×1697 | 书架「派蒙」卷封面 |

## 三、不使用的素材

活动页 `images/` 下的 30 余张风景画（`main_img_*`、`index_qj_*`）是**首页画框里的背景装饰画**，
不是设定集正文。上一版曾把它们当作阅读页内容，属于用途错误，已全部撤下；
现在正文只用接口下发的真实页面，未登录时显示官方空白页模板。

## 四、授权

以上素材版权归米哈游（miHoYo / HoYoverse）所有，按同人创作约定仅用于个人阅读，
不再分发、不商用。字体（汉仪文黑 85W）为商业字体，仓库不包含字体文件，
只在 CSS 里做 `local()` 引用，设备上没有则回退系统字体。
