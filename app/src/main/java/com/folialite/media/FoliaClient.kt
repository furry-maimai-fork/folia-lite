package com.folialite.media

import android.content.Context
import android.database.ContentObserver
import android.database.Cursor
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import android.util.LruCache
import com.folialite.Prefs
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.Collections
import java.util.concurrent.Executors

/**
 * Folia（dev.folia.player）的只读客户端。
 *
 * 定位：**Lite 默认仍是通用遥控器**，本类只在「本机装了 Folia + 两边开关都开 + 同签名」
 * 时被使用。任何一步不满足都返回 null/空，调用方回退到原来的系统 MediaSession 逻辑，
 * 不改变 Lite 对其它播放器的行为。
 *
 * 读取边界：
 *  - `queue` / `now_playing` / `profile` 是 Folia 的内存队列与 Room 视图；
 *  - 实时频谱不在这里（拿不到，也不需要——Lite 自己录系统音频做 FFT）；
 *  - 失败一律吞成 null，绝不因为对方拒绝授权而让 Lite 崩。
 */
object FoliaClient {

    const val PACKAGE = "dev.folia.player"
    const val AUTHORITY = "dev.folia.provider"

    private val BASE: Uri = Uri.parse("content://$AUTHORITY")
    /**
     * 联动状态缓存。开关变化由 `invalidateStatus()` 显式作废，Folia 侧变更走队列观察者，
     * 这里只是没人注册观察者时的兜底；30s 足够，没必要每 8 秒打两次跨进程查询。
     */
    private const val STATUS_TTL_MS = 30_000L

