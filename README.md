# 果壳里的提瓦特 · Teyvat Album

《原神》官方活动「果壳里的提瓦特」纪念册的移动端阅读器。iOS / Android 双端，基于 Capacitor 封装，未签名 IPA 由 GitHub Actions 产出。

> **粉丝自制，非官方应用，不参与任何盈利。** 界面美术、设定集内容与音乐版权归米哈游（miHoYo / HoYoverse）所有，按米哈游同人创作约定使用，仅供个人阅读与欣赏，请勿二次分发或商用。

---

## v0.8.2 变更

- **阅读器内放大后拖动同样变糊、迟滞（上次只修了全屏查看器）**：
  - 阅读器的 `.pages` 之前仍是 `translate() scale()`：WebKit 按基准小尺寸光栅化图层，放大后拖动就是低清纹理被拉大，停下才重绘清晰。现在缩放结束后把倍率烘焙进 `.pages` 的 `width / height`（上限仍按原图 1:1），拖动只剩 `translate3d`，与全屏查看器一致。
  - 拖动拖影：单指拖动此前没有临时关闭 `.2s` 的 `transform` 过渡（`is-gesture` 只在双指时加），每帧位移都被过渡追着跑；现在落指即关过渡、抬手恢复，并去掉 rAF 合并与 `will-change` 锁定，边界改为实时钳制。
  - `.pages` 改为绝对定位、左上角原点布局；翻页、旋转、切换单双页时按当前容器重算基准尺寸。
  - 版本号 0.8.2 / build 46。

---

## v0.8.1 变更

- **查看器拖动不跟手、拖动时变糊**：
  - 分辨率下降是 WebKit 对大图 `transform: scale()` 的合成层优化：缩放动画期间按原始小尺寸光栅化（低清），松手静止才按放大后的尺寸重绘，所以「停一下才变清晰」。现在缩放结束后把倍率烘焙进 `width / height`（同时限制单层纹理 ≤16M 物理像素防爆内存），拖动只剩 `translate3d`，合成器只做平移，全程清晰。
  - 拖动延迟：去掉 `touchmove` 里 rAF 合并（少一帧排队）、每帧只写一个 transform（百分比标签只在捏合时节流刷新）、捏合后剩一根手指继续拖动时不再恢复 `.2s` 过渡、边界改为实时钳制不再依赖抬手回弹、落指时若缩放动画未结束先瞬时落定再烘焙。
- 版本号 0.8.1 / build 45。

---

## v0.8 变更

- **登录一次成功，不再反复验证**：
  - 自动收尾条件从「Cookie 里出现 ltuid 字样」改为「本次登录确实写入且关键项齐全（ltuid + ltoken + ltmid/account_id）」，并对比打开弹窗前的 Cookie 基线；验证中途写入的半截凭据、旧会话残留都不会再把登录页提前关掉。
  - 登录页是 SPA，验证码/短信通过后往往只走 XHR，不再有页面跳转。iOS / Android 都加了 0.8 秒 Cookie 轮询，验证完自动关窗，不需要手动点「完成」。
  - 还没登录完就点「完成」时，弹窗保持打开并提示，而不是关掉让用户从头再验证一遍。
  - 退出登录：iOS 等全部 Cookie 删除完成后再回包，并同时清理 URLSession 的 Cookie 容器；Android 等 `removeAllCookies` 回调后再回包并 `flush`。退出后设置页的「接口校验 / Cookie 说明 / 菜单登录状态」一并复位，不再出现「已退出却还显示已登录」。
  - 诊断探针改为加载同源的极小文档（`act.mihoyo.com/robots.txt`）后直接发接口请求，不再等活动页的大图大脚本加载完，避免 20 秒超时被误判「探针未跑通」；同时做了单飞保护，连点不会叠多个探针。
  - 登录或同步成功后自动把「接口校验」刷成「接口可读」，不用再手动点「诊断登录状态」。
- **修掉屏幕底部那条带小横杠的「空栏」**：它是阅读时长按页面弹出的动作表（保存到相册 / 分享原图 / 打包整册）。隐藏时 `bottom` 抬了安全区、`translateY` 却没算安全区，在带 Home Indicator 的 iPhone 上会露出 24px。现在隐藏时会完整移出屏幕并关闭可见性。

---

## v0.3 变更

