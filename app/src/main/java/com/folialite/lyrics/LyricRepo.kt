package com.folialite.lyrics

import android.content.Context
import android.icu.text.Transliterator
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import com.folialite.AiClient
import com.folialite.LyricApi
import com.folialite.Prefs
import com.folialite.media.MediaRepo
import com.folialite.media.Track
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * 歌词匹配中枢：换歌触发自动匹配（会话内三种格式优先，其次在线平台），
 * 手动匹配的结果按歌曲记住；解析与缓存都在原生侧。
 */
object LyricRepo {
    private const val MAX_CACHE_BYTES = 2L * 1024 * 1024 * 1024
    private val pool = Executors.newFixedThreadPool(3)
    private val listeners = CopyOnWriteArraySet<() -> Unit>()
    private var appContext: Context? = null
    private var trackListener: (() -> Unit)? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private var pendingClear: Runnable? = null
    private var lastMatchAt = 0L
    private var pendingTrack: Track? = null

    @Volatile var doc: LyricDoc? = null
        private set
    @Volatile var revision: Int = 0

    /** 过滤规则（网页通过 bridge.setLyricFilter 推过来）。 */
    @Volatile private var filterSettings = LyricFilterSettings()

    /** 过滤之前的文档；doc 永远是它套上规则之后的那份。 */
    private var rawDoc: LyricDoc? = null
        private set
    @Volatile var status: String = "等待播放"
        private set
    @Volatile var manual: Boolean = false
        private set
    @Volatile var matchedKey: String = ""
        private set
    @Volatile var matching: Boolean = false
        private set
    @Volatile var currentTrack: Track? = null
        private set

    private val candidateCache = HashMap<String, LyricCandidate>()
    private val cacheLock = Any()
    // 匹配窗口右侧预览：按候选 id 异步取一份歌词，不改变当前播放的歌词。
    private val previewSeq = AtomicInteger(1)
    private val previewResults = ConcurrentHashMap<Int, String>()
    private val previewCache = HashMap<String, String>()

    fun start(context: Context) {
        appContext = context.applicationContext
        if (trackListener != null) return
        val listener = {
            val track = MediaRepo.current
            if (track == null) {
                // 通知会话在部分 ROM 上会短暂消失再回来；立刻清 matchedKey 会导致同一首歌反复重匹配。
                if (doc != null && pendingClear == null) {
                    val runnable = Runnable {
                        pendingClear = null
                        if (MediaRepo.current == null) {
                            currentTrack = null
                            clear("等待播放")
                        }
                    }
                    pendingClear = runnable
                    mainHandler.postDelayed(runnable, 2600)
                }
            } else {
                pendingClear?.let { mainHandler.removeCallbacks(it) }
                pendingClear = null
                val previous = currentTrack
                currentTrack = track
                // 歌词覆盖只对推送时那一首有效：换歌就清掉锁，让新歌按正常流程匹配。
                if (hostOverrideKey.isNotEmpty() && hostOverrideKey != track.key) hostOverrideKey = ""
                // 换歌就原生查一次精确云缓存；接收模式只等 API，不主动查在线服务。
                if (!LyricApi.isReceiving() || isApiFallbackActive()) {
                    Thread {
                        runCatching { com.folialite.AiCloudCache.prefetchExact(track.title, track.artist) }
                    }.start()
                }
                if (track.key != matchedKey) {
                    val now = SystemClock.elapsedRealtime()
                    if (LyricApi.isReceiving()) {
                        // 接收模式：不主动匹配任何在线平台，只等用户选的那个 API 送歌词。
                        lastMatchAt = now
                        pendingTrack = track
                        matchedKey = track.key
                        doc = null
                        rawDoc = null
                        manual = false
                        matching = true
                        status = LyricTexts.waitingForSource(LyricApi.receiveSource())
                        revision++
                        notifyListeners()
                        if (isApiFallbackActive()) {
                            matchAuto(track)
                        }
                    } else {
                        val sameApp = previous?.packageName == track.packageName
                        val closeDuration = previous == null || previous.durationMs <= 0 || track.durationMs <= 0 ||
                            abs(previous.durationMs - track.durationMs) < 8000
                        // 标题/歌手可能被播放器改成歌词行；同一 App 8 秒内只匹配一次。
                        if (sameApp && now - lastMatchAt < 8000 && closeDuration) {
                            matchedKey = track.key
                        } else {
                            matchAuto(track)
                        }
                    }
                }
            }
        }
        trackListener = listener
        MediaRepo.addListener(listener)
    }

    fun addListener(listener: () -> Unit) {
        listeners.add(listener)
        listener()
    }

    fun removeListener(listener: () -> Unit) {
        listeners.remove(listener)
    }

    private fun notifyListeners() {
        listeners.forEach { runCatching { it() } }
    }

    private fun clear(reason: String) {
        doc = null
        rawDoc = null
        manual = false
        status = reason
        matchedKey = ""
        // 文档没了就不算「远端已套用」：否则 LanLink 的自愈重试会以为这首已经用上电脑歌词，
        // 再也不去重拉，界面就永远停在「没有歌词」的音符上，只能重启 App。
        remoteKey = ""
        hostOverrideKey = ""
        revision++
        notifyListeners()
    }

    /**
     * 被控端（远端）发来的歌词用这个 source 标记：判断「这份是远端锁定的，别被本地匹配盖掉」，
     * 也作为控制端歌词来源显示。LanLink 解析远端歌词时也用它做 sourceOverride。
     */
    const val REMOTE_SOURCE = "被控端"

    /** 被控端：控制端显式「把本机歌词同步到被控端」推来的歌词用这个 source 标记。 */
    private const val HOST_OVERRIDE_SOURCE = "同步覆盖"

    /** FIA 编辑器保存的本地版本；参与显示和手动锁，不参与平台匹配评分。 */
    private const val EDITED_SOURCE = "歌词编辑"

    /** 电脑版下等电脑发歌词最多等这么久，超时就自己匹配（否则切歌太快会一直空着）。 */
    private const val REMOTE_LYRICS_WAIT_MS = 6_000L

    /** 搜索看门狗：这么久还没结果就收掉「匹配中」，别让界面永远转。 */
    private const val SEARCH_WATCHDOG_MS = 20_000L

    /** 上游 AUTO_MATCH_MIN_SCORE：低于它的候选即使是唯一选择也不采用。 */
    private const val AUTO_MATCH_MIN_SCORE = 75

    /** 上游 AUTO_MATCH_SEARCH_LIMIT：每个来源最多看这么多首。 */
    private const val AUTO_MATCH_SEARCH_LIMIT = 10

    /** 上游 MAX_ALBUM_QUERY_LENGTH：搜索词里专辑最多这么长。 */
    private const val MAX_ALBUM_QUERY_LENGTH = 48

    /** 已经锁定为远端歌词的曲目 key（空 = 没有）。 */
    @Volatile private var remoteKey = ""

    /** 被控端：控制端推来的歌词覆盖锁定的曲目 key（空 = 没有覆盖）；本机手动/自动匹配时清掉。 */
    @Volatile private var hostOverrideKey = ""

    /** 这一首是否**真的**已经在用电脑发来的歌词：光有 key 不算，文档被清掉之后要能重拉。 */
    fun remoteApplied(trackKey: String): Boolean =
        remoteKey == trackKey && doc != null

    /**
     * 局域网联动：电脑把它正在显示的歌词整份发过来。
     *
     * 只对当前曲生效；命中后把这首歌锁给远端（[remoteKey]），本地在线匹配的迟到结果不再覆盖。
     * 返回是否真的套上了（调用方据此决定要不要回执/重试）。
     */
    fun applyRemote(context: Context, trackKey: String, result: LyricDoc): Boolean {
        val track = MediaRepo.current ?: return false
        // 模组的 key 可能是空 ref / 平台 id，手机这边是「标题|歌手」兜底出来的：
        // 同一首歌认不出来就当没过，绝不把别的歌的歌词贴上去。
        if (track.key != trackKey && !sameSong(track, result)) return false
        val actualKey = track.key
        currentTrack = track
        remoteKey = actualKey
        matchedKey = actualKey
        pendingTrack = track
        pendingClear?.let { mainHandler.removeCallbacks(it) }
        pendingClear = null
        val applied = setDoc(context, result, actualKey, false)
        return applied && doc?.source == REMOTE_SOURCE
    }

