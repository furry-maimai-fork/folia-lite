package com.folialite.media

import android.content.Context
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * 智能动感的**数据源**：全部在原生侧准备，网页只做搬运。
 *
 * 职责只有四件，没有一件是「算动画」：
 *  1. 跟着系统媒体会话换曲（`MediaRepo` 每 500ms 报一次当前曲与播放位置）；
 *  2. 用歌名/歌手/专辑/时长向同一台手机上的 Folia 反查静态特征（`FoliaProvider` 的
 *     `profile?title=…`），拿到拍网格、重拍、已分类的鼓点、人声能量；
 *  3. 合并拍点与重拍、把鼓点编码成 `times/strengths/kinds`、把静态特征合成十八条
 *     包络曲线（`EnvelopeSynth`）——这些如果放网页里做，就是「又写一套 JS 分析」；
 *  4. 给出**此刻听到的位置**：`MediaRepo.positionMs` 是上报值，两次上报之间按墙钟
 *     和倍速外推，暂停/缓冲时作废锚点。
 *
 * 动画时钟不在这里。原版表现层（`services/beatFx/beatFxLive`）本来就要按帧推进、
 * 衰减、采样包络来驱动 MotionValue，把同一件事再做一遍只会产生两个互相覆盖的时钟。
 * 这里提供「表 + 位置」，它按位置走帧；数据只有一份来源，没有同步问题。
 *
 * 线程：装载在 `lite-beat-clock` 单线程上跑；`positionSec()` 被各个 WebView 的
 * JavaBridge 线程调用，只读字段，不加锁。
 */
object BeatClock {