- **界面按《原神 H5 网页活动美术设计规范（非官方研究版）》重建**：色彩（深色底 #D3BC8E / #FFCC33 强调 / #4A5366 浅底文字）、字号层级（34/22/17/15/13/11.5）、间距刻度（8/12/16/24/32）、触控 ≥44px、安全区、按钮五态、弹层与按压动效，并支持 `prefers-reduced-motion`。
- **缩放**：阅读页与全屏查看器都改为 touch events 实现双指捏合（1–4 倍 / 1–6 倍）、双击放大、单指拖动；顶部新增「适应/放大」按钮。原先用 pointer events，在 WKWebView 下第二根手指常被系统手势截走，所以按了没反应。
- **保存到相册闪退修复**：根因是 `Info.plist` 缺 `NSPhotoLibraryAddUsageDescription`——WKWebView 系统菜单「存储到照片」在写入瞬间会被系统直接杀掉进程。现在补了权限文案，并关掉系统长按菜单，改为自定义动作表 + 原生 `saveImage`（iOS `PHPhotoLibrary`、Android `MediaStore`），失败会区分「无权限 / 解码失败 / 写入失败」。
- 素材来源与授权见 [`docs/asset-sources.md`](docs/asset-sources.md)。

---

## 一、设计原则：只用官方原图

上一版的界面纹样是自己画的 SVG，这一版全部换成了活动页下发的原图——没有一处自绘插画、自绘花纹。

素材从 `act.mihoyo.com/ys/event/e20261204album/` 的活动包中提取（PIXI 把美术打进 `images/` 与 `medias/`，文件名带 webpack 哈希）。共下载 66 个资源，按用途筛出 22 个进包：

| 文件 | 活动页原路径 | 用在哪 |
|---|---|---|
| `bg-room.jpg` | `images/room_bg.55675808..jpg` | 书架页整屏背景：红墙、护墙板、左侧木柱 |
| `bg-desk.png` | `images/reader-mobile-background.dc1ba396..png` | 阅读器桌面衬底 |
| `page-frame.png` | `images/reader-mobile-frame.0b6e0492..png` | 演示页的纸页框（双层棕边 + 四角铜件 + 底部丝带） |
| `paper-panel.png` | `images/panel.cc16a910..png` | 启动页卡片：米色纸、撕纸边、邮票、书签丝带 |
| `book-plate.png` | `images/bk_fengming.e37e5e8a..png` | 书封纸纹（柔光叠加） |
| `book-cover-locked.png` | `images/book-cover-locked.4c9c26eb..png` | 「下一卷」未开放卡 |
| `book-corner.png` | `images/book-corner.f9b2b539..png` | 书卡四角铜件 |
| `card-frame.png` | 从锁定封面左上角裁出并抠底 | 书封上的纸相框（内部透明，可叠任意封面图） |
| `crest.png` | `images/notifications.90589b10..png` | 圆形徽章按钮、封面藏书章 |
| `frame-a/b/c.png` | `images/index_img_a/b/c` | 无封面时的占位画作 |
| `art-traveler-b.png` | `images/main_img_c.df4bacf1..png` | 《旅行者》封面小图 |
| `art-paimon-a.png` | `images/main_img_b.8dca8fb6..png` | 《派蒙》封面小图 |
| `theme.mp3` | `medias/eternal-anamnesis.5d618b38..mp3` | 启动与书架背景音乐（活动页原声，5.3 MB） |
| `pages/*.jpg` | 由 `page-frame` + 上述画作合成 | 演示用设定集内页（A4 比例） |

其余原始素材（书架、窗帘、柜子、门廊等 40 余件）留在 `www/assets` 之外的抓取目录里，未打进包体。

### 书卡的构成

书卡就是「书脊 + 官方封面」，不叠任何自制画框：

```
书脊（米白布纹渐变 + 竖排书名）
  └ 封面：接口 chapter_home_cover_{id} / chapter_{id}_cover_1 下发的整本封面
          （蓝底 + 邮戳画框 + 右下书名，与官方活动页一致）
```

旅行者、派蒙两卷直接使用随包的官方整本封面（`assets/covers/{slug}.jpg`），它是活动页书架上同一张图。

原因：官方只在「最新一卷」下发 `chapter_home_cover_{id}`（活动页源码里 `r` 只赋给 `open_time` 最大的那卷），
老卷这个键为空；此时 `chapter_{id}_cover_1` 给的是书封上的**邮戳插画**（横构图小图），
当封面铺进竖版位置就只剩中间一块画框、右侧还留一条黑。所以老卷一律用内置封面，
没有内置封面的新卷才回落到接口字段（且拒绝任何与正文页相同的地址）。

书卡的宽高由 `--book-h` 按封面比例 `1200:1698` 直接算出（`width: calc(40px + var(--book-h) * 1200 / 1698)`），
不再依赖 flex item 的 `aspect-ratio` —— iOS WebView 在这种组合下算不出宽度，会把卡片拉成整行宽、封面只占左边一条。

未开放的卷册直接用 `book-cover-locked.png` 整图（暗红封皮 + 问号菱形纹 + 米色空相框），
底部叠一行「2027 年 1 月 6 日 20:00 开启」。

### 登录之后