    private val coverCache = LruCache<String, String>(48)
    /** 远端封面异步拉取：主线程只查缓存，未命中就排队，拉到后让队列缓存失效重拉。 */
    private val coverLoader = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "lite-cover").apply { isDaemon = true }
    }
    private val pendingCovers = Collections.synchronizedSet(HashSet<String>())
    @Volatile private var cachedStatus: Status? = null
    @Volatile private var cachedAt = 0L

    // 队列缓存：Provider 的 notifyChange 是精确的（队列结构、换曲/播放态、特征都各通知一次），
    // 所以有观察者时基本不用重查；TTL 只是「观察者没注册」时的兜底。
    private val cacheLock = Any()
    private var cachedQueue: JSONObject? = null
    private var cachedQueueAt = 0L
    @Volatile private var queueRevision = 0L
    private var observer: ContentObserver? = null

    private const val QUEUE_TTL_MS = 2_000L

    /** 队列/播放状态的变更序号：网页拿它判断「要不要重新拉队列」（比逐字段比对省事）。 */
    fun revision(): Long = queueRevision

    /**
     * 跟着联动开关注册/注销 Provider 观察者。
     *
     * 只观察 `content://dev.folia.provider` 子树（`notifyForDescendants = true`）：
     * 队列、now_playing、特征三路变更都会走到这里。回调只把缓存标脏，不做查询——
     * 跨进程读要留给真正需要数据的那一次 `state()`。
     */
    fun syncObserver(ctx: Context, enabled: Boolean) {
        if (!enabled) {
            stopObserver(ctx)
            return
        }
        if (observer != null) return
        val app = ctx.applicationContext
        val created = object : ContentObserver(Handler(Looper.getMainLooper())) {
            override fun onChange(selfChange: Boolean, uri: Uri?) {
                /*
                 * Folia 会对 `profile/{trackId}` 的每一次分析完成发通知——后台一口气分析几十首时，
                 * 这就是几十次回调。Lite 的队列根本没变，但这些回调以前都会把队列缓存作废、
                 * foliaRev +1，网页于是拉一次带十几张 base64 封面的完整状态，纯属白烧 CPU。
                 * 只认队列与播放结构的通知；profile 由 BeatClock 自己按 8s 重试。
                 */
                val path = uri?.pathSegments?.firstOrNull()
                if (path != null && path !in setOf("queue", "now_playing", "link_status")) return
                synchronized(cacheLock) {
                    cachedQueue = null
                    cachedQueueAt = 0L
                    queueRevision += 1
                }
                // 不在这里作废联动状态：开关切换不会触发 Provider 的 notifyChange，
                // 队列每变一次就重查一遍状态（link_status + ping）纯属白跑，
                // 表现就是「连接不稳、延迟高」。状态有自己的 TTL，开关动作另有显式作废。
            }
        }
        val ok = runCatching { app.contentResolver.registerContentObserver(BASE, true, created) }
            .isSuccess
        if (ok) observer = created
    }

    private fun stopObserver(ctx: Context) {
        val current = observer ?: return
        observer = null
        runCatching { ctx.applicationContext.contentResolver.unregisterContentObserver(current) }
        synchronized(cacheLock) {
            cachedQueue = null
            cachedQueueAt = 0L
            queueRevision += 1
        }
    }

    data class Status(
        val installed: Boolean,
        val switchOn: Boolean,
        val foliaSwitchOn: Boolean,
        val signatureOk: Boolean,
        val version: String,
        val error: String,
    ) {
        /** 专属模式：两端都必须开，且确实能读到对方的数据。 */
        val exclusive: Boolean get() = installed && switchOn && foliaSwitchOn && signatureOk

        val label: String
            get() = when {
                !installed -> com.folialite.NativeTexts.foliaNotInstalled()
                !switchOn -> com.folialite.NativeTexts.foliaOff()
                !foliaSwitchOn -> com.folialite.NativeTexts.foliaLinkOff()
                !signatureOk -> com.folialite.NativeTexts.foliaSignatureMismatch()
                else -> com.folialite.NativeTexts.foliaDedicatedRemote()
            }
    }

    fun isInstalled(ctx: Context): Boolean = runCatching {
        ctx.packageManager.getPackageInfo(PACKAGE, 0)
        true
    }.getOrDefault(false)

    /** 开关变更后立刻让缓存失效，下一次 state() 马上给出新结论。 */
    fun invalidateStatus() {
        cachedStatus = null
        cachedAt = 0L
    }

    /**
     * 联动状态。
     *
     * 三步：装没装 → 本机开没开 → 对方开没开、能不能读。
     * 「能不能读」用一次轻量 query 探测（`queue` 的 0 行也算成功），
     * 用来区分「对方关了」和「签名不对」——这两种在界面上该给不同提示。
     */
    fun status(ctx: Context): Status {
        val now = SystemClock.elapsedRealtime()
        cachedStatus?.let { if (now - cachedAt < STATUS_TTL_MS) return it }

        val switchOn = Prefs.foliaLinkEnabled
        if (!isInstalled(ctx)) {
            return Status(false, switchOn, false, false, "", "")
                .also { cachedStatus = it; cachedAt = now }
        }

        val link = runCatching { queryOne(ctx, BASE.buildUpon().appendPath("link_status").build()) }
        val row = link.getOrNull()
        val foliaOn = row?.optInt("enabled", 0) == 1
        val version = row?.optString("version").orEmpty()
        var error = link.exceptionOrNull()?.message.orEmpty()

        var signatureOk = false
        // 只要对方开着联动就探测一次能否读：`signatureOk` 表示「真实可读」，
        // 不该因为本机自己的遥控开关没开就误判成签名不一致（智能动感会因此拿不到表）。
        // 探测走 `ping`：一行、不解码封面。以前拿 `queue` 试，等于每 8 秒
        // 白转十几张专辑图，既拖延迟也发热。
        if (foliaOn) {
            signatureOk = probeRead(ctx, "ping")
            if (!signatureOk) {
                // 旧版 Folia 没有 `ping`：退回 `profile` 空查询——同样一行、不碰封面。
                // 只有版本落后时才会走到这里，不是常态路径。
                signatureOk = probeRead(ctx, "profile")
            }
            if (!signatureOk) error = com.folialite.NativeTexts.foliaNoReadPermission()
        }

        val status = Status(true, switchOn, foliaOn, signatureOk, version, error)
        cachedStatus = status
        cachedAt = now
        return status
    }

    /**
     * 一次「能不能读」的探测：拿到游标就算通（0 行也算）。
     *
     * 不抛异常回 false，也不在这里区分「对方关了」与「签名不符」——调用方只看能不能读；
     * `link_status` 已经单独给了开关状态。
     */
    private fun probeRead(ctx: Context, path: String): Boolean = runCatching {
        ctx.contentResolver.query(
            BASE.buildUpon().appendPath(path).build(), null, null, null, null,
        )?.use { true } ?: false
    }.getOrDefault(false)

    /** Folia DSP 旁路算出的真实频谱帧，数值 0..1（12 段 + 三个标量）。 */
    data class RealtimeSpectrum(
        val bands: FloatArray,
        val bass: Float,
        val mid: Float,
        val treble: Float,
        val rms: Float,
        val beatEnvelope: Float,
        val sectionLevel: Float,
        val beat: Boolean,
        val playing: Boolean,
        val positionMs: Long,
    )

    @Volatile private var cachedRealtime: RealtimeSpectrum? = null
    @Volatile private var cachedRealtimeAt = 0L

    /**
     * 取一帧真实频谱。
     *
     * 主界面 / 悬浮窗 / 锁屏各有一份 WebView，它们可能同时来取；40ms 内的请求共用同一帧，
     * 既省 Binder，也保证几块画面看到的是同一刻的声音。Folia 侧没人读 4 秒会自动关掉取样。
     */
    fun realtimeSpectrum(ctx: Context): RealtimeSpectrum? {
        val cached = cachedRealtime
        if (cached != null && SystemClock.elapsedRealtime() - cachedRealtimeAt < 40L) return cached
        val bundle = runCatching { ctx.contentResolver.call(BASE, "realtime", null, null) }.getOrNull()
            ?: return null
        if (!bundle.getBoolean("ok", false)) return null
        val frame = RealtimeSpectrum(
            bands = bundle.getFloatArray("bands") ?: FloatArray(12),
            bass = bundle.getFloat("bass", 0f),
            mid = bundle.getFloat("mid", 0f),
            treble = bundle.getFloat("treble", 0f),
            rms = bundle.getFloat("rms", 0f),
            beatEnvelope = bundle.getFloat("beatEnvelope", 0f),
            sectionLevel = bundle.getFloat("sectionLevel", -1f),
            beat = bundle.getBoolean("beat", false),
            playing = bundle.getBoolean("playing", false),
            positionMs = bundle.getLong("position", 0L),
        )
        cachedRealtime = frame
        cachedRealtimeAt = SystemClock.elapsedRealtime()
        return frame
    }

    /** 真实播放队列，形状与 [PlaybackQueue.snapshot] 一致，前端不用改。 */
    fun queueSnapshot(ctx: Context): JSONObject? {
        val now = SystemClock.elapsedRealtime()
        synchronized(cacheLock) {
            // 有观察者时缓存只由 notifyChange 失效（精确）；没有观察者才用 TTL 兜底。
            cachedQueue?.let { if (observer != null || now - cachedQueueAt < QUEUE_TTL_MS) return it }
        }
        val rows = runCatching {
            queryAll(ctx, BASE.buildUpon().appendPath("queue").build())
        }.getOrNull() ?: return null

        val cursorIndex = rows.indexOfFirst { it.optInt("is_current", 0) == 1 }.coerceAtLeast(0)
        val entries = JSONArray()
        rows.forEachIndexed { index, row ->
            entries.put(
                JSONObject().apply {
                    put("key", row.optString("track_id"))
                    put("title", row.optString("title"))
                    put("artist", row.optString("artist"))
                    put("album", row.optString("album"))
                    put("duration", row.optLong("duration_ms"))
                    put("packageName", PACKAGE)
                    // 封面优先用 Folia 已经解码好的 base64：本地专辑图的 content:// URI
                    // Lite 没有读媒体库的权限，自己开只会抛 SecurityException。
                    // 远端 URL 仍交给下面的异步拉取；其余（本地 URI 但没带图）直接跳过，
                    // 免得每条队列都去开一次必然失败的流。
                    val embedded = row.optString("cover_b64")
                    if (embedded.isNotBlank()) {
                        put("cover", embedded)
                    } else if (index in (cursorIndex - 8)..(cursorIndex + 8)) {
                        coverDataUrl(ctx, row.optString("cover_uri"))?.let { put("cover", it) }
                    }
                },
            )
        }
        val result = JSONObject()
            .put("entries", entries)
            .put("cursor", cursorIndex)
            .put("error", "")
        synchronized(cacheLock) {
            cachedQueue = result
            cachedQueueAt = SystemClock.elapsedRealtime()
        }
        return result
    }

    fun nowPlaying(ctx: Context): JSONObject? =
        runCatching { queryOne(ctx, BASE.buildUpon().appendPath("now_playing").build()) }.getOrNull()

    /** 当前曲的智能动感静态特征（BPM / 拍网格 / 鼓点 / 人声 / 段落）。 */
    fun featuresJson(ctx: Context, trackId: String): String? {
        if (trackId.isBlank()) return null
        val uri = BASE.buildUpon().appendPath("profile").appendPath(trackId).build()
        val row = runCatching { queryOne(ctx, uri) }.getOrNull() ?: return null
        return JSONObject().apply {
            put("trackId", row.optString("track_id"))
            put("title", row.optString("title"))
            put("artist", row.optString("artist"))
            put("bpm", row.optDouble("bpm", 0.0))
            put("beatGrid", safeArray(row.optString("beat_grid")))
            put("downbeats", safeArray(row.optString("downbeats")))
            put("drumHits", safeArray(row.optString("drum_hits")))
            put("vocalRanges", safeArray(row.optString("vocal_ranges")))
            put("vocalEnergy", safeArray(row.optString("vocal_energy")))
            put("sections", safeArray(row.optString("sections")))
            put("bassActive", row.optInt("bass_active", 0) == 1)
            put("status", row.optString("status"))
            put("beatSource", row.optString("beat_source"))
            put("beatMeter", row.optInt("beat_meter", 0))
            put("beatConfidence", row.optDouble("beat_confidence", 0.0))
            put("updatedAt", row.optLong("updated_at", 0L))
        }.toString()
    }

    /**
     * 按「歌名 + 歌手（+ 专辑 + 时长）」取节拍表，给智能动感的拍点时钟用。
     *
     * 为什么不复用 [featuresJson] 的 `profile/{id}`：Lite 手上只有系统媒体会话给的
     * 标题/歌手，没有 Folia 的 stableId；Provider 的 `profile?title=…` 那条查询就是为
     * 这种调用方准备的（两端用同一套歌曲身份，不靠歌名模糊匹配兜底）。
     *
     * 只回节拍与鼓点：这一段每换一首歌都要过一次桥，人声/段落那些留给需要时再取。
     *
     * 拍点表可能为空但鼓点表有值（两个分析链互相独立：节拍模型没跑出来时，
     * 重型分离出的鼓点仍然可用——仿真鼓面这类效果本来就只要鼓点）。
     * 所以这里不做「没拍点就返回 null」的裁剪，交给调用方分别判断。
     */
    fun beatsJson(ctx: Context, title: String, artist: String, album: String, durationMs: Long): String? {
        if (title.isBlank() && artist.isBlank()) return null
        // 智能动感不要求 Lite 的「专属遥控器」开关也打开：只要 Folia 那侧开着联动、
        // 签名对得上、确实读得到，就应该能取节拍表。否则用户只开智能动感时会一直
        // 看到「读不到拍点」，而队列其实完全正常。
        val link = status(ctx)
        if (!link.installed || !link.foliaSwitchOn || !link.signatureOk) return null
        val uri = BASE.buildUpon()
            .appendPath("profile")
            .appendQueryParameter("title", title)
            .appendQueryParameter("artist", artist)
            .appendQueryParameter("album", album)
            .appendQueryParameter("duration_ms", durationMs.coerceAtLeast(0L).toString())
            .build()
        val row = runCatching { queryOne(ctx, uri) }.getOrNull() ?: return null
        val beats = safeArray(row.optString("beat_grid"))
        return JSONObject().apply {
            put("trackId", row.optString("track_id"))
            put("title", row.optString("title"))
            put("artist", row.optString("artist"))
            put("bpm", row.optDouble("bpm", 0.0))
            put("beats", beats)
            put("downbeats", safeArray(row.optString("downbeats")))
            put("drumHits", safeArray(row.optString("drum_hits")))
            put("sections", safeArray(row.optString("sections")))
            // 每个歌词样式特有的动感效果读的是 musicEnvelope 的十八条曲线；
            // Folia 没存整份曲线，但这三样足够在原生侧合成一份可用的近似
            // （人声能量、低音是否活跃、以及按 kick/snare/hat 分类的鼓点）。
            put("vocalEnergy", safeArray(row.optString("vocal_energy")))
            put("bassActive", row.optInt("bass_active", 0) == 1)
            put("durationMs", row.optLong("duration_ms", 0L))
            put("beatSource", row.optString("beat_source"))
            put("beatMeter", row.optInt("beat_meter", 0))
            put("beatConfidence", row.optDouble("beat_confidence", 0.0))
        }.toString()
    }

    /** 遥控：只用于队列操作；播放/暂停/上一首/下一首仍走 MediaSession。 */
    fun call(ctx: Context, method: String, arg: String?, extras: Bundle? = null): Bundle? =
        runCatching { ctx.contentResolver.call(BASE, method, arg, extras) }.getOrNull()

    fun selectTrack(ctx: Context, trackId: String): Boolean {
        val out = call(ctx, "select_track", trackId) ?: return false
        return out.getBoolean("ok", false)
    }

    /**
     * 打乱 Folia 的队列。
     *
     * 顺序怎么排由 Folia 的 `QueueController.shuffle()` 决定（当前曲保持原位）；
     * 这里只负责发起，然后主动作废一次队列缓存——`notifyChange` 有时会晚几十毫秒，
     * 界面要能立刻看到新顺序。
     */
    fun shuffleQueue(ctx: Context): Boolean {
        val out = call(ctx, "shuffle_queue", null) ?: return false
        if (!out.getBoolean("ok", false)) return false
        synchronized(cacheLock) {
            cachedQueue = null
            cachedQueueAt = 0L
            queueRevision += 1
        }
        return true
    }

    // ---- 内部 --------------------------------------------------------------

    private fun queryOne(ctx: Context, uri: Uri): JSONObject? =
        ctx.contentResolver.query(uri, null, null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) cursor.rowToJson() else null
        }

    private fun queryAll(ctx: Context, uri: Uri): List<JSONObject> =
        ctx.contentResolver.query(uri, null, null, null, null)?.use { cursor ->
            buildList {
                while (cursor.moveToNext()) add(cursor.rowToJson())
            }
        } ?: emptyList()

    private fun Cursor.rowToJson(): JSONObject = JSONObject().apply {
        for (i in 0 until columnCount) {
            val name = getColumnName(i)
            when (getType(i)) {
                Cursor.FIELD_TYPE_NULL -> put(name, JSONObject.NULL)
                Cursor.FIELD_TYPE_INTEGER -> put(name, getLong(i))
                Cursor.FIELD_TYPE_FLOAT -> put(name, getDouble(i))
                Cursor.FIELD_TYPE_BLOB -> Unit
                else -> put(name, getString(i))
            }
        }
    }

    private fun safeArray(raw: String): JSONArray =
        runCatching { JSONArray(raw) }.getOrDefault(JSONArray())

    /**
     * 封面转 data URL，给 WebView 直接用。
     *
     * 本地专辑封面 Folia 已经解码好放在 `cover_b64` 里（它才有 `READ_MEDIA_AUDIO`）；
     * 远端封面（http/https）在这里异步拉：主线程只查缓存，未命中就排进单线程队列，
     * 拉到后让队列缓存失效，下一次 state() 自然带上。绝不在主线程做网络或解码。
     */
    private fun coverDataUrl(ctx: Context, raw: String): String? {
        if (raw.isBlank()) return null
        synchronized(coverCache) { coverCache.get(raw) }?.let { return it }
        if (raw.startsWith("http://", true) || raw.startsWith("https://", true)) {
            if (!pendingCovers.add(raw)) return null
            coverLoader.execute {
                val url = runCatching { fetchRemoteCover(raw) }.getOrNull()
                if (url != null) {
                    synchronized(coverCache) { coverCache.put(raw, url) }
                    synchronized(cacheLock) {
                        cachedQueue = null
                        cachedQueueAt = 0L
                        queueRevision += 1
                    }
                }
                pendingCovers.remove(raw)
            }
            return null
        }
        // content:// 与 file:// 只有 Folia 读得到（Lite 没有媒体库权限）。
        // 不再逐条尝试打开：每条都会抛 SecurityException，几十条叠起来就是一次明显卡顿。
        // 这一类封面由 Folia 侧转成 `cover_b64` 随队列一起下发。
        return null
    }

    private fun fetchRemoteCover(raw: String): String? {
        val connection = (URL(raw).openConnection() as HttpURLConnection).apply {
            connectTimeout = 2500
            readTimeout = 2500
            instanceFollowRedirects = true
            setRequestProperty("User-Agent", "FoliaLite/1.2")
        }
        return try {
            if (connection.responseCode !in 200..299) return null
            connection.inputStream.use { decodeCoverBytes(it.readBytes()) }
        } finally {
            connection.disconnect()
        }
    }

    private fun decodeCoverBytes(bytes: ByteArray?): String? {
        if (bytes == null || bytes.isEmpty() || bytes.size > 6_000_000) return null
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sample = 1
        while (bounds.outWidth / (sample * 2) >= 360) sample *= 2
        val bitmap = BitmapFactory.decodeByteArray(
            bytes,
            0,
            bytes.size,
            BitmapFactory.Options().apply { inSampleSize = sample },
        ) ?: return null
        val scaled = scale(bitmap, 360)
        val out = ByteArrayOutputStream()
        scaled.compress(Bitmap.CompressFormat.JPEG, 82, out)
        return "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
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
}