    /**
     * 外部接收源（SuperLyric / LyricInfo）送来的歌词。
     *
     * 只在当前选择的外部接收模式与该来源一致时接受；源变了就丢弃迟到的旧结果。
     */
    fun applyExternal(context: Context, trackKey: String, result: LyricDoc, source: String): Boolean {
        if (LyricApi.receiveSource() != source) return false
        val track = MediaRepo.current ?: return false
        if (track.key != trackKey && !sameSong(track, result)) return false
        val actualKey = track.key
        currentTrack = track
        pendingTrack = track
        pendingClear?.let { mainHandler.removeCallbacks(it) }
        pendingClear = null
        remoteKey = ""
        // 外部接收源接管当前歌词：控制端推来的宿主覆盖作废。
        hostOverrideKey = ""
        matchedKey = actualKey
        val applied = setDoc(context, result, actualKey, false)
        return applied && doc?.source == source
    }

    /**
     * 外部接收源停止：清掉它的歌词。没有通知使用权时继续等 API；
     * 有通知使用权且当前有播放歌曲时退回正常匹配，但仍保留接收端继续监听。
     */
    fun onExternalStopped(source: String) {
        if (LyricApi.receiveSource() != source) return
        val current = doc
        if (current != null && current.source != source) return
        val track = MediaRepo.current
        pendingTrack = track
        hostOverrideKey = ""
        doc = null
        rawDoc = null
        manual = false
        matching = true
        status = LyricTexts.waitingForSource(source)
        matchedKey = track?.key ?: ""
        revision++
        notifyListeners()
        if (isApiFallbackActive()) {
            MediaRepo.current?.let { matchAuto(it) }
        }
    }

    /** 进入接收模式：清掉本地文档，只等选中的 API。 */
    fun onReceiveModeEntered() {
        val track = MediaRepo.current
        pendingClear?.let { mainHandler.removeCallbacks(it) }
        pendingClear = null
        pendingTrack = track
        hostOverrideKey = ""
        doc = null
        rawDoc = null
        manual = false
        matching = true
        status = LyricTexts.waitingForSource(LyricApi.receiveSource())
        matchedKey = track?.key ?: ""
        remoteKey = ""
        revision++
        notifyListeners()
        if (isApiFallbackActive() && track != null) {
            matchAuto(track)
        }
    }

    /** 离开接收模式：恢复 Folia-Lite 自己的歌词匹配。 */
    fun onReceiveModeLeft() {
        val track = MediaRepo.current ?: return
        doc = null
        rawDoc = null
        manual = false
        remoteKey = ""
        hostOverrideKey = ""
        pendingTrack = track
        matchedKey = ""
        matchAuto(track)
    }

    /**
     * 接收模式下的常规匹配兜底：
     * - API 已经送来当前这首的歌词时以 API 为准；
     * - 有通知使用权、能读到正在播放的歌曲，但 API 暂时没有送来歌词时，
     *   允许退回 Folia-Lite 自己的匹配，同时接收端仍继续监听 API，数据一到就接管。
     */
    fun isApiFallbackActive(): Boolean {
        if (!LyricApi.isReceiving()) return false
        val source = LyricApi.receiveSource() ?: return false
        val ctx = appContext ?: return false
        if (MediaRepo.current == null) return false
        if (!MediaRepo.hasNotificationAccess(ctx)) return false
        return doc?.source != source
    }

    /** 标题 + 歌手（都去过空白/大小写）一致就当作同一首，用于宽掉模组 key 的差异。 */
    private fun sameSong(track: Track, doc: LyricDoc): Boolean {
        val artist = track.artist.trim()
        val docArtist = doc.artist.trim()
        val docTitle = doc.title.trim()
        val titles = listOf(track.lookupTitle, track.title)
            .map { it.trim() }
            .filter { it.isNotEmpty() }
        if (docTitle.isEmpty() || titles.none { it.equals(docTitle, ignoreCase = true) }) return false
        return artist.isEmpty() || docArtist.isEmpty() || artist.equals(docArtist, ignoreCase = true)
    }

    /** 联动断开：解除远端锁定，回到自己按歌名/歌手匹配。 */
    fun onLanDisconnected() {
        remoteKey = ""
        val track = MediaRepo.current ?: return
        matchedKey = ""
        matchAuto(track)
    }

    /**
     * 控制端接受开关变化（lan_accept_lyrics）：清远端锁并重新走一遍匹配。
     *
     * 关掉接受时 old 远端歌词不再显示，改回本机在线匹配；打开时若被控端有这一首的歌词，
     * matchAuto 会再次进入「等待电脑发送歌词」并立刻重拉。被控端角色不受影响。
     */
    fun onLanAcceptChanged() {
        remoteKey = ""
        val track = MediaRepo.current ?: return
        if (doc?.source == REMOTE_SOURCE) {
            doc = null
            rawDoc = null
            manual = false
            matching = true
            status = "匹配中…"
            revision++
            notifyListeners()
        }
        matchedKey = ""
        matchAuto(track)
    }

    /** 当前显示的歌词是不是控制端推来的宿主覆盖。 */
    fun hostOverrideActive(): Boolean =
        hostOverrideKey.isNotEmpty() && hostOverrideKey == MediaRepo.current?.key && doc != null

    /**
     * 被控端：控制端显式「把本机歌词同步到被控端」。
     *
     * 与自动匹配不同，这是用户明确操作，直接盖过本机当前歌词并锁定这一首；
     * 之后本机手动换歌词/自动匹配/换歌都会清掉这份覆盖。只对当前曲生效。
     * 返回是否真的套上了。
     */
    fun applyHostSync(context: Context, result: LyricDoc, trackKey: String? = null): Boolean {
        val track = MediaRepo.current ?: return false
        if (!trackKey.isNullOrBlank() && track.key != trackKey && !sameSong(track, result)) return false
        val clean = decodeDoc(result)
        if (clean.lines.isEmpty() || clean.lines.size < 2) return false
        val actualKey = track.key
        pendingClear?.let { mainHandler.removeCallbacks(it) }
        pendingClear = null
        currentTrack = track
        pendingTrack = track
        hostOverrideKey = actualKey
        remoteKey = ""
        matchedKey = actualKey
        rawDoc = clean
        doc = LyricFilter.apply(clean, filterSettings)
        manual = false
        matching = false
        status = if (clean.source.isNotBlank()) "$HOST_OVERRIDE_SOURCE · ${clean.source}" else HOST_OVERRIDE_SOURCE
        revision++
        notifyListeners()
        return true
    }

    /** 被控端：清掉控制端推来的歌词覆盖，回到本机自己的歌词（本机换歌词/切角色/关闭服务时也会清）。 */
    fun clearHostSync(context: Context) {
        val wasOverride = hostOverrideKey.isNotEmpty()
        hostOverrideKey = ""
        if (!wasOverride) return
        val track = MediaRepo.current
        doc = null
        rawDoc = null
        manual = false
        matchedKey = ""
        pendingTrack = track
        matching = track != null
        status = if (track == null) "等待播放" else "匹配中…"
        revision++
        notifyListeners()
        if (track != null) matchAuto(track)
    }

    /* ------------------------------------------------------------ 线上歌词文档（秒） */

    private fun toWireLines(lines: List<LyricLine>): JSONArray = JSONArray().apply {
        lines.forEach { line ->
            put(
                JSONObject().apply {
                    put("s", line.startMs / 1000.0)
                    put("e", line.endMs / 1000.0)
                    put("t", line.text)
                    line.translation?.let { put("tr", it) }
                    line.romanization?.let { put("ro", it) }
                    if (line.words.size > 1) {
                        put(
                            "w",
                            JSONArray().apply {
                                line.words.forEach { word ->
                                    put(
                                        JSONObject().apply {
                                            put("t", word.text)
                                            put("s", word.startMs / 1000.0)
                                            put("e", word.endMs / 1000.0)
                                        },
                                    )
                                }
                            },
                        )
                    }
                },
            )
        }
    }

    /**
     * 当前歌词文档的线上形状：{key,title,artist,source,lines:[{s,e,t,tr?,ro?,w?:[{t,s,e}]}]}。
     *
     * 时间统一用秒（与 PC 模组 / 旧 LanLink 的 /api/lyrics 一致）；key 是宿主曲目原始 key
     * （控制端本机 key 带 "lan:" 前缀，回推时去掉）。被控端 /api/lyrics 与 lanPushLyrics 共用。
     */
    fun wireDocJson(trackKey: String? = null): JSONObject {
        val currentDoc = doc
        val rawKey = (trackKey ?: currentTrack?.key ?: MediaRepo.current?.key ?: "").removePrefix("lan:")
        return JSONObject().apply {
            put("rev", revision)
            put("key", rawKey)
            put("title", currentDoc?.title?.takeIf { it.isNotBlank() } ?: currentTrack?.title.orEmpty())
            put("artist", currentDoc?.artist?.takeIf { it.isNotBlank() } ?: currentTrack?.artist.orEmpty())
            put("source", currentDoc?.source ?: "")
            put("wordLevel", currentDoc?.wordLevel ?: false)
            put("lines", if (currentDoc == null) JSONArray() else toWireLines(currentDoc.lines))
        }
    }