登录不是「点一次、成功就完事」。米游社通行证关掉登录页的那一瞬间，凭据往往还没落到网络栈的
Cookie 容器里，活动接口据此返回 `-100`。因此登录成功后会立刻进入重试链路：

| 轮次 | 间隔 | 动作 |
|---|---|---|
| 1 | 0s | 重新 `peek` 一次 Cookie 容器，再打 `/index` |
| 2–4 | 1.2s / 2s / 3s | 同上，直到 `retcode === 0` |
| 5–8 | 4.5s / 6s / 8s / 10s | 同上，全程不清 Cookie、不退出登录 |

接口一旦可读，立刻落盘；始终不可读时，只提示「凭据已保存、稍后自动重试」，
不会把用户踢回未登录状态。启动时若 Cookie 容器里已有凭据，同样走这条链路。

### 未开放卷册的自动下载

`open_time` 在接口里就带着。到点后：

1. 定时器触发（超过 6 小时分段续挂），到点拉一次接口；
2. 每 60 秒核对一次时间戳，应用从后台回来时立即补一次，弥补挂起期间被丢弃的定时器；
3. 下载完成后提示「《X》已下载 N 页，可离线保存到相册」。

### 缓存为什么不会掉

- 落盘目录是 Capacitor 的 `Directory.Data`（iOS `Library/NoCloud`、Android `files/`），
  不是 `Caches`，系统不会回收；
- 同步时下载失败**不清空**已有文件引用，下次同步按文件名续传；
- 官方 CDN 换域名时按 `chapter_1_content_3` 这样的文件名匹配，不重复下载；
- 每卷下载完立即写一次 manifest，中途被杀也不会出现「有文件没记录」的孤儿；
- 「清理缓存」需要连点两次才会执行。

---

## 二、它做什么

| 能力 | 说明 |
|---|---|
| 应用内登录 | 原生插件承载 WKWebView / Android WebView 打开官方活动页，登录完成后读取米游社域 Cookie 回传给 JS |
| 图书式阅读 | 竖屏单页、横屏双页跨页；点边缘翻页，底部滑杆直达任意页；记住上次读到第几页 |
| 图片放大 | 全屏查看器支持双指捏合、双击、滚轮、拖动，1×–6× |
| 时段换肤 | 按设备时间切黎明 / 白昼 / 黄昏 / 夜晚：房间的光照色温、书卡亮度、界面点缀随之变化 |
| 音乐 | 启动即播活动页原声《Eternal Anamnesis》；进入某卷时优先切到该卷自带的 `chapter_bgm`；音质档位影响合成兜底链路 |
| 启动自动同步 | 登录态下静默拉取接口，比对已有页，只补差异图 |
| 单页 / 整卷导出 | 查看器保存单张原图；阅读器右上角导出整卷，走系统分享面板 |

---

## 三、界面（v0.7 重做）

界面语言从「活动页 H5」收紧成「室内书架」：底色压到近黑，只留金线、纸页与封面在发光；
控件统一为细金描边的圆钮，不再出现实心金块；所有动效只动 transform / opacity。

| 界面 | 构成 |
|---|---|
| 启动 | 房间暗景 + 徽记 + 标题 + 一条进度金线 + 底部同人声明 |
| 书架 | 顶栏「继续阅读 + 同步 / 音乐 / 菜单」→ 标题与卷数 → 放大的书卡（书脊 + 官方整本封面）→ 卡片下方卷册标签（卷号 · 页数 · 读到第几页）→ 官方预告的下一卷 |
| 菜单 | 右侧滑出抽屉：设置、使用说明、关于、官方活动页，底部显示当前账号状态 |
| 阅读 | 深色桌面 + 纸页；顶栏只有返回、书名与导出/打包，底栏为「适应屏幕 + 进度滑杆 + 单双页」，横屏自动摊成双页 |
| 查看器 | 全屏黑底，顶部关闭 / 居中索引 / 缩放与保存，底部提示与百分比 |
| 设置 | 全屏页（不再是底部抽屉）：账号、外观、音乐、资源、关于五个分组，分段控件与开关统一为胶囊形 |
| 长按 | 底部圆角动作表：保存到相册 / 分享原图 / 打包整册 |

色彩 token 仍取自原神官网实测（主金 `rgb(217,196,142)`、米白 `rgb(247,242,231)`、纸褐 `rgb(74,59,44)`）；
四时段只改环境光色温，不换布局。控件尺寸沿用规范：触控目标 ≥ 44px，间距 8 / 12 / 16 / 24 / 32。

---

## 四、目录

