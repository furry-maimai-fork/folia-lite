# Folia-Lite 开发规范

本文档记录 Folia-Lite 的构建、版本、存储、发布和测试约定。新增代码前先阅读本文件，避免出现“版本号相同但包内代码不同”“覆盖安装丢设置”“稳定版/Gecko 版数据不互通”等问题。

## 1. 项目结构

```text
Folia-Lite/
  app/                          Android Kotlin 壳
    src/main/                   稳定版（系统 WebView）共用代码
    src/geckoRelease/           GeckoView 变体代码
  web/                          Vite + React Web UI
    src/app/                    原生状态 → 原版 store、桥接
    src/pages/                  电台墙、播放页
    src/panel/                  设置、歌词、字幕、模组面板
  docs/                         补充文档
  .github/workflows/android.yml CI
```

前端组件只读引用同级的**上游** [chthollyphile/folia-major](https://github.com/chthollyphile/folia-major) `main`（`../folia-major`，或 `FOLIA_MAJOR_PATH` 指定的上游工作树）。不要再 fork 或维护基座分支，也不要修改基座源码：Lite 与上游不同的行为全部留在本仓库，构建时由 `web/vite.config.ts` 用 `resolveId` 把需要的模块路径替换到 `web/src/lite/`，其余少量差异才用构建期补丁。群唱气泡修复已合入上游，旧覆盖层已移除，歌词样式统一跟随上游。

## 2. 环境与依赖

- Node.js 24+
- JDK 17
- Android SDK 36（compileSdk 36）
- 可用的 `local.properties`：`sdk.dir`，以及可选的 `folia.*` 签名配置
- 上游 `chthollyphile/folia-major` 的 `main` 必须和本仓库同级存在（只读），或在 `FOLIA_MAJOR_PATH` 中指定其路径

```bash
git clone --depth 1 --branch main https://github.com/chthollyphile/folia-major.git ../folia-major
(cd ../folia-major && npm ci)
```

`local.properties` 不提交。签名文件、口令和构建产物都不进仓库。

## 3. 构建

### 3.1 先构建 Web，再构建 APK

```bash
cd web
npm install
npm run build
```

`npm run build` 会把产物写入：

```text
app/src/main/assets/webui
```

这个目录是构建产物，已在 `.gitignore` 中。**不要手改它。**

Gradle 已注册 `buildWebUi`，`preBuild` 和 `merge*Assets` 都依赖它。因此直接执行 Gradle 也会先构建 Web，避免把旧前端打进 APK。

如需在 CI 中跳过重复构建：

```bash
./gradlew :app:assembleRelease -PskipWebBuild=true
```

### 3.2 两个 APK 变体

| 变体 | 命令 | WebView |
| --- | --- | --- |
| 稳定版 | `./gradlew :app:assembleRelease` | Android 系统 WebView |
| Gecko 版 | `./gradlew :app:assembleGeckoRelease` | 内置 GeckoView |

两个变体必须保持：

```text
applicationId = folia.maimai.cn
versionName / versionCode 相同
```

它们不能同时安装，后安装的会覆盖前一个；应用数据和 `SettingsStore` 由两者共用。

### 3.3 版本号

`versionName` 使用 `major.minor.patch`。`versionCode` 不再手写，也不再用
GitHub Actions 的 run number，而是直接从 `versionName` 计算：

```text
versionCode = major * 10000 + minor * 100 + patch
```

示例：

```text
2.0.0 -> 20000
1.3.4 -> 10304
1.4.0 -> 10400
```

`app/build.gradle.kts` 的默认值为：

```kotlin
versionName = providers.gradleProperty("versionName").orNull ?: "2.0.0"
versionCode = providers.gradleProperty("versionCode").orNull?.toIntOrNull()
    ?: versionCodeFromName(appVersionName)
```

只传 `versionName` 即可，`versionCode` 会自动算出：

```bash
./gradlew :app:assembleRelease -PversionName=2.0.0
```

如果有特殊需要，仍可用 `-PversionCode=...` 覆盖；常规发布不要覆盖。

`versionName` 必须是三段数字；`2.0`、`2.0.0-beta` 这类值不能直接用于发布，先把预发布后缀去掉。

## 4. 设置与持久化

### 4.1 Kotlin SettingsStore 是唯一数据源

所有设置由：

```text
app/src/main/java/com/folialite/SettingsStore.kt
```

统一保存到：

```text
filesDir/ui-settings.json
```

不要再用 WebView `localStorage` 作为持久化来源。不同 WebView 内核的 origin 不同：

- 稳定版：`https://appassets.androidplatform.net`
- Gecko 版：`http://127.0.0.1:47821`

直接用 localStorage 会导致覆盖安装后设置按 origin 丢失。

### 4.2 Web 侧存储适配

`web/src/index.html` 在 React 启动前把 `Storage.prototype` 的读写重定向到原生：

```text
storageGet / storageSet / storageRemove / storageKeys / storageClear
```

现有业务代码继续使用 `localStorage.getItem / setItem` 即可，实际写入 Kotlin。不要在业务组件里再写一套专属存储。

首次启动会静默迁移旧 localStorage 和 1.2.5 快照。迁移完成后，原生文件是唯一事实来源。

### 4.3 新增设置项

需要跨 WebView / 重启保留的设置：

1. 在 `Prefs.kt` 增加字段。
2. 在 `StateJson.kt` 输出。
3. 在稳定版 `NativeBridge.kt` 和 Gecko 版 `GeckoNativeBridge.kt` 暴露设置方法。
4. 在 `web/src/bridge.ts` 增加类型和函数。
5. 设置 UI 只在本地乐观更新，最终以原生值为准。

只存在内存里的临时 UI 状态不要写入 `Prefs`。

### 4.4 本地智能配色、关键词着色与主题缓存

- **不提供生成式 AI、AI 歌词匹配或云端主题缓存**。不要恢复 `AiClient`、`AiCloudCache`、AI 标题清洗或任何 API Key / Base URL 设置；本地模型推理不访问网络。
- `web/src/app/useLiteTheme.ts` 调用上游 `services/localTheme`：`generateFusionSongTheme` 生成主题，`asMelaninTheme` 标记 `provider: "Melanin"` 与 `extensions.melanin`。手动再次生成会换种子；模型不可用时保留旧主题，不把降级的内置主题覆盖进缓存。
- 上游模型是自包含的 Melanin-Fusion-5 / Malvi-Nano-6 JS+WASM 包，不是 `.onnx` 文件。Lite 的 `folia-lite-local-theme-models` Vite 插件把上游 `public/folia-models` 原样复制到 `webui/folia-models`。运行时由 `themeModel.worker.ts` 按稳定 URL 动态加载；不要改文件名或交给资源哈希。Android 稳定版由 `LiteAssetHandler` 给 `.mjs` 返回 JavaScript MIME，Gecko 的 `LocalAssetServer` 已支持 `.mjs` / `.bin`。
- 主题 JSON 兼容旧格式：每侧 `wordColors` 可含 `{ word, color, manual? }`，`provider` 可为 `"Melanin"`；顶层可选 `extensions.melanin` 保存 `generated/seed/primary/titleOnly/level/palettes`。读取旧的无 `extensions`、无 `wordColors` 缓存仍回退到原主题，生成新主题才写入新字段。
- 显示层在每个 WebView 自己的 `useLiteTheme` 中调用上游 `applyAiThemeDecorationPreference`；中间「色彩浓度」用本地 `useLocalMelaninReplay` 重放并核验参考色板。该装饰元数据是 WeakMap，不能序列化进主题、缓存或原生广播；每个页面必须重新附加。
- `LocalThemeStore.kt` 按歌曲键保存本机主题（新前缀 `local_theme_`，旧 `ai_theme_` 只读兼容）；主界面、悬浮窗和锁屏共用这一份。生成成功后同时覆盖原生缓存和 IndexedDB，恢复主题时先原生、再 IndexedDB。
- 原生状态栏歌词只读已保存的 `wordColors` 做关键词降级；整曲运行时颜色仅存在于各 WebView 的 JS 中。

### 4.5 悬浮窗 / 锁屏 / 妙控窗

它们和主界面读取同一份 `SettingsStore`。不要给它们单独维护 localStorage 快照。

应用过滤：

- 白名单 `mode = allow`：只显示勾选应用
- 黑名单 `mode = deny`：勾选应用不显示
- 名单过滤开启时，不再叠加“仅桌面显示”的 launcher 检查
- 名单过滤依赖“使用情况访问”权限；没有权限时原生跳转授权页

壁纸显示（`wallpaper/`，设置项 `wallpaper_display_enabled`）：

- `FoliaWallpaperService` 是动态壁纸服务。`WallpaperService.Engine` 拿到的 Surface 不能直接挂硬件加速
  WebView，所以每个 Engine 用一块私有 `VirtualDisplay` 接住这张 Surface，再在虚拟屏上 show 一个
  `Presentation`，WebView 放在 Presentation 里（WebGL 场景依赖这条链路）。
- 壁纸页复用悬浮窗的舞台页：`index.html?page=wallpaper&mode=overlay&wallpaper=1`。`wallpaper=1`
  时不套 `.lite-overlay-stage`（那套会去背景），背景 / 视频背景 / 场景 / 模组背景都保留，界面壳没有。
- 数据必须原生自洽：壁纸 WebView 用 `OverlayBridge` 直接读进程里的 `MediaRepo` / `LyricRepo` /
  `Prefs` / `SettingsStore`，不依赖主界面 WebView 是否存活。原生在 `LyricRepo`、`MediaRepo`
  变化时 evaluateJs 刷新页面，并注册 `ThemePush` / `AssetPush` 广播；`StyleSync`、随机样式、
  原生分词、频谱、帧率、模组设置等每一处向其它 WebView 的推送都要同时
  `FoliaWallpaperService.evaluateJs(script)`。
- 主界面改舞台参数（调谐 / 背景 / 主题 / 字体 / 视频层）后走 `reloadOverlay()`，原生会按开关
  分别重载悬浮窗和壁纸页；`scene_id` / `scene_options` 的 `storageSet` 也会重载壁纸页。
- 开关关闭时不要 destroy Engine，只需释放 WebView / 虚拟屏并 `lockCanvas` 画纯深色底（要等
  `VirtualDisplay.release()` 异步断开 BufferQueue 之后再画，否则会 already connected）。
- 不要对挂着 Presentation 的 WebView 调 `onPause()`：页面会变 hidden、rAF 停摆、canvas 尺寸变 0。
- 触摸支持（`wallpaper_touch_enabled`）：**当前 `TOUCH_PROXY_ENABLED = false`，透明代理窗关闭**，
  触摸只走壁纸自带 API：打开触摸支持时 `setTouchEventsEnabled(true)` → `Engine.onTouchEvent` 收桌面
  转发到壁纸窗口的触摸。`onTouchEvent` / `handleTapTracking` / `dispatchTap` 都打了 `FoliaWallpaper`
  tag 的 Log.d（action、坐标、moved/tooLong/cancelled、css 坐标），`adb logcat -s FoliaWallpaper` 可看
  到底有没有收到事件；设置页不再因为触摸支持显示悬浮窗/使用情况访问的授权提示。
  代理窗那套代码（`proxyCapable()` / `syncTouchProxy()` / `touchProxyTick` / `TouchProxyView` /
  `OverlayBridge` 里那几个 setter）还留着，但被 `TOUCH_PROXY_ENABLED=false` 短路，等 adb 确认引擎路是否
  能收到事件后再决定删或重新打开。它原本的设计：450ms tick 在「触摸支持 + 壁纸显示 + 有
  `SYSTEM_ALERT_WINDOW` + 有使用情况访问权限 + 当前已是本应用动态壁纸 + 亮屏解锁 + 桌面在前台」时，
  用 `WindowManager.addView(TYPE_APPLICATION_OVERLAY, FLAG_NOT_FOCUSABLE, 透明)` 挂 `TouchProxyView`，
  条件不满足立刻 removeView；代理窗收到触摸后缩放坐标走同一个 `handleTapTracking` 过滤器。启用代理窗时
  必须 `setTouchEventsEnabled(false)` 避免同一笔点击收两次。
- 触摸过滤器（`handleTapTracking`，Engine 和代理窗共用）：DOWN 记 down 点；MOVE 累计位移超过
  24dp（`touchSlop`）后进入 `touchDragging`，首次调 JS `__foliaWallpaperDragStart(downX,downY)`（用按下点
  找目标），之后每次 MOVE 调 `__foliaWallpaperDragMove(x,y)`，UP 调 `__foliaWallpaperDragEnd(x,y)`；多指 /
  CANCEL 调 `__foliaWallpaperDragCancel()`。没进入拖动、原地且抬手 ≤600ms 才 dispatchTap；按住超过 600ms
  或第二根手指的点按丢弃。拖动**不是**给壁纸/桌面做手势的：JS 侧 DragStart 用 `elementFromPoint` 找
  <input type=range>（有就按横坐标写值，Move 继续写）或可滚动祖先（computed overflowY/X 为 auto/scroll 且
  scrollHeight/Width 超出 client → Move 时 `scrollTop -= dy` / `scrollLeft -= dx`），找不到就什么也不做。
  因为虚拟屏里的 WebView 不认合成触摸驱动原生滚动 / range，必须手动改；合成 PointerEvent 只用于点击链。
  没有任何拖动后 click，拖完不触发按钮。`touchDragging` 在 stopRendering 里复位。
  点击不要 `webView.dispatchTouchEvent`（虚拟屏里的 WebView 对合成 MotionEvent 命中不稳定），而是把表面
  坐标换算成 CSS 坐标，evaluateJs 调页面 `window.__foliaWallpaperTap(x, y)`：`elementFromPoint` 命中后派
  pointerdown/up + mousedown/up + click；range 输入按点击横坐标算值写回。强制横屏时 WebView 顺时针转了
  90°，逆变换是 `localX = surfaceY, localY = surfaceW - surfaceX`，再除 density。
- 触摸支持打开时壁纸页（`LiteOverlayApp`）渲染主界面同款的 `LitePlayerPage`，传 `wallpaperTouch`：
  隐藏右上角 HUD 投影按钮、睡眠标签、歌词过滤快捷按钮，只留底部控制条 + 面板；窗口级 pointerdown/up
  监听在空白处单点切换内部 `uiHidden`（`handleSurfaceClick`，和主界面点空白一样收起/唤回），不注册
  主界面那套双击暂停/滑动切歌/场景手势；`onGesturePointerDown/Up` 在 wallpaperTouch 时直接 return。
  `wallpaperBarHeight` 只在本页用 `usePlayerChromeSettingsStore.setState({ playerBottomBarOffset })` 覆盖
  主界面胶囊的底部抬高量（不写 localStorage）。切换动画走同一个 store / `OverlayBridge.storageSet` 广播。
- **独立壁纸背景**：`Prefs.wallpaperBackgroundEnabled / Kind / File`；文件在 `filesDir/wallpaper-bg/`
  （`WallpaperBackgroundStore`，一次只留一个，换类型会清掉不匹配的旧文件）。壁纸 WebView 的 assetLoader
  加了 `/wallpaper-bg/` 路径处理器，Gecko 的 `LocalAssetServer` 也加了同一条路由。JS 侧的
  `web/src/app/wallpaperBackground.tsx` 只在 `LiteOverlayApp` 里被 import，用
  `appendVisualizerBackgroundEntry` 注册一个私有 mode `mod:wallpaper:own`：`LiteOverlayApp` 在
  `wallpaperBackgroundEnabled && wallpaperBackgroundFile` 时把传给 SceneHost / VisualizerBackdropLayers 的
  background 配置换成 `{...background, mode:'mod:wallpaper:own', wallpaperOwnAsset:{kind,url}}`（`useMemo`），
  entry.render 读 `config.wallpaperOwnAsset` 画 `<img>` / `<video muted loop autoplay playsInline object-cover>`。
  不写 `visualizerBackgroundMode` / 全局视频 store；主界面不 import 这个模块，所以全局背景选择器里看不到它。
  触摸模式下通过新加的 `LitePlayerPage.backgroundOverride` prop 传进去。
  无歌词分支也补了 `ModBackgroundHost`（以前只画 VisualizerBackdropLayers，模组背景会消失）——独立背景开着时
  不渲染全局模组背景。
- 底部胶囊在壁纸触摸模式下曾经只剩时间、进度条填充和圆点都不见：根因是触摸分支直接 return
  `<LitePlayerPage>`，漏了原来那层带 `--text-primary` 等 CSS 变量的主题 wrapper；FloatingPlayerControls
  的默认 primaryColor 是 `var(--text-primary)`，变量没定义 → `progress.fill` / `progress.thumb` 的
  background 失效。现在用 div.lite-wallpaper-stage + themeStyle 包住 LitePlayerPage。另外
  `progress.thumb` 上游默认 `opacity-0`（留给模组样式），`lite.css` 里对 `.lite-wallpaper-stage [data-folium-part="progress.thumb"]`
  给了 `opacity: 1`，所以壁纸底部胶囊也显示进度圆点。
- **没有歌词时只显示静态背景**：`LiteOverlayApp` 里 `!model.song || model.lines.length === 0` 时只渲染
  `VisualizerBackdropLayers`（staticMode / backgroundStaticMode / paused），不渲染歌词样式与控件。
  **不要**把壁纸休眠挂到 `MainActivity.onDestroy` / `onTaskRemoved`：用户划掉 Folia-Lite 自己的后台时
  壁纸仍要有歌词；会乱跳的是没有歌词的空舞台。之前那套 PixelCopy 抓图 + 划后台休眠已删掉。
- 强制横屏壁纸（`force_landscape_wallpaper`）：`applyOrientation()` 在 `FrameLayout` 容器里把 WebView
  顺时针转 90°、宽高交换（和 `OverlayService.applyOrientation` 同一套）。`setForceLandscape` 多一个第 6
  个参数 wallpaper，两个 bridge 都要改；`NativeBridge.setForceLandscape` 调
  `FoliaWallpaperService.refreshOrientation`。别忘 `useLiteModel.sameState` 也要比对这个字段。
- `useLiteModel.sameState` 是手写字段比较：新加了 `StateData` 字段（壁纸的 enabled/active/running/touch/
  height、forceLandscapeWallpaper）一定要记得加进去，否则轮询回来的新值会被当成「没变」而被丢掉。
- **主题的无缝注入（不要 reload 其它界面）**：`useLiteTheme.persist()` 里以前在
  `pushThemeNative(serialized)` 之后还调了 `reloadOverlay()`，NativeBridge 会 `OverlayService.reload()` /
  `FoliaWallpaperService.reload()` → `webView.reload()`，把悬浮窗/壁纸整页销毁重载 → 每次主题生效闪一下。
  现在 persist **不再 reload**：主题走 `ThemePush.push` 广播 → 每个页面的 `__foliaThemePushed`（由
  useLiteTheme 注册，所有 Lite 页面共享 useLiteModel）就地 `setDualTheme` → `model.theme` → LiteOverlayApp 的
  displayTheme/outgoingTheme 交叉过渡，颜色变量、场景等自然更新。WebView 被冻结没收到广播时，
  900ms 的 `applyNative()` 轮询 `readNativeThemeCache()` 兜底，同样只 setState 不重载。`__foliaThemePushed`
  成功后要把 `nativeThemeRef.current = raw` 对齐，否则兜底轮询会把同一主题再 set 一次、多一轮过渡。
  不要再把 reload 加回来；`LiteApp` 里那个 visualizer 设置变化触发的 reloadOverlay 是另一回事（不是主题）。
- **设置时间轴（SettingsStore 时间轴）**：主界面可能没在前台/已经被划掉，壁纸层的设置面板会用本地
  store 改设置。所有写入都落进同一个 `SettingsStore`（`filesDir/ui-settings.json`），并追加到
  `filesDir/settings-timeline/timeline.json`：`{rev, updatedAt, writer, entries:[{rev,at,writer,key,value?|removed}]}`
  （只保留最近 200 条）。`writer` 是 `main`（NativeBridge）或 `stage`（OverlayBridge：壁纸/悬浮窗等）。
  `web/src/index.html` 的 storage 覆盖层每次本页写完后用 `FoliaNative.settingsRevision()` 刷新
  `window.__foliaSeenSettingsRev`；`LiteApp` 的 `__foliaResume`（MainActivity.onResume 调的）比较
  `settingsRevision() > __foliaSeenSettingsRev` 就 `location.reload()`，让所有 zustand store 从原生
  SettingsStore 重读 —— 即「哪个时间轴新就同步哪个」。两个 bridge 都要暴露 `settingsRevision` / `settingsTimeline`。
  没在前台的主界面下次冷启动本来就会从 SettingsStore 重新初始化，不需要额外处理。
- 「动态壁纸权限」不是运行时权限：`WallpaperGuide.open()` 拉起
  `ACTION_CHANGE_LIVE_WALLPAPER`（带 `EXTRA_LIVE_WALLPAPER_COMPONENT`），用户在系统预览里点
  「设为壁纸」即可。是否已是本应用的壁纸用 `WallpaperManager.wallpaperInfo` 判断（`StateJson`
  里有 5 秒缓存，Activity `onResume` 调 `StateJson.invalidatePermissionCache()`）。

## 5. 双版本兼容

### 5.1 构建标志

稳定版：

```text
BuildConfig.GECKO_BUILD = false
isGeckoBuild() → false
```

Gecko 版：

```text
BuildConfig.GECKO_BUILD = true
isGeckoBuild() → true
```

前端在需要区分时使用 `bridge.isGeckoBuild()`，不要用 URL、UA 或版本号猜。

### 5.2 更新检测

两个 APK 放在同一个 Release、同一个 tag 下，但资产名不同：

```text
Folia-Lite-<version>.apk
Folia-Lite-Gecko-<version>-arm64.apk
```

`UpdateChecker` 必须按 `GECKO_BUILD` 和文件名是否包含 `Gecko` 选择资产；不能只按版本号选第一个。

### 5.3 桥接差异

- 稳定版：`addJavascriptInterface`；部分同步方法可能存在调用时序问题，长任务优先提供异步方法。
- Gecko 版：`GeckoSession.PromptDelegate` + `GeckoNativeBridge`；JS 侧通过 `FoliaNative` 代理调用。
- 新增桥接方法时，两个变体都要实现；前端类型必须允许缺省，旧包要能优雅降级。

## 6. WebView 与交互

### 6.1 播放页手势

- 双击画面：暂停 / 播放
- 右滑：上一首；左滑：下一首
- 默认开启
- 设置项：`双击暂停/播放`、`左右滑动切歌`
- 锁屏可视化复用同一个播放页，因此同一份设置对锁屏生效

手势实现必须排除：

- `button`、`a`、`input`、`select`、`textarea`、`[role=button]`
- 设置面板
- 场景层 `[data-scene]`
- 莫奈 / 镜台等自带拖动或点击的样式

模组可视化层不参与命中测试，手势和点击会穿透到外壳：

```css
[data-lite-mod],
[data-lite-mod] * {
    pointer-events: none !important;
}
```

不要把模组做成可接收点击的覆盖层。

### 6.2 歌词时钟

- 只有位置差超过约 1.5 秒才重置时钟锚点
- 倍速变化只更新速度，不因轻微倍速抖动重置位置
- 倍速估计需要多帧样本、波动范围和渐变，避免单次采样导致歌词突然加速

### 6.3 歌词匹配

汽水音乐的标题经常带副标题，但不能用过低阈值：

```text
汽水标题匹配阈值：70%
汽水放宽条件：标题匹配 + 歌手匹配 + 综合分 ≥ 70
其他来源：保持原有 75 分可信门槛
```

不要为了“多匹配几首”重新放宽到 35%。

## 7. 模组

- 模组设置面板和动画参数面板必须提供“恢复默认”
- 模组 `settingsPanel` 的自定义重置和声明式 schema 的重置都要可用
- 模组文件安装必须兼容稳定版和 Gecko 版桥接：
  - 稳定版保留同步 `installMarketMod`，同时提供 `installMarketModAsync`
  - Gecko 版使用异步回调 + `consumeCallback`
- 模组不能拦截播放页点击或手势

## 8. 发布流程

### 8.1 本地验证

发布前至少验证：

1. `npm run build` 成功
2. `assembleRelease` / `assembleGeckoRelease` 成功
3. 两个 APK 的 `versionName` / `versionCode` 相同
4. 覆盖安装不丢设置、主题、模组设置
5. 稳定版和 Gecko 版互相覆盖安装后，样式和设置仍在
6. 应用过滤白名单/黑名单都能按预期显示/隐藏
7. 双击暂停、左右滑动切歌在普通页面和锁屏页面都生效
8. 模组样式下点击和手势不被吞
9. 模组市场安装、启用、停用、恢复默认正常
10. 从多任务返回不白屏

### 8.2 生成发布包

```bash
./gradlew :app:assembleRelease -PversionName=<major.minor.patch>
./gradlew :app:assembleGeckoRelease -PversionName=<major.minor.patch>
```

复制并命名：

```text
Folia-Lite-<version>.apk
Folia-Lite-Gecko-<version>-arm64.apk
```

记录两个文件的 SHA256。

### 8.3 GitHub Release

- 两个资产放在同一个 tag，例如 `v1.2.10`
- 标题与版本一致
- 不要只发其中一个变体
- 发布后确认 `latest` 指向新版本
- 资产名必须稳定，更新检测依赖它

### 8.4 下载站

下载站仓库：`folia-download`

版本发布后同步：

- `styles/assets/data.js` 的 `liteVersions` 和 `latest.lite`
- 首页版本号、版本列表、CTA 链接
- `styles/assets/site.js`、`ui.js`、`download.js` 中的稳定版/Gecko 资产 URL
- `data/releases.json`（运行 `scripts/sync-releases.mjs`）

下载行为约定：

- 普通网页下载保留加速节点测速/选择
- 用户确认节点后交给浏览器下载，不弹保存位置、不画自定义进度
- 软件内更新交给原生下载桥，只提示“已开始下载”
- 合成下载 `<a>` 必须带 `data-dlm-bypass="true"`，避免被页面点击代理再次拦截

## 9. CI

`.github/workflows/android.yml`：

- 构建前必须执行 `npx vite build`
- 分支/手动构建的版本取 `app/build.gradle.kts` 的默认版本；tag 构建使用标签中的版本
- 使用签名 secrets 时同时生成标准版和 Gecko 版的签名 arm64-v8a release APK、各自 `.sha256` 与 `SHA256SUMS.txt`
- 没有签名 secrets 时只生成 debug APK，不发布
- 两个 APK 同版本、同 tag，资产名为 `Folia-Lite-<版本>.apk` 与 `Folia-Lite-Gecko-<版本>-arm64.apk`，更新检测器按名称中的 `gecko` 区分
- 发布前只构建一次 Web，两个变体共用同一份 `assets/webui`
- tag 构建由 `softprops/action-gh-release` 创建 Draft Release，正文取 `.github/release-notes/v<版本>.md`（按界面语言的六段更新日志），检查后再手动发布

## 10. 代码风格

- Kotlin：4 空格缩进，常规 Kotlin 命名
- TypeScript/TSX：4 空格缩进，单引号
- 文件使用 UTF-8（无 BOM），LF 换行
- 不要用 PowerShell `Set-Content` 直接改 JS/TS/HTML/Kotlin 源文件；此前曾因编码问题破坏中文和 JS 语法。使用编辑工具或确保 UTF-8 无 BOM 的方式写入。
- 生成的 `app/src/main/assets/webui` 不手改，改 `web/src` 后重新构建
- 新组件文件大写开头，hook 以 `use` 开头
- UI 文案保持中文；需要多语言时遵循上游项目的 i18n 约定

## 11. 常见回归

| 现象 | 优先检查 |
| --- | --- |
| 版本号相同但行为不同 | 本地是否执行了 `npm run build`；APK 内 `assets/webui` 是否最新 |
| 模组安装“返回格式错误” | 前端是否走了错误的同步/异步桥；是否旧 Web 资源 |
| 覆盖安装后样式丢失 | 是否绕过 `SettingsStore` 直接写 localStorage；origin 是否变化 |
| 白名单不显示 | 是否有使用情况访问权限；名单过滤是否又被 launcher 检查拦截 |
| 黑名单正常、白名单异常 | 白名单要求“命中才显示”，检查前台包识别和名单内容 |
| 悬浮窗歌词抽搐/突然加速 | 媒体位置抖动、倍速估计、时钟锚点重置条件 |
| 从多任务返回白屏 | GeckoView Surface 是否被回收；是否重建可见性/Surface |
| 模组样式吃掉点击 | 模组层是否未设置 `pointer-events: none` |

## 12. 提交与分支

- 功能分支从当前开发分支切出
- 提交信息用英文短句，说明行为变化
- 不在提交里放 APK、签名文件、`local.properties`
- 发布提交与网站同步提交分开记录，便于回滚
- 发布前先推送源码，再创建 Release
