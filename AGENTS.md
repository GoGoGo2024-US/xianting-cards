# AGENTS.md — 闲庭纸牌 (`xianting-cards`)

面向后续在此仓库工作的 AI 助手的项目约定与工程上下文。默认使用**简体中文**与用户沟通。

## 项目概览

- **名称**：闲庭纸牌（`xianting-cards`）
- **定位**：100% 离线、无广告、零外部运行时依赖的单机纸牌 PWA，收录**蜘蛛纸牌**与**两副牌升级（80 分 / 拖拉机）**，均提供 5 档难度。
- **目标设备**：iPad 横竖屏优先（`1024×768`、`1180×820`、`820×1180`），同时适配手机（`390×844`）与桌面浏览器。
- **视觉风格**：温润护眼、克制雅致（默认深翠绒布 + 胡桃木边 + 哑光古金 + 象牙亚麻牌面 + 暖宣纸弹窗），4 套桌面主题、3 款牌背、四色护眼牌面与超大字号。
- **仓库与线上地址**：
  - GitHub：`https://github.com/GoGoGo2024-US/xianting-cards`（公开仓库，请勿写入任何个人隐私或本地密钥）
  - GitHub Pages：`https://gogogo2024-us.github.io/xianting-cards/`（由 `gh-pages` 分支根目录发布，对应 `main` 的 `public/` 子目录，已启用 HTTPS）

## 技术栈与硬性约束

- **零依赖**：纯 HTML + 原生 CSS + 原生 ES Modules JS（不使用 TailwindCSS、打包器或外部 CDN/字体）。
- **相对路径**：`public/index.html`、`public/manifest.webmanifest`、`public/sw.js` 与 `public/js/*.js` 中的所有资源路径必须使用 `./`，确保 `/xianting-cards/` 子路径托管正常；保留 `public/.nojekyll`。
- **语义与样式**：全站仅保留一个 `<h1>`（大厅标题 `闲庭纸牌`）；网格使用 `minmax(0, 1fr)`、弹性子项配合 `min-width: 0`；图标按钮隐藏文字时只隐藏 `.btn-lbl`，不要隐藏裸 `span`。
- **Service Worker（`public/sw.js`）**：采用**网络优先 + 离线缓存回退**（非 OK 响应也会尝试回退缓存，并跳过 `only-if-cached` 跨源请求）。每次修改 `public/` 下文件后，请递增 `CACHE_NAME`（当前为 `xianting-cards-v3`）；新增或删除 `public/` 静态资源时同步更新 `ASSETS` 列表。
- **AI 严格公平**：升级 AI 绝不偷看他人暗牌，发牌默认 100% 纯随机。可选开关 `sjUnderdog`（逆风牌局）必须保持默认 `false` 且在 UI 中明确标注为可选。

## 目录结构

```text
server.mjs                 # 零依赖本地静态服务器（默认端口 4174，Cache-Control: no-cache）
package.json               # "type": "module"，Node >= 18
public/
  .nojekyll
  index.html               # 应用外壳（#view-lobby / #view-spider / #view-shengji）
  manifest.webmanifest     # PWA 清单（相对路径）
  sw.js                    # 网络优先 Service Worker
  css/styles.css           # 4 主题、3 牌背、四色牌面、超大字号与响应式布局
  icons/                   # PWA 与 iOS apple-touch-icon 各尺寸图标
  js/
    app.js                 # 大厅、主题应用、弹窗（设置/战绩/规则/安装）、Toast、金箔、SW 注册
    audio.js               # 离线 Web Audio 拟真纸牌音效（含 iPadOS audioSession 与前台恢复）
    cards.js               # 矢量扑克牌渲染、主题/牌背元数据、uiIcon
    storage.js             # 安全 localStorage（键名 xianting_cards_v1，带内存回退）
    spider-core.js         # 蜘蛛纸牌纯逻辑引擎（发牌筛选、规则、提示、撤销）
    spider-ui.js           # 蜘蛛纸牌交互 UI（拖拽、单击/两点移牌、动态列高压缩、编号复盘）
    shengji-rules.js       # 升级（两副牌 108 张 / 200 分）纯规则引擎与合法跟牌生成
    shengji-ai.js          # 升级 5 档公平 AI（记牌信念模型 + PIMC/CRN 前瞻 + 记牌器汇总）
    shengji-ui.js          # 升级四人桌交互 UI（发牌/暂停/亮反主/埋底/出牌/结算）
scripts/
  test-rules.mjs           # 蜘蛛纸牌与升级核心规则断言测试
  bench-spider.mjs         # 蜘蛛纸牌 5 档难度梯度压测
  bench-ai.mjs             # 升级 AI 合法性、200 分守恒与复式同牌局对抗压测
  make-icons.py            # 图标裁切生成脚本
```

