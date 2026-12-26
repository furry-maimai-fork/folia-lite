package com.folialite

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.webkit.JavascriptInterface
import com.folialite.lyrics.LyricRepo
import com.folialite.lyrics.LyricSearchJobs
import com.folialite.media.MediaRepo
import com.folialite.overlay.OverlayService
import com.folialite.audio.SystemAudioService
import org.json.JSONArray
import org.json.JSONObject

/**
 * 主界面的桥：页面需要什么就调什么，原生不主动往页面塞数据。
 * 手动搜索是「发起 + 轮询」，避免在桥线程上阻塞。
 */
class NativeBridge(private val activity: MainActivity) {
    /**
     * 轻量状态：不带队列。
     *
     * 高频轮询走这条——队列条目里挂着封面 base64，几百 KB 的对象每秒重序列化几次，
     * 网页再 parse 回来，纯粹是白烧 CPU。网页看到 `foliaRev` 变了才会调 [stateFull]。
     */
    @JavascriptInterface
    fun state(): String = StateJson.build(activity, includeQueue = false)

    /** 完整状态：带队列。只在 `foliaRev` 变化（切歌、Folia 队列被改）时调一次。 */
    @JavascriptInterface
    fun stateFull(): String = StateJson.build(activity, includeQueue = true)

    @JavascriptInterface
    fun lyric(): String = LyricRepo.docJson()

    /** 歌词 API 的 root 前置检查；给网页按钮在打开接收方式面板前调用。 */
    @JavascriptInterface
    fun hasRoot(): Boolean {
        val rooted = Root.isRooted(force = true)
        if (rooted) RootKeepAlive.sync(activity)
        return rooted
    }

    @JavascriptInterface
    fun control(action: String, position: Long) {
        MediaRepo.control(action, position)
    }

    @JavascriptInterface
    fun setLanguage(language: String) {
        Prefs.uiLanguageCode = language
        com.folialite.lyricon.LyriconLink.refreshPlaceholder()
        com.folialite.lyricon.LyriconReceiveLink.refreshPlaceholder()
        com.folialite.superlyric.SuperLyricLink.refreshReceivedPlaceholder()
        com.folialite.lyricinfo.LyricInfoLink.refreshPlaceholder()
        NativeTexts.refreshNativeNotifications(activity)
    }

    @JavascriptInterface
    fun setPref(key: String, value: String) {
        when (key) {
            "offset" -> Prefs.lyricOffsetMs = value.toIntOrNull() ?: Prefs.lyricOffsetMs
            "folia_link" -> {
                Prefs.foliaLinkEnabled = value == "true"
                // 开关一变，状态缓存立刻作废，下一次 state() 给出新的联动结论。
                com.folialite.media.FoliaClient.invalidateStatus()
                // 队列/特征的变更通知只在开关打开时才有意义，跟着一起注册/注销。
                com.folialite.media.FoliaClient.syncObserver(activity, value == "true")
                // 总开关也管多端同步：按角色起/停控制端轮询与被控端前台服务。
                com.folialite.lan.LanLink.refresh()
            }
            // 智能动感：开关落在原生（决定要不要去 Folia 反查），强度由网页直接读 state 后
            // 交给原版表现层（`setBeatFxIntensities`），原生不需要再存一份。
            "smart_beat" -> {
                Prefs.smartBeatEnabled = value == "true"
                com.folialite.media.BeatClock.setEnabled(Prefs.smartBeatEnabled)
                com.folialite.media.BeatClock.onMediaStateChanged(activity)
            }
            "beat_strength" -> {
                Prefs.beatStrength = value.toFloatOrNull() ?: Prefs.beatStrength
            }
            "lan_enabled" -> {
                // 联动总开关：关掉立刻停服务、交回系统媒体。
                Prefs.lanEnabled = value == "true"
                com.folialite.lan.LanLink.restart()
            }
            "lan_target" -> {
                // 角色：host = 被控端，control = 控制端（旧值 lan 自动归一），device = 本机 KT 版。
                Prefs.lanTarget = value
                com.folialite.lan.LanLink.refresh()
            }
            "lan_accept_lyrics" -> com.folialite.lan.LanLink.setAcceptLyrics(value == "true")
            "lan_accept_theme" -> com.folialite.lan.LanLink.setAcceptTheme(value == "true")
            "lan_accept_style" -> com.folialite.lan.LanLink.setAcceptStyle(value == "true")
            "lan_allow_transport" -> Prefs.lanAllowTransport = value == "true"
            "lan_allow_volume" -> Prefs.lanAllowVolume = value == "true"
            "lan_allow_queue" -> Prefs.lanAllowQueue = value == "true"
            "lan_allow_lyrics" -> Prefs.lanAllowLyrics = value == "true"
            "lan_allow_theme" -> Prefs.lanAllowTheme = value == "true"
            "lan_allow_style" -> Prefs.lanAllowStyle = value == "true"
            "lan_allow_pair" -> Prefs.lanAllowPair = value == "true"
            "lan_device_name" -> {
                Prefs.lanDeviceName = value
                // 被控端名字变了：已连控制端下次轮询即可看到新名字，无需重启服务。
            }
            "downbeat_strength" -> {
                Prefs.downbeatStrength = value.toFloatOrNull() ?: Prefs.downbeatStrength
            }
        }
    }

    /** 诊断：当前曲目的节拍表是否就绪、多少拍、有没有鼓点与包络。 */
    @JavascriptInterface
    fun beatStatus(): String = com.folialite.media.BeatBridge.status()

    /**
     * 已经合并好的拍点事件表（`{"key":…,"events":[{"t":…,"kind":…}]}`）。
     *
     * 换曲时原生在后台读 Folia、合并、排序；网页只把它交给原版视觉器（`setBeatFxEvents`）。
     * 还没加载好回 null，网页过一会儿再取。
     */
    @JavascriptInterface
    fun beatEvents(): String? = com.folialite.media.BeatBridge.events()

    /**
     * 鼓点表（`{"key":…,"times":[秒],"strengths":[…],"kinds":[0|1|2|-1]}`）。
     *
     * 拍点表管「每拍闪一下」，鼓点表管「底鼓顶一下 / 军鼓炸一下 / 踩镲亮一下」。
     * 原生已按秒整理好，网页只把它塞给视觉器的鼓点流，不做任何分类计算。
     */
    @JavascriptInterface
    fun beatDrums(): String? = com.folialite.media.BeatBridge.drums()

    /**
     * 十八条音乐包络（`{"fps":10,"until":…,"bass":[…],…}`，数值是 0..1000 的整数）。
     *
     * 原版每个歌词样式特有的动感效果读的是 `musicEnvelope` 的语义轨；Lite 的音频不在
     * WebView 里，不能本机跑分轨。这里把 Folia 的人声能量与分类鼓点合成一份近似曲线，
     * 网页用 `ingestMusicEnvelope` 写进原版缓存，那些效果就会各自按人声/鼓/低频动起来。
     */
    @JavascriptInterface
    fun beatEnvelopes(): String? = com.folialite.media.BeatBridge.envelopes()

    /**
     * 此刻播放位置（毫秒，`-1` 表示没在放）。
     *
     * 网页每个动画帧把它交给原版表现层（`tickBeatFx(null, null, seconds)`），由那套
     * 本来就存在的时钟按位置走帧。原生这边负责的是「听到第几秒」——系统媒体会话只
     * 每 500ms 报一次，中间按墙钟和倍速补齐，所以网页拿到的位置是连续的。
     * 每帧过一次桥，所以只回整数毫秒，不做字符串格式化。
     */
    @JavascriptInterface
    fun beatPosition(): Long = com.folialite.media.BeatBridge.positionMs()

