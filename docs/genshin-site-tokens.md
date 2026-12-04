# 原神官网实测样式摘录

以下规则不是凭记忆写的，是从 `https://ys.mihoyo.com/main/` 用无头 Chromium 加载后，
遍历 `document.styleSheets` 导出的 `cssText`（共 350,707 字符）中摘出的原文。

导出方式：

```js
const out = [];
for (const sh of document.styleSheets) {
  try { out.push(Array.from(sh.cssRules).map(r => r.cssText).join('\n')); } catch (e) {}
}
out.join('\n\n');
```

原始抽取结果共 47 个样式表块、约 3.5 万条声明。

---

## 1. 滚动条（官网用 jQuery mCustomScrollbar + 自定义皮肤）

```css
.mCSB_scrollTools { width: 8px; }
.mCS-light-thick.mCSB_scrollTools .mCSB_dragger .mCSB_dragger_bar { width: 4px; }
.mCSB_inside > .mCSB_container { margin-right: 32px; }
.mCSB_dragger .mCSB_dragger_bar {
  background: rgb(245, 240, 228);
  box-shadow: rgba(51, 51, 51, 0.06) 0px 1px 1px 0px;
}
.mCS-dark-thick.mCSB_scrollTools .mCSB_draggerRail,
.mCS-light-thick.mCSB_scrollTools .mCSB_draggerRail {
  background: rgb(117, 97, 87);
  opacity: 0.1;
}
```

→ 本应用取：**滑块宽 4px、滑块色 `rgb(245,240,228)`、导轨 `rgb(117,97,87)` @ `opacity .1`**。
移动端用原生 `::-webkit-scrollbar` 实现同等规格。

## 2. 主金色与文字色

```css
.character__sbtn {
  width: 26px; height: 26px; border-radius: 50%;
  background: rgb(219, 177, 125);
  color: rgb(219, 177, 125);
  font-size: 0px; text-align: center; line-height: 26px;
}
.character__sbtn--active { background: none; font-size: 20px; }
.character__intro {
  background: rgba(1, 1, 1, 0.5);
  font-size: 16px; color: rgb(255, 255, 255);
  line-height: 26px;
}
.login__btn {
  font-size: 17px; color: rgb(204, 204, 204);
  border: 0px; outline: none; background: none;
}
.login__btn:hover { color: rgb(255, 255, 255); }
```

全站颜色频次（前 8）：

| 值 | 出现次数 |
|---|---|
| `rgb(255,255,255)` | 81 |
| `rgb(55,53,52)` | 16 |
| `rgb(204,204,204)` | 14 |
| `rgb(170,170,170)` | 13 |
| `rgb(206,150,95)` | 8 |
| `rgba(20,23,47,.6)` | 7 |
| `rgb(255,182,68)` | 4 |
| `rgb(245,240,228)` | 滚动条滑块 |

→ 本应用映射：

| 官网值 | 本应用变量 |
|---|---|
| `rgb(219,177,125)` | `--gold`（夜/黎明/黄昏）、图标按钮 |
| `rgb(206,150,95)` | 按钮渐变末端 |
| `rgb(255,182,68)` | 强调光晕 |
| `rgb(55,53,52)` | 白昼主题 `--ink` |
| `rgb(245,240,228)` | 深色主题 `--ink`、滚动条滑块 |

## 3. 按钮形态

官网 PC 端主 CTA 是图片切片（`.ys-download-pc__btn img` 两个状态图切换），移动端不适用。
因此按钮**不复用位图**，改用官网贯穿全站的视觉规则重绘：

- 斜切角（六边形切掉左上与右下两个角）
- 1px 金色描边
- 金字 + 透明底，或金渐变底 + 深棕字

实际实现见 `www/css/style.css` 的 `.btn`：

```css
.btn {
  clip-path: polygon(9px 0, 100% 0, 100% calc(100% - 9px),
                     calc(100% - 9px) 100%, 0 100%, 0 9px);
}
.btn-primary {
  color: #2a2119;
  background: linear-gradient(135deg, #f2d9b2 0%, #dbb17d 46%, #c79a63 100%);
}
```

图标按钮则是「菱形旋转 45° 的边框 + 居中线性图标」，对应官网 `character__sbtn` 的圆形/菱形激活态语言。

## 4. 未使用的部分（及原因）

官网页面上还有大量美术资源：角色立绘（`fastcdn.mihoyo.com/content-v2/hk4e/...`）、
活动主视觉（`果壳里的提瓦特` 海报）、`miHoYo` 标志、各类分享按钮图标。

这些是米哈游的美术资产，不属于「样式」。把它们打包进一个公开仓库再分发，超出合理使用范围。
因此本应用：

- **配色、尺寸、控件形态**：按上述实测值复刻；
- **纹样**：自行绘制 SVG（八角星、同心圆、折线山脊），风格对齐但不复制；
- **插画与标志**：不内置，设定集正文图在同步时从官方 CDN 读取，仅在本地缓存供个人阅读。
