# Folia-Lite

Folia-Lite 是 Folia 的安卓精简版：原生 Kotlin 负责读取系统正在播放的音乐（通知 / MediaSession）、歌词匹配与播放控制，界面是一个 WebView，里面跑的是 **Folia 原版的界面组件**（电台墙、播放页、播放胶囊、面板、歌词匹配窗口、字幕调节、歌词动画选择器），不是另画一套。

## 功能

- **电台墙**：只有正在播放的那一张卡；卡片控制条里的上一首 / 下一首直接切原生的播放队列。没歌时显示一张「恢复系统播放」的卡，点了由系统选择上一次的播放应用。
- **播放页**：整页原版可视化歌词；点空白收起全部 UI，再点放回；右上角 HUD 投影会镜像画面、拉满亮度并隐藏所有界面，双击退出。
- **底部胶囊**：上一首 / 下一首两个槽位；上方快捷行是字幕调节、歌词动画和睡眠定时，睡眠定时激活后控制条上方显示倒计时。
- **面板**（封面 / 设置 / 歌词 / 关于）：
  - 设置：字幕设置、HUD 投影、原版歌词样式选择器（带会动的缩略图）、动画参数、背景与背景参数、帧率限制（60/90/120 FPS）、固定唤醒平台（自动记录发过播放通知的音乐 App，可指定空电台卡只拉起哪一个）、歌词字号、保持屏幕常亮。
  - 歌词：当前歌词来源、时间轴偏移、手动匹配（原版歌词匹配窗口，右侧预览会显示歌词、逐字/翻译徽标，按歌词内容预览）。自动匹配优先逐字歌词，没有逐字时用逐行。
  - 关于：版本、仓库地址、QQ 群 1050229473（可复制）。
- **全量模式**：播放页面板 → 设置 → 「全量模式」，把 WebView 直接切到 [B 站 Toy 上的完整版 Folia](https://www.bilibili.com/toy/foila)。UA 伪装成 B 站 App 的站内环境，页面顶部那条「B站内打开」白条不会出现。这是单向入口：不写偏好，进入后只能重启应用回到 Lite，下次冷启动仍然是 Lite。
- **权限**：没有通知使用权时显示全屏网页提示，未授权不能进入主界面；授权后返回自动进入。
- **悬浮窗**：设置里开启，原生全屏透明窗口里只跑可视化舞台，触摸穿透；可调透明度，可切换“所有应用 / 仅桌面”，本应用前台时隐藏，无歌词 5 秒后淡出。需要悬浮窗权限；仅桌面模式还需要使用情况访问权限。

## 目录

```
app/                原生 Kotlin（通知监听、MediaSession、歌词六源、WebView 桥）
  src/main/java/com/folialite/
  src/main/res/     图标与主题
web/                WebView 前端（Vite，直接引用 ../folia-major 的源码组件）
  src/app/           桥数据 → 原版 store、整页外壳、权限门
  src/pages/         电台墙 / 播放页
  src/panel/         面板、歌词匹配、字幕、歌词动画
  src/lite.css       只放「删掉用不到的按钮」等定向规则
```

## 构建

前端组件直接来自 [`folia-major`](https://github.com/furry-maimai-fork/folia-major)，本仓库不复制它们的源码。请把 `folia-major` 检出到与本仓库**同级**的目录（即 `../folia-major`），并保持它只读、不要修改。

```bash
# 1. 前端：src 里的 @ 别名指向 ../folia-major/src
cd web
npm install          # vite / @vitejs/plugin-react
npm run build        # 输出到 ../app/src/main/assets/webui

# 2. 原生
# local.properties（不要提交）：
#   sdk.dir=D:/Android/sdk
#   folia.storeFile=D:/path/to/your-release.jks
#   folia.storePassword=...
#   folia.keyAlias=...
#   folia.keyPassword=...
./gradlew :app:assembleRelease
```

`local.properties` 里没有 `folia.*` 时，release 不签名；debug 会退回默认 debug 签名。签名文件、口令和构建产物都不会进仓库。

## 自动构建与版本更新

`.github/workflows/android.yml` 会在 push 到 `master`、推送 `v*` tag 或手动触发时构建 APK：
- `master` / 手动：生成 APK 并上传 Actions artifact；
- `v*` tag：构建签名 APK，并用 `softprops/action-gh-release` 发布 GitHub Release；
- 版本名取 tag（`v2.0.0` → `2.0.0`）；versionCode 直接由版本名计算：`major * 10000 + minor * 100 + patch`，即 `2.0.0 → 20000`。

需要在仓库 Secrets 里配置：

| Secret | 用途 |
| --- | --- |
| `FOLIA_MAJOR_TOKEN` | 读取私有的 `furry-maimai-fork/folia-major`（PAT） |
| `KEYSTORE_BASE64` | 签名 keystore 的 base64（`base64 -w0 file.jks`） |
| `KEYSTORE_PASSWORD` / `KEY_ALIAS` / `KEY_PASSWORD` | 签名口令 |

没有签名 secrets 时 CI 只出 debug APK，不发布 Release。

App 的「关于」页会请求 GitHub Releases 的 latest 来比较版本（原生 `UpdateChecker`），发现新版本给出下载入口；启动时也会检查一次。**私有仓库的 Releases API 匿名读不到**，这时要么把仓库设为公开，要么用 `-PupdateManifestUrl=...` 指向一个公开 JSON：

```json
{ "version": "1.0.3", "url": "https://example.com/Folia-Lite-1.0.3.apk" }
```

`-PupdateRepo=owner/repo` 也可以换 Release 仓库。

## 许可协议

本项目以 **GNU Affero General Public License v3.0** 发布，全文见 [LICENSE](LICENSE)。

界面组件来自 [Folia](https://github.com/furry-maimai-fork/folia-major)，Folia 同样以 AGPL-3.0 发布；原生壳、桥接代码和 WebView 外壳也按 AGPL-3.0 提供。分发修改版或通过网络提供服务时，请按协议一并提供对应源代码。

## 说明

- `app/src/main/assets/webui` 是前端构建产物，已在 `.gitignore` 里；克隆后先跑 `npm run build`。
- 需要 Android SDK（compileSdk 36）与 JDK 17。
- 原版 Folia 的仓库与版权归其作者；本仓库只做 Lite 的壳与原生桥。