    /**
     * Folia 实时频谱的一帧（12 段 + 三个标量，0..1000 整数）。
     *
     * 网页的频谱模块在联动时走这里，**不再跑本地的模拟/录音 FFT**：那是假的，
     * 和耳朵听到的不是同一路信号，还会跟智能动感的包络抢同一批视觉信号。
     * 没联动或没数据回 null，网页按断开处理。40ms 内多块 WebView 共用同一帧（见 FoliaClient）。
     */
    @JavascriptInterface
    fun foliaSpectrum(): String? = com.folialite.media.BeatBridge.foliaSpectrum(activity)

    @JavascriptInterface
    fun setKeepScreenOn(enabled: Boolean) {
        activity.setKeepScreenOn(enabled)
    }

    /** 启动进入哪一页：只存在本地，下一次冷启动由 MainActivity 读。 */
    @JavascriptInterface
    fun setStartInPlayer(enabled: Boolean) {
        Prefs.startInPlayer = enabled
    }

    /** 「进入 App 后自动拉起上一次的播放」开关。 */
    @JavascriptInterface
    fun setAutoWakeOnStart(enabled: Boolean) {
        Prefs.autoWakeOnStart = enabled
    }

    @JavascriptInterface
    fun requestMicrophonePermission() {
        // JavascriptInterface 跑在 JavaBridge 线程，弹权限/开 Activity 必须回主线程。
        activity.runOnUiThread { activity.requestMicrophonePermission() }
    }

    @JavascriptInterface
    fun getSpectrumSettings(): String = SpectrumStore.settingsJson(activity)

    @JavascriptInterface
    fun setSpectrumSettings(json: String): String = SpectrumStore.applyJson(activity, json)

    @JavascriptInterface
    fun pickSpectrumAudio() {
        activity.runOnUiThread { activity.pickSpectrumAudio() }
    }

    @JavascriptInterface
    fun startSystemAudio() {
        activity.runOnUiThread { activity.requestSystemAudioCapture() }
    }

    @JavascriptInterface
    fun startMicrophoneSpectrum() {
        activity.runOnUiThread { activity.startMicrophoneSpectrum() }
    }

    @JavascriptInterface
    fun stopMicrophoneSpectrum() {
        SystemAudioService.stop(activity)
    }

    @JavascriptInterface
    fun stopSystemAudio() {
        SystemAudioService.stop(activity)
    }

    /** 主界面算出的频谱，推给悬浮窗/妙控窗/锁屏（主界面自己已经写进 motionSignals）。 */
    @JavascriptInterface
    fun setSpectrum(payload: String) {
        val code = "window.__foliaSpectrum&&window.__foliaSpectrum(${JSONObject.quote(payload)})"
        runCatching { OverlayService.evaluateJs(code) }
        runCatching { com.folialite.remote.RemoteWindowService.evaluateJs(code) }
        runCatching { LockScreenActivity.evaluateJs(code) }
        runCatching { com.folialite.wallpaper.FoliaWallpaperService.evaluateJs(code) }
    }

    @JavascriptInterface
    fun setSystemBarsVisible(visible: Boolean) {
        Prefs.alwaysShowSystemBars = visible
        activity.runOnUiThread { activity.applySystemBars(visible) }
    }

    @JavascriptInterface
    fun setLockScreenVisualizer(enabled: Boolean) {
        Prefs.lockScreenVisualizer = enabled
        if (enabled) LockScreenService.start(activity) else LockScreenService.stop(activity)
    }

    @JavascriptInterface
    fun setPlaybackGestures(doubleTapPause: Boolean, swipeSwitch: Boolean) {
        Prefs.gestureDoubleTapPause = doubleTapPause
        Prefs.gestureSwipeSwitch = swipeSwitch
    }

    @JavascriptInterface
    fun setUiScale(scale: Float) {
        Prefs.uiScale = scale
    }

    @JavascriptInterface
    fun getQueue(): String {
        // 局域网联动优先：队列来自电脑，点歌也由电脑执行。
        if (com.folialite.lan.LanLink.connected) {
            com.folialite.lan.LanLink.queueSnapshot()?.let { return it.toString() }
        }
        val status = com.folialite.media.FoliaClient.status(activity)
        if (status.exclusive) {
            com.folialite.media.FoliaClient.queueSnapshot(activity)?.let { return it.toString() }
        }
        return com.folialite.media.PlaybackQueue.snapshot().toString()
    }

    @JavascriptInterface
    fun selectQueueItem(key: String) {
        // 局域网联动：key 里带的是电脑队列的位置，直接让它播那一条。
        if (com.folialite.lan.LanLink.connected) {
            val ok = com.folialite.lan.LanLink.selectQueueItem(key)
            dispatchQueueResult(ok, NativeTexts.errNoQueueOnHost())
            return
        }
        // 专属模式：一次精确定位（Provider select_track）；否则沿用原来的 prev/next 步进。
        val status = com.folialite.media.FoliaClient.status(activity)
        if (status.exclusive) {
            val ok = com.folialite.media.FoliaClient.selectTrack(activity, key)
            dispatchQueueResult(ok, NativeTexts.errFoliaCannotJump())
            return
        }
        com.folialite.media.PlaybackQueue.select(key) { ok, message ->
            dispatchQueueResult(ok, message)
        }
    }

    /**
     * 打乱 Folia 的队列：Folia 保持当前曲在原位，只重排它后面的顺序。
     *
     * 跨进程 `call` 放到后台线程——它会在 Binder 上等 Folia 的队列改完；
     * 结果通过 `liteQueueResult` 回给网页，不阻塞 WebView 的 JS 线程。
     */
    @JavascriptInterface
    fun shuffleFoliaQueue() {
        if (com.folialite.lan.LanLink.connected) {
            val ok = com.folialite.lan.LanLink.shuffle()
            dispatchQueueResult(ok, NativeTexts.errHostCannotShuffle())
            return
        }
        val status = com.folialite.media.FoliaClient.status(activity)
        if (!status.exclusive) {
            dispatchQueueResult(false, NativeTexts.errNeedFoliaRemote())
            return
        }
        Thread {
            val ok = com.folialite.media.FoliaClient.shuffleQueue(activity)
            dispatchQueueResult(ok, NativeTexts.errFoliaCannotShuffle())
        }.start()
    }

    /** 队列操作的结果统一从这里回给网页（`liteQueueResult` 事件）。 */
    private fun dispatchQueueResult(ok: Boolean, message: String) {
        val detail = JSONObject().apply {
            put("ok", ok)
            if (!ok && message.isNotBlank()) put("message", message)
        }.toString()
        activity.runOnUiThread {
            activity.evaluateJs(
                "window.dispatchEvent(new CustomEvent('liteQueueResult',{detail:$detail}))",
            )
        }
    }

    /**
     * 互跳：Lite → Folia。
     *
     * 只在用户点了设置页的「打开 Folia」时调用；没装就静默忽略（不弹错误，
     * 因为按钮本身只在联动开关打开时才有意义，而开关不代表一定装着）。
     */
    @JavascriptInterface
    fun openFolia() {
        val intent = activity.packageManager
            .getLaunchIntentForPackage(com.folialite.media.FoliaClient.PACKAGE)
            ?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            ?: return
        runCatching { activity.startActivity(intent) }
    }