## 关键架构与易错不变量

### 1. 纸牌渲染（`public/js/cards.js`）
- `rank === 1`（蜘蛛）与 `rank === 14`（升级）均渲染为 `A`；`15` 为小王、`16` 为大王。
- `layout: 'spider'` 使用顶部横排角标（适配纵向堆叠）；`layout: 'hand'` 使用左侧竖排角标（适配横向重叠）。
- **注意**：大小王的 `.c-joker-art` 是 `.pcard` 的直接子节点（未包裹在 `.c-body` 内）。
- 窄屏蜘蛛纸牌（`.is-compact-cards` / `.is-tiny-cards`）需保持 `.c-body` 的 `top` 明确大于 `.c-head` 高度，避免人头牌边框挤占点数角标。

### 2. 蜘蛛纸牌（`spider-core.js` / `spider-ui.js`）
- 5 档：`easy`（单色）、`normal`（双色）、`hard`（四色，撤销 -1）、`master`（四色，45 副筛选，限 3 次提示，撤销 -2）、`hell`（四色，360 副筛选，开局 0 同色直连，禁提示，限 3 次撤销 -5）。
- `dealStock()` 必须使用 `state.stock.shift()`（而非 `pop()`），以与 `evaluateDealHardness()` 对 `stock[0..2]` 前几轮发牌的权重一致。
- 同一局面重复点击「提示」会循环浏览候选走法，不重复扣除 `master` 的提示次数；存档时 `history` 截断为最近 60 步。
- 手机端（`< 720px`）使用底部 `.sp-mobile-dock`，角标（如 `2/3`、`禁`）固定在按钮右上角，避免按钮文字折行。

### 3. 升级 · 80 分（`shengji-rules.js` / `shengji-ai.js` / `shengji-ui.js`）
- 座位：`0=你(南)`、`1=东家`、`2=对家(北)`、`3=西家`，逆时针 `(seat + 1) % 4`，`teamOf(seat) = seat % 2`。
- 拖拉机顺序：副牌跳过级牌；有主时 `0..11`（主花色非级牌）→ `12`（副级牌，不同花色 `pairKey` 不同故不互连）→ `13`（主级牌）→ `14`（小王）→ `15`（大王）；无主时 `0`（级牌）→ `1`（小王）→ `2`（大王）。
- 传给 `choosePlay(view, tier)` 与 `buildCardCounterSummary(view)` 的 `view.handCounts` 必须是本轮已出牌玩家**扣除已出牌后**的剩余张数；`knownBottom` 仅在 `seat === dealerSeat && buriedDone` 时传入。
- 5 档（对手 / 对家）：`easy`（easy/normal）、`normal`（normal/normal）、`hard`（hard/hard）、`master`（master/hard，关辅助）、`hell`（hell/normal，关辅助）。`master`/`hell` 使用约束采样 PIMC + 公共随机数（CRN）+ 非终局高斯平滑 `smoothDefenderUtility`，残局直算抠底并支持庄家拆败对防翻倍抠底。
- **发牌与亮主节奏**（`SPEED_CFG`）：`slow` 800 ms/张、`normal` 550 ms/张、`fast` 300 ms/张；有人亮/反主后停顿 `dealBidPause`（900–1700 ms）；发牌中支持「暂停/继续」与「一键发完」；玩家摸到新可亮/反/加固牌时给 3 张牌缓冲（`aiBidHoldUntil`），AI 亮主带 2 张牌拟人思考延迟（`aiBidReadyAt`）；发完 25 张后只要玩家有合法亮/加固/反主选项，优先不限时等待玩家。

