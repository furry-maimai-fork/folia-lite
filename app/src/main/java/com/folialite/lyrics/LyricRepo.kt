package com.folialite.lyrics

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import com.folialite.AiClient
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
                // 换歌就原生查一次精确云缓存；不等歌词匹配完，也不依赖 WebView。
                Thread {
                    runCatching { com.folialite.AiCloudCache.prefetchExact(track.title, track.artist) }
                }.start()
                if (track.key != matchedKey) {
                    val now = SystemClock.elapsedRealtime()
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
        manual = false
        status = reason
        matchedKey = ""
        revision++
        notifyListeners()
    }

    private fun matchAuto(track: Track) {
        val ctx = appContext ?: return
        lastMatchAt = SystemClock.elapsedRealtime()
        pendingTrack = track
        matchedKey = track.key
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
        status = if (aiEligible) "AI 正在为你挑选歌词…" else "匹配中…"
        doc = null
        revision++
        notifyListeners()
        pool.execute {
            // 1. 本地缓存：逐字的直接用；逐行的先留着，继续找有没有逐字的在线歌词。
            // AI 平台不能在这里直接“匹配成功”，否则会先闪成功再等 AI。
            var fallback: LyricDoc? = null
            // 缓存命中就直接用，不再联网；在线只负责没有缓存的新歌。
            readCache(ctx, track)?.let { cached ->
                setDoc(ctx, cached, track.key, false)
                return@execute
            }
            // 3. 在线平台：用时长的先试；先拿到的逐字歌词直接胜出，逐行的留作兜底。
            val query = "${track.title} ${track.artist}".trim()
            val results = ArrayList(searchAll(query, track.durationMs))

            // AI 歌词匹配：只对用户勾选的视频/媒体平台生效，先让 AI 清洗标题再让 AI 从候选里挑。
            if (aiEligible) {
                val cleaned = aiExtractTrack(track)
                if (cleaned.notSong) {
                    status = "这个不是歌曲，无法匹配"
                    matching = false
                    revision++
                    notifyListeners()
                    return@execute
                }
                val searchTrack = cleaned.track ?: track
                val aiQuery = "${searchTrack.title} ${searchTrack.artist}".trim()
                if (aiQuery.isNotBlank() && aiQuery != query) {
                    results.addAll(searchAll(aiQuery, track.durationMs))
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
                status = "未找到歌词"
                matching = false
                revision++
                notifyListeners()
                return@execute
            }
            // 每个来源各取最像的两首：先按可信度（matchScore）排，逐字只在同分时优先。
            // 以前逐字排在最前面，75 分的逐字会盖过 100 分的精确匹配，背景里就会出现错歌词。
            val sourceOrder = listOf("网易云音乐", "QQ 音乐", "酷狗音乐", "汽水音乐", "LRCLIB")
            val grouped = results.filter { it.title.isNotBlank() }.groupBy { it.source }
            val orderedSources = sourceOrder.filter { grouped.containsKey(it) } +
                grouped.keys.filter { it !in sourceOrder }
            val scored = orderedSources.flatMap { source ->
                (grouped[source] ?: emptyList())
                    .map { it to matchScore(it, track) }
                    .filter { it.second.reliable }
                    .sortedWith(
                        compareByDescending<Pair<LyricCandidate, MatchScore>> { it.second.score }
                            .thenByDescending { it.first.wordLevel },
                    )
                    .take(2)
            }.sortedWith(
                compareByDescending<Pair<LyricCandidate, MatchScore>> { it.second.score }
                    .thenByDescending { it.first.wordLevel },
            )
            // 有满分候选时只考虑满分的：只有可信度（标题/歌手/专辑/时长）全部对得上，才轮到逐字优先。
            val perfect = scored.filter { it.second.score >= 100 }
            val ranked = if (perfect.isNotEmpty()) perfect else scored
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
                // 逐字结果只有在它属于最可信的一档时才直接采用；低分逐字先留着，继续找更高分的。
                if (result.wordLevel && (match.score >= 100 || match.score == topScore)) {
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

    private fun searchAll(query: String, durationMs: Long): List<LyricCandidate> {
        val results = ArrayList<LyricCandidate>()
        val tasks = listOf<OnlineLyricSource>(NeteaseSource(), QqSource(), KugouSource(), QishuiSource(), LrclibSource()).map { source ->
            Thread {
                runCatching {
                    val found = source.search(query, durationMs)
                    synchronized(results) { results.addAll(found) }
                }
            }.also { it.start() }
        }
        tasks.forEach { it.join(20000) }
        return synchronized(results) { results.toList() }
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

    private data class MatchScore(val score: Int, val reliable: Boolean)

    // 移植上游 matchScore.ts：标题/歌手/专辑/时长加权，身份字段不匹配时最高只到 74 分，
    // 低于 75 分不自动采用。这样不会再因为只搜到同名歌就把别人的歌词写进缓存。
    private fun matchScore(candidate: LyricCandidate, track: Track): MatchScore {
        val isQishui = candidate.source == "汽水音乐"
        // 汽水的标题经常是「歌名 + 一堆副标题/版本说明」，整串算相似度会被拉得很低。
        // 只要规范化后的歌名被目标标题整段包含，就按包含处理，不再让长标题把分数压死。
        val normalizedTrackTitle = normalize(titleForMatch(track.title))
        val normalizedCandidateTitle = normalize(titleForMatch(candidate.title))
        val qishuiTitleContained = isQishui && normalizedCandidateTitle.isNotBlank() &&
            normalizedTrackTitle.contains(normalizedCandidateTitle)
        val rawTitleSim = titleSimilarity(track.title, candidate.title)
        val titleSim = if (qishuiTitleContained) maxOf(rawTitleSim, 0.85) else rawTitleSim
        val artistSim = if (track.artist.isBlank()) 1.0 else artistSimilarity(track.artist, candidate.artist)
        val hasTargetAlbum = track.album.isNotBlank()
        val hasSearchAlbum = candidate.album.isNotBlank()
        val albumSim = if (hasTargetAlbum && hasSearchAlbum) titleSimilarity(track.album, candidate.album) else null
        val albumScore = when {
            albumSim != null -> albumSim * 30.0
            !hasTargetAlbum -> 30.0
            else -> 0.0
        }
        // 汽水的标题经常带副标题，但 35% 太容易把视频标题也当成歌词。
        // 70% 只在歌名主体基本一致时才通过，减少看视频时误显示歌词。
        val titleMatched = titleSim >= (if (isQishui) 0.70 else 0.65)
        val artistMatched = track.artist.isBlank() || artistSim >= 0.5
        val albumMatched = if (!hasTargetAlbum) null else if (!hasSearchAlbum) null else (albumSim ?: 0.0) >= 0.65
        val identityReliable = artistMatched || albumMatched == true
        var identity = titleSim * 45.0 + artistSim * 25.0 + albumScore
        // 汽水的改版经常没有同一张专辑信息；标题和歌手都对上时别让专辑分把它压死。
        if (isQishui && titleMatched && artistMatched) {
            identity = maxOf(identity, 95.0)
        }
        if (!titleMatched || !identityReliable) identity = minOf(identity, 74.0)
        val score = (identity * durationMultiplierFor(candidate, track.durationMs))
            .roundToInt().coerceIn(0, 100)
        // 汽水单独放宽：长标题里包含歌名、或标题/歌手至少一边对得上，就允许低于 75 分进候选。
        // 只放宽汽水，其它源仍按原来的 75 分门槛，避免把翻唱/同名歌的歌词写进来。
        val qishuiRelaxed = isQishui && candidate.title.isNotBlank() &&
            track.artist.isNotBlank() && titleMatched && artistMatched && score >= 70
        return MatchScore(score, (titleMatched && identityReliable && score >= 75) || qishuiRelaxed)
    }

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

    /** 汽水的翻版/改版时长和原曲可以差出一分钟，时长惩罚只压到 0.85，别把唯一能对上的源筛掉。 */
    private fun durationMultiplierFor(candidate: LyricCandidate, targetMs: Long): Double {
        val normal = durationMultiplier(targetMs, candidate.durationMs)
        return if (candidate.source == "汽水音乐") maxOf(0.85, normal) else normal
    }

    private fun titleSimilarity(a: String, b: String): Double {
        val n1 = normalize(titleForMatch(a))
        val n2 = normalize(titleForMatch(b))
        if (n1.isBlank() || n2.isBlank()) return 0.0
        if (n1 == n2) return 1.0
        if (n1.contains(n2) || n2.contains(n1)) {
            return minOf(n1.length, n2.length).toDouble() / maxOf(n1.length, n2.length)
        }
        val set1 = n1.toSet()
        val set2 = n2.toSet()
        val union = (set1 + set2).size
        return if (union == 0) 0.0 else set1.intersect(set2).size.toDouble() / union
    }

    private fun artistSimilarity(target: String, search: String): Double {
        fun artists(value: String): List<String> = value
            .split(Regex("[,&、/]|feat\\.?|ft\\.?|featuring|和"))
            .map(::normalize)
            .filter { it.isNotBlank() }
        val targetArtists = artists(target)
        val searchArtists = artists(search)
        if (targetArtists.isEmpty() || searchArtists.isEmpty()) return titleSimilarity(target, search)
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
        return maxOf(mainBonus, titleSimilarity(target, search))
    }

    private val versionMarker = Regex(
        "(instrumental|inst|off\\s*vocal|karaoke|remix|mix|version|ver\\.?|cover|live|edit|arrange|伴奏|カラオケ|インスト|リミックス|remaster)",
        RegexOption.IGNORE_CASE,
    )

    private fun titleForMatch(value: String): String = value
        .replace(Regex("[（(\\[【]\\s*(feat|featuring|ft)\\.?\\s+[^）)\\]】]+[）)\\]】]", RegexOption.IGNORE_CASE), "")
        .replace(Regex("\\b(feat|featuring|ft)\\.?\\s+.+$", RegexOption.IGNORE_CASE), "")
        .replace(Regex("[（(\\[【]([^）)\\]】]+)[）)\\]】]")) { match ->
            if (versionMarker.containsMatchIn(match.groupValues[1])) match.value else ""
        }

    private fun normalize(value: String) = value.lowercase()
        .replace(Regex("[\\p{P}\\p{S}\\s]+"), "")

    private fun fetchCandidate(ctx: Context, candidate: LyricCandidate): LyricDoc? {
        val primary = runCatching {
            when {
                candidate.id.startsWith("netease:") -> NeteaseSource().fetch(candidate)
                candidate.id.startsWith("qq:") -> QqSource().fetch(candidate)
                candidate.id.startsWith("kugou:") -> KugouSource().fetch(candidate)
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

    private fun setDoc(
        ctx: Context,
        result: LyricDoc,
        trackKey: String,
        manualMatch: Boolean,
    ) {
        // 手动匹配是用户明确选的，不让自动结果覆盖。
        if (!manualMatch && manual) return
        val clean = decodeDoc(result)
        // 空歌词/只有一行不能覆盖当前歌词，否则手动选择会把屏幕清空。
        if (clean.lines.size < 2) {
            status = "该来源没有歌词"
            matching = false
            revision++
            notifyListeners()
            return
        }
        doc = clean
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
            Thread {
                runCatching { com.folialite.AiCloudCache.prefetch(currentTrack.title, currentTrack.artist, lyricText) }
            }.start()
        }
        notifyListeners()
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

    fun search(context: Context, query: String): List<LyricCandidate> {
        val ctx = context.applicationContext
        val results = ArrayList<LyricCandidate>()
        val duration = MediaRepo.current?.durationMs ?: 0
        val tasks = listOf<OnlineLyricSource>(NeteaseSource(), QqSource(), KugouSource(), QishuiSource(), LrclibSource()).map { source ->
            Thread {
                runCatching {
                    val found = source.search(query.ifBlank {
                        val track = MediaRepo.current
                        if (track == null) "" else "${track.title} ${track.artist}"
                    }, duration)
                    synchronized(results) { results.addAll(found) }
                }
            }.also { it.start() }
        }
        tasks.forEach { it.join(15000) }
        synchronized(candidateCache) {
            results.forEach { candidateCache[it.id] = it }
        }
        return results
    }

    /**
     * 匹配窗口的歌词预览：按候选 id 异步取一份，不写进当前播放的歌词。
     * 返回 token，页面轮询 pollPreview 直到拿到 JSON。
     */
    fun startPreview(candidateId: String): Int {
        val token = previewSeq.getAndIncrement()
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
        val ctx = context.applicationContext
        val cached = synchronized(candidateCache) { candidateCache[candidateId] }
        val candidate = cached ?: when {
            candidateId.startsWith("netease:") -> LyricCandidate(candidateId, "网易云音乐", "", "")
            candidateId.startsWith("qq:") -> LyricCandidate(candidateId, "QQ 音乐", "", "")
            candidateId.startsWith("kugou:") -> LyricCandidate(candidateId, "酷狗音乐", "", "")
            candidateId.startsWith("qishui:") -> LyricCandidate(candidateId, "汽水音乐", "", "")
            candidateId.startsWith("lrclib:") -> LyricCandidate(candidateId, "LRCLIB", "", "")
            else -> return false
        }
        val track = MediaRepo.current ?: return false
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

    fun clearManual(context: Context) {
        val ctx = context.applicationContext
        val track = MediaRepo.current
        if (track != null) {
            removeManual(track.key)
            // 手动匹配的歌词已经写进磁盘缓存；清掉手动选择时也把那份缓存删掉，
            // 否则 autoSearch 读缓存又把刚清掉的手动结果装回来。
            runCatching { cacheFile(track).delete() }
        }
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
                put("version", 4)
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
        if (json.optInt("version") != 4 || !cacheMatchesTrack(json, track)) {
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

    fun linesToJson(lines: List<LyricLine>): JSONArray {
        val array = JSONArray()
        lines.forEach { line ->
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

    fun hasLyrics(): Boolean = doc?.lines?.isNotEmpty() == true

    fun docJson(): String {
        val currentDoc = doc
        return JSONObject().apply {
            put("rev", revision)
            put("source", status)
            put("manual", manual)
            put("cacheSize", cacheSizeBytes())
            put("cacheCount", cacheFileCount())
            put("matching", matching)
            put("offset", Prefs.lyricOffsetMs)
            put("wordLevel", currentDoc?.wordLevel ?: false)
            put("lines", if (currentDoc == null) JSONArray() else linesToJson(currentDoc.lines))
        }.toString()
    }

    fun hasLyricAt(positionMs: Long): Boolean {
        val currentDoc = doc ?: return false
        return currentDoc.lines.isNotEmpty() && positionMs <= currentDoc.endMs + 5000
    }
}

