package com.folialite.media

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaController
import android.media.session.MediaSession
import android.media.session.MediaSessionManager
import android.media.session.PlaybackState
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import android.util.LruCache
import android.view.KeyEvent
import androidx.core.app.NotificationManagerCompat
import com.folialite.Prefs
import com.folialite.media.MediaNotificationListener.Companion.component
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.util.concurrent.CopyOnWriteArraySet

/**
 * 当前播放的唯一事实来源：用通知使用权读 MediaSession，进度来自 PlaybackState。
 * 这里不做任何歌词匹配，只对外广播「换歌 / 播放状态变化」。
 */
object MediaRepo {
    private val main = Handler(Looper.getMainLooper())
    private val listeners = CopyOnWriteArraySet<() -> Unit>()
    private val lyricInfoListeners = CopyOnWriteArraySet<() -> Unit>()
    private val coverCache = LruCache<String, String>(8)

    /** 唤起后补点播放键的总时长和间隔：有些播放器启动慢，要等几十秒才有会话。 */
    private val WAKE_RETRY_MS = 30_000L
    private val WAKE_RETRY_INTERVAL_MS = 500L

    /** 每开始一轮新的唤起就 +1；上一轮的定时重试看到数字变了就停。 */
    private var wakeAttempt = 0

    /** 常见音乐 App（国内靠前）：没有活动会话、也没有「上次放歌的 App」时按这个顺序试。 */
    private val KNOWN_MUSIC_PACKAGES = listOf(
        "com.tencent.qqmusic",        // QQ 音乐
        "com.netease.cloudmusic",     // 网易云音乐
        "com.kugou.android",          // 酷狗音乐
        "cn.kuwo.player",             // 酷我音乐
        "com.luna.music",             // 汽水音乐
        "com.tencent.qqmusicpad",     // QQ 音乐 HD
        "com.kugou.android.lite",     // 酷狗概念版
        "com.huawei.music",           // 华为音乐
        "com.hihonor.music",          // 荣耀音乐
        "com.miui.player",            // 小米音乐
        "com.heytap.music",           // OPPO 音乐
        "com.vivo.music",             // vivo 音乐
        "com.sec.android.app.music",  // 三星音乐
        "com.spotify.music",
        "com.apple.android.music",
        "com.google.android.apps.youtube.music",
        "com.tencent.qqmusic.lite",
    )


    @Volatile var current: Track? = null
        private set
    @Volatile var previous: Track? = null
        private set
    @Volatile var playing: Boolean = false
        private set
    @Volatile var buffering: Boolean = false
        private set
    @Volatile var positionMs: Long = 0L
        private set
    @Volatile var durationMs: Long = 0L
        private set
    @Volatile var playbackSpeed: Float = 1f
        private set
    @Volatile var notificationAccess: Boolean = false
        private set

    /** 当前 MediaMetadata.extras 里的 lyricInfo JSON（LyricInfo 模块写入）。 */
    @Volatile var lyricInfoJson: String? = null
        private set

    private val speedEstimator = PlaybackSpeedEstimator()

    /* ------------------------------------------------------ 局域网联动（外部播放源） */

    /*
     * 局域网联动时「播放事实」来自另一台电脑（见 lan/LanLink）。这里留一个外部源：
     * 打开后不再轮询系统会话，current / playing / 位置都由 applyExternal 写。
     * 这样歌词匹配、悬浮窗、妙控窗、队列页都不用知道数据是从 Wi-Fi 来的。
     */
    /** 外部播放来源。目前有电脑联动和 SuperLyric 接收两种，各自只管自己的数据。 */
    enum class ExternalSource { LAN, SUPERLYRIC, LYRICON }

    @Volatile private var externalActive = false
    @Volatile private var externalSource: ExternalSource? = null
    @Volatile private var externalPositionMs = 0L
    @Volatile private var externalAnchorAt = 0L
    @Volatile private var externalPlaying = false
    @Volatile private var externalSpeed: Float = 1f

    fun isExternal(): Boolean = externalActive