    /**
     * 扫描同一 Wi-Fi 上的电脑。
     *
     * 扫描本身是并发的（254 个地址、48 线程、每个 350ms），跑在后台；这里立刻返回当前状态，
     * 界面靠 state() 里的 `lan.scanning` / `lan.peers` 自己刷新。
     */
    @JavascriptInterface
    fun lanScan(): String {
        com.folialite.lan.LanLink.scan()
        return com.folialite.lan.LanLink.statusJson()
    }

    /** 从相册挑一张二维码图来配对；相机扫码交给系统相机与 App Link，不额外要相机权限。 */
    @JavascriptInterface
    fun scanQrImage() {
        activity.pickQrImage()
    }

    /** 用最近一次扫描到的第一台电脑 + 6 位配对码连接（已配对过则不用再给码）。 */
    @JavascriptInterface
    fun lanConnect(code: String) {
        Thread {
            val message = com.folialite.lan.LanLink.connect(code)
            com.folialite.lan.LanLink.reportError(message)
        }.start()
    }

    /** 断开并清掉配对。 */
    @JavascriptInterface
    fun lanDisconnect(): String {
        com.folialite.lan.LanLink.disconnect()
        return com.folialite.lan.LanLink.statusJson()
    }

    @JavascriptInterface
    fun lanStatus(): String = com.folialite.lan.LanLink.statusJson()

    /** 让电脑切歌词样式（id 来自 state().lan.styles.modes）。 */
    @JavascriptInterface
    fun lanSetStyle(id: String) = com.folialite.lan.LanLink.setStyle(id)

    /** 让电脑切背景（id 来自 state().lan.styles.backgrounds）。 */
    @JavascriptInterface
    fun lanSetBackground(id: String) = com.folialite.lan.LanLink.setBackground(id)

    /** 让电脑改动画强度：calm / normal / chaotic。 */
    @JavascriptInterface
    fun lanSetIntensity(value: String) = com.folialite.lan.LanLink.setIntensity(value)

    /** 改电脑当前样式参数；patchJson 是 `{key: value}`。 */
    @JavascriptInterface
    fun lanSetTuning(mode: String, patchJson: String) = com.folialite.lan.LanLink.setTuning(mode, patchJson)

    /** 当前样式的参数恢复默认。 */
    @JavascriptInterface
    fun lanResetStyle() = com.folialite.lan.LanLink.resetStyle()

    /** 调电脑音量（0..1）。 */
    @JavascriptInterface
    fun lanSetVolume(value: Double) = com.folialite.lan.LanLink.setVolume(value.toFloat())

    /** 被控端静音开关。 */
    @JavascriptInterface
    fun lanSetMuted(muted: Boolean) = com.folialite.lan.LanLink.setMuted(muted)

    /* ---------------------------------------------------------- 多端同步 v2 */

    /** 在扫描列表里选中一台设备（之后 lanConnect(code) 连它）；返回状态 JSON。 */
    @JavascriptInterface
    fun lanSelectPeer(id: String): String = com.folialite.lan.LanLink.selectPeer(id)

    /**
     * 被控端状态：{running,port,id,name,code,codeExpiresInMs,linkUrl,qrDataUrl,addresses[],
     * pairWindowOpen,pairBlockedUntil,clients[],permissions,themeOverride}。二维码为 zxing PNG data URL。
     */
    @JavascriptInterface
    fun lanHostStatus(): String = com.folialite.lan.LanHost.statusJson()

    /** 打开/关闭被控端配对窗（进/离被控端设置页、页面隐藏时调用；Android 后台也会强制关）。 */
    @JavascriptInterface
    fun lanHostPairWindow(open: Boolean) = com.folialite.lan.LanHost.setPairWindow(open)

    /** 手动换一个 6 位配对码（新码 5 分钟有效，清空错误计数）。 */
    @JavascriptInterface
    fun lanHostRotate() = com.folialite.lan.LanHost.rotateCode()

    /** 撤销全部已配对控制端。 */
    @JavascriptInterface
    fun lanHostRevokeAll() = com.folialite.lan.LanHost.revokeAll()

    /** 按设备撤销某个控制端。 */
    @JavascriptInterface
    fun lanHostRevokeClient(id: String) = com.folialite.lan.LanHost.revokeClient(id)

    /** 被控端「恢复本机主题」：清掉控制端写入的主题覆盖。 */
    @JavascriptInterface
    fun lanHostClearThemeOverride() = com.folialite.lan.LanHost.clearThemeOverride()

    /** 被控端 Web 宿主代理推送本机样式/主题：{"styles":{...},"theme":{...flat...}|null}。 */
    @JavascriptInterface
    fun lanHostPush(json: String) = com.folialite.lan.LanHost.push(json)

    /** 取未 ack 的样式类命令：[{seq,cmd,value,at}]。 */
    @JavascriptInterface
    fun lanHostCommands(since: Int): String = com.folialite.lan.LanHost.commandsSince(since)

    /** 确认命令已应用。 */
    @JavascriptInterface
    fun lanHostAck(seq: Int) = com.folialite.lan.LanHost.ack(seq)

    /** 控制端：把本机当前样式/{mode?,background?,intensity?,tuning?} 合并成 applyStyle 发给被控端。 */
    @JavascriptInterface
    fun lanApplyStyle(json: String) = com.folialite.lan.LanLink.applyStyle(json)

    /** 控制端：用本机主题覆盖被控端（flat theme，也兼容 {theme:{...}}）。 */
    @JavascriptInterface
    fun lanPushTheme(json: String) = com.folialite.lan.LanLink.pushTheme(json)

    /** 控制端：把本机当前歌词同步到被控端；返回 {"ok":true} 或 {"ok":false,"error":"..."}。 */
    @JavascriptInterface
    fun lanPushLyrics(): String = com.folialite.lan.LanLink.pushLyrics()

    /* ---------------------------------------------------------- 原生 StyleSync（task-10） */

    /**
     * 页面挂载/恢复/轮询时取当前权威样式状态（同步返回）：
     * {active, ready, rev, role, acceptStyle, connected, source, styles:{mode,background,intensity,tuningValues}|null, theme}。
     */
    @JavascriptInterface
    fun styleSyncHello(): String = com.folialite.lan.StyleSync.helloJson()

    /**
     * 页面上报本机样式（origin=local 用户改动 / origin=applied 应用原生样式后的实际快照）：
     * {origin, mode, background, intensity, tuning, tuningDefaults, catalog:{modes,backgrounds}}。
     */
    @JavascriptInterface
    fun styleSyncReport(json: String) = com.folialite.lan.StyleSync.onLocalReport(json)

    /** 局域网联动状态（给设置页显示「为什么不是专属模式」）。 */
    @JavascriptInterface
    fun getFoliaStatus(): String {        val s = com.folialite.media.FoliaClient.status(activity)
        return JSONObject().apply {
            put("installed", s.installed)
            put("switchOn", s.switchOn)
            put("foliaSwitchOn", s.foliaSwitchOn)
            put("signatureOk", s.signatureOk)
            put("exclusive", s.exclusive)
            put("version", s.version)
            put("label", s.label)
            put("error", s.error)
        }.toString()
    }

    /**
     * 智能动感的静态特征（BPM/拍网格/鼓点/人声/段落）。
     * trackId 传 Folia 的稳定 id（`queue` 里的 key 或 `now_playing.track_id`）。
     */
    @JavascriptInterface
    fun getFoliaFeatures(trackId: String): String? =
        com.folialite.media.FoliaClient.featuresJson(activity, trackId)