    private val loader = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "lite-beat-clock").apply { isDaemon = true }
    }

    /** 已合并好的拍点事件表（给网页的 `setBeatFxEvents`），换曲时算一次。 */
    @Volatile private var jsEvents: String? = null
    /** 鼓点表（给鼓点流）：拍点管不了 kick/snare/hat，仿真鼓面 / 墨染 / 涟漪读的是这条。 */
    @Volatile private var jsDrums: String? = null
    /** 十八条音乐包络（`EnvelopeSynth` 合成）：每个歌词样式特有的效果读的就是它。 */
    @Volatile private var jsEnvelopes: String? = null
    /** 拍点数量，给设置页判断「有没有表」。 */
    @Volatile private var beatCount: Int = 0
    /** 最近一次「为什么没有可用拍点/鼓点」的可读原因，设置页直接显示。 */
    @Volatile private var lastReason: String = ""
    @Volatile private var enabled: Boolean = false

    private val loadedKeyLock = Any()
    @Volatile private var loadedKey: String? = null
    @Volatile private var pendingKey: String? = null
    @Volatile private var failedKey: String? = null
    @Volatile private var failedAt = 0L

    /** 一首歌查过一次、没有数据，隔这么久再问一次（Folia 可能刚分析完）。 */
    private const val FAIL_RETRY_MS = 8_000L

    /** 开关（设置页写 Prefs 后同步过来）。关掉时清空表，不再推进。 */
    fun setEnabled(on: Boolean) {
        if (enabled == on) return
        enabled = on
        if (!on) {
            clear()
            lastReason = com.folialite.NativeTexts.beatDisabled()
        }
    }

    /**
     * 跟着系统媒体会话走：当前曲变了就换表，没有在放就清空。
     *
     * 由 `App` 注册在 `MediaRepo` 的监听上（每 500ms 一次），同一首歌不重复查。
     * 查询走单独的线程：跨进程 ContentProvider 调用不能压在轮询线程上。
     */
    fun onMediaStateChanged(ctx: Context) {
        val track = MediaRepo.current
        if (!enabled) {
            if (loadedKey != null) clear()
            lastReason = com.folialite.NativeTexts.beatDisabled()
            return
        }
        if (track == null) {
            if (loadedKey != null) clear()
            lastReason = com.folialite.NativeTexts.beatNoSong()
            return
        }
        // 跨应用匹配一律用原始 TITLE：界面上的 title 在 "歌名 - 歌手" 时会被换成专辑名，
        // 拿它去 Folia 的库里查一条都命中不了（表现就是「一直读不到拍点」）。
        val lookupTitle = track.lookupTitle.takeIf { it.isNotBlank() } ?: track.title
        val wantKey = "${track.key}|$lookupTitle|${track.artist}|${track.durationMs}"
        if (wantKey == loadedKey) return
        val now = SystemClock.elapsedRealtime()
        if (wantKey == failedKey && now - failedAt < FAIL_RETRY_MS) return
        synchronized(loadedKeyLock) {
            if (wantKey == pendingKey) return
            pendingKey = wantKey
        }
        // 立刻作废旧表：网页在新曲的 effect 里会马上来取，拿到上一首的表会用错位置。
        jsEvents = null
        jsDrums = null
        jsEnvelopes = null
        beatCount = 0

        val artist = track.artist
        val album = track.album
        val duration = track.durationMs
        val fallbackKey = track.key
        loader.execute {
            if (pendingKey != wantKey) return@execute
            val raw = runCatching { FoliaClient.beatsJson(ctx, lookupTitle, artist, album, duration) }
                .getOrNull()
            if (pendingKey != wantKey) return@execute
            val parsed = raw?.let { runCatching { JSONObject(it) }.getOrNull() }

            if (parsed == null) {
                fail(wantKey, com.folialite.NativeTexts.beatFoliaNoAnalysis())
                return@execute
            }

            val key = parsed.optString("trackId").ifBlank { fallbackKey }
            val beats = parsed.optJSONArray("beats").orEmpty()
            val downbeats = parsed.optJSONArray("downbeats").orEmpty()
            val drums = buildJsDrums(key, parsed.optJSONArray("drumHits"))
                ?: buildJsDrumsFromBeats(key, beats, downbeats)
            val envelopes = EnvelopeSynth.build(
                key = key,
                durationMs = parsed.optLong("durationMs", duration),
                vocalEnergy = floatList(parsed.optJSONArray("vocalEnergy")),
                drums = parsed.optJSONArray("drumHits"),
                bassActive = parsed.optBoolean("bassActive", false),
                // 鼓点表为空时，包络由拍点摊出来（见 EnvelopeSynth.hitsFromBeats）：
                // 只跑过节拍模型的歌，吃包络的样式才不会整块不显示。
                beats = longList(beats),
                downbeats = longList(downbeats),
            )

            if (beats.length() < 2 && drums == null) {
                fail(
                    wantKey,
                    if (beats.length() == 0) com.folialite.NativeTexts.beatFoliaNoBeats()
                    else com.folialite.NativeTexts.beatFoliaTooFewBeats(),
                )
                return@execute
            }

            beatCount = beats.length()
            jsEvents = buildJsEvents(key, beats, downbeats)
            jsDrums = drums
            jsEnvelopes = envelopes
            synchronized(loadedKeyLock) {
                loadedKey = wantKey
                failedKey = null
                pendingKey = null
            }
            lastReason = ""
        }
    }

    private fun fail(wantKey: String, reason: String) {
        synchronized(loadedKeyLock) {
            failedKey = wantKey
            failedAt = SystemClock.elapsedRealtime()
            loadedKey = null
            pendingKey = null
        }
        jsEvents = null
        jsDrums = null
        jsEnvelopes = null
        beatCount = 0
        lastReason = reason
    }

    /**
     * 合并拍点与重拍：`{"key":"…","events":[{"t":1.2304,"kind":"downbeat"},…]}`。
     *
     * 模型把重拍吸附在拍上；万一有一个不在拍上的，也留一条，不丢。
     * 合并排序在这里做，网页拿到就能直接交给 `setBeatFxEvents`。
     */
    private fun buildJsEvents(key: String, beats: JSONArray, downbeats: JSONArray): String {
        val downTimes = HashSet<Long>(downbeats.length())
        for (i in 0 until downbeats.length()) downTimes.add(downbeats.optLong(i))
        val times = ArrayList<Long>(beats.length() + downbeats.length())
        for (i in 0 until beats.length()) times.add(beats.optLong(i))
        for (i in 0 until downbeats.length()) {
            val t = downbeats.optLong(i)
            if (t !in times) times.add(t)
        }
        times.sort()

        val out = StringBuilder(times.size * 26 + 48)
        out.append("{\"key\":").append(JSONObject.quote(key)).append(",\"events\":[")
        times.forEachIndexed { index, ms ->
            if (index > 0) out.append(',')
            out.append("{\"t\":")
            out.append(java.lang.String.format(java.util.Locale.US, "%.4f", ms / 1000.0))
            out.append(",\"kind\":\"")
            out.append(if (ms in downTimes) "downbeat" else "beat")
            out.append("\"}")
        }
        return out.append("]}").toString()
    }

    /**
     * 鼓点表：`{"key":…,"times":[秒],"strengths":[0..1],"kinds":[0|1|2|-1]}`。
     *
     * `until` 只给整曲长度——Folia 的分析是整曲跑完才入库的，不存在「还在分离」的半份表；
     * 给了它，鼓面/墨染那边才不会把后半首当成「还没有鼓点」。
     */
    private fun buildJsDrums(key: String, array: JSONArray?): String? {
        if (array == null || array.length() == 0) return null
        val times = StringBuilder(array.length() * 8 + 32)
        val strengths = StringBuilder(array.length() * 6 + 32)
        val kinds = StringBuilder(array.length() * 2 + 32)
        var count = 0
        var endMs = 0L
        for (i in 0 until array.length()) {
            val item = array.optJSONObject(i) ?: continue
            val t = item.optLong("t", -1L)
            if (t < 0L) continue
            if (count > 0) {
                times.append(',')
                strengths.append(',')
                kinds.append(',')
            }
            times.append(java.lang.String.format(java.util.Locale.US, "%.4f", t / 1000.0))
            strengths.append(
                java.lang.String.format(
                    java.util.Locale.US,
                    "%.3f",
                    item.optDouble("strength", 1.0).toFloat().coerceIn(0f, 1f),
                ),
            )
            kinds.append(item.optInt("kind", -1))
            if (t > endMs) endMs = t
            count += 1
        }
        if (count == 0) return null
        return StringBuilder(count * 24 + 64)
            .append("{\"key\":").append(JSONObject.quote(key))
            .append(",\"times\":[").append(times)
            .append("],\"strengths\":[").append(strengths)
            .append("],\"kinds\":[").append(kinds)
            .append("],\"until\":")
            .append(java.lang.String.format(java.util.Locale.US, "%.3f", endMs / 1000.0 + 1.0))
            .append("}")
            .toString()
    }

    /**
     * 只跑过节拍模型的歌：按小节把拍点摊成 kick / snare / hat，给鼓点流用。
     *
     * 「仿真鼓面」「墨染」「涟漪」这些声明 `source: 'drums'` 的效果只认鼓点表，
     * 没有它整块不动。摊出来的鼓不是真鼓，但落在听得到的那一拍上，观感是对的。
     * 与 `EnvelopeSynth.hitsFromBeats` 同一套规则，两处保持一致。
     */
    private fun buildJsDrumsFromBeats(key: String, beats: JSONArray, downbeats: JSONArray): String? {
        if (beats.length() < 2) return null
        val down = HashSet<Long>(downbeats.length())
        for (i in 0 until downbeats.length()) down.add(downbeats.optLong(i))
        val times = StringBuilder(beats.length() * 8 + 32)
        val strengths = StringBuilder(beats.length() * 6 + 32)
        val kinds = StringBuilder(beats.length() * 2 + 32)
        var count = 0
        var endMs = 0L
        fun emit(ms: Long, strength: Float, kind: Int) {
            if (count > 0) {
                times.append(',')
                strengths.append(',')
                kinds.append(',')
            }
            times.append(java.lang.String.format(java.util.Locale.US, "%.4f", ms / 1000.0))
            strengths.append(java.lang.String.format(java.util.Locale.US, "%.3f", strength))
            kinds.append(kind)
            if (ms > endMs) endMs = ms
            count += 1
        }
        for (index in 0 until beats.length()) {
            val ms = beats.optLong(index)
            when {
                ms in down || index % 4 == 0 -> {
                    emit(ms, 0.95f, 0)
                    emit(ms, 0.30f, 2)
                }
                index % 4 == 2 -> emit(ms, 0.60f, 1)
                else -> emit(ms, 0.32f, 2)
            }
        }
        if (count == 0) return null
        return StringBuilder(count * 24 + 64)
            .append("{\"key\":").append(JSONObject.quote(key))
            .append(",\"times\":[").append(times)
            .append("],\"strengths\":[").append(strengths)
            .append("],\"kinds\":[").append(kinds)
            .append("],\"until\":")
            .append(java.lang.String.format(java.util.Locale.US, "%.3f", endMs / 1000.0 + 1.0))
            .append("}")
            .toString()
    }

    private fun JSONArray?.orEmpty(): JSONArray = this ?: JSONArray()
    private fun floatList(array: JSONArray?): List<Float> {
        if (array == null) return emptyList()
        val out = ArrayList<Float>(array.length())
        for (i in 0 until array.length()) out.add(array.optDouble(i, 0.0).toFloat())
        return out
    }

    private fun longList(array: JSONArray): List<Long> {
        val out = ArrayList<Long>(array.length())
        for (i in 0 until array.length()) out.add(array.optLong(i))
        return out
    }

    /** 合并好的事件表；还没加载到就 null（网页据此稍后重试）。 */
    fun eventsJson(): String? = jsEvents

    /** 鼓点表（kick/snare/hat），与拍点表互相独立。 */
    fun drumsJson(): String? = jsDrums

    /** 十八条音乐包络（`EnvelopeSynth` 合成）。 */
    fun envelopesJson(): String? = jsEnvelopes

    /**
     * 此刻听到的位置（秒），没在放返回 -1。
     *
     * `MediaRepo.positionMs` 是「上报那一刻」的位置，两次上报之间自己补：
     * 位置没变就继续按墙钟 × 倍速外推；变了就以新值重新落锚（seek 也走这条）。
     * 暂停/缓冲时把锚点作废，恢复那一刻以新上报的位置重新落锚——否则会拿暂停前的
     * 时间戳外推出一大截，位置直接越过结尾。
     */
    fun positionSec(): Double {
        if (!MediaRepo.playing || MediaRepo.buffering) return -1.0
        val ms = MediaRepo.livePositionMs()
        return if (ms < 0) -1.0 else ms / 1000.0
    }

    fun clear() {
        synchronized(loadedKeyLock) {
            loadedKey = null
            pendingKey = null
            failedKey = null
        }
        jsEvents = null
        jsDrums = null
        jsEnvelopes = null
        beatCount = 0
    }

    /** 拍点表的长度（诊断用）。 */
    fun eventCount(): Int = beatCount

    /**
     * 有没有任何可用的动感数据：拍点、鼓点、或合成包络。
     *
     * 设置页的「已就绪」不该只看拍点——只有鼓点（节拍模型没跑出来）时，
     * 仿真鼓面/涟漪这类效果照样能动，状态却显示「这首没有拍点」，看着像坏了。
     */
    fun hasMotion(): Boolean = beatCount > 0 || jsDrums != null || jsEnvelopes != null

    /** 诊断：是否已经有表、各有多少。 */
    fun describe(): String = JSONObject()
        .put("enabled", enabled)
        .put("beats", beatCount)
        .put("hasDrums", jsDrums != null)
        .put("hasEnvelopes", jsEnvelopes != null)
        .put("loaded", loadedKey != null)
        .put("reason", lastReason)
        .toString()

    /** 有没有为了这首歌去查过表（设置页给「正在等 Folia 分析」的提示）。 */
    fun isLoading(): Boolean {
        val pending = pendingKey ?: return false
        return pending != loadedKey && pending != failedKey
    }

    /** 没有可用拍点/鼓点时的可读原因；有数据时为空串。 */
    fun reason(): String = lastReason
}