    /**
     * 解析线上歌词文档（秒）为 [LyricDoc]；兼容毫秒（若时间值明显是毫秒则按毫秒处理）。
     * 被控端 setLyrics 与 LanLink 拉取宿主歌词共用。
     */
    fun parseWireDoc(json: JSONObject, sourceOverride: String? = null): LyricDoc? {
        val items = json.optJSONArray("lines") ?: return null
        if (items.length() == 0) return null
        var maxTime = 0.0
        for (index in 0 until items.length()) {
            val item = items.optJSONObject(index) ?: continue
            maxTime = maxOf(maxTime, item.optDouble("s", 0.0), item.optDouble("e", 0.0))
            val words = item.optJSONArray("w") ?: continue
            for (wordIndex in 0 until words.length()) {
                val word = words.optJSONObject(wordIndex) ?: continue
                maxTime = maxOf(maxTime, word.optDouble("s", 0.0), word.optDouble("e", 0.0))
            }
        }
        // 秒为单位时正常歌曲不超过几分钟；毫秒为单位时随便一首歌都远大于 6000。
        val millis = maxTime > 6000.0
        fun toMs(value: Double): Long = if (millis) value.toLong() else (value * 1000).toLong()
        val lines = ArrayList<LyricLine>(items.length())
        for (index in 0 until items.length()) {
            val item = items.optJSONObject(index) ?: continue
            val wordsJson = item.optJSONArray("w")
            val words = ArrayList<LyricWord>()
            if (wordsJson != null) {
                for (wordIndex in 0 until wordsJson.length()) {
                    val word = wordsJson.optJSONObject(wordIndex) ?: continue
                    words.add(
                        LyricWord(
                            text = word.optString("t"),
                            startMs = toMs(word.optDouble("s", 0.0)),
                            endMs = toMs(word.optDouble("e", 0.0)),
                        ),
                    )
                }
            }
            lines.add(
                LyricLine(
                    text = item.optString("t"),
                    startMs = toMs(item.optDouble("s", 0.0)),
                    endMs = toMs(item.optDouble("e", 0.0)),
                    translation = item.optString("tr").takeIf { it.isNotBlank() },
                    romanization = item.optString("ro").takeIf { it.isNotBlank() },
                    words = words,
                ),
            )
        }
        if (lines.isEmpty()) return null
        val source = sourceOverride?.takeIf { it.isNotBlank() }
            ?: json.optString("source").takeIf { it.isNotBlank() }
            ?: "推送歌词"
        return LyricDoc(
            source = source,
            title = json.optString("title"),
            artist = json.optString("artist"),
            lines = lines,
        )
    }

    private fun matchAuto(track: Track) {
        if (LyricApi.isReceiving() && !isApiFallbackActive()) {
            // 收到外部模式时即使有重试/手动触发，也不去请求任何在线平台。
            pendingTrack = track
            matchedKey = track.key
            if (doc == null) {
                matching = true
                status = LyricTexts.waitingForSource(LyricApi.receiveSource())
                revision++
                notifyListeners()
            }
            return
        }
        val ctx = appContext ?: return
        // 控制端且「接受歌词」：歌词由被控端整份发过来（就是它屏幕上那份），比按歌名/歌手搜准，
        // 所以这里先亮一个「等待被控端」的状态，等 applyRemote 送文档。
        // 只对「被控端发来的曲目」这样等：被控端没在放时手机自己的播放器要照常匹配。
        // 被控端暂时没有这首的歌词（lines<=1）也先等约 6 秒——它可能稍后才匹配到；
        // 超时后本机在线匹配，之后被控端补到歌词会再切回被控端的（applyRemote 优先于本地结果）。
        // 关掉「接受歌词」后 Prefs.lanAcceptLyrics=false，这里不等待，直接本机匹配。
        if (Prefs.lanAcceptLyrics && com.folialite.lan.LanLink.connected && track.key.startsWith("lan:")) {
            lastMatchAt = SystemClock.elapsedRealtime()
            pendingTrack = track
            matchedKey = track.key
            doc = null
            manual = false
            matching = true
            status = "等待被控端发送歌词…"
            revision++
            notifyListeners()
            // 别等下一轮自愈：让轮询线程立刻重拉一次（很多时候文档就躺在被控端上）。
            if (com.folialite.lan.LanLink.hasRemoteLyricsFor(track.key)) {
                com.folialite.lan.LanLink.requestLyricsNow()
            }
            // 被控端没有歌词（纯音乐、没匹配上）、或者切歌太快把推送吞了：约 6 秒还没等到就自己匹配。
            val waitingKey = track.key
            mainHandler.postDelayed({
                if (remoteKey != waitingKey && MediaRepo.current?.key == waitingKey) {
                    status = "匹配中…"
                    notifyListeners()
                    matchAutoLocal(track)
                }
            }, REMOTE_LYRICS_WAIT_MS)
            return
        }
        matchAutoLocal(track)
    }

    /** 本机按歌名/歌手匹配（原来的逻辑）。局域网「等待电脑」超时后也走这里兜底。 */
    private fun matchAutoLocal(track: Track) {
        val ctx = appContext ?: return
        // 本机自动匹配开始：清掉控制端推来的歌词覆盖（本机换歌词优先）。
        hostOverrideKey = ""
        lastMatchAt = SystemClock.elapsedRealtime()
        pendingTrack = track
        matchedKey = track.key
        // 用户在 FIA 里保存过的版本优先于在线匹配和旧的手动候选；它是本地编辑，离线也能用。
        readEdited(track.key)?.let { edited ->
            if (setDoc(ctx, edited, track.key, true)) return
        }
        val saved = manualFor(track.key)
        if (saved != null) {
            manual = true
            status = "匹配中…"
            notifyListeners()
            pool.execute {
                val candidate = saved
                val result = fetchCandidate(ctx, candidate)
                if (result != null) {
                    setDoc(ctx, result, track.key, true)
                } else {
                    // 离线时手动匹配的候选抓不到：先用手动匹配写过的那份磁盘缓存。
                    val cached = readCache(ctx, track)
                    if (cached != null) {
                        setDoc(ctx, cached, track.key, true)
                    } else {
                        clearManual(ctx)
                        autoSearch(track)
                    }
                }
            }
            return
        }
        autoSearch(track)
    }

