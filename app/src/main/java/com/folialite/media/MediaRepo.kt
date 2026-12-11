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
    private val coverCache = LruCache<String, String>(8)

    // 汽水音乐把歌名和歌手一起塞进 ARTIST，TITLE 只放当前歌词行。
    private val QISHUI_PACKAGES = setOf("com.luna.music", "com.qishui.music")
    private val QISHUI_ARTIST_SEPARATOR = Regex("\\s+-\\s+|\\s+–\\s+|\\s+—\\s+")
    // 汽水切歌后会先发一版合规字段、再翻脸改成歌词 TITLE；等它稳定下来再建 Track / 触发匹配。
    private const val QISHUI_SETTLE_MS = 700L
    private var qishuiPendingSignature = ""
    private var qishuiPendingAt = 0L
    private val qishuiSettlePoll = Runnable { pollOnce() }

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

    private val speedEstimator = PlaybackSpeedEstimator()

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
        if (target != null) {
            runCatching { target.transportControls.play() }
            main.postDelayed({ pollOnce() }, 150)
            return true
        }

        // 没有活动会话：先发系统媒体键；再把目标 App 拉到前台，
        // 让它的播放服务/界面自己恢复（Android 不允许直接启动后台 Service）。
        val audio = ctx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        runCatching {
            audio?.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_MEDIA_PLAY))
            audio?.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_MEDIA_PLAY))
        }
        val launched = launchMusicApp(preferred)
        main.postDelayed({
            playActiveSession(if (fixed) preferred else null)
            pollOnce()
        }, if (launched) 1400 else 800)
        return true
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
        // TITLE=歌名、ARTIST=歌手，看起来像个正常播放器；过一会儿突然翻脸，
        // 改成 TITLE=当前歌词行、ARTIST=「歌名 - 歌手」。
        // 哪有人先守法 0.2 秒、再当场把 MediaMetadata 的字段定义撕了？
        // TITLE/ARTIST 不是给你塞私货的垃圾桶：锁屏、车机、所有歌词匹配全被这一手坑死。
        // 所以这里只在**真的换过字段**时才换回来（ARTIST 里有空格包着的分隔符）；
        // 第一次那种合规的 TITLE/ARTIST 必须原样保留，不许再自作聪明拿 ARTIST 当歌名——
        // 之前就是这么把正确的歌名又解释成错的。
        if (chosen.packageName in QISHUI_PACKAGES) {
            val rawArtist = artist.trim()
            val split = rawArtist.split(QISHUI_ARTIST_SEPARATOR, limit = 2).map { it.trim() }
            if (split.size == 2 && split[0].isNotBlank() && split[1].isNotBlank()) {
                title = split[0]
                artist = split[1]
                album = ""
            }
        }
        val duration = meta?.getLong(MediaMetadata.METADATA_KEY_DURATION)?.takeIf { it > 0 } ?: 0L

        if (title.isBlank()) {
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
        val computedKey = when {
            mediaId.isNotBlank() -> "${chosen.packageName}|id:$mediaId"
            // 汽水没有 MEDIA_ID 时不能只按时长认歌：上一首/下一首时长经常只差一两秒，
            // 会被当成同一首，界面一直停着切歌前那首。汽水的 TITLE/ARTIST 已经在上面换回
            // 歌名和歌手了，这里直接用它们做身份。
            chosen.packageName in QISHUI_PACKAGES ->
                "${chosen.packageName}|t:${title.trim().lowercase()}|a:${artist.trim().lowercase()}"
            durationMsValue > 0 -> "${chosen.packageName}|dur:${durationMsValue / 5000}"
            else -> "${chosen.packageName}|t:${title.trim().lowercase()}"
        }

        // 汽水先合规、后发癫：等同一个签名稳定 700ms 再建 Track 和触发匹配，
        // 否则会先拿正确的第一版字段建一次，又被后面那版歌词 TITLE 带偏。
        if (chosen.packageName in QISHUI_PACKAGES) {
            val signature = "$computedKey|${title.trim().lowercase()}|${artist.trim().lowercase()}|$durationMsValue"
            val now = SystemClock.elapsedRealtime()
            if (signature != qishuiPendingSignature) {
                qishuiPendingSignature = signature
                qishuiPendingAt = now
            }
            val newSong = current == null || current!!.key != computedKey
            if (newSong && now - qishuiPendingAt < QISHUI_SETTLE_MS) {
                main.removeCallbacks(qishuiSettlePoll)
                main.postDelayed(qishuiSettlePoll, QISHUI_SETTLE_MS)
                return
            }
        }
        val mediaIdChanged = mediaId.isNotBlank() && current?.let { !it.key.endsWith("|id:$mediaId") } == true
        val qishuiTitleChanged = chosen.packageName in QISHUI_PACKAGES && current?.let { old ->
            old.title.isNotBlank() && title.isNotBlank() && old.title.trim() != title.trim()
        } == true
        val sameSession = current?.let { old ->
            old.packageName == chosen.packageName &&
                !mediaIdChanged && !qishuiTitleChanged &&
                (durationMsValue <= 0 || old.durationMs <= 0 ||
                    kotlin.math.abs(old.durationMs - durationMsValue) <= 2000)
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

    fun control(action: String, seekMs: Long = -1) {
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