```
teyvat-album/
├─ www/                     前端（纯静态，无构建步骤）
│  ├─ index.html
│  ├─ css/style.css         四时段光照 + 书卡 + 纸面板
│  ├─ assets/               官方原图 22 件 + pages/ 合成演示页
│  └─ js/
│     ├─ platform.js        Capacitor / 浏览器 适配层
│     ├─ api.js             官方接口 + 字段规范化
│     ├─ library.js         本地书库、增量同步、导出
│     ├─ mock.js            演示数据（引用官方画作）
│     ├─ music.js           音乐引擎（原声 → 合成兜底）
│     └─ app.js             界面与手势
├─ native/
│  ├─ ios/AlbumAuthPlugin.swift    应用内登录（WKWebView）
│  └─ android/AlbumAuthPlugin.java  应用内登录（WebView Dialog）
├─ capacitor.config.json
└─ .github/workflows/build.yml      iOS 未签名 IPA + Android APK
```

`ios/` 与 `android/` 不入库，由 CI 用 `npx cap add` 生成，再把 `native/` 下的插件注入进去。

---

## 五、本地预览

```bash
npm run serve          # http://localhost:5180
```

浏览器里跑的是演示数据（官方画作合成的设定集页），用于验证排版、翻页、缩放、主题、设置。原生能力在浏览器下自动降级。

---

## 六、构建

推送到 `main` 或手动触发 `Actions → Build → Run workflow`，两个产物：

| 产物 | 路径 |
|---|---|
| `TeyvatAlbum-ios-unsigned.zip` | 内含 `TeyvatAlbum-unsigned.ipa` |
| `TeyvatAlbum-android.zip` | 内含 `app-debug.apk` |

iOS 侧用 `xcodebuild ... CODE_SIGNING_ALLOWED=NO` 关闭签名，再把 `.app` 塞进 `Payload/` 压成 ipa。

### 未签名 IPA 怎么装

iOS 不允许安装未签名应用，必须由第三方重签或依赖越狱环境：

1. **TrollStore**（iOS 14.0–17.0，部分版本）：直接把 ipa 传入设备安装，无需证书。
2. **Sideloadly / AltStore / 爱思**：用你自己的 Apple ID 重签，免费账号 7 天有效期。
3. **自签工具（如 Esign）**：导入 ipa 后用企业证书或个人证书重签。

Android 侧 `app-debug.apk` 可直接安装，需允许「安装未知来源应用」。

---

## 七、登录通道为什么这么做

米游社没有公开 OAuth，登录只能发生在它自己的网页里。三个约束叠在一起：

1. `act.mihoyo.com` 设了 `X-Frame-Options`，`<iframe>` 嵌不进来；
2. `SFSafariViewController` / 系统浏览器用的是独立 Cookie 容器，登录完应用读不到；
3. `CapacitorHttp` 在 iOS 走 `URLSession`，与 `WKWebView` 的 Cookie 容器并不互通。

所以必须有一个**应用内、由我们持有**的 `WKWebView` / `WebView`：用户在里头登录，登录态落在应用自己的 Cookie 容器里，再由插件把 `mihoyo` 域的 Cookie 拼成请求头字符串回传。JS 侧把这份字符串显式挂到接口请求的 `cookie` 头上（`Api.savedCookie`），后续 `/index`、`/chapter/list` 才认得出身份。

密码全程不经过本应用，应用只保存会话 Cookie。

---

## 八、已知限制

- **原生工程与登录链路未在真机验证。** 开发环境没有 macOS 与 iOS SDK，也没有米游社账号。首次真机最可能出问题的是插件注册（iOS 靠 `CAPBridgedPlugin` 自动发现，Android 靠 CI 脚本改 `MainActivity`）。若点「登录账号」无反应，改 `native/` 下对应文件即可，不影响其他功能。
- **接口字段解析只验证到「未登录被 `-100` 拦截」。** 成功返回后的字段映射依据活动包内 `chapter_{id}_content_{n}`、`chapter_{id}_title`、`chapter_bgm_{id}` 的用法编写，若实际有出入，改动集中在 `api.js` 的 `normalizeChapter()`。
- **音乐只有一首官方曲。** 活动页仅下发一首 BGM，四时段的"换曲"实际是：有本地导入曲目时按时段选曲（文件名带 `dawn/day/dusk/night` 前缀），否则循环这首原声，再否则用 Web Audio 合成兜底。界面光照是真正按时段切换的。
- **`theme.mp3` 随包分发。** 它来自活动页公开资源，为离线可用而缓存进包里。若版权方有异议，删除 `www/assets/theme.mp3` 即可，引擎会自动落到合成音，其他功能不受影响。

---

## 九、声明

本项目为粉丝向工具，与米哈游无隶属关系，不参与任何盈利。「原神」「提瓦特」及相关名称、活动美术、设定集内容与音乐版权归米哈游所有，依米哈游同人创作约定作非商业使用。

代码以 MIT 协议开源。同步所得的设定集内容仅供个人离线阅读，请勿用于商业用途、公开传播或二次分发。如有侵权，请联系删除。