    /**
     * 智能动感的节拍表：按当前曲目的歌名/歌手向 Folia 反查。
     *
     * 返回 `{bpm, beats:[ms], downbeats:[ms], drumHits:[{t,strength}], ...}`；
     * 没联动、没这首歌的档案、或档案里还没跑出拍点时回 null，前端保持原样不启动时钟。
     */
    @JavascriptInterface
    fun getFoliaBeats(title: String, artist: String, album: String, durationMs: Long): String? =
        com.folialite.media.FoliaClient.beatsJson(activity, title, artist, album, durationMs)

    @JavascriptInterface
    fun setForceLandscape(enabled: Boolean, main: Boolean, overlay: Boolean, lock: Boolean, remote: Boolean, wallpaper: Boolean) {
        Prefs.forceLandscape = enabled
        Prefs.forceLandscapeMain = main
        Prefs.forceLandscapeOverlay = overlay
        Prefs.forceLandscapeLock = lock
        Prefs.forceLandscapeRemote = remote
        Prefs.forceLandscapeWallpaper = wallpaper
        activity.applyForceLandscape()
        OverlayService.refreshOrientation(activity)
        com.folialite.remote.RemoteWindowService.refreshOrientation(activity)
        com.folialite.wallpaper.FoliaWallpaperService.refreshOrientation(activity)
    }

    @JavascriptInterface
    fun setAiLyricMatch(enabled: Boolean, packagesJson: String) {
        Prefs.aiLyricMatchEnabled = enabled
        Prefs.aiLyricPackages = packagesJson
    }

    @JavascriptInterface
    fun setRemoteWindow(enabled: Boolean) {
        Prefs.remoteWindowEnabled = enabled
        activity.runOnUiThread {
            if (enabled) {
                if (!android.provider.Settings.canDrawOverlays(activity)) {
                    activity.openOverlayPermission()
                } else {
                    com.folialite.remote.RemoteWindowService.start(activity)
                }
            } else {
                com.folialite.remote.RemoteWindowService.stop(activity)
            }
            com.folialite.overlay.AppFilterWatchService.sync(activity)
        }
    }

    @JavascriptInterface
    fun setRemoteWindowStyle(opacity: Float, color: String) {
        Prefs.remoteWindowOpacity = opacity
        if (color.matches(Regex("#[0-9a-fA-F]{6}"))) Prefs.remoteWindowColor = color
    }

    @JavascriptInterface
    fun setRemoteWindowOptions(json: String) {
        runCatching {
            val value = org.json.JSONObject(json)
            Prefs.remoteWindowOpacity = value.optDouble("opacity", Prefs.remoteWindowOpacity.toDouble()).toFloat()
            value.optString("color").takeIf { it.matches(Regex("#[0-9a-fA-F]{6}")) }?.let { Prefs.remoteWindowColor = it }
            if (value.has("scale")) {
                val scale = value.optDouble("scale", Prefs.remoteWindowScale.toDouble()).toFloat()
                Prefs.remoteWindowScale = scale
                if (!value.has("scalePortrait")) Prefs.remoteWindowScalePortrait = scale
                if (!value.has("scaleLandscape")) Prefs.remoteWindowScaleLandscape = scale
            }
            if (value.has("scalePortrait")) {
                Prefs.remoteWindowScalePortrait = value.optDouble(
                    "scalePortrait",
                    Prefs.remoteWindowScalePortrait.toDouble(),
                ).toFloat()
            }
            if (value.has("scaleLandscape")) {
                Prefs.remoteWindowScaleLandscape = value.optDouble(
                    "scaleLandscape",
                    Prefs.remoteWindowScaleLandscape.toDouble(),
                ).toFloat()
            }
            value.optString("background").takeIf { it in setOf("default", "cover", "transparent") }
                ?.let { Prefs.remoteWindowBackground = it }
            if (value.has("expandCover")) Prefs.remoteExpandCover = value.optBoolean("expandCover")
            if (value.has("textShade")) Prefs.remoteTextShade = value.optBoolean("textShade")
            if (value.has("pairs")) Prefs.remoteLyricPairs = value.optInt("pairs", Prefs.remoteLyricPairs)
            value.optJSONArray("rows")?.let { Prefs.remoteLyricRows = it.toString() }
            value.optString("nextLine").takeIf { it in setOf("next", "translation", "romanization", "none") }
                ?.let { Prefs.remoteNextLineMode = it }
        }
        com.folialite.remote.RemoteWindowService.refreshStyle(activity)
    }

    @JavascriptInterface
    fun setRemoteWindowLocked(locked: Boolean) {
        Prefs.remoteWindowLocked = locked
        com.folialite.remote.RemoteWindowService.applyLockState(activity)
    }

    @JavascriptInterface
    fun setFixedWake(enabled: Boolean, packageName: String) {
        Prefs.fixedWakeEnabled = enabled
        if (enabled) {
            val pkg = packageName.ifBlank { Prefs.lastMusicPackage.orEmpty() }
            if (pkg.isNotBlank()) Prefs.fixedWakePackage = pkg
        }
    }

    @JavascriptInterface
    fun checkUpdate(force: Boolean): Boolean = UpdateChecker.check(force)

    @JavascriptInterface
    fun ignoreUpdate(version: String) {
        UpdateChecker.ignore(version)
    }

    @JavascriptInterface
    fun reloadOverlay() {
        if (Prefs.overlayEnabled) OverlayService.reload(activity)
        if (Prefs.wallpaperDisplayEnabled || com.folialite.widget.FoliaWidgetStageService.isRunning) {
            com.folialite.wallpaper.FoliaWallpaperService.reload(activity)
        }
    }

    /** 全局帧率上限：把新值广播给其它 WebView（悬浮窗、妙控窗、锁屏）。 */
    @JavascriptInterface
    fun setFrameRate(frameRate: String) {
        val script = "window.__foliaFrameRateChanged&&window.__foliaFrameRateChanged(${JSONObject.quote(frameRate)})"
        runCatching { OverlayService.evaluateJs(script) }
        runCatching { com.folialite.remote.RemoteWindowService.evaluateJs(script) }
        runCatching { LockScreenActivity.evaluateJs(script) }
        runCatching { com.folialite.wallpaper.FoliaWallpaperService.evaluateJs(script) }
    }

    /** 设置变更：让其它 WebView 重读模组设置等配置（主界面写入 localStorage 后调用）。 */
    @JavascriptInterface
    fun notifySettingsChanged() {
        val script = "window.__foliaSettingsChanged&&window.__foliaSettingsChanged()"
        runCatching { OverlayService.evaluateJs(script) }
        runCatching { com.folialite.remote.RemoteWindowService.evaluateJs(script) }
        runCatching { LockScreenActivity.evaluateJs(script) }
        runCatching { com.folialite.wallpaper.FoliaWallpaperService.evaluateJs(script) }
    }

    @JavascriptInterface
    fun aiSettings(): String = AiClient.settingsJson()

    @JavascriptInterface
    fun setAiSettings(baseUrl: String, apiKey: String, model: String) {
        AiClient.saveSettings(baseUrl, apiKey, model)
    }