    private fun autoSearch(track: Track) {
        val ctx = appContext ?: return
        manual = false
        matching = true
        val aiEligible = aiLyricEligible(track)
        // AI 平台在通知到达时就显示 AI 状态，不能先显示普通匹配再等 AI。
        status = if (aiEligible) "AI 正在挑选歌词…" else "匹配中…"
        doc = null
        revision++
        notifyListeners()
        /*
         * 看门狗：某个源一直不返回（或 AI 请求没完）时，状态会永远停在「匹配中」。
         * 20 秒还没结果就改成「未找到歌词」，用户能看见、也能点重试，不再假装还在转。
         */
        val watchdogKey = track.key
        mainHandler.postDelayed({
            if (matching && doc == null && matchedKey == watchdogKey) {
                matching = false
                status = "未找到歌词，点重试或手动匹配"
                revision++
                notifyListeners()
            }
        }, SEARCH_WATCHDOG_MS)
        pool.execute {
            // 1. 会话报了能核对平台的曲库 id：先按 id 直接取，标题/歌手被直播歌词改掉也不影响。
            //    精确路径失败（无歌词、接口失败）才继续走缓存和关键词。
            val exact = exactCandidateFor(track)
            if (exact != null) {
                val exactDoc = fetchCandidate(ctx, exact)
                if (exactDoc != null && exactDoc.lines.size >= 2) {
                    setDoc(ctx, exactDoc, track.key, false)
                    return@execute
                }
            }
            // 2. 本地缓存：逐字的直接用；逐行的先留着，继续找有没有逐字的在线歌词。
            // AI 平台不能在这里直接“匹配成功”，否则会先闪成功再等 AI。
            var fallback: LyricDoc? = null
            // 缓存命中就直接用，不再联网；在线只负责没有缓存的新歌。
            readCache(ctx, track)?.let { cached ->
                setDoc(ctx, cached, track.key, false)
                return@execute
            }
            // 3. 在线平台：用时长的先试；先拿到的逐字歌词直接胜出，逐行的留作兜底。
            val query = buildLyricSearchQuery(track.title, track.artist, track.album)
            val results = ArrayList(searchAll(track, query))

            // AI 歌词匹配：只对用户勾选的视频/媒体平台生效，先让 AI 清洗标题再让 AI 从候选里挑。
            if (aiEligible) {
                val cleaned = aiExtractTrack(track)
                if (cleaned.notSong) {
                    if (isStillCurrentTrack(track.key)) {
                        status = "这个不是歌曲，无法匹配"
                        matching = false
                        revision++
                        notifyListeners()
                    }
                    return@execute
                }
                val searchTrack = cleaned.track ?: track
                val aiQuery = buildLyricSearchQuery(searchTrack.title, searchTrack.artist, searchTrack.album)
                if (aiQuery.isNotBlank() && aiQuery != query) {
                    results.addAll(searchAll(searchTrack, aiQuery))
                }
                val aiCandidate = aiChooseCandidate(searchTrack, results)
                if (aiCandidate != null) {
                    val aiDoc = fetchCandidate(ctx, aiCandidate)
                    if (aiDoc != null && aiDoc.lines.size >= 2) {
                        setDoc(ctx, aiDoc, track.key, false)
                        return@execute
                    }
                }
                status = "匹配中…"
                notifyListeners()
            }

            if (results.isEmpty()) {
                // 离线时在线搜索全失败：磁盘里哪怕只有逐行缓存也要用，不能直接当没找到。
                val cached = fallback
                if (cached != null) {
                    setDoc(ctx, cached, track.key, false)
                    return@execute
                }
                if (isStillCurrentTrack(track.key)) {
                    status = "未找到歌词"
                    matching = false
                    revision++
                    notifyListeners()
                }
                return@execute
            }
            /*
             * 与上游 autoMatchBestLyric 一致：每个来源先按分数取最高的一首（上游 selectBestCandidate），
             * 不可信（标题没对上、或歌手/专辑都没对上）或者低于 75 分，这个来源整个跳过；
             * 然后所有来源的候选按分数排，同分时逐字优先。
             */
            val sourceOrder = listOf("网易云音乐", "QQ 音乐", "酷狗音乐", "酷我音乐", "汽水音乐", "LRCLIB")
            val grouped = results.filter { it.title.isNotBlank() }.groupBy { it.source }
            val orderedSources = sourceOrder.filter { grouped.containsKey(it) } +
                grouped.keys.filter { it !in sourceOrder }
            val scored = orderedSources.mapNotNull { source ->
                val best = (grouped[source] ?: emptyList())
                    .map { it to matchScore(it, track) }
                    .sortedByDescending { it.second.score }
                    .firstOrNull()
                    ?: return@mapNotNull null
                if (best.second.reliable && best.second.score >= AUTO_MATCH_MIN_SCORE) best else null
            }.sortedWith(
                compareByDescending<Pair<LyricCandidate, MatchScore>> { it.second.score }
                    .thenByDescending { it.first.wordLevel },
            )
            val ranked = scored
            if (ranked.isEmpty()) {
                status = "未找到歌词"
                matching = false
                revision++
                notifyListeners()
                return@execute
            }
            val topScore = ranked.first().second.score
            var bestResult: LyricDoc? = null
            var bestResultScore = -1
            for ((candidate, match) in ranked) {
                val result = fetchCandidate(ctx, candidate) ?: continue
                if (result.lines.size < 2) continue
                // 逐字结果只有在它属于最高分那一档时才直接采用；低分逐字先留着，继续找更高分的。
                if (result.wordLevel && match.score == topScore) {
                    setDoc(ctx, result, track.key, false)
                    return@execute
                }
                if (match.score > bestResultScore) {
                    bestResult = result
                    bestResultScore = match.score
                }
            }
            val picked = bestResult
            if (picked != null) {
                setDoc(ctx, picked, track.key, false)
                return@execute
            }
            status = "未找到歌词"
            matching = false
            revision++
            notifyListeners()
        }
    }

    /**
     * 搜索词构造，与上游 `utils/lyrics/searchQuery.ts` 一致：
     * `标题 - 歌手 - 专辑`；标题里如果已经带「歌手 - 歌名」前缀，就去掉重复的歌手；
     * 专辑太长时先摘掉目录注释（※…、「歌：」这类）再截到 48 字。
     */
    private fun normalizeArtistIdentity(value: String): String = normalize(value).replace(Regex("\\s+"), "")

    private fun normalizeSongTitleForLyricSearch(title: String?, artist: String?): String {
        val trimmedTitle = title?.trim().orEmpty()
        val trimmedArtist = artist?.trim().orEmpty()
        if (trimmedTitle.isEmpty() || trimmedArtist.isEmpty()) return trimmedTitle
        val separator = Regex("^(.+?)\\s+-\\s+(.+)$").find(trimmedTitle) ?: return trimmedTitle
        return if (normalizeArtistIdentity(separator.groupValues[1]) == normalizeArtistIdentity(trimmedArtist)) {
            separator.groupValues[2].trim()
        } else {
            trimmedTitle
        }
    }

    private fun normalizeAlbumForLyricSearch(album: String?): String? {
        val trimmed = album?.trim().orEmpty()
        if (trimmed.isEmpty()) return null
        if (trimmed.length <= MAX_ALBUM_QUERY_LENGTH) return trimmed
        val compact = trimmed
            .replace(Regex("\\s*※.*$"), "")
            .replace(Regex("\\s*(歌|歌唱|アーティスト|Artist)\\s*[:：]?\\s*.+$", RegexOption.IGNORE_CASE), "")
            .trim()
        return if (compact.length <= MAX_ALBUM_QUERY_LENGTH) compact else compact.take(MAX_ALBUM_QUERY_LENGTH).trim()
    }

    private fun buildLyricSearchQuery(title: String?, artist: String?, album: String?): String =
        listOf(normalizeSongTitleForLyricSearch(title, artist), artist?.trim(), normalizeAlbumForLyricSearch(album))
            .filter { !it.isNullOrBlank() }
            .joinToString(" - ")

    private fun searchAll(track: Track, query: String): List<LyricCandidate> {
        val sources = listOf<OnlineLyricSource>(
            NeteaseSource(),
            QqSource(),
            KugouSource(),
            KuwoSource(),
            QishuiSource(),
            LrclibSource(),
        )
        val perSource = ConcurrentHashMap<String, List<LyricCandidate>>()
        val tasks = sources.map { source ->
            Thread {
                runCatching {
                    // 上游每个来源先按分数排序、只留前 10 首（AUTO_MATCH_SEARCH_LIMIT）再挑最优。
                    perSource[source.id] = source.search(query, track.durationMs)
                        .map { it to matchScore(it, track).score }
                        .sortedByDescending { it.second }
                        .take(AUTO_MATCH_SEARCH_LIMIT)
                        .map { it.first }
                }
            }.also { it.start() }
        }
        tasks.forEach { it.join(20000) }
        return perSource.values.flatten()
    }

    private fun aiLyricEligible(track: Track): Boolean {
        if (!Prefs.aiLyricMatchEnabled || Prefs.aiApiKey.isBlank()) return false
        return runCatching {
            val packages = JSONArray(Prefs.aiLyricPackages)
            (0 until packages.length()).any { packages.optString(it) == track.packageName }
        }.getOrDefault(false)
    }

    private fun aiPrompt(prompt: String, timeoutMs: Long = 75_000): String? {
        val latch = CountDownLatch(1)
        var content: String? = null
        AiClient.generate(prompt) { result ->
            if (result.ok) content = result.content
            latch.countDown()
        }
        latch.await(timeoutMs, TimeUnit.MILLISECONDS)
        return content?.trim()?.takeIf { it.isNotEmpty() }
    }

    private fun jsonObjectFrom(raw: String): JSONObject? {
        val start = raw.indexOf('{')
        val end = raw.lastIndexOf('}')
        if (start < 0 || end <= start) return null
        return runCatching { JSONObject(raw.substring(start, end + 1)) }.getOrNull()
    }

    private data class AiExtraction(val track: Track?, val notSong: Boolean = false)

    private fun aiExtractTrack(track: Track): AiExtraction {
        val prompt = """
            你是音乐元数据提取器。下面是一条视频/音乐媒体通知的标题和歌手信息，
            标题里可能混有视频标题、UP 主、MV、4K、翻唱、纯音乐等噪音。
            请判断它是否是一首歌曲。如果只是普通视频、vlog、影视片段、直播、游戏等非歌曲内容，
            返回 {"title":"","reason":"not_song"}。
            如果是歌曲，请提取真正的歌曲名和歌手，只输出 JSON：
            {"title":"歌曲名","artist":"歌手","reason":"song"}。
            如果无法确定歌曲名，title 留空、reason 留空。
            媒体标题：${track.title}
            媒体歌手：${track.artist}
        """.trimIndent()
        val json = aiPrompt(prompt)?.let(::jsonObjectFrom) ?: return AiExtraction(null)
        val reason = json.optString("reason").lowercase()
        val title = json.optString("title").trim()
        if (reason == "not_song") {
            return AiExtraction(null, notSong = true)
        }
        if (title.isBlank()) return AiExtraction(null)
        return AiExtraction(
            track.copy(
                title = title,
                artist = json.optString("artist").trim().ifBlank { track.artist },
            ),
        )
    }

