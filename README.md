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

- **系统媒体同步**：自动捕获系统当前播放的曲目信息与进度；无媒体播放时支持超时或进入自动唤起系统播放器。自动拉起只在每次进入时尝试一次，之后不再从后台自动唤起。
- **桌面悬浮窗**：支持纯歌词舞台与媒体卡片两种悬浮样式，默认触摸穿透；可自定义透明度、生效范围（全局 / 仅桌面）及应用黑白名单。花火样式在悬浮窗里会自动去掉自身夜空背景，锁屏和主界面保持原样。检测到 root 且悬浮窗开启时，会自动加一层强保活（Doze 白名单、active 待机桶、后台运行与进程 OOM 优先级）。
- **妙控窗**：迷你悬浮播放卡，竖屏与横屏各有一份独立缩放设置，并支持「强制横屏 → 妙控窗」；锁定并并入悬浮窗舞台时，卡片方向与尺寸会随两侧设置一起换算。没有有效歌词时会向原生补拉，最多 10 次；切歌、原生歌词版本变化或窗口重新显示后重置。
- **状态栏歌词**：精简自 Sonnet 的悬浮歌词，能用和帧率选择一样的模式条切换「状态栏 / 自由悬浮」。状态栏模式贴在状态栏上，保留底色不透明度、占满整条 / 宽度 / 左右位置、挖孔避开区域和字号；自由悬浮模式显示在状态栏下方，可拖动并记住位置，锁定后触摸穿透；唱到的关键词会沿用 AI 主题的 `wordColors` 关键色。状态栏模式竖屏是独立穿透小窗，横屏并入悬浮窗窗口；自由悬浮模式未锁定时是独立可拖动小窗，锁定后触摸穿透并会在舞台显示时并入舞台，避免多窗口拦截触摸。
- **锁屏可视化**：支持在锁屏界面独立渲染歌词舞台（可在设置中按需启闭）。
- **歌词匹配与过滤**：内置手动搜索与逐字/翻译歌词预览，支持时间轴偏移调整、内置歌词过滤规则及前奏留白控制。AI 搜歌词在开启时和已启用用户首次启动时提示仅推荐视频平台，其他平台只会徒增费用的消耗。
- **歌词 API（需要 root）**：设置里一个总开关，五选一互斥：发送歌词给 Lyricon、发送给 SuperLyric、接收 Lyricon、接收 SuperLyric、接收 LyricInfo。发送模式要求先加入后台电池优化白名单。接收模式优先用对应 API，拿不到歌曲或封面时用占位；有通知使用权且 API 暂时没送歌词时，自动退回正常匹配并继续监听 API。接收 SuperLyric / Lyricon 时曲目和播放进度由 API 自带，不依赖通知使用权；其它模式仍需要通知使用权，授权页提供可复制的 adb 命令。授权页只保留一个通知使用权按钮，没有 root 时歌词 API 入口不显示。
- **Folia 多端联动**：支持连接同局域网内的 PC 端 Folia（依赖对应版本的 `folia-link` 模组），实现跨端状态同步与远程样式控制。
- **自定义与多语言**：支持横竖屏自适应布局、HUD 镜像投影、睡眠定时及全量模式切换；内置简体中文、简体喵文、繁體中文、English、Bahasa Indonesia、Tiếng Việt（喵文只覆盖 Lite 文案，原版组件文案跟随简体中文）。

<p align="center">
  <img src="docs/screenshots/overlay-lyrics.webp" width="250" alt="桌面上的悬浮歌词">
  <img src="docs/screenshots/overlay-card.webp" width="520" alt="悬浮窗媒体卡片">
</p>

## 权限说明
- **通知使用权（必需）**：用于读取当前正在播放的音乐信息、匹配歌词以及控制播放进度，未授权时无法进入主界面。
- **悬浮窗权限（可选）**：用于在其他应用或桌面顶层显示歌词舞台、妙控窗和状态栏歌词。
- **使用情况访问（可选）**：仅在悬浮窗设置为“仅桌面显示”时用于识别当前前台应用。
- **后台电池优化白名单（歌词 API 的发送模式必需，悬浮窗不强制）**：让歌词推送能在后台持续运行。
- **Root（歌词 API 必需）**：打开歌词 API 开关或在授权页打开接收方式面板前，会用 `su -c id` 验证真实 `uid=0`；没有 root 时授权页不显示 API 入口，设置里的开关也会被拦下并显示原版状态通知（可打叉关闭）。悬浮窗歌词开启且 root 可用时，会启用强保活；关闭悬浮窗会恢复进程 OOM 优先级。
## 本地构建
### 环境要求
- JDK 17
- Android SDK（`compileSdk 36`）
- Node.js 与 npm
#### 构建 Android 安装包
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
仓库内置 `.github/workflows/android.yml`，在推送至 `master` 或手动触发时输出调试包；推送 `v*` 标签时自动构建标准版 Draft Release（`versionCode` 按 `major * 10000 + minor * 100 + patch` 计算）。
<!-- markion-cols:49,51 -->
| **GitHub Secret**     | **用途**                                            |
| --------------------- | ------------------------------------------------- |
| `FOLIA\_MAJOR\_TOKEN` | 拉取私有仓库 `furry-maimai-fork/folia-major` 的访问令牌（PAT） |
| `KEYSTORE\_BASE64`    | 签名证书的 Base64 编码（`base64 -w0 file.jks`）            |
|                       `KEYSTORE_PASSWORD` / `KEY_ALIAS` / `KEY_PASSWORD`|                                                   签名证书口令与别名|

应用内更新检测默认读取当前仓库的公开 GitHub Releases。若部署于私有仓库，可在构建时通过 Gradle 参数指定外部更新源：

- `-PupdateRepo=owner/repo`：指定公开的 Release 仓库
- `-PupdateManifestUrl=https://example.com/update.json`：指定公开版本清单（格式为 `{"version": "2.2.0", "url": "..."}`）
## 目录结构

```
app/                原生 Kotlin 壳（通知监听、MediaSession、歌词源、JS 桥接）
  src/main/java/com/folialite/
  src/main/res/     应用图标与原生主题
web/                前端工程（Vite，直接引用 ../folia-major 组件）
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