    /** AI 请求；相同 prompt 正在请求/已完成时由 AiClient 合并，不会发第二条。 */
    @JavascriptInterface
    fun aiGenerate(prompt: String, callbackId: String) {
        AiClient.generate(prompt) { result ->
            val payload = JSONObject().apply {
                put("ok", result.ok)
                put("content", result.content)
                put("error", result.error)
                put("cached", result.cached)
            }.toString()
            activity.evaluateJs(
                "window.__foliaAiResult && window.__foliaAiResult(" +
                    "${JSONObject.quote(callbackId)}, ${JSONObject.quote(payload)})",
            )
        }
    }

    /**
     * 云缓存查询（api.folia-ce.cn 的公开接口）。
     *
     * 网络请求不能占 JS 线程：这里开一条线程去查，结果经 UI 线程回投给 WebView。
     * 命中、没命中、连不上都会回一次 —— 前端只等这一个回调，不猜。
     */
    @JavascriptInterface
    fun aiCloudLookup(songTitle: String, songArtist: String, lyricText: String, callbackId: String) {
        Thread {
            val payload = runCatching { AiCloudCache.lookup(songTitle, songArtist, lyricText) }
                .getOrElse { "{\"status\":\"unavailable\"}" }
            activity.runOnUiThread {
                runCatching {
                    activity.evaluateJs(
                        "window.__liteAiCloud && window.__liteAiCloud(" +
                            "${JSONObject.quote(callbackId)}, ${JSONObject.quote(payload)})",
                    )
                }
            }
        }.start()
    }

    /** 云缓存延迟探测：往返毫秒 + 状态码，面板上那行「延迟检测」用。 */
    @JavascriptInterface
    fun aiCloudPing(callbackId: String) {
        Thread {
            val payload = runCatching { AiCloudCache.ping() }
                .getOrElse { "{\"ok\":false,\"status\":0,\"ms\":0}" }
            activity.runOnUiThread {
                runCatching {
                    activity.evaluateJs(
                        "window.__liteAiCloudPing && window.__liteAiCloudPing(" +
                            "${JSONObject.quote(callbackId)}, ${JSONObject.quote(payload)})",
                    )
                }
            }
        }.start()
    }

    /** 生成成功后把这一份推到云端。失败静默 —— 主题已经在本地生效，同步不该打断它。 */
    @JavascriptInterface
    fun aiCloudUpload(songTitle: String, songArtist: String, payloadJson: String) {
        Thread {
            runCatching { AiCloudCache.upload(songTitle, songArtist, payloadJson) }
        }.start()
    }

    @JavascriptInterface
    fun setThemeCache(json: String) {
        Prefs.activeThemeJson = json
        runCatching { com.folialite.lan.StyleSync.onLocalThemeSerialized(json) }
    }

    @JavascriptInterface
    fun themeCache(): String = Prefs.activeThemeJson.orEmpty()

    @JavascriptInterface
    fun isGeckoBuild(): Boolean = false

    @JavascriptInterface
    fun storageAll(): String = SettingsStore.all()

    @JavascriptInterface
    fun storageGet(key: String): String = SettingsStore.get(key)

    @JavascriptInterface
    fun storageSet(key: String, value: String) {
        val previous = SettingsStore.get(key)
        SettingsStore.set(key, value, "main")
        if (key == "scene_id") OverlayService.refreshVisibility()
        // 场景 / 场景参数是壁纸舞台要画的一部分：改了必须让壁纸页重读 SettingsStore。
        if ((key == "scene_id" || key == "scene_options") &&
            (Prefs.wallpaperDisplayEnabled || com.folialite.widget.FoliaWidgetStageService.isRunning)
        ) {
            com.folialite.wallpaper.FoliaWallpaperService.reload(activity)
        }
        // 手动换歌词样式：直接通知其它 WebView 就地切换，避免整页 reload。
        // 每首随机换样式走 RandomVisualizerStore 自己的 __foliaRandomVisualizerMode 广播。
        if (key == "visualizer_mode" && previous != value) {
            val script = "window.__foliaVisualizerModeChanged&&window.__foliaVisualizerModeChanged(${JSONObject.quote(value)})"
            runCatching { OverlayService.evaluateJs(script) }
            runCatching { com.folialite.remote.RemoteWindowService.evaluateJs(script) }
            runCatching { LockScreenActivity.evaluateJs(script) }
            runCatching { com.folialite.wallpaper.FoliaWallpaperService.evaluateJs(script) }
        }
    }

    @JavascriptInterface
    fun storageRemove(key: String) {
        SettingsStore.remove(key, "main")
        if (key == "scene_id") OverlayService.refreshVisibility()
        if ((key == "scene_id" || key == "scene_options") &&
            (Prefs.wallpaperDisplayEnabled || com.folialite.widget.FoliaWidgetStageService.isRunning)
        ) {
            com.folialite.wallpaper.FoliaWallpaperService.reload(activity)
        }
    }

    @JavascriptInterface
    fun storageKeys(): String = SettingsStore.keys()

    @JavascriptInterface
    fun storageClear() = SettingsStore.clear("main")

    @JavascriptInterface
    fun storageImport(raw: String) = SettingsStore.importAll(raw, "main")

    /** 设置时间轴版本号 / 内容：主界面回到前台时和页面自己看到的 rev 比较，时间轴更新就重载读回。 */
    @JavascriptInterface
    fun settingsRevision(): Long = SettingsStore.revision()

    @JavascriptInterface
    fun settingsTimeline(): String = SettingsStore.timelineJson()

    @JavascriptInterface
    fun uiStorage(): String = SettingsStore.all()

    @JavascriptInterface
    fun saveUiStorage(json: String) {
        Prefs.uiStorageJson = json
    }

    @JavascriptInterface
    fun pickCappellaImages(kind: String, callbackId: String) {
        activity.pickCappellaImages(kind, callbackId)
    }

    @JavascriptInterface
    fun cappellaAssets(kind: String): String = CappellaStore.list(activity, kind).toString()

    @JavascriptInterface
    fun clearCappellaAssets(kind: String) {
        CappellaStore.clear(activity, kind)
        AssetPush.push(activity, "cappella", "{}")
    }

    @JavascriptInterface
    fun pickVideo(callbackId: String) {
        activity.pickVideo(callbackId)
    }

    @JavascriptInterface
    fun videoAsset(): String = VideoStore.currentJson(activity)

    @JavascriptInterface
    fun clearVideoAsset() {
        VideoStore.clear(activity)
        AssetPush.push(activity, "video", "{}")
    }

    @JavascriptInterface
    fun pickFont(callbackId: String) {
        activity.pickFont(callbackId)
    }

    @JavascriptInterface
    fun fontAsset(): String = FontStore.currentJson(activity)

    @JavascriptInterface
    fun clearFontAsset() {
        FontStore.clear(activity)
        AssetPush.push(activity, "font", "{}")
    }

    @JavascriptInterface
    fun appIconState(): String = AppIconManager.stateJson(activity)

    @JavascriptInterface
    fun setAppIconPreset(id: String): String = AppIconManager.applyPreset(activity, id)

    @JavascriptInterface
    fun pickAppIcon(callbackId: String) {
        activity.pickAppIcon(callbackId)
    }

    @JavascriptInterface
    fun setAppIconFromCover(coverUrl: String, callbackId: String) {
        if (coverUrl.isBlank()) {
            activity.deliverAppIconResult(
                callbackId,
                JSONObject().put("ok", false).put("error", NativeTexts.noCover()).toString(),
            )
            return
        }
        Thread {
            val result = AppIconManager.applyCustomFromCover(activity.applicationContext, coverUrl)
            activity.runOnUiThread { activity.deliverAppIconResult(callbackId, result) }
        }.start()
    }