    private fun aiChooseCandidate(track: Track, candidates: List<LyricCandidate>): LyricCandidate? {
        if (candidates.isEmpty()) return null
        val list = JSONArray()
        candidates.take(25).forEach { candidate ->
            list.put(
                JSONObject().apply {
                    put("id", candidate.id)
                    put("title", candidate.title)
                    put("artist", candidate.artist)
                    put("album", candidate.album)
                    put("source", candidate.source)
                    put("durationMs", candidate.durationMs)
                },
            )
        }
        val prompt = """
            你是歌词匹配器。播放的是歌曲《${track.title}》歌手「${track.artist}」。
            下面是从多个平台搜到的候选歌词。匹配率可能只有 40-60%，但歌名/歌词通常大体一致。
            请从中挑出最可能属于这首歌的一条。只输出 JSON：{"id":"候选 id"}；
            如果都不像，输出 {"id":""}。
            候选：$list
        """.trimIndent()
        val id = aiPrompt(prompt)?.let(::jsonObjectFrom)?.optString("id").orEmpty()
        if (id.isBlank()) return null
        return candidates.firstOrNull { it.id == id }
    }

    private data class MatchScore(
        val score: Int,
        val titleMatched: Boolean,
        val artistMatched: Boolean,
        val albumMatched: Boolean?,
    ) {
        /** 上游 isReliableCandidate：标题匹配，且歌手或专辑至少一个匹配。注意不含分数。 */
        val reliable: Boolean get() = titleMatched && (artistMatched || albumMatched == true)
    }

    /*
     * 下面这一段是上游 src/utils/lyrics/matchScore.ts 的逐行移植（权重、阈值、相似度、
     * 归一化都对齐），改之前先看上游那份，不要只改一边：
     *   · 归一化：片假名→平假名→罗马字、繁体→简体、小写、去掉标点符号、空白压成一个空格；
     *   · 相似度：相等 1；包含关系按长度比；否则字符集合的 Jaccard；
     *   · 权重：标题 45 / 歌手 25 / 专辑 30，身份字段不匹配时总分封顶 74，再乘时长系数；
     *   · 采用条件：reliable 且分数 ≥ 75（上游 AUTO_MATCH_MIN_SCORE）。
     */
    private val transliteratorLock = Any()
    private val katakanaToHiragana = runCatching { Transliterator.getInstance("Katakana-Hiragana") }.getOrNull()
    private val hiraganaToLatin = runCatching { Transliterator.getInstance("Hiragana-Latin") }.getOrNull()
    private val traditionalToSimplified = runCatching { Transliterator.getInstance("Traditional-Simplified") }.getOrNull()

    /** `normalizeLyricMatchText`：与上游同一套归一化。 */
    private fun normalize(value: String): String {
        var text = value
        val hiragana = katakanaToHiragana
        val latin = hiraganaToLatin
        if (hiragana != null && latin != null) {
            text = synchronized(transliteratorLock) {
                runCatching { latin.transliterate(hiragana.transliterate(text)) }.getOrDefault(text)
            }
        }
        val simplified = traditionalToSimplified
        if (simplified != null) {
            text = synchronized(transliteratorLock) {
                runCatching { simplified.transliterate(text) }.getOrDefault(text)
            }
        }
        return text.lowercase()
            .replace(Regex("[\\p{P}\\p{S}]"), "")
            .replace(Regex("\\s+"), " ")
            .trim()
    }

    private val versionMarker = Regex(
        "(instrumental|inst|off\\s*vocal|karaoke|remix|mix|version|ver\\.?|cover|live|edit|arrange|伴奏|カラオケ|インスト|リミックス|remaster|remastered)",
        RegexOption.IGNORE_CASE,
    )

    /** `normalizeTitleForMatch`：先摘掉 feat/版本说明，再走归一化。 */
    private fun normalizeTitle(value: String): String {
        val stripped = value
            .replace(
                Regex("[（(\\[【]\\s*(feat|featuring|ft)\\.?\\s+[^）)\\]】]+[）)\\]】]", RegexOption.IGNORE_CASE),
                "",
            )
            .replace(Regex("\\b(feat|featuring|ft)\\.?\\s+.+$", RegexOption.IGNORE_CASE), "")
            .replace(Regex("[（(\\[【]([^）)\\]】]+)[）)\\]】]")) { match ->
                if (versionMarker.containsMatchIn(match.groupValues[1])) match.value else ""
            }
        return normalize(stripped)
    }

    /** 上游 stringSimilarity：相等、包含、否则字符集合 Jaccard。 */
    private fun similarity(
        a: String,
        b: String,
        normalizer: (String) -> String = ::normalize,
    ): Double {
        val n1 = normalizer(a)
        val n2 = normalizer(b)
        if (n1.isEmpty() || n2.isEmpty()) return 0.0
        if (n1 == n2) return 1.0
        if (n1.contains(n2) || n2.contains(n1)) {
            return minOf(n1.length, n2.length).toDouble() / maxOf(n1.length, n2.length)
        }
        val set1 = n1.toSet()
        val set2 = n2.toSet()
        val union = (set1 + set2).size
        return if (union == 0) 0.0 else set1.intersect(set2).size.toDouble() / union
    }

    /** 上游 calculateArtistSimilarity：按分隔符拆开逐个比，主歌手对上给 0.7 保底。 */
    private fun artistSimilarity(target: String, search: String): Double {
        fun artists(value: String): List<String> = value
            .split(Regex("[,&、/]|feat\\.?|ft\\.?|featuring|与", RegexOption.IGNORE_CASE))
            .map(::normalize)
            .filter { it.isNotEmpty() }
        val targetArtists = artists(target)
        val searchArtists = artists(search)
        if (targetArtists.isEmpty() || searchArtists.isEmpty()) return similarity(target, search)
        var matchCount = 0
        for (a1 in targetArtists) {
            if (searchArtists.any { a2 ->
                    a1 == a2 || (a1.length >= 3 && a2.contains(a1)) || (a2.length >= 3 && a1.contains(a2))
                }
            ) {
                matchCount++
            }
        }
        val tokenSim = matchCount.toDouble() / maxOf(targetArtists.size, searchArtists.size)
        val mainMatched = targetArtists.first().let { a1 ->
            searchArtists.first().let { a2 ->
                a1 == a2 || (a1.length >= 3 && a2.contains(a1)) || (a2.length >= 3 && a1.contains(a2))
            }
        }
        val mainBonus = if (mainMatched) maxOf(tokenSim, 0.7) else tokenSim
        return maxOf(mainBonus, similarity(target, search))
    }

    /** 上游 normalizeLyricMatchDurationMs：把误写成毫秒×1000 的值掰回来。 */
    private fun normalizeDuration(value: Long): Long {
        if (value <= 0) return 0
        return if (value > 12L * 60 * 60 * 1000) value / 1000 else value
    }

    /** 上游 calculateDurationScore：1 / 0.95 / 0.75 / 0.35 / 0.1。 */
    private fun durationMultiplier(targetMs: Long, searchMs: Long): Double {
        if (targetMs <= 0 || searchMs <= 0) return 0.9
        return when (val diff = abs(targetMs - searchMs)) {
            in 0..1000 -> 1.0
            in 1001..3000 -> 0.95
            in 3001..5000 -> 0.75
            in 5001..10000 -> 0.35
            else -> 0.1
        }
    }

    private fun matchScore(candidate: LyricCandidate, track: Track): MatchScore {
        val targetDuration = normalizeDuration(track.durationMs)
        val searchDuration = normalizeDuration(candidate.durationMs)
        val titleSim = similarity(track.title, candidate.title, ::normalizeTitle)
        val titleScore = titleSim * 45.0
        val artistSim = if (track.artist.isBlank()) 1.0 else artistSimilarity(track.artist, candidate.artist)
        val artistScore = artistSim * 25.0
        val hasTargetAlbum = track.album.isNotBlank()
        val hasSearchAlbum = candidate.album.isNotBlank()
        val albumSim = if (hasTargetAlbum && hasSearchAlbum) {
            similarity(track.album, candidate.album, ::normalizeTitle)
        } else {
            null
        }
        val albumScore = when {
            albumSim != null -> albumSim * 30.0
            !hasTargetAlbum -> 30.0
            else -> 0.0
        }
        val titleMatched = titleSim >= 0.65
        val artistMatched = track.artist.isBlank() || artistSim >= 0.5
        val albumMatched = if (!hasTargetAlbum) null else if (!hasSearchAlbum) null else (albumSim ?: 0.0) >= 0.65
        val identity = titleScore + artistScore + albumScore
        val reliableIdentity = artistMatched || albumMatched == true
        val capped = if (!titleMatched || !reliableIdentity) minOf(identity, 74.0) else identity
        val score = (capped * durationMultiplier(targetDuration, searchDuration))
            .roundToInt().coerceIn(0, 100)
        return MatchScore(score, titleMatched, artistMatched, albumMatched)
    }