    fun setExternalActive(active: Boolean, source: ExternalSource = ExternalSource.LAN) {
        if (active) {
            if (externalActive && externalSource == source) return
            externalActive = true
            externalSource = source
            externalSpeed = 1f
            lastSessionQuery = 0L
            notifyListeners()
            return
        }
        // 只清自己的来源；否则 SuperLyric 退出时会把电脑联动或反过来一起清掉。
        if (!externalActive || externalSource != source) return
        // 断开：清掉外部留下的曲目，下一次轮询立刻回到系统媒体会话。
        externalActive = false
        externalSource = null
        externalPlaying = false
        externalPositionMs = 0L
        externalSpeed = 1f
        current = null
        previous = null
        playing = false
        buffering = false
        positionMs = 0L
        durationMs = 0L
        playbackSpeed = 1f
        lastState = null
        lastTrackKey = ""
        lastNotifySignature = ""
        notifyListeners()
        main.post { pollOnce() }
    }

    /**
     * 外部源的封面晚到：只改封面，不动 key、不重触发匹配。
     *
     * 局域网联动时封面是手机自己按歌名/歌手去搜的（模组接口没有封面），回来时可能已经过了几秒；
     * 这时候当前曲没变，只是补一张图。
     */
    fun updateExternalCover(
        key: String,
        url: String?,
        source: ExternalSource = ExternalSource.LAN,
    ) {
        if (!externalActive || externalSource != source || url.isNullOrBlank()) return
        val track = current ?: return
        if (track.key != key || track.coverUrl == url) return
        current = track.copy(coverUrl = url)
        notifyListeners()
    }

    /** 外部源推一帧：曲目、播放态、位置（毫秒）。同一首之内只补时长，不重建 Track。 */
    fun applyExternal(
        track: Track?,
        playingNow: Boolean,
        positionMsValue: Long,
        durationMsValue: Long,
        speedValue: Float = 1f,
        source: ExternalSource = ExternalSource.LAN,
    ) {
        if (!externalActive || externalSource != source) return
        externalPlaying = playingNow
        externalPositionMs = positionMsValue.coerceAtLeast(0L)
        externalAnchorAt = SystemClock.elapsedRealtime()
        externalSpeed = speedValue.takeIf { it > 0f } ?: 1f
        playing = playingNow
        buffering = false
        playbackSpeed = externalSpeed
        positionMs = externalPositionMs
        if (track == null) {
            if (current != null) {
                previous = current
                current = null
                lastTrackKey = ""
                durationMs = 0L
                notifyListenersIfChanged("")
            }
            return
        }
        if (track.key != lastTrackKey || current == null) {
            val old = current
            if (old != null && old.key != track.key) previous = old
            lastTrackKey = track.key
            current = if (durationMsValue > 0) track.copy(durationMs = durationMsValue) else track
            durationMs = current?.durationMs ?: 0L
        } else {
            val existing = current
            if (existing != null && durationMsValue > 0 && existing.durationMs != durationMsValue) {
                current = existing.copy(durationMs = durationMsValue)
            }
            durationMs = current?.durationMs ?: durationMsValue
        }
        notifyListenersIfChanged(track.key)
    }

    private var context: Context? = null
    private var controller: MediaController? = null
    private var started = false
    private var stickyPackage: String? = null
    private var lastSessionQuery = 0L
    private var lastTrackKey = ""

    /*
     * 媒体元数据（MediaMetadata）里常带整张专辑图，chosen.metadata 每次都是一次 Binder
     * 拷贝。以前 500ms 轮询每次都读一遍，等于每秒往主线程搬两回图片——这是「连接时
     * 发烫、切歌慢半拍」的大头。现在只在这几种情况下读：会话换了、播放器回调说元数据
     * 变了、或者 5 秒兜底到了。播放状态（position/state）很小，照旧每次读。
     */
    private var boundController: MediaController? = null
    private var boundToken: MediaSession.Token? = null
    @Volatile private var cachedMeta: MediaMetadata? = null
    private var cachedMetaAt = 0L
    private var lastState: PlaybackState? = null
    private const val META_TTL_MS = 5_000L
    /** 总时长差超过这个值就当成换歌了（播放器给的时长会有 ±1 秒抖动）。 */
    private const val DURATION_CHANGE_MS = 1_500L
    /** 没有封面也记一笔，免得同一首歌每 500ms 白取一次 bitmap。 */
    private val noCoverKeys = LruCache<String, Boolean>(64)
    /** 监听器只在「歌 / 播放态 / 倍速」真变了才通知，BeatClock 不需要每秒听两回。 */
    private var lastNotifySignature = ""
    private var lastRegisteredPackage = ""