    @JavascriptInterface
    fun chooseRandomVisualizerMode(songKey: String, modesJson: String, current: String): String =
        RandomVisualizerStore.choose(songKey, modesJson, current)

    @JavascriptInterface
    fun cachedAiTheme(songKey: String): String = AiThemeStore.get(songKey)

    @JavascriptInterface
    fun saveAiTheme(songKey: String, json: String) {
        AiThemeStore.save(songKey, json)
    }

    @JavascriptInterface
    fun pushTheme(json: String) {
        ThemePush.push(activity, json)
    }

    @JavascriptInterface
    fun clearLyricCache() {
        LyricRepo.clearCache()
    }

    @JavascriptInterface
    fun setOverlay(enabled: Boolean, allApps: Boolean, opacity: Float): Boolean {
        Prefs.overlayEnabled = enabled
        Prefs.overlayAllApps = allApps
        Prefs.overlayOpacity = opacity
        if (!enabled) {
            OverlayService.stop(activity)
            com.folialite.overlay.AppFilterWatchService.sync(activity)
            return true
        }
        if (!Settings.canDrawOverlays(activity)) {
            activity.openOverlayPermission()
            return false
        }
        OverlayService.start(activity)
        com.folialite.overlay.AppFilterWatchService.sync(activity)
        // 打开后 1.2 秒还不显示就把原因说出来，省得用户反复开关也看不出所以然。
        android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({
            toast(com.folialite.overlay.OverlayService.whyNotShowing(activity))
        }, 1200L)
        return true
    }

    @JavascriptInterface
    fun setOverlayOpacity(opacity: Float) {
        Prefs.overlayOpacity = opacity
        OverlayService.refreshOpacity()
    }

    /**
     * 壁纸显示开关。返回 true 表示本应用已经是当前动态壁纸（或已经关掉渲染）；
     * 返回 false 表示还缺动态壁纸权限——原生已拉起系统预览页，用户在确认页点「设为壁纸」即可。
     */
    @JavascriptInterface
    fun setWallpaperDisplay(enabled: Boolean): Boolean {
        Prefs.wallpaperDisplayEnabled = enabled
        com.folialite.wallpaper.FoliaWallpaperService.syncConfig(activity)
        if (!enabled) return true
        if (com.folialite.wallpaper.FoliaWallpaperService.isActiveWallpaper(activity)) return true
        activity.runOnUiThread { com.folialite.wallpaper.WallpaperGuide.open(activity) }
        return false
    }

    /** 壁纸层触摸支持：打开后只把点击转发给壁纸页的播放控件，手势仍交给桌面。 */
    @JavascriptInterface
    fun setWallpaperTouch(enabled: Boolean): Boolean {
        Prefs.wallpaperTouchEnabled = enabled
        com.folialite.wallpaper.FoliaWallpaperService.syncConfig(activity)
        return true
    }

    /** 壁纸层播放条距底部的高度（dp）：只写进原生设置，由壁纸页轮询 state 时应用。 */
    @JavascriptInterface
    fun setWallpaperBarHeight(heightDp: Int) {
        Prefs.wallpaperBarHeightDp = heightDp
    }

    /** 壁纸层用普通背景模式覆盖全局背景；传空字符串恢复跟随全局。 */
    @JavascriptInterface
    fun setWallpaperBackgroundMode(mode: String) {
        Prefs.wallpaperBackgroundMode = mode
        com.folialite.wallpaper.FoliaWallpaperService.syncConfig(activity)
    }

    /** 小部件用普通背景模式覆盖全局背景；传空字符串恢复跟随全局。 */
    @JavascriptInterface
    fun setWidgetBackgroundMode(mode: String) {
        Prefs.widgetBackgroundMode = mode
        com.folialite.wallpaper.FoliaWallpaperService.syncConfig(activity)
    }

    /** 只对壁纸层隐藏底部字幕 / 翻译层。 */
    @JavascriptInterface
    fun setWallpaperHideSubtitle(enabled: Boolean) {
        Prefs.wallpaperHideSubtitle = enabled
        com.folialite.wallpaper.FoliaWallpaperService.syncConfig(activity)
    }

    /** 只对小部件隐藏底部字幕 / 翻译层。 */
    @JavascriptInterface
    fun setWidgetHideSubtitle(enabled: Boolean) {
        Prefs.widgetHideSubtitle = enabled
        com.folialite.wallpaper.FoliaWallpaperService.syncConfig(activity)
    }

    /** 1/2/3 号固定样式小部件锁定到哪个歌词样式（内建或已注册模组）；服务按新样式重建对应窗口。 */
    @JavascriptInterface
    fun setWidgetSlotStyle(slot: Int, mode: String) {
        when (slot) {
            1 -> Prefs.widgetSlot1Style = mode
            2 -> Prefs.widgetSlot2Style = mode
            3 -> Prefs.widgetSlot3Style = mode
            else -> return
        }
        com.folialite.widget.FoliaWidgetStageService.requestRefresh(activity)
    }

    /** 一次写完独立背景的模式 + 两个应用复选框，只触发一次同步，避免先写一半时页面闪回全局。 */
    @JavascriptInterface
    fun setSurfaceBackground(mode: String, wallpaper: Boolean, widget: Boolean) {
        Prefs.wallpaperBackgroundMode = if (wallpaper) mode else ""
        Prefs.widgetBackgroundMode = if (widget) mode else ""
        com.folialite.wallpaper.FoliaWallpaperService.syncConfig(activity)
    }

    /** 一次写完壁纸 / 小部件的隐藏字幕层复选框。 */
    @JavascriptInterface
    fun setSurfaceHideSubtitle(wallpaper: Boolean, widget: Boolean) {
        Prefs.wallpaperHideSubtitle = wallpaper
        Prefs.widgetHideSubtitle = widget
        com.folialite.wallpaper.FoliaWallpaperService.syncConfig(activity)
    }

    /** 「独立背景」的两个用到复选框；一次写完只同步一次。 */
    @JavascriptInterface
    fun setOwnBackgroundTargets(wallpaper: Boolean, widget: Boolean) {
        Prefs.wallpaperOwnBackgroundOnWallpaper = wallpaper
        Prefs.wallpaperOwnBackgroundOnWidget = widget
        com.folialite.wallpaper.FoliaWallpaperService.syncConfig(activity)
    }

    /** 壁纸独立背景开 / 关：打开后壁纸只用自己上传的图片或视频，不再跟全局背景设置。 */
    @JavascriptInterface
    fun setWallpaperBackgroundEnabled(enabled: Boolean): Boolean {
        Prefs.wallpaperBackgroundEnabled = enabled
        com.folialite.wallpaper.FoliaWallpaperService.syncConfig(activity)
        return true
    }

    /** 壁纸独立背景的类型（"image" / "video"）；换类型时把不匹配的旧文件清掉，等用户重新上传。 */
    @JavascriptInterface
    fun setWallpaperBackgroundKind(kind: String) {
        val next = if (kind == "video") "video" else "image"
        if (Prefs.wallpaperBackgroundKind != next) {
            val current = WallpaperBackgroundStore.current(activity)
            if (current != null && !current.name.startsWith("$next-")) {
                WallpaperBackgroundStore.clear(activity)
            }
            Prefs.wallpaperBackgroundKind = next
        }
        com.folialite.wallpaper.FoliaWallpaperService.syncConfig(activity)
    }