    private fun fetchCandidate(ctx: Context, candidate: LyricCandidate): LyricDoc? {
        val primary = runCatching {
            when {
                candidate.id.startsWith("netease:") -> NeteaseSource().fetch(candidate)
                candidate.id.startsWith("qq:") -> QqSource().fetch(candidate)
                candidate.id.startsWith("kugou:") -> KugouSource().fetch(candidate)
                candidate.id.startsWith("kuwo:") -> KuwoSource().fetch(candidate)
                candidate.id.startsWith("qishui:") -> QishuiSource().fetch(candidate)
                candidate.id.startsWith("lrclib:") -> LrclibSource().fetch(candidate)
                else -> null
            }
        }.getOrNull()
        if (primary?.wordLevel == true) return primary
        // 平台只给逐行时，用 AMLL DB 的 TTML 补一份逐字；没有就用平台自己的。
        val amll = runCatching { AmllSource.fetch(candidate) }.getOrNull()
        if (amll?.wordLevel == true) return amll
        return primary ?: amll
    }

    /** 返回是否真的把这份文档装上了（空歌词、被手动/远端锁挡掉都算没装上）。 */
    /** 这次匹配结果对应的是不是当前还在播的那首。 */
    private fun isStillCurrentTrack(trackKey: String): Boolean = MediaRepo.current?.key == trackKey

    private fun setDoc(
        ctx: Context,
        result: LyricDoc,
        trackKey: String,
        manualMatch: Boolean,
    ): Boolean {
        /*
         * 切歌太快时，上一首的搜索结果会在这时候才回来。它不属于现在的歌，不能套到屏幕上；
         * 顺手确认当前这首是不是还没开始匹配（切歌 8 秒内的同 App 快速切歌会跳过自动匹配），
         * 没匹配就让它重新匹配一次。
         */
        if (!isStillCurrentTrack(trackKey)) {
            val now = MediaRepo.current
            if (now != null && matchedKey != now.key) matchAuto(now)
            return false
        }
        val externalSource = LyricApi.receiveSource()
        val knownExternal = result.source == LyricApi.SOURCE_LYRICON ||
            result.source == LyricApi.SOURCE_SUPERLYRIC ||
            result.source == LyricApi.SOURCE_LYRICINFO
        val fromActiveExternal = externalSource != null && result.source == externalSource

        // 接收模式优先用 API；但 API 缺席且有通知使用权时允许正常匹配兜底。
        if (externalSource != null && !fromActiveExternal && !isApiFallbackActive()) return false
        // 已经切走的外部源迟到的结果一律丢弃。
        if (knownExternal && !fromActiveExternal) return false

        if (!fromActiveExternal) {
            // 手动匹配是用户明确选的，不让自动结果覆盖；电脑屏幕上那份除外（联动时以电脑为准）。
            if (!manualMatch && manual && result.source != REMOTE_SOURCE) return false
            // 电脑发来的那份更准：本地在线匹配的迟到结果不许盖掉它。
            if (!manualMatch && remoteKey == trackKey && result.source != REMOTE_SOURCE) return false
            // 被控端收到控制端推来的歌词覆盖后，本地自动匹配的迟到结果不许盖掉它；
            // 本机手动匹配/自动匹配开始时已先清锁（见 applyCandidate / matchAutoLocal），不会被这里挡住。
            if (!manualMatch && hostOverrideKey == trackKey && result.source != HOST_OVERRIDE_SOURCE) return false
        }
        val clean = decodeDoc(result)
        // 空歌词/只有一行不能覆盖当前歌词，否则手动选择会把屏幕清空；外部源允许单行。
        if (clean.lines.isEmpty() || (!fromActiveExternal && clean.lines.size < 2)) {
            status = "该来源没有歌词"
            matching = false
            revision++
            notifyListeners()
            return false
        }
        rawDoc = clean
        doc = LyricFilter.apply(clean, filterSettings)
        manual = manualMatch
        matching = false
        status = buildString {
            append(clean.source)
            if (clean.wordLevel) append(" · 逐字")
        }
        revision++
        val currentTrack = MediaRepo.current?.takeIf { it.key == trackKey }
            ?: pendingTrack?.takeIf { it.key == trackKey }
        if (currentTrack != null) {
            writeCache(ctx, currentTrack, clean)
            // 原生侧先预取云端主题：App 在后台/WebView 被冻结时也能完成，
            // 恢复前台后直接命中，不用再等网络和 AI 渲染。
            val lyricText = clean.lines.joinToString("\n") { it.text }
            if (!LyricApi.isReceiving()) {
                Thread {
                    runCatching { com.folialite.AiCloudCache.prefetch(currentTrack.title, currentTrack.artist, lyricText) }
                }.start()
            }
        }
        notifyListeners()
        return true
    }

    /** 统一还原 XML/HTML 实体，避免 &apos; 之类原样进入歌词。 */
    private fun decodeDoc(doc: LyricDoc): LyricDoc = doc.copy(
        title = LyricParser.decodeEntities(doc.title),
        artist = LyricParser.decodeEntities(doc.artist),
        lines = doc.lines.map { line ->
            line.copy(
                text = LyricParser.decodeEntities(line.text),
                translation = line.translation?.let(LyricParser::decodeEntities),
                romanization = line.romanization?.let(LyricParser::decodeEntities),
                words = line.words.map { word ->
                    word.copy(text = LyricParser.decodeEntities(word.text))
                },
            )
        },
    )

    // ---------- 手动匹配 ----------

    /**
     * 把当前会话的原始 mediaId 变成对应平台的一条候选。包名或格式不符时返回 null，
     * 绝不把别家的数字当成本平台 id；取词失败时调用方会退回普通关键词搜索。
     */
    private fun exactCandidateFor(track: Track): LyricCandidate? {
        val catalogId = LyricCatalogIds.resolve(track.packageName, track.mediaId) ?: return null
        val title = track.lookupTitle.ifBlank { track.title }
        return when (catalogId.catalog) {
            LyricCatalog.NETEASE -> LyricCandidate(
                id = "netease:${catalogId.id}",
                source = "网易云音乐",
                title = title,
                artist = track.artist,
                album = track.album,
                durationMs = track.durationMs,
                extra = catalogId.id,
                exact = true,
            )
            LyricCatalog.QQ -> LyricCandidate(
                id = "qq:${catalogId.id}",
                source = "QQ 音乐",
                title = title,
                artist = track.artist,
                album = track.album,
                durationMs = track.durationMs,
                extra = catalogId.id,
                exact = true,
            )
            LyricCatalog.KUGOU -> LyricCandidate(
                id = "kugou:album_audio_id:${catalogId.id}",
                source = "酷狗音乐",
                title = title,
                artist = track.artist,
                album = track.album,
                durationMs = track.durationMs,
                extra = "album_audio_id:${catalogId.id}",
                exact = true,
            )
            LyricCatalog.KUWO -> LyricCandidate(
                id = "kuwo:${catalogId.id}",
                source = "酷我音乐",
                title = title,
                artist = track.artist,
                album = track.album,
                durationMs = track.durationMs,
                extra = catalogId.id,
                exact = true,
            )
            LyricCatalog.QISHUI -> LyricCandidate(
                id = "qishui:${catalogId.id}",
                source = "汽水音乐",
                title = title,
                artist = track.artist,
                album = track.album,
                durationMs = track.durationMs,
                extra = catalogId.id,
                exact = true,
            )
        }
    }

    /** 精确候选只属于当前这首歌；用户改成别的搜索词时不把它硬塞进结果。 */
    private fun queryIsForCurrentTrack(track: Track, query: String): Boolean {
        val trimmed = query.trim()
        if (trimmed.isEmpty()) return true
        val initial = listOf(track.title, track.artist)
            .filter { it.isNotBlank() }
            .joinToString(" ")
            .trim()
        val structured = buildLyricSearchQuery(track.title, track.artist, track.album).trim()
        return trimmed.equals(initial, ignoreCase = true) || trimmed.equals(structured, ignoreCase = true)
    }