### 4. 防抖动与 iOS/iPadOS Safari 稳定性
- `html, body` 与 `.table-frame` 使用 `position: fixed; inset: 0; overscroll-behavior: none;`，防止触控底部手牌时触发 Safari 橡皮筋回弹或 `100dvh` 漂移；`#view-lobby` 与 `.modal-body` 保留 `overflow-y: auto` 与 `overscroll-behavior: contain`。
- `.sj-action-bar` 在出牌/埋底阶段固定高度（`> 600px` 为 `48px`，`<= 600px` 为 `82px`，空 `.sj-btns` 仍占位 `min-height: 34px`），仅在 `.is-bid-phase` 按钮过多时允许换行。
- `_renderActions()` 通过事件委托与 `btnsKey` 原地更新，亮主按钮绑定稳定的 `data-bid-key`（勿改回数组下标），避免发牌/选牌时销毁按钮导致丢点击或跳动。
- `.sj-hand-row` 使用整数像素 `left`/`width` 居中（勿改回 `transform: translateX(-50%)`）；`.sj-card` 保持 `transform: translate3d(0, 0, 0)` 且仅对 `transform` 做过渡（勿对 `box-shadow` 做过渡）；滑动连选设 10 px 触发阈值。
- `_renderHand()` 按 `_lastHandKey` 缓存，未变时仅调用 `_syncHandSelection()`；`ResizeObserver` 仅响应宽度变化；发牌/亮主阶段按 25 张（4 个花色间隔）预留手牌排数高度。
- `_renderArena()` 按 `_arenaKeys` 缓存，避免已打出的牌重复播放入场动画；**开新局/恢复存档时 `_resetRenderCaches()` 必须将缓存置为 `null` 并清空四个 `plays` 槽位 DOM**。
- `app.js` 中大厅 `<header>` 只挂载一次，切换难度仅重渲染 `#lobby-grid`，避免重复请求 `icon-96.png`。

## 常用命令

```bash
npm start              # 启动本地预览服务（http://localhost:4174）
npm test               # 运行核心规则测试
npm run bench:spider   # 蜘蛛纸牌 5 档难度压测（每档 40 局）
npm run bench:ai       # 升级 AI 复式对抗与合法性压测（290 局，约 1~2 分钟）

# 语法检查
for f in server.mjs scripts/*.mjs public/sw.js public/js/*.js; do node --check "$f" || exit 1; done
```

## 发布到 GitHub Pages

1. 确认修改已通过语法检查、`npm test`（若改动 AI/发牌，再跑对应 `bench:*`）以及浏览器抽测；若改了 `public/`，确认已递增 `public/sw.js` 的 `CACHE_NAME`。
2. 提交并推送 `main`（提交前确认 `git config user.email` 为预期的 GitHub noreply 邮箱）。
3. 将 `public/` 拆分并推送到 `gh-pages`（无需 GitHub Actions workflow）：
   ```bash
   SPLIT_SHA=$(git subtree split --prefix public main)
   git branch -f gh-pages "$SPLIT_SHA"
   git push origin main gh-pages
   ```
4. 使用 `gh api repos/GoGoGo2024-US/xianting-cards/pages/builds/latest --jq '{status, commit, error}'` 确认 `status` 为 `built`（注意在受限环境中不要把 `gh` 与 `git` 串在同一条命令行执行）。

## 基准数据与已知边界

- **蜘蛛纸牌基线**（每档 40 局，同一启发式策略）：平均阻挡分 `easy -322.0` → `normal -64.8` → `hard 160.5` → `master 272.9` → `hell 303.8`（开局同色直连 `0.00`）。注意：`hell` 追求极限阻挡，不保证每副都数学可解。
- **升级 AI 基线**（290 局复式同牌局，0 非法出牌、0 甩错、总分恒 200）：`normal vs easy` 80.0%（+65.2 分/副）、`hard vs normal` 60.0%（+19.8）、`master vs normal` 77.5%（+49.3）、`master vs hard` 60.0%（+13.0）、`hell vs hard` 60.0%（+14.5，最大单步 128 ms）、`2×hell vs hard+normal` 75.0%（+33.5，最大单步 131 ms）。
- **尚未在真机/完整长局覆盖**：实体 iPad/iPhone Safari 触控手感、真实扬声器音效与飞行模式断网冷启动；蜘蛛纸牌收齐 8 组通关弹窗与升级打满 25 张整局结算弹窗目前主要经自动化规则/AI 测试覆盖，未在浏览器中完整打完一整局。