    @JavascriptInterface
    fun clearWallpaperBackground() {
        WallpaperBackgroundStore.clear(activity)
        com.folialite.wallpaper.FoliaWallpaperService.syncConfig(activity)
    }

    @JavascriptInterface
    fun pickWallpaperBackground(kind: String, callbackId: String) {
        activity.pickWallpaperBackground(kind, callbackId)
    }

    /** 状态栏歌词开关。悬浮窗权限还没给时打开授权页，并把开关留在旧状态。 */
    @JavascriptInterface
    fun setStatusBarLyricsEnabled(enabled: Boolean): Boolean {
        if (enabled && !Settings.canDrawOverlays(activity)) {
            activity.runOnUiThread { activity.openOverlayPermission() }
            return false
        }
        Prefs.statusBarLyricsEnabled = enabled
        com.folialite.statusbar.StatusBarLyricsService.sync(activity)
        return true
    }

    @JavascriptInterface
    fun setStatusBarLyricsOptions(json: String) {
        runCatching {
            val value = JSONObject(json)
            if (value.has("backgroundOpacity")) Prefs.statusBarLyricsBackgroundOpacity = value.optDouble("backgroundOpacity", 0.62).toFloat()
            if (value.has("width")) Prefs.statusBarLyricsWidth = value.optDouble("width", 0.8).toFloat()
            if (value.has("offsetX")) Prefs.statusBarLyricsOffsetX = value.optDouble("offsetX", 0.5).toFloat()
            if (value.has("fill")) Prefs.statusBarLyricsFill = value.optBoolean("fill", false)
            if (value.has("avoidWidth")) Prefs.statusBarLyricsAvoidWidth = value.optDouble("avoidWidth", 0.12).toFloat()
            if (value.has("avoidOffsetX")) Prefs.statusBarLyricsAvoidOffsetX = value.optDouble("avoidOffsetX", 0.5).toFloat()
            if (value.has("fontSize")) Prefs.statusBarLyricsFontSize = value.optDouble("fontSize", 14.0).toFloat()
            if (value.has("mode")) Prefs.statusBarLyricsMode = value.optString("mode", "statusbar")
            if (value.has("locked")) Prefs.statusBarLyricsLocked = value.optBoolean("locked", false)
        }
        com.folialite.statusbar.StatusBarLyricsService.refresh(activity)
    }

    /** Live Update 歌词通知开关；打开时补要通知权限，并在 Android 16+ 引导开启实况更新提升。 */
    @JavascriptInterface
    fun setLiveUpdateLyricsEnabled(enabled: Boolean): Boolean {
        Prefs.liveUpdateLyricsEnabled = enabled
        if (enabled) {
            activity.runOnUiThread {
                if (android.os.Build.VERSION.SDK_INT >= 33 &&
                    androidx.core.content.ContextCompat.checkSelfPermission(activity, android.Manifest.permission.POST_NOTIFICATIONS)
                    != android.content.pm.PackageManager.PERMISSION_GRANTED
                ) {
                    androidx.core.app.ActivityCompat.requestPermissions(
                        activity,
                        arrayOf(android.Manifest.permission.POST_NOTIFICATIONS),
                        com.folialite.liveupdate.LiveUpdateLyricsService.NOTIFICATION_PERMISSION_REQUEST,
                    )
                }
                if (android.os.Build.VERSION.SDK_INT >= 36 &&
                    !com.folialite.liveupdate.LiveUpdateLyricsService.canPostPromoted(activity)
                ) {
                    com.folialite.liveupdate.LiveUpdateLyricsService.openPromotionSettings(activity)
                }
            }
        }
        com.folialite.liveupdate.LiveUpdateLyricsService.sync(activity)
        return true
    }

    /** 网页用 icu-folia / 用户分词生成的逐词时间轴。 */
    @JavascriptInterface
    fun setLiveUpdateLyricsTimeline(json: String) {
        com.folialite.liveupdate.LiveUpdateTimelineStore.update(json)
        com.folialite.liveupdate.LiveUpdateLyricsService.refreshNow()
    }

    /** Android 16+ 的实况更新提升设置；低版本打开应用通知设置。 */
    @JavascriptInterface
    fun openLiveUpdateSettings() {
        activity.runOnUiThread {
            com.folialite.liveupdate.LiveUpdateLyricsService.openPromotionSettings(activity)
        }
    }

    /**
     * 歌词 API 总开关。必须已拿到 root 身份；发送模式（Lyricon / SuperLyric）还要求后台
     * 电池优化白名单。没授权时返回 false，页面不要把开关留在打开。
     */
    @JavascriptInterface
    fun setLyricApiEnabled(enabled: Boolean): Boolean {
        val mode = LyricApi.currentMode()
        if (enabled && !Root.isRooted()) return false
        if (enabled && LyricApi.requiresBattery(mode) && !BatteryOptimization.isIgnoring(activity)) {
            activity.runOnUiThread { BatteryOptimization.openRequest(activity) }
            return false
        }
        Prefs.lyricApiEnabled = enabled
        com.folialite.lyricapi.LyricApiLink.refresh(activity)
        if (enabled) RootKeepAlive.sync(activity)
        return true
    }

    /**
     * 五选一的歌词 API 模式。需要 root；切换到发送模式时也要求白名单；不允许时保留旧模式。
     */
    @JavascriptInterface
    fun setLyricApiMode(mode: String): Boolean {
        val normalized = LyricApi.normalizeMode(mode)
        if (!Root.isRooted()) return false
        if (Prefs.lyricApiEnabled && LyricApi.requiresBattery(normalized) && !BatteryOptimization.isIgnoring(activity)) {
            activity.runOnUiThread { BatteryOptimization.openRequest(activity) }
            return false
        }
        Prefs.lyricApiMode = normalized
        com.folialite.lyricapi.LyricApiLink.refresh(activity)
        RootKeepAlive.sync(activity)
        return true
    }

    @JavascriptInterface
    fun requestIgnoreBatteryOptimization() {
        activity.runOnUiThread { BatteryOptimization.openRequest(activity) }
    }

    @JavascriptInterface
    fun copyText(text: String) {
        val clipboard = activity.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
        clipboard.setPrimaryClip(ClipData.newPlainText("Folia-Lite", text))
    }

    /** 系统级 Toast：悬浮窗/妙控窗里出错时用这个提示，别在别人的 App 上画自己的错误页。 */
    @JavascriptInterface
    fun toast(text: String) {
        val message = text.take(120)
        activity.runOnUiThread {
            android.widget.Toast.makeText(activity, message, android.widget.Toast.LENGTH_SHORT).show()
        }
    }

    /** 电台墙空卡：让系统恢复上次播放，返回是否真的找到了可恢复的会话 / 发出了播放键。 */
    @JavascriptInterface
    fun resumeSystemPlayback(): Boolean = MediaRepo.resumeSystemPlayback()

    /** 歌词过滤规则：网页改了规则就推给原生，由原生统一过滤并广播。 */
    @JavascriptInterface
    fun setLyricFilter(json: String) {
        com.folialite.lyrics.LyricRepo.setFilter(json)
    }

    /** 过滤之前的歌词（歌词过滤窗口的预览用）。 */
    @JavascriptInterface
    fun lyricRaw(): String = com.folialite.lyrics.LyricRepo.rawDocJson()

    /** 重新匹配当前这首歌的歌词（网页发现歌词的曲目 key 对不上时用）。 */
    @JavascriptInterface
    fun retryLyric() {
        com.folialite.lyrics.LyricRepo.retryCurrent()
    }