    fun search(context: Context, query: String): List<LyricCandidate> {
        // 接收模式只等 API 送歌词；有通知使用权且 API 缺席时退回正常匹配。
        if (LyricApi.isReceiving() && !isApiFallbackActive()) return emptyList()
        val ctx = context.applicationContext
        val results = ArrayList<LyricCandidate>()
        val track = MediaRepo.current
        val duration = track?.durationMs ?: 0
        // 与自动匹配同一套搜索词：标题 - 歌手 - 专辑（上游 searchQuery.ts）。
        val effectiveQuery = query.ifBlank {
            if (track == null) "" else buildLyricSearchQuery(track.title, track.artist, track.album)
        }
        val tasks = listOf<OnlineLyricSource>(
            NeteaseSource(),
            QqSource(),
            KugouSource(),
            KuwoSource(),
            QishuiSource(),
            LrclibSource(),
        ).map { source ->
            Thread {
                runCatching {
                    val found = source.search(effectiveQuery, duration)
                    synchronized(results) { results.addAll(found) }
                }
            }.also { it.start() }
        }
        tasks.forEach { it.join(15000) }
        if (track == null) {
            synchronized(candidateCache) {
                results.forEach { candidateCache[it.id] = it }
            }
            return results
        }
        val exact = if (queryIsForCurrentTrack(track, query)) exactCandidateFor(track) else null
        val ordered = ArrayList<LyricCandidate>(results.size + 1)
        if (exact != null) ordered.add(exact)
        for (candidate in results) {
            if (exact != null) {
                if (candidate.id == exact.id) continue
                // 酷狗的关键词结果用 hash 作 id，和精确候选的 album_audio_id 不同；
                // 同源、同名、同歌手时保留精确候选，免得列表里重复出现同一首。
                if (candidate.source == exact.source &&
                    candidate.title.trim().equals(exact.title.trim(), ignoreCase = true) &&
                    candidate.artist.trim().equals(exact.artist.trim(), ignoreCase = true)
                ) continue
            }
            ordered.add(candidate)
        }
        synchronized(candidateCache) {
            ordered.forEach { candidateCache[it.id] = it }
        }
        // 匹配窗口按分数从高到低排：以前按各来源自己的粗糙排序拼在一起，
        // 打开窗口第一屏常常是一首匹配率很低的版本。
        // 封面的补全由 LyricSearchJobs 统一负责（初叶 Meting API，查到一张更新一张）。
        // 精确候选永远在最前；它后面才是关键词候选的分数排序。
        return ordered.sortedWith(
            compareByDescending<LyricCandidate> { it.exact }
                .thenByDescending { matchScore(it, track).score },
        )
    }

    /**
     * 匹配窗口的歌词预览：按候选 id 异步取一份，不写进当前播放的歌词。
     * 返回 token，页面轮询 pollPreview 直到拿到 JSON。
     */
    fun startPreview(candidateId: String): Int {
        val token = previewSeq.getAndIncrement()
        if (LyricApi.isReceiving() && !isApiFallbackActive()) {
            previewResults[token] = ""
            return token
        }
        val cached = synchronized(previewCache) { previewCache[candidateId] }
        if (cached != null) {
            previewResults[token] = cached
            return token
        }
        previewResults[token] = ""
        val ctx = appContext ?: return token
        pool.execute {
            val candidate = synchronized(candidateCache) { candidateCache[candidateId] }
            val doc = if (candidate != null) fetchCandidate(ctx, candidate) else null
            val json = doc?.let { previewJson(it) } ?: ""
            if (json.isNotEmpty()) {
                synchronized(previewCache) { previewCache[candidateId] = json }
            }
            previewResults[token] = json
        }
        return token
    }

    fun pollPreview(token: Int): String {
        val value = previewResults[token] ?: ""
        if (value.isNotEmpty()) previewResults.remove(token)
        return value
    }

    private fun previewJson(doc: LyricDoc): String = JSONObject().apply {
        put("wordLevel", doc.wordLevel)
        put("lines", linesToJson(doc.lines))
    }.toString()

    fun applyCandidate(context: Context, candidateId: String): Boolean {
        if (LyricApi.isReceiving() && !isApiFallbackActive()) return false
        val ctx = context.applicationContext
        val cached = synchronized(candidateCache) { candidateCache[candidateId] }
        val candidate = cached ?: when {
            candidateId.startsWith("netease:") -> LyricCandidate(candidateId, "网易云音乐", "", "")
            candidateId.startsWith("qq:") -> LyricCandidate(candidateId, "QQ 音乐", "", "")
            candidateId.startsWith("kugou:") -> LyricCandidate(candidateId, "酷狗音乐", "", "")
            candidateId.startsWith("kuwo:") -> LyricCandidate(candidateId, "酷我音乐", "", "")
            candidateId.startsWith("qishui:") -> LyricCandidate(candidateId, "汽水音乐", "", "")
            candidateId.startsWith("lrclib:") -> LyricCandidate(candidateId, "LRCLIB", "", "")
            else -> return false
        }
        val track = MediaRepo.current ?: return false
        // 本机手动换歌词优先：清掉控制端推来的覆盖。
        hostOverrideKey = ""
        manual = true
        matching = true
        status = "匹配中…"
        notifyListeners()
        pool.execute {
            val result = fetchCandidate(ctx, candidate)
            if (result == null || result.lines.size < 2) {
                status = "该来源没有歌词"
                matching = false
                revision++
                notifyListeners()
                return@execute
            }
            saveManual(track.key, candidate)
            matchedKey = track.key
            setDoc(ctx, result, track.key, true)
        }
        return true
    }

    /** 用户明确保存的歌词编辑覆盖自动/在线结果；文件按曲目 key 单独存，重启后仍能恢复。 */
    fun applyEdited(context: Context, trackKey: String, payload: String): Boolean {
        if (LyricApi.isReceiving() && !isApiFallbackActive()) return false
        val current = MediaRepo.current ?: return false
        if (current.key != trackKey) return false
        val json = runCatching { JSONObject(payload) }.getOrNull() ?: return false
        val edited = parseWireDoc(json, EDITED_SOURCE) ?: return false
        if (edited.lines.size < 2) return false
        if (!saveEdited(trackKey, edited)) return false
        hostOverrideKey = ""
        remoteKey = ""
        val applied = setDoc(context.applicationContext, edited, trackKey, true)
        if (!applied) {
            removeEdited(trackKey)
            return false
        }
        pendingTrack = current
        matchedKey = trackKey
        removeManual(trackKey)
        return true
    }

    fun clearManual(context: Context) {
        val ctx = context.applicationContext
        val track = MediaRepo.current
        if (track != null) {
            removeManual(track.key)
            removeEdited(track.key)
            // 手动匹配的歌词已经写进磁盘缓存；清掉手动选择时也把那份缓存删掉，
            // 否则 autoSearch 读缓存又把刚清掉的手动结果装回来。
            runCatching { cacheFile(track).delete() }
        }
        hostOverrideKey = ""
        doc = null
        manual = false
        matchedKey = ""
        revision++
        notifyListeners()
        if (track != null) matchAuto(track)
    }

    fun cacheSizeBytes(): Long = runCatching {
        cacheDir().listFiles()?.filter { it.isFile }?.sumOf { it.length() } ?: 0L
    }.getOrDefault(0L)

    fun cacheFileCount(): Int = runCatching {
        cacheDir().listFiles()?.count { it.isFile } ?: 0
    }.getOrDefault(0)

    fun clearCache() {
        runCatching { cacheDir().listFiles()?.forEach { it.delete() } }
    }

    private fun cacheDir(): File {
        val ctx = appContext ?: return File("")
        return File(ctx.filesDir, "lyrics").apply { mkdirs() }
    }

    private fun manualStore(): JSONObject {
        val raw = Prefs.manualMatch ?: return JSONObject()
        return runCatching { JSONObject(raw) }.getOrDefault(JSONObject())
    }

    private fun saveManual(trackKey: String, candidate: LyricCandidate) {
        val store = manualStore()
        store.put(
            trackKey,
            JSONObject().apply {
                put("id", candidate.id)
                put("source", candidate.source)
                put("title", candidate.title)
                put("artist", candidate.artist)
                put("album", candidate.album)
                put("durationMs", candidate.durationMs)
                put("extra", candidate.extra)
            },
        )
        Prefs.manualMatch = store.toString()
    }

    private fun removeManual(trackKey: String) {
        val store = manualStore()
        store.remove(trackKey)
        Prefs.manualMatch = store.toString()
    }

    private fun manualFor(trackKey: String): LyricCandidate? {
        val entry = manualStore().optJSONObject(trackKey) ?: return null
        return LyricCandidate(
            id = entry.optString("id"),
            source = entry.optString("source"),
            title = entry.optString("title"),
            artist = entry.optString("artist"),
            album = entry.optString("album"),
            durationMs = entry.optLong("durationMs"),
            extra = entry.optString("extra"),
        )
    }