    fun addListener(listener: () -> Unit) {
        listeners.add(listener)
        listener()
    }

    fun removeListener(listener: () -> Unit) {
        listeners.remove(listener)
    }

    fun addLyricInfoListener(listener: () -> Unit) {
        lyricInfoListeners.add(listener)
        listener()
    }

    fun removeLyricInfoListener(listener: () -> Unit) {
        lyricInfoListeners.remove(listener)
    }

    private fun updateLyricInfo(meta: MediaMetadata?) {
        // LyricInfo 模块把 JSON 塞进 MediaMetadata 的 Bundle（不是框架的 extras 字段），
        // MediaMetadata.getString 会原样读到自定义键。
        val next = runCatching { meta?.getString("lyricInfo") }.getOrNull()?.takeIf { it.isNotBlank() }
        if (next == lyricInfoJson) return
        lyricInfoJson = next
        main.post { lyricInfoListeners.forEach { runCatching { it() } } }
    }

    fun start(ctx: Context) {
        val app = ctx.applicationContext
        context = app
        PlaybackQueue.init(app)
        if (!started) {
            started = true
            main.post(poll)
        }
        // 立刻抓一次，别让首屏空着
        main.post { pollOnce() }
    }

    fun stop() {
        started = false
        main.removeCallbacks(poll)
        runCatching { boundController?.unregisterCallback(controllerCallback) }
        boundController = null
        boundToken = null
        cachedMeta = null
        controller = null
        updateLyricInfo(null)
    }

    fun onNotificationAccessChanged(granted: Boolean) {
        notificationAccess = granted
        notifyListeners()
        if (granted) refreshNow()
    }

    /**
     * 同步读系统里的通知使用权，给 state() 用：不用等下一次 getActiveSessions 轮询，
     * 首屏和从系统设置回来时不会先闪一下未授权提示。
     */
    fun hasNotificationAccess(ctx: Context): Boolean =
        NotificationManagerCompat.getEnabledListenerPackages(ctx).contains(ctx.packageName)

    fun refreshNow() {
        lastSessionQuery = 0
        main.post { pollOnce() }
    }