    @JavascriptInterface
    fun setHudMode(enabled: Boolean) {
        activity.setHudMode(enabled)
    }

    @JavascriptInterface
    fun openPermission(kind: String) {
        if (kind == "notification") activity.openNotificationAccess()
        if (kind == "overlay") activity.openOverlayPermission()
        if (kind == "usage") activity.openUsageAccess()
        if (kind == "wallpaper") activity.runOnUiThread { com.folialite.wallpaper.WallpaperGuide.open(activity) }
        if (kind == "appIcon") {
            runCatching {
                activity.startActivity(
                    Intent(
                        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:${activity.packageName}"),
                    ),
                )
            }
        }
    }

    @JavascriptInterface
    fun startPreview(candidateId: String): Int = LyricRepo.startPreview(candidateId)

    @JavascriptInterface
    fun pollPreview(token: Int): String = LyricRepo.pollPreview(token)

    @JavascriptInterface
    fun startSearch(query: String): Int = LyricSearchJobs.start(activity, query)

    @JavascriptInterface
    fun pollSearch(token: Int): String = LyricSearchJobs.poll(token)

    @JavascriptInterface
    fun applyLyric(id: String) {
        LyricRepo.applyCandidate(activity, id)
    }

    @JavascriptInterface
    fun applyEditedLyric(trackKey: String, payload: String): Boolean =
        LyricRepo.applyEdited(activity, trackKey, payload)

    @JavascriptInterface
    fun clearMatch() {
        LyricRepo.clearManual(activity)
    }

    @JavascriptInterface
    fun modMarketCatalog(): String {
        // 同步入口只读缓存并在后台刷新，绝不再在 WebView 线程上等网络。
        ModMarketClient.prefetch(activity.applicationContext)
        return ModMarketClient.cachedCatalog(activity)
    }

    @JavascriptInterface
    fun modMarketCatalogAsync(callbackId: String) {
        val context = activity.applicationContext
        Thread {
            val result = runCatching { ModMarketClient.catalog(context) }.getOrElse { error ->
                JSONObject().put("ok", false).put("body", "").put("error", error.message ?: NativeTexts.marketReadFailed()).toString()
            }
            installResults[callbackId] = result
        }.start()
    }

    @JavascriptInterface
    fun modMarketReadme(url: String): String = ModMarketClient.readme(activity, url)

    @JavascriptInterface
    fun listMods(): String = ModStore.listJson(activity)

    @JavascriptInterface
    fun pickModZip(callbackId: String) {
        activity.pickModZip(callbackId)
    }

    @JavascriptInterface
    fun removeMod(id: String) {
        ModStore.remove(activity, id)
    }

    @JavascriptInterface
    fun listApps(): String = AppVisibility.listJson(activity)

    @JavascriptInterface
    fun getAppFilter(kind: String): String = AppVisibility.get(activity, kind)

    @JavascriptInterface
    fun setAppFilter(kind: String, enabled: Boolean, packages: String, mode: String) {
        AppVisibility.set(activity, kind, enabled, packages, mode)
    }

    @JavascriptInterface
    fun hasUsageAccess(): Boolean = AppVisibility.hasUsageAccess(activity)

    @JavascriptInterface
    fun openUsageAccessSettings() {
        AppVisibility.openUsageAccessSettings(activity)
    }

    @JavascriptInterface
    fun installMarketMod(url: String, sha256: String): String = ModMarketClient.install(activity, url, sha256)

    private val installResults = java.util.concurrent.ConcurrentHashMap<String, String>()

    @JavascriptInterface
    fun consumeCallback(id: String): String = installResults.remove(id).orEmpty()

    /** 模组市场下载进度（安装结果仍走 consumeCallback）。 */
    @JavascriptInterface
    fun modMarketInstallStatus(id: String): String = ModMarketClient.progressOf(id)

    @JavascriptInterface
    fun installMarketModAsync(url: String, sha256: String, callbackId: String) {
        Thread {
            val result = runCatching {
                ModMarketClient.install(activity, url, sha256) { progress ->
                    ModMarketClient.updateProgress(callbackId, progress.toString())
                }
            }.getOrElse {
                org.json.JSONObject().put("ok", false).put("error", it.message ?: NativeTexts.installFailed()).toString()
            }
            installResults[callbackId] = result
        }.start()
    }

    @JavascriptInterface
    fun setModEnabled(id: String, enabled: Boolean) {
        ModStore.setEnabled(activity, id, enabled)
    }

    @JavascriptInterface
    fun modsPath(): String = ModStore.displayPath(activity)

    @JavascriptInterface
    fun fsList(path: String): String = LiteFileManager.list(activity, path).toString()

    @JavascriptInterface
    fun fsCopy(src: String, dst: String, move: Boolean): String =
        LiteFileManager.copy(activity, src, dst, move).toString()

    @JavascriptInterface
    fun fsExtractMod(zipPath: String): String =
        LiteFileManager.extractMod(activity, zipPath).toString()

    @JavascriptInterface
    fun fsInspectModZip(zipPath: String): String =
        LiteFileManager.inspectZip(zipPath).toString()

    @JavascriptInterface
    fun fsZipMod(src: String, dst: String): String =
        LiteFileManager.zipMod(src, dst).toString()

    @JavascriptInterface
    fun fsDelete(path: String): String =
        LiteFileManager.delete(path).toString()

    @JavascriptInterface
    fun fsHasAllFilesAccess(): Boolean = LiteFileManager.hasAllFilesAccess()

    @JavascriptInterface
    fun fsRequestAllFilesAccess() {
        activity.runOnUiThread {
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
                val app = Uri.parse("package:${activity.packageName}")
                val intent = Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, app)
                if (runCatching { activity.startActivity(intent) }.isFailure) {
                    runCatching {
                        activity.startActivity(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION))
                    }
                }
            } else {
                androidx.core.app.ActivityCompat.requestPermissions(
                    activity,
                    arrayOf(
                        android.Manifest.permission.READ_EXTERNAL_STORAGE,
                        android.Manifest.permission.WRITE_EXTERNAL_STORAGE,
                    ),
                    9017,
                )
            }
        }
    }

    @JavascriptInterface
    fun openUrl(url: String) {
        runCatching {
            activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        }
    }

    /** 内置下载页：在应用内嵌下载站，选线路、下载 APK 并拉起系统安装器。 */
    @JavascriptInterface
    fun openDownloadPage() {
        runCatching {
            activity.startActivity(Intent(activity, LiteDownloadActivity::class.java))
        }
    }

    /** 全量模式：把主 WebView 切到 B 站 Toy 上的完整版 Folia。单向入口，只能重启应用回来。 */
    @JavascriptInterface
    fun openFullMode() {
        activity.enterFullMode()
    }

    /** 墙面的「返回」：Lite 的墙就是首页，再返回就是退到后台（不杀应用，通知监听留在系统里）。 */
    @JavascriptInterface
    fun exitApp() {
        activity.runOnUiThread { activity.moveTaskToBack(true) }
    }

    /** 把自己拉回前台：唤起系统播放器接上歌之后，界面得自己冒出来。 */
    @JavascriptInterface
    fun bringToFront() {
        val intent = android.content.Intent(activity, MainActivity::class.java)
            .addFlags(android.content.Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
        activity.runOnUiThread { runCatching { activity.startActivity(intent) } }
    }
}
