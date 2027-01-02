# Folia-Lite

将 [Folia](https://github.com/chthollyphile/folia-major) 的氛围歌词体验移植至 Android 端的轻量化客户端

Folia-Lite 通过系统通知使用权读取第三方音乐播放器（如网易云音乐、QQ 音乐、酷狗音乐等）的媒体会话与播放进度，在原生壳内复用 Folia 的前端组件呈现歌词动画、桌面悬浮窗与锁屏视觉效果。

<p align="center">
  <img src="docs/screenshots/player.webp" width="250" alt="播放页">
  <img src="docs/screenshots/panel.webp" width="250" alt="设置面板">
</p>

<p align="center">
  <img src="docs/screenshots/landscape.webp" width="620" alt="横屏播放">
</p>

<p align="center">
  <img src="docs/screenshots/lyrics-match.webp" width="620" alt="歌词匹配">
</p>

## 主要特性

- **系统媒体同步**：自动捕获系统当前播放的曲目信息与进度；无媒体播放时显示提示卡，10 秒后自动唤起系统播放器；点「取消」只停止自动拉起、之后不再倒计时，提示卡不能关掉，必须留到检测到歌曲为止。设置里也可让进入时直接自动拉起一次。
- **桌面悬浮窗**：支持纯歌词舞台与媒体卡片两种悬浮样式，默认触摸穿透；可自定义透明度、生效范围（全局 / 仅桌面）及应用黑白名单。花火样式在悬浮窗里会自动去掉自身夜空背景，锁屏和主界面保持原样。检测到 root 且悬浮窗开启时，会自动加一层强保活（Doze 白名单、active 待机桶、后台运行与进程 OOM 优先级）。
- **壁纸显示**：在「悬浮窗与唤醒」里打开后按引导把 Folia 设为动态壁纸，就能把主界面那块完整歌词舞台（含背景、视频背景和场景，可吃 WebGL 场景）直接画到桌面上，界面壳全部隐藏。打开时会拉起系统的动态壁纸预览，点「设为壁纸」即替换当前壁纸；壁纸由原生 `WallpaperService` 用 `VirtualDisplay + Presentation` 承载硬件加速 WebView，数据、主题和样式推送都由原生进程直接供给，主界面退到后台或 Activity 销毁后仍照常更新。开关关闭后壁纸变成纯深色底，可在系统壁纸设置里换回其他壁纸。
  - **触摸支持**（壁纸显示的子开关，默认关）：打开后壁纸直接显示与主界面同款的播放页——只留底部胶囊、快捷按钮、右下角面板把手（右上角 HUD 投影按钮等其它悬浮件隐藏），打开面板能调所有设置；**单击屏幕任意空白处收起控制条，再点一下唤回**。触摸走 Android 动态壁纸自带的 API（`WallpaperService.Engine.setTouchEventsEnabled(true)` → `onTouchEvent` 接收桌面转发到壁纸窗口的触摸；此前的透明代理窗已关闭，不再需要悬浮窗 / 使用情况权限）；原生只把原地短按的点击换算成 CSS 坐标，交给页面 `__foliaWallpaperTap` 用 `elementFromPoint` 派发 pointerdown/up + click；位移超过 24dp 就不算点击，而是当成拖动（只用来滚动壁纸里的面板、拖设置面板的滑杆：页面自己改 `scrollTop` / range 值，合成 PointerEvent 推不动原生滚动；在空白处或按钮上拖动不做事）；按住超过 600ms 或第二根手指的点按会丢弃。下面的「播放条高度」= 播放条距屏幕底部的距离（dp，32–300），只覆盖壁纸层的内存 store，不改主界面播放条。两个设置都存进原生偏好并被壁纸页读回。
  - **独立壁纸背景**（壁纸显示的子开关，默认关）：打开后壁纸单独用自己上传的图片或视频作背景，不读也不改全局的背景设置（全局换成模组背景、视频背景也不会影响它）。里面的「图片 / 视频」切换按钮决定上传哪种文件，下面是「上传图片 / 上传视频」，上传后显示文件名并可「清除」。文件存在应用私有的 `filesDir/wallpaper-bg/`，通过 `/wallpaper-bg/<文件名>` 给壁纸 WebView。它没有歌词时也会继续显示；另外修好了以前没有歌词时模组背景整个消失的问题。
  - **没有歌词时保留并冻结原背景**：没有歌曲、歌词还没匹配到或播放器被划掉之后，不卸载当前舞台，也不换成另一张静态背景；原来的背景、视频或场景继续显示但暂停推进，壁纸独立视频停在当前帧，歌词和控件等 UI 隐藏。歌词回来后同一层继续运行并恢复界面。划掉 Folia-Lite 自己的后台**不会**改变壁纸——歌词照常显示。
  - **强制横屏 → 壁纸**：「强制横屏」的「用到」里新增「壁纸」，只把壁纸虚拟屏里的 WebView 顺时针转 90° 排版（和悬浮窗的强制横屏同一套思路），触摸坐标也按这个旋转做逆变换。
  - **本地智能配色**：主题页可用随上游接入的 Melanin-Fusion-5 在本机生成歌曲主题，再点一次会用新种子换一版；也可在主题乐园手动编辑、保存配色、名称和词色。推理在 WebView 的本地 Worker 中完成，模型随安装包分发，不联网、不需要 API Key；后台没有网络请求，也不使用任何云端主题缓存。
  - **本地全曲关键词着色**：主题的 `light` / `dark` 可各自携带 `wordColors` 与 `provider: "Melanin"`，顶层 `extensions.melanin` 保存可复现的种子和参考色板；旧版主题 JSON 与旧的本机缓存继续兼容。歌词高亮不要求先重新生成主题：可在主题页开关关键词着色、调高亮比例与色彩浓度，模型会按当前主题背景和歌词在本机计算关键词及整句色彩。主界面、悬浮窗、锁屏和壁纸使用同一套显示层着色设置；原生状态栏歌词与妙控窗保留按已保存词色的关键词着色。
  - **主题无缝生效**：本地生成或恢复缓存后不重载悬浮窗、壁纸等其它界面；主题经原生广播（冻结时用 900ms 的缓存轮询兜底）动态更新各页面的主题 state，颜色与场景就地过渡，不销毁 WebView、不闪。
  - **设置回传与同步**：在壁纸里改过的设置写进原生 `SettingsStore` 并记入 `filesDir/settings-timeline/timeline.json` 时间轴（rev / 时间 / 写入方）；主界面回到前台时若原生时间轴比本页新，就重新加载页面从同一个 SettingsStore 读回最新设置。没有运行的主界面下次启动本来就读这份存储。
- **妙控窗**：迷你悬浮播放卡，竖屏与横屏各有一份独立缩放设置，并支持「强制横屏 → 妙控窗」；锁定并并入悬浮窗舞台时，卡片方向与尺寸会随两侧设置一起换算。没有有效歌词时会向原生补拉，最多 10 次；切歌、原生歌词版本变化或窗口重新显示后重置。
- **状态栏歌词**：精简自 Sonnet 的悬浮歌词，能用和帧率选择一样的模式条切换「状态栏 / 自由悬浮」。状态栏模式贴在状态栏上，保留底色不透明度、占满整条 / 宽度 / 左右位置、挖孔避开区域和字号；自由悬浮模式显示在状态栏下方，可拖动并记住位置，锁定后触摸穿透；唱到的关键词会沿用主题保存的 `wordColors` 关键色。状态栏模式竖屏是独立穿透小窗，横屏并入悬浮窗窗口；自由悬浮模式未锁定时是独立可拖动小窗，锁定后触摸穿透并会在舞台显示时并入舞台，避免多窗口拦截触摸。
- **原生拆词与 Live Update 歌词通知**：拆词已内置到原生层（同一套 icu-folia jieba / BudouX 数据），随歌词文档计算并广播给主界面、悬浮窗、妙控窗和锁屏，WebView 冻结时 Live Update 通知仍能按原生分词逐词更新。设置里可开启通知栏 / 锁屏的实时分词通知：以当前分词为标题、整行歌词为正文，高频原地更新同一个通知，小图标使用原版 Folia 的 F；Android 16+ 使用 ProgressStyle 并可被系统提升为实况更新，低版本显示普通常驻进度通知。
- **锁屏可视化**：支持在锁屏界面独立渲染歌词舞台（可在设置中按需启闭）。
- **桌面图标**：设置里的「桌面图标」可切换 Lite、Sonnet、Folia 黑色 / Folia 彩色 / Lite 经典图标；也支持用当前歌曲封面或上传的图片添加桌面快捷方式。
- **歌词匹配与过滤**：播放器在 MediaSession 上报曲库 id 时，先按包名和 id 格式核对平台，再直查对应歌词（网易云、酷狗 `album_audio_id`、酷我 `rid`、QQ `songmid`/数字 songId、汽水 track id），失败才回退关键词。主歌词命中后，后台继续找逐字时间、翻译和罗马音；供体须先通过整句文字覆盖率、全曲时间偏移和逐行残差校验，确认是同一首歌后才叠加到主歌词，主歌词的文字和时间轴不被替换。内置手动搜索与逐字/翻译歌词预览，支持时间轴偏移调整、内置歌词过滤规则及前奏留白控制。歌词页内置 FIA 歌词编辑器，可改整句/译文、逐词校时、单句试听并应用到当前歌曲；也可单独编辑外部 `.fia` 文件。歌词匹配完全在设备上按标题、歌手和候选评分完成，不调用生成式 AI，也不做 AI 标题清洗。
- **歌词 API（需要 root）**：可向 Lyricon、SuperLyric 发送歌词，也可从 Lyricon、SuperLyric、LyricInfo 接收歌词。收到的歌词既无翻译也无逐字时间时，先显示原词，再在后台搜索逐字歌词。通过同曲校验后只补逐字时间，保留 API 原文和逐行时间轴。
- **Folia 多端同步（配合 `folia-link` 0.3.0+）**：电脑和手机都能当被控端或控制端，1 个被控端可同时连接多个控制端，电脑↔电脑、电脑↔手机、手机↔手机都能互控。支持局域网搜索、选择二维码图片（相册 / 粘贴）与 6 位码配对；被控端 7 项权限可单独开关；接受歌词 / 接受主题 / 同步两端样式，同步开启时任一端修改都会同步；Android 样式参数由原生 `StyleSync` 管理，悬浮窗、妙控窗、主界面任一页面修改都会同步；电脑控制端进入 Folia 舞台可显示手机歌词。
- **自定义与多语言**：支持横竖屏自适应布局、HUD 镜像投影、睡眠定时及全量模式切换；内置简体中文、简体喵文、繁體中文、English、Bahasa Indonesia、Tiếng Việt（喵文只覆盖 Lite 文案，原版组件文案跟随简体中文）。
- **贡献者名单**：关于页可打开随当前基座构建时注入的贡献者头像墙，支持头像寻找、名单搜索、双击定位与主页确认。

<p align="center">
  <img src="docs/screenshots/overlay-lyrics.webp" width="250" alt="桌面上的悬浮歌词">
  <img src="docs/screenshots/overlay-card.webp" width="520" alt="悬浮窗媒体卡片">
</p>

## 权限说明
- **通知使用权（必需）**：用于读取当前正在播放的音乐信息、匹配歌词以及控制播放进度，未授权时无法进入主界面。
- **悬浮窗权限（可选）**：用于在其他应用或桌面顶层显示歌词舞台、妙控窗和状态栏歌词。
- **动态壁纸（可选，壁纸显示需要）**：没有单独的权限弹窗，在系统动态壁纸预览里点「设为壁纸」把 Folia 设为当前壁纸即视为授权；关闭开关后壁纸仍是 Folia（纯深色底），到系统壁纸设置里换回即可。
- **使用情况访问（可选）**：仅在悬浮窗设置为“仅桌面显示”时用于识别当前前台应用。
- **后台电池优化白名单（歌词 API 的发送模式必需，悬浮窗不强制）**：让歌词推送能在后台持续运行。
- **Root（歌词 API 必需）**：防止用户不小心打开
## 本地构建
### 环境要求
- JDK 17
- Android SDK（`compileSdk 36`）
- Node.js 与 npm
#### 构建 Android 安装包
前端只读引用上游基座 [chthollyphile/folia-major](https://github.com/chthollyphile/folia-major) 的 `main`：请先把上游克隆到与 Lite 同级的目录并安装依赖（不会使用任何 fork 分支）。Lite 需要的差异在构建时通过模块路径替换和补丁注入，不修改上游工作树。

```bash
git clone --depth 1 --branch main https://github.com/chthollyphile/folia-major.git ../folia-major
(cd ../folia-major && npm ci)
```

如需发布签名，在项目根目录创建 local.properties（勿提交至版本库）并配置签名信息：

```bash Properties
sdk.dir=D:/Android/sdk
folia.storeFile=D:/path/to/your-release.jks
folia.storePassword=...
folia.keyAlias=...
folia.keyPassword=...
```
#### 执行 Gradle 构建任务（未配置 folia.* 时 Release 产物为未签名包）：
```bash
./gradlew :app:assembleRelease        # 标准版（系统 WebView）
./gradlew :app:assembleGeckoRelease   # GeckoView 内核版
```

>注意：标准版与 Gecko 版共用同一包名，不可共存，切换版本将直接覆盖安装并保留本地数据。
## CI/CD 与版本更新配置
仓库内置 `.github/workflows/android.yml`：推送至 `master` 或手动触发时，按 `app/build.gradle.kts` 的默认版本构建标准版和 Gecko 版的 arm64-v8a APK、SHA-256 清单并上传工作流产物；推送 `v*` 标签时使用标签版本构建两个签名 Release 包并创建 Draft Release（`versionCode` 按 `major * 10000 + minor * 100 + patch` 计算）。发布正文取自 `.github/release-notes/v<版本>.md`，按界面语言提供更新日志。
<!-- markion-cols:49,51 -->
| **GitHub Secret**     | **用途**                                            |
| --------------------- | ------------------------------------------------- |
| `KEYSTORE\_BASE64`    | 签名证书的 Base64 编码（`base64 -w0 file.jks`）            |
|                       `KEYSTORE_PASSWORD` / `KEY_ALIAS` / `KEY_PASSWORD`|                                                   签名证书口令与别名|

应用内更新检测默认读取当前仓库的公开 GitHub Releases。若部署于私有仓库，可在构建时通过 Gradle 参数指定外部更新源：

- `-PupdateRepo=owner/repo`：指定公开的 Release 仓库
- `-PupdateManifestUrl=https://example.com/update.json`：指定公开版本清单（格式为 `{"version": "2.4.1", "url": "..."}`）
## 目录结构

```
app/                原生 Kotlin 壳（通知监听、MediaSession、歌词源、JS 桥接）
  src/main/java/com/folialite/
  src/main/res/     应用图标与原生主题
web/                前端工程（Vite，只读引用上游 ../folia-major main；差异在构建期替换模块路径）
  src/app/          桥接数据映射、主外壳与权限引导页
  src/pages/        播放页与妙控窗
  src/panel/        控制面板各页签、歌词匹配、字幕与设置
  src/i18n/         Lite 独立多语言词条
  src/lite.css      移动端适配布局与样式覆盖
docs/screenshots/   文档预览截图用的截图
```
## 参与贡献

欢迎通过 Issue 提交问题反馈，或通过 Pull Request 参与代码贡献：

1. Fork 本仓库并新建特性分支（`git checkout -b feature/your-feature`）
2. 提交变更（`git commit -m "feat: describe your change"`）
3. 推送分支并创建 Pull Request
##  开源协议与致谢

- **原项目**：界面组件源自 [Folia](https://github.com/chthollyphile/folia-major)，版权归原项目作者所有。
- **开源协议**：本项目基于 **GNU Affero General Public License v3.0 (AGPL-3.0)** 开源，详见 [LICENSE](/LICENSE)。分发修改版本或通过网络提供服务时，须遵循 AGPL-3.0 协议提供完整对应源码。