    /**
     * 没有歌曲在播时，让系统恢复「上一次」的播放：有活动 MediaSession 就按系统的排序拿最近的那个
     * 按播放（相当于点通知中心里那颗播放），一个都没有时退回系统媒体键，让系统自己路由。
     */
    fun resumeSystemPlayback(): Boolean {
        val ctx = context ?: return false
        // 通知使用权没给时读不到任何媒体会话，也不该替用户去拉起别的音乐 App；
        // 授权成功后网页侧会再试一次。
        if (!hasNotificationAccess(ctx)) return false
        val manager = ctx.getSystemService(Context.MEDIA_SESSION_SERVICE) as? MediaSessionManager
        val active = try {
            manager?.getActiveSessions(component(ctx)).orEmpty()
        } catch (_: Exception) {
            emptyList()
        }
        val fixed = Prefs.fixedWakeEnabled
        val preferred = (if (fixed) Prefs.fixedWakePackage else null)
            ?.takeIf { it.isNotBlank() }
            ?: Prefs.lastMusicPackage?.takeIf { it.isNotBlank() }
        val target = if (fixed && preferred != null) {
            active.firstOrNull { it.packageName == preferred && isPlayable(it) }
        } else {
            active.firstOrNull { it.playbackState?.state == PlaybackState.STATE_PAUSED }
                ?: active.firstOrNull { it.playbackState?.state == PlaybackState.STATE_BUFFERING }
                ?: active.firstOrNull { it.playbackState?.state == PlaybackState.STATE_PLAYING }
                ?: active.firstOrNull()
        }
        val attempt = ++wakeAttempt
        if (target != null) {
            runCatching { target.transportControls.play() }
            main.post { pollOnce() }
            scheduleWakeRetries(attempt, target.packageName)
            return true
        }

        // 没有活动会话：先发系统媒体键；再把目标 App 拉到前台，
        // 让它的播放服务/界面自己恢复（Android 不允许直接启动后台 Service）。
        val audio = ctx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        runCatching {
            audio?.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_MEDIA_PLAY))
            audio?.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_MEDIA_PLAY))
        }
        // 只拉起一个目标 App（固定唤醒 > 上次放歌的 App > 内置列表第一个装了的），
        // 不再因为启动慢就接着拉下一个，免得一次唤起同时打开两个音乐 App。
        val pkg = pickWakeApp(ctx, preferred)
        if (pkg != null) launchMusicApp(pkg)
        main.post { pollOnce() }
        scheduleWakeRetries(attempt, pkg)
        return true
    }

    /**
     * 唤起后每 0.5 秒补一次播放键，最多 30 秒；只点这一个目标 App，不再拉起别的 App。
     * 有开屏广告 / 启动慢的音乐 App 要过几十秒才会交出会话，这段时间先别把界面拉回前台。
     */
    private fun scheduleWakeRetries(attempt: Int, packageName: String?) {
        val startedAt = SystemClock.elapsedRealtime()
        fun retry() {
            if (attempt != wakeAttempt) return
            val ctx = context ?: return
            if (anySessionPlaying(ctx)) {
                main.post { pollOnce() }
                return
            }
            playActiveSession(packageName)
            main.post { pollOnce() }
            if (SystemClock.elapsedRealtime() - startedAt < WAKE_RETRY_MS) {
                main.postDelayed({ retry() }, WAKE_RETRY_INTERVAL_MS)
            }
        }
        main.postDelayed({ retry() }, 350L)
    }

    private fun anySessionPlaying(ctx: Context): Boolean {
        val manager = ctx.getSystemService(Context.MEDIA_SESSION_SERVICE) as? MediaSessionManager ?: return false
        val active = runCatching { manager.getActiveSessions(component(ctx)) }.getOrDefault(emptyList())
        return active.any { it.playbackState?.state == PlaybackState.STATE_PLAYING }
    }

    /** 选一个要拉起的 App：固定唤醒 > 上次放歌的 App > 内置列表；只选第一个装了的。 */
    private fun pickWakeApp(ctx: Context, preferred: String?): String? {
        val pm = ctx.packageManager
        val candidates = buildList {
            preferred?.takeIf { it.isNotBlank() }?.let { add(it) }
            (Prefs.lastMusicPackage ?: "").takeIf { it.isNotBlank() }?.let { add(it) }
            addAll(KNOWN_MUSIC_PACKAGES)
        }.distinct().filter { it != ctx.packageName }
        return candidates.firstOrNull { pkg ->
            runCatching { pm.getLaunchIntentForPackage(pkg) }.getOrNull() != null
        }
    }

    private fun isPlayable(controller: MediaController): Boolean {
        val state = controller.playbackState?.state ?: return false
        return state == PlaybackState.STATE_PAUSED ||
            state == PlaybackState.STATE_BUFFERING ||
            state == PlaybackState.STATE_PLAYING
    }

    /** 把目标（或上一次）放歌的 App 从桌面入口拉起来；没有记录 / 没有启动入口就返回 false。 */
    private fun launchMusicApp(packageName: String?): Boolean {
        val ctx = context ?: return false
        val pkg = (packageName ?: Prefs.lastMusicPackage)?.takeIf { it.isNotBlank() } ?: return false
        if (pkg == ctx.packageName) return false
        val intent = runCatching { ctx.packageManager.getLaunchIntentForPackage(pkg) }.getOrNull() ?: return false
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        return runCatching {
            ctx.startActivity(intent)
            true
        }.getOrDefault(false)
    }

    private fun playActiveSession(packageName: String? = null): Boolean {
        val ctx = context ?: return false
        val manager = ctx.getSystemService(Context.MEDIA_SESSION_SERVICE) as? MediaSessionManager ?: return false
        val active = runCatching { manager.getActiveSessions(component(ctx)) }.getOrDefault(emptyList())
        val pool = if (packageName.isNullOrBlank()) active else active.filter { it.packageName == packageName }
        val target = pool.firstOrNull { it.playbackState?.state == PlaybackState.STATE_PAUSED }
            ?: pool.firstOrNull { it.playbackState?.state == PlaybackState.STATE_BUFFERING }
            ?: pool.firstOrNull()
        if (target == null) return false
        runCatching { target.transportControls.play() }
        return true
    }

    /** 记录发过播放通知 / 媒体会话的 App，新的排最前；供设置里的固定唤醒列表用。 */
    fun rememberMusicApp(ctx: Context, packageName: String) {
        if (packageName.isBlank() || packageName == ctx.packageName) return
        // 播放时每 500ms 都会走到这里。解析整份 JSON + 走一次 PackageManager 取应用名
        // 只为确认「还是同一个包」，纯浪费；包名没变就直接返回。
        if (packageName == lastRegisteredPackage) return
        lastRegisteredPackage = packageName
        synchronized(appRegistryLock) {
            val apps = Prefs.knownMusicApps()
            val first = apps.optJSONObject(0)
            val label = runCatching {
                val pm = ctx.packageManager
                pm.getApplicationLabel(pm.getApplicationInfo(packageName, 0)).toString()
            }.getOrDefault(packageName)
            if (first != null && first.optString("package") == packageName &&
                first.optString("label") == label
            ) return
            val entries = ArrayList<Pair<String, String>>()
            for (index in 0 until apps.length()) {
                val item = apps.optJSONObject(index) ?: continue
                val pkg = item.optString("package")
                if (pkg.isBlank() || pkg == packageName) continue
                entries.add(pkg to item.optString("label", pkg))
            }
            entries.add(0, packageName to label)
            val updated = JSONArray()
            for ((pkg, name) in entries.take(20)) {
                updated.put(JSONObject().put("package", pkg).put("label", name))
            }
            Prefs.saveKnownMusicApps(updated)
        }
    }

    private val appRegistryLock = Any()

    /** 播放器主动说元数据变了（汽水会把 TITLE 从歌名改成当前歌词行）——立刻重读一次。 */
    private val controllerCallback = object : MediaController.Callback() {
        override fun onMetadataChanged(metadata: MediaMetadata?) {
            cachedMeta = metadata
            cachedMetaAt = SystemClock.elapsedRealtime()
            noCoverKeys.evictAll()
            main.post { pollOnce() }
        }

        override fun onSessionDestroyed() {
            main.post {
                lastSessionQuery = 0
                pollOnce()
            }
        }
    }

    /** 同一个会话复用元数据；换会话才重新注册回调。 */
    private fun metadataOf(chosen: MediaController?): MediaMetadata? {
        val token = chosen?.sessionToken
        if (token != boundToken) {
            runCatching { boundController?.unregisterCallback(controllerCallback) }
            boundController = chosen
            boundToken = token
            cachedMeta = null
            cachedMetaAt = 0L
            chosen?.let { runCatching { it.registerCallback(controllerCallback, main) } }
        }
        if (chosen == null) {
            cachedMeta = null
            return null
        }
        val now = SystemClock.elapsedRealtime()
        if (cachedMeta == null || now - cachedMetaAt > META_TTL_MS) {
            cachedMeta = runCatching { chosen.metadata }.getOrNull()
            cachedMetaAt = now
        }
        return cachedMeta
    }

    private fun notifyListeners() {
        main.post { listeners.forEach { it() } }
    }

    /** 位置每 500ms 都在变，但它走的是「读时外推」，不需要把监听器一起叫醒。 */
    private fun notifyListenersIfChanged(key: String) {
        val signature = "$key|$playing|$buffering|$playbackSpeed"
        if (signature == lastNotifySignature) return
        lastNotifySignature = signature
        notifyListeners()
    }

    /**
     * 此刻的播放位置：以最后一次 PlaybackState 为锚，按墙上时钟 × 倍速外推。
     *
     * StateJson 每 700ms 读一次、BeatClock 每动画帧读一次，都不该为此再过一次 Binder；
     * MediaSession 上报本身就带 lastPositionUpdateTime，补出来的值比「轮询值 + 自建锚点」
     * 还准，暂停/缓冲时不补、并按曲长夹紧。
     */
    fun livePositionMs(): Long {
        if (externalActive) {
            var pos = externalPositionMs
            if (externalPlaying) {
                pos += ((SystemClock.elapsedRealtime() - externalAnchorAt) * externalSpeed).toLong()
            }
            val limit = durationMs
            if (limit > 0) pos = pos.coerceIn(0, limit)
            return pos.coerceAtLeast(0)
        }
        val state = lastState ?: return positionMs
        var pos = state.position
        if (state.state == PlaybackState.STATE_PLAYING) {
            val elapsed = SystemClock.elapsedRealtime() - state.lastPositionUpdateTime
            pos += (elapsed * playbackSpeed.toDouble()).toLong()
        }
        val duration = durationMs
        if (duration > 0) pos = pos.coerceIn(0, duration)
        return pos.coerceAtLeast(0)
    }

    private val poll = object : Runnable {
        override fun run() {
            if (!started) return
            pollOnce()
            // 没在放歌 / 暂停时没有位置可追，没必要 2 次/秒地过 Binder；
            // 位置由 livePositionMs() 在读的时候外推，所以慢一点也看不出来。
            val delay = when {
                current == null -> 2_000L
                playing -> 500L
                else -> 1_500L
            }
            main.postDelayed(this, delay)
        }
    }

    private fun pollOnce() {
        // 局域网联动：系统里放什么都不算数，这里一帧都不该覆盖外部源。
        if (externalActive) return
        val ctx = context ?: return
        val manager = ctx.getSystemService(Context.MEDIA_SESSION_SERVICE) as? MediaSessionManager
            ?: return
        val comp = component(ctx)
        val active = try {
            notificationAccess = true
            manager.getActiveSessions(comp)
        } catch (_: SecurityException) {
            notificationAccess = false
            null
        } catch (_: Exception) {
            null
        }

        if (active == null) {
            updateLyricInfo(null)
            if (current != null) {
                current = null
                lastTrackKey = ""
                playing = false
                buffering = false
                positionMs = 0
                speedEstimator.reset()
                notifyListenersIfChanged("")
            } else {
                notifyListenersIfChanged("")
            }
            return
        }

        val chosen = choose(active)
        controller = chosen
        if (chosen == null) {
            updateLyricInfo(null)
            if (current != null) {
                current = null
                lastTrackKey = ""
                playing = false
                buffering = false
                positionMs = 0
                speedEstimator.reset()
                notifyListenersIfChanged("")
            }
            return
        }
        stickyPackage = chosen.packageName
        if (Prefs.lastMusicPackage != chosen.packageName) {
            Prefs.lastMusicPackage = chosen.packageName
        }
        rememberMusicApp(ctx, chosen.packageName)

        val meta = metadataOf(chosen)
        updateLyricInfo(meta)
        val state = chosen.playbackState
        var title = meta?.getString(MediaMetadata.METADATA_KEY_TITLE)
            ?: meta?.getString(MediaMetadata.METADATA_KEY_DISPLAY_TITLE)
            ?: ""
        var artist = meta?.getString(MediaMetadata.METADATA_KEY_ARTIST)
            ?: meta?.getString(MediaMetadata.METADATA_KEY_ALBUM_ARTIST)
            ?: meta?.getString(MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE)
            ?: ""
        var album = meta?.getString(MediaMetadata.METADATA_KEY_ALBUM) ?: ""

        // 汽水音乐（com.luna.music）最抽象的地方：切歌时它**先按规范发一遍**——
        /*
         * 不再拿 ARTIST 反推歌名、也不等汽水那 700ms 的「先合规后发癫」。
         * 用户的做法是让他把汽水的「蓝牙歌词」关掉：字段本来就会是合规的，
         * 这里再自作聪明地拆一遍，反而会把正常的 TITLE/ARTIST 解释错。
         */
        val duration = meta?.getLong(MediaMetadata.METADATA_KEY_DURATION)?.takeIf { it > 0 } ?: 0L

        if (title.isBlank()) {
            updateLyricInfo(null)
            if (current != null) {
                current = null
                lastTrackKey = ""
                playing = false
                buffering = false
                positionMs = 0L
                speedEstimator.reset()
                notifyListenersIfChanged("")
            }
            return
        }

        // 标题、歌手都可能被播放器改成当前歌词行，不能参与歌曲身份。
        // 优先 MEDIA_ID；没有就用包名 + 时长；只要当前会话的时长仍相近，就沿用旧 key。
        val mediaId = meta?.getString(MediaMetadata.METADATA_KEY_MEDIA_ID).orEmpty()
        val durationMsValue = duration
        /*
         * 有些播放器切歌时**封面不换、MEDIA_ID 也不给**，只把时长改掉。光按时长分桶（/5000）
         * 会把「时长相近的两首」当成同一首，界面和歌词就一直停在上一首。
         * 所以这里额外把「总时长变了」当成切歌的硬信号，并且没有 MEDIA_ID 时直接拿精确时长做 key。
         */
        val durationChanged = current?.let { old ->
            durationMsValue > 0 && old.durationMs > 0 &&
                kotlin.math.abs(old.durationMs - durationMsValue) > DURATION_CHANGE_MS
        } == true
        val computedKey = when {
            mediaId.isNotBlank() -> "${chosen.packageName}|id:$mediaId"
            durationMsValue > 0 -> "${chosen.packageName}|dur:$durationMsValue"
            // 标题**绝对不能**参与认歌：有播放器会把当前歌词行塞进 TITLE，
            // 拿它当身份等于每唱一句就切一次歌。没有 MEDIA_ID 也没有时长就只能不切歌。
            else -> "${chosen.packageName}|no-id"
        }

        val mediaIdChanged = mediaId.isNotBlank() && current?.let { !it.key.endsWith("|id:$mediaId") } == true
        val sameSession = current?.let { old ->
            old.packageName == chosen.packageName &&
                !mediaIdChanged &&
                !durationChanged &&
                (durationMsValue <= 0 || old.durationMs <= 0 ||
                    kotlin.math.abs(old.durationMs - durationMsValue) <= DURATION_CHANGE_MS)
        } == true
        val key = if (sameSession) current!!.key else computedKey
        val displayTitle = when {
            title.isNotBlank() && !title.contains(" - ") -> title
            album.isNotBlank() -> album
            else -> title
        }
        // 同一首歌从暂停/无会话状态恢复时 current 是空的，但 lastTrackKey 可能还留着上一轮的 key：
        // 只比 key 会把它当成「同一首」而不重建 current，界面就一直显示没有播放。
        if (key != lastTrackKey || current == null) {
            val old = current
            if (old != null && old.key != key) previous = old
            lastTrackKey = key
            coverCache.get(key)
            current = Track(
                key = key,
                title = displayTitle,
                artist = artist,
                album = album,
                durationMs = duration,
                coverUrl = coverFor(key, meta),
                packageName = chosen.packageName,
                // displayTitle 可能已经被换成专辑名（TITLE 里带 " - " 时），跨应用匹配必须用原始值。
                lookupTitle = title,
                mediaId = mediaId,
            )
            PlaybackQueue.onTrackChanged(current, old?.key)
            durationMs = duration
            notifyListenersIfChanged(key)
        } else {
            // 同一首歌曲内标题/歌手可能被改成歌词行：只补时长和封面，绝不改 key，也不重新匹配。
            val track = current
            if (track != null) {
                val lateCover = if (track.coverUrl == null) coverFor(key, meta) else null
                current = track.copy(
                    durationMs = if (duration > 0) duration else track.durationMs,
                    coverUrl = lateCover ?: track.coverUrl,
                )
                current?.let { PlaybackQueue.onTrackChanged(it, null) }
            }
            durationMs = duration
        }

        playing = state?.state == PlaybackState.STATE_PLAYING ||
            state?.state == PlaybackState.STATE_BUFFERING
        buffering = state?.state == PlaybackState.STATE_BUFFERING
        playbackSpeed = speedEstimator.observe(
            key = key,
            wallMs = SystemClock.elapsedRealtime(),
            positionMs = state?.position ?: 0L,
            // 暂停/缓冲/关闭时不计入倍速样本；恢复播放后重新采样。
            playing = state?.state == PlaybackState.STATE_PLAYING,
            reportedSpeed = state?.playbackSpeed ?: 1f,
        )
        positionMs = resolvePosition(state, duration, playbackSpeed)
        lastState = state
        notifyListenersIfChanged(key)
    }

    private fun resolvePosition(state: PlaybackState?, duration: Long, speed: Float): Long {
        if (state == null) return 0
        var pos = state.position
        if (state.state == PlaybackState.STATE_PLAYING) {
            val elapsed = SystemClock.elapsedRealtime() - state.lastPositionUpdateTime
            pos += (elapsed * speed.toDouble()).toLong()
        }
        if (duration > 0) pos = pos.coerceIn(0, duration)
        return pos.coerceAtLeast(0)
    }

    private fun choose(active: List<MediaController>): MediaController? {
        if (active.isEmpty()) return null
        val sticky = active.firstOrNull { it.packageName == stickyPackage }
        val playing = active.filter {
            it.playbackState?.state == PlaybackState.STATE_PLAYING
        }
        if (playing.isNotEmpty()) {
            return playing.firstOrNull { it.packageName == stickyPackage } ?: playing.first()
        }
        val paused = active.filter {
            val s = it.playbackState?.state
            s == PlaybackState.STATE_PAUSED || s == PlaybackState.STATE_BUFFERING
        }
        if (paused.isNotEmpty()) {
            return paused.firstOrNull { it.packageName == stickyPackage } ?: paused.first()
        }
        return sticky ?: active.first()
    }

    private fun coverFor(key: String, meta: MediaMetadata?): String? {
        coverCache.get(key)?.let { return it }
        if (noCoverKeys.get(key) == true) return null
        val bitmap = meta?.getBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART)
            ?: meta?.getBitmap(MediaMetadata.METADATA_KEY_ART)
            ?: meta?.getBitmap(MediaMetadata.METADATA_KEY_DISPLAY_ICON)
            ?: run {
                noCoverKeys.put(key, true)
                return null
            }
        val scaled = scale(bitmap, 360)
        val bytes = ByteArrayOutputStream().also {
            scaled.compress(Bitmap.CompressFormat.JPEG, 82, it)
        }.toByteArray()
        val url = "data:image/jpeg;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP)
        coverCache.put(key, url)
        return url
    }

    private fun scale(bitmap: Bitmap, max: Int): Bitmap {
        val side = maxOf(bitmap.width, bitmap.height)
        if (side <= max) return bitmap
        val ratio = max.toFloat() / side
        return Bitmap.createScaledBitmap(
            bitmap,
            (bitmap.width * ratio).toInt().coerceAtLeast(1),
            (bitmap.height * ratio).toInt().coerceAtLeast(1),
            true,
        )
    }

    /** 没有通知使用权时也能把播放/暂停/切歌交给系统媒体键，让音乐 App 自己响应。 */
    private fun dispatchMediaKey(action: String) {
        val ctx = context ?: return
        val keyCode = when (action) {
            "prev" -> KeyEvent.KEYCODE_MEDIA_PREVIOUS
            "next" -> KeyEvent.KEYCODE_MEDIA_NEXT
            "toggle" -> KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE
            "play" -> KeyEvent.KEYCODE_MEDIA_PLAY
            "pause" -> KeyEvent.KEYCODE_MEDIA_PAUSE
            else -> return
        }
        val audio = ctx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
        runCatching {
            audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, keyCode))
            audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_UP, keyCode))
        }
    }

    /** 被控端能力查询：能不能对系统媒体会话做精确 seek（有绑定的 controller 才可靠）。 */
    fun supportsSeek(): Boolean = !externalActive && controller != null

    fun control(action: String, seekMs: Long = -1) {
        if (externalActive) {
            if (externalSource == ExternalSource.SUPERLYRIC || externalSource == ExternalSource.LYRICON) {
                dispatchMediaKey(action)
            } else {
                com.folialite.lan.LanLink.control(action, seekMs)
            }
            return
        }
        val c = controller ?: return
        try {
            when (action) {
                "prev" -> c.transportControls.skipToPrevious()
                "next" -> c.transportControls.skipToNext()
                "toggle" -> if (playing) c.transportControls.pause() else c.transportControls.play()
                "play" -> c.transportControls.play()
                "pause" -> c.transportControls.pause()
                "seek" -> if (seekMs >= 0) c.transportControls.seekTo(seekMs)
            }
        } catch (_: Exception) {
        }
        main.postDelayed({ pollOnce() }, 120)
    }
}