    private fun editFile(trackKey: String): File? {
        val ctx = appContext ?: return null
        val dir = File(ctx.filesDir, "lyric-edits").apply { mkdirs() }
        val digest = MessageDigest.getInstance("MD5").digest(trackKey.toByteArray())
            .joinToString("") { "%02x".format(it) }
        return File(dir, "$digest.json")
    }

    private fun saveEdited(trackKey: String, edited: LyricDoc): Boolean = runCatching {
        val json = JSONObject().apply {
            put("version", 1)
            put("trackKey", trackKey)
            put("source", edited.source)
            put("title", edited.title)
            put("artist", edited.artist)
            put("lines", toWireLines(edited.lines))
        }
        editFile(trackKey)?.writeText(json.toString()) ?: return false
        true
    }.getOrDefault(false)

    private fun readEdited(trackKey: String): LyricDoc? = runCatching {
        val file = editFile(trackKey) ?: return null
        if (!file.isFile) return null
        val json = JSONObject(file.readText())
        if (json.optInt("version") != 1 || json.optString("trackKey") != trackKey) return null
        parseWireDoc(json, json.optString("source").ifBlank { EDITED_SOURCE })
    }.getOrNull()

    private fun removeEdited(trackKey: String) {
        runCatching { editFile(trackKey)?.delete() }
    }

    // ---------- 缓存 ----------

    private fun cacheFile(track: Track): File {
        val dir = File(appContext!!.filesDir, "lyrics").apply { mkdirs() }
        // 文件名和歌曲 key（包名/曲名/歌手/专辑）绑定；时长只在文件内容里参与校验。
        val identity = track.key
        val digest = MessageDigest.getInstance("MD5").digest(identity.toByteArray())
            .joinToString("") { "%02x".format(it) }
        return File(dir, "$digest.json")
    }

    private fun writeCache(ctx: Context, track: Track, result: LyricDoc) {
        runCatching {
            val json = JSONObject().apply {
                put("version", 5)
                put("trackTitle", track.title)
                put("trackArtist", track.artist)
                put("trackAlbum", track.album)
                put("trackDuration", track.durationMs)
                put("source", result.source)
                put("title", result.title)
                put("artist", result.artist)
                put("hits", 0)
                put("lines", linesToJson(result.lines))
            }
            cacheFile(track).writeText(json.toString())
            evictCacheIfNeeded()
        }
    }

    private fun readCache(ctx: Context, track: Track): LyricDoc? = runCatching {
        val file = cacheFile(track)
        if (!file.exists()) return null
        val json = JSONObject(file.readText())
        // 旧版缓存没有歌曲身份；宁可删掉重拉，也不能把上一首/错匹配的歌词再放出来。
        if (json.optInt("version") != 5 || !cacheMatchesTrack(json, track)) {
            file.delete()
            return null
        }
        // 每次命中加一次使用次数，淘汰时先扔次数最少的。
        json.put("hits", json.optInt("hits", 0) + 1)
        file.writeText(json.toString())
        evictCacheIfNeeded()
        LyricDoc(
            json.optString("source"),
            json.optString("title"),
            json.optString("artist"),
            linesFromJson(json.optJSONArray("lines")),
        ).let(::decodeDoc)
    }.getOrNull()

    /** 缓存上限 2 GB；超过后按 hits 从小到大删，hits 相同先删最旧的。 */
    private fun evictCacheIfNeeded() {
        val files = cacheDir().listFiles()?.filter { it.isFile } ?: return
        var total = files.sumOf { it.length() }
        if (total <= MAX_CACHE_BYTES) return
        val ranked = files.map { file ->
            val hits = runCatching {
                JSONObject(file.readText()).optInt("hits", 0)
            }.getOrDefault(0)
            Triple(file, hits, file.lastModified())
        }.sortedWith(compareBy<Triple<File, Int, Long>> { it.second }.thenBy { it.third })
        for ((file, _, _) in ranked) {
            if (total <= MAX_CACHE_BYTES) break
            total -= file.length()
            runCatching { file.delete() }
        }
    }

    private fun cacheMatchesTrack(json: JSONObject, track: Track): Boolean {
        // 缓存文件已经按稳定歌曲 key 命名；标题/歌手可能被播放器改成歌词行，不能拿来做命中条件。
        val cachedDuration = json.optLong("trackDuration")
        if (cachedDuration > 0 && track.durationMs > 0 &&
            abs(cachedDuration - track.durationMs) > 10_000
        ) {
            return false
        }
        return true
    }

    // ---------- 序列化 ----------

    fun linesToJson(lines: List<LyricLine>, autoSegments: List<List<String>>? = null): JSONArray {
        val array = JSONArray()
        lines.forEachIndexed { index, line ->
            array.put(
                JSONObject().apply {
                    put("s", line.startMs)
                    put("e", line.endMs)
                    put("t", line.text)
                    line.translation?.let { put("tr", it) }
                    line.romanization?.let { put("ro", it) }
                    if (line.words.size > 1) {
                        put(
                            "w",
                            JSONArray().apply {
                                line.words.forEach { word ->
                                    put(
                                        JSONObject().apply {
                                            put("t", word.text)
                                            put("s", word.startMs)
                                            put("e", word.endMs)
                                        },
                                    )
                                }
                            },
                        )
                    }
                    val segments = autoSegments?.getOrNull(index)
                    if (!segments.isNullOrEmpty() && segments.joinToString("") == line.text) {
                        put("autoWordSegments", JSONArray().apply { segments.forEach { put(it) } })
                    }
                },
            )
        }
        return array
    }

    private fun linesFromJson(array: JSONArray?): List<LyricLine> {
        if (array == null) return emptyList()
        val lines = ArrayList<LyricLine>()
        for (index in 0 until array.length()) {
            val item = array.optJSONObject(index) ?: continue
            val wordsArray = item.optJSONArray("w")
            val words = ArrayList<LyricWord>()
            if (wordsArray != null) {
                for (wordIndex in 0 until wordsArray.length()) {
                    val word = wordsArray.optJSONObject(wordIndex) ?: continue
                    words.add(
                        LyricWord(
                            word.optString("t"),
                            word.optLong("s"),
                            word.optLong("e"),
                        ),
                    )
                }
            }
            lines.add(
                LyricLine(
                    text = item.optString("t"),
                    startMs = item.optLong("s"),
                    endMs = item.optLong("e"),
                    translation = item.optString("tr").takeIf { it.isNotBlank() },
                    romanization = item.optString("ro").takeIf { it.isNotBlank() },
                    words = words,
                ),
            )
        }
        return lines
    }

    /** 网页推来新的过滤规则：重新过滤现有文档，版本号加一，所有界面一起换。 */
    fun setFilter(json: String?) {
        val next = LyricFilter.parse(json)
        if (next == filterSettings) return
        filterSettings = next
        val raw = rawDoc ?: return
        doc = LyricFilter.apply(raw, next)
        revision++
        notifyListeners()
    }

    /** 过滤之前的文档（歌词过滤窗口的预览要用它，不然被删掉的行看不见）。 */
    fun rawDocJson(): String {
        val raw = rawDoc
        return JSONObject().apply {
            put("rev", revision)
            put("trackKey", currentTrack?.key ?: "")
            put("wordLevel", raw?.wordLevel ?: false)
            put("lines", if (raw == null) JSONArray() else linesToJson(raw.lines))
        }.toString()
    }

    /** 重新匹配当前正在播的这一首（丢掉旧文档，重新走一遍自动匹配）。 */
    fun retryCurrent() {
        val track = MediaRepo.current ?: return
        matchedKey = ""
        matchAuto(track)
    }

    fun hasLyrics(): Boolean = doc?.lines?.isNotEmpty() == true

    fun docJson(): String {
        val currentDoc = doc
        val revisionSnapshot = revision
        val autoSegments = if (currentDoc == null) {
            null
        } else {
            NativeLyricSegmentation.linesFor(revisionSnapshot, currentTrack?.key)
        }
        return JSONObject().apply {
            put("rev", revisionSnapshot)
            put("source", status)
            put("manual", manual)
            put("apiFallback", isApiFallbackActive())
            put("cacheSize", cacheSizeBytes())
            put("cacheCount", cacheFileCount())
            put("matching", matching)
            put("offset", Prefs.lyricOffsetMs)
            put("wordLevel", currentDoc?.wordLevel ?: false)
            put("trackKey", currentTrack?.key ?: "")
            put("lines", if (currentDoc == null) JSONArray() else linesToJson(currentDoc.lines, autoSegments))
        }.toString()
    }

    fun hasLyricAt(positionMs: Long): Boolean {
        val currentDoc = doc ?: return false
        return currentDoc.lines.isNotEmpty() && positionMs <= currentDoc.endMs + 5000
    }
}
