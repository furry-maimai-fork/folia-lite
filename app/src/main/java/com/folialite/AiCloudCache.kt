package com.folialite

import com.folialite.media.MediaRepo
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

// 云缓存客户端。只走服务端**公开**的那几个接口（/api/ai-cache/*），地址写死，
// 不需要 SYNC_TOKEN，也不改服务端任何一行。
//
// 键跟原版客户端一致：`md5("v1\ntheme\n\n<歌名>\n<歌手>")` —— 主题是跟着**歌**走的，
// 翻唱/现场版歌词不同、配色还是那套，所以键里不放歌词正文。
//
// 服务端实际存了两种 kind：`theme`（整份就是 DualTheme）和 `stage`（歌词 + policy 算键，
// 主题在 payload.theme 上）。历史数据绝大多数是 `stage`，所以只查 `theme` 会大面积漏，
// 这里两条都查：精确键先试 theme，再按歌名要 theme / stage 两批候选。
//
// 两条纪律：
//  1. 缓存永不阻塞功能：网络错、超时、形状不对，一律当成「云端没有」，前端照常生成。
//  2. 拉回来的东西一律当不可信输入：形状不对就跟没命中一样。
object AiCloudCache {
    private var appContext: android.content.Context? = null

    fun init(context: android.content.Context) {
        appContext = context.applicationContext
    }

    private const val BASE_URL = "https://api.folia-ce.cn"
    private const val CACHE_SCHEMA = "v1"
    private const val THEME_KIND = "theme"
    private const val STAGE_KIND = "stage"
    private const val CONNECT_TIMEOUT_MS = 6_000
    private const val READ_TIMEOUT_MS = 8_000
    /** 一个词要能当证据至少得这么长（压平后）；单字在几乎每首歌里都能撞上。 */
    private const val MIN_EVIDENCE_LENGTH = 2
    /** 同一批最多回几条，够界面挑就行。 */
    private const val MAX_MATCHES = 5

    /*
     * 不构成证据的词：代词、助词、连词、程度副词 —— 任何一首歌里都有，
     * 靠它们「匹配上」等于没匹配。全是压平后（去空白、转小写）的形式。
     */
    private val NON_EVIDENCE = setOf(
        "我", "你", "他", "她", "它", "我们", "你们", "他们", "自己",
        "的", "了", "着", "过", "吗", "呢", "吧", "啊", "呀", "哦",
        "把", "被", "和", "与", "跟", "就", "都", "也", "还", "又", "再",
        "在", "是", "有", "没", "不", "很", "太", "最", "更", "会", "能",
        "这", "那", "这个", "那个", "什么", "怎么", "为什么", "一个", "一些",
        "the", "a", "an", "and", "or", "of", "to", "in", "on", "is", "are",
        "my", "me", "you", "it", "that", "this",
    )

    fun md5(value: String): String {
        val digest = MessageDigest.getInstance("MD5").digest(value.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { byte -> "%02x".format(byte) }
    }

    /** 主题在云端的那把键；歌名歌手都空时返回空串（那就没有可查的东西）。 */
    fun themeKey(songTitle: String?, songArtist: String?): String {
        val title = songTitle.orEmpty().trim()
        if (title.isEmpty()) return ""
        return md5("$CACHE_SCHEMA\n$THEME_KIND\n\n$title\n${songArtist.orEmpty().trim()}")
    }

    private val cacheLock = Any()

    private fun cachedPayload(key: String): String? = synchronized(cacheLock) {
        if (key.isEmpty()) return null
        runCatching { JSONObject(Prefs.aiCloudPrefetchJson).optString(key, "") }
            .getOrNull()?.takeIf { it.isNotBlank() }
    }

    private fun storePrefetched(key: String, payload: String) {
        if (key.isEmpty() || payload.isBlank()) return
        synchronized(cacheLock) {
            runCatching {
                val map = JSONObject(Prefs.aiCloudPrefetchJson)
                map.put(key, payload)
                // 只保留最近的一小批，避免 SharedPreferences 无限增长。
                if (map.length() > 40) {
                    val keys = map.keys().asSequence().toList()
                    keys.take(map.length() - 40).forEach(map::remove)
                }
                Prefs.aiCloudPrefetchJson = map.toString()
            }
        }
    }

    /**
     * 歌曲一换就按精确键预取，不依赖歌词/WebView。精确键只需要歌名和歌手，
     * 因此后台播放、WebView 被冻结时也能先发出云端请求。
     */
    fun prefetchExact(songTitle: String?, songArtist: String?) {
        val key = themeKey(songTitle, songArtist)
        if (key.isEmpty() || cachedPayload(key) != null) return
        val payload = fetchTheme(THEME_KIND, key) ?: return
        storePrefetched(key, payload)
        applyNativeCloudTheme(songTitle, songArtist, payload)
    }

    /**
     * 原生直接把云主题推给所有 WebView（悬浮窗/锁屏/主界面）。
     * 这样后台不需要等 WebView 唤醒才有高亮色。
     */
    private fun applyNativeCloudTheme(songTitle: String?, songArtist: String?, payload: String) {
        val context = appContext ?: return
        val current = MediaRepo.current ?: return
        if (songTitle.orEmpty().trim() != current.title || songArtist.orEmpty().trim() != current.artist) return
        val dual = runCatching { JSONObject(payload) }.getOrNull() ?: return
        AiThemeStore.save(current.key, payload)
        val serialized = JSONObject().apply {
            put("dual", dual)
            put("mode", "ai")
            put("songKey", current.key)
        }.toString()
        ThemePush.push(context, serialized)
    }

    /**
     * 原生后台预取：歌曲歌词就绪时直接查云端并落本地，不等 WebView 唤醒。
     * 只缓存精确命中的主题，避免把“按歌词词命中”的候选当成确定结果。
     */
    fun prefetch(songTitle: String?, songArtist: String?, lyricText: String) {
        val key = themeKey(songTitle, songArtist)
        if (key.isEmpty() || cachedPayload(key) != null) return
        val result = runCatching { lookup(songTitle, songArtist, lyricText) }.getOrNull() ?: return
        val json = runCatching { JSONObject(result) }.getOrNull() ?: return
        // stage 条目通常按歌词词命中（matched = words），不能只收 exact；
        // 否则云端绝大部分主题都不会在后台应用，只有前台 Web 才看得到。
        if (json.optString("status") != "hit") return
        val payload = json.optString("payload", "")
        if (payload.isNotBlank()) {
            storePrefetched(key, payload)
            applyNativeCloudTheme(songTitle, songArtist, payload)
        }
    }

    private fun open(path: String, method: String, body: String?): HttpURLConnection? = runCatching {
        val connection = URL("$BASE_URL/$path").openConnection() as HttpURLConnection
        connection.requestMethod = method
        connection.connectTimeout = CONNECT_TIMEOUT_MS
        connection.readTimeout = READ_TIMEOUT_MS
        connection.setRequestProperty("Accept", "application/json")
        connection.setRequestProperty("User-Agent", "Folia-Lite-Android/${com.folialite.BuildConfig.VERSION_NAME}")
        if (body != null) {
            connection.doOutput = true
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
            connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
        }
        connection
    }.getOrNull()

    private fun readJson(path: String, method: String = "GET", body: String? = null): JSONObject? =
        runCatching {
            val connection = open(path, method, body) ?: return null
            try {
                if (connection.responseCode !in 200..299) return null
                val text = connection.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                JSONObject(text)
            } finally {
                connection.disconnect()
            }
        }.getOrNull()

    /** 按 (kind, key) 取一条，返回**主题**那份 JSON（stage 条目取 payload.theme）。 */
    private fun fetchTheme(kind: String, key: String): String? {
        if (key.isEmpty()) return null
        val data = readJson("api/ai-cache/$kind/$key") ?: return null
        if (!data.optBoolean("hit", false)) return null
        val entry = data.optJSONObject("entry") ?: return null
        val payload = entry.opt("payload") ?: return null
        return themeOf(kind, payloadJsonString(payload))
    }

    /** `theme` 就是整份主题；`stage` 的主题挂在 `payload.theme` 上。 */
    private fun themeOf(kind: String, payloadJson: String?): String? {
        if (payloadJson == null) return null
        if (kind != STAGE_KIND) return payloadJson
        val root = runCatching { JSONObject(payloadJson) }.getOrNull() ?: return null
        return root.optJSONObject("theme")?.toString()
    }

    /** 按歌名要一批候选：[key 与它标的高亮词]。 */
    private fun resolveCandidates(kind: String, songTitle: String): List<Pair<String, List<String>>> {
        val title = songTitle.trim()
        if (title.isEmpty()) return emptyList()
        val body = JSONObject().apply {
            put("kind", kind)
            put("songTitle", title)
        }.toString()
        val data = readJson("api/ai-cache/resolve", "POST", body) ?: return emptyList()
        val candidates = data.optJSONArray("candidates") ?: return emptyList()
        val out = ArrayList<Pair<String, List<String>>>()
        for (index in 0 until candidates.length()) {
            val candidate = candidates.optJSONObject(index) ?: continue
            val key = candidate.optString("key", "")
            if (!key.matches(Regex("^[a-f0-9]{32}$"))) continue
            val words = ArrayList<String>()
            val listed = candidate.optJSONArray("words")
            if (listed != null) {
                for (wordIndex in 0 until listed.length()) {
                    val word = listed.optString(wordIndex, "").trim()
                    if (word.isNotEmpty() && !words.contains(word)) words.add(word)
                }
            }
            out.add(key to words)
        }
        return out
    }

    /** 压平：去掉所有空白并转小写 —— LRC 里多一个空格不该判成「不是同一个词」。 */
    private fun flatten(value: String): String = value.replace(Regex("\\s+"), "").lowercase()

    /**
     * 一条候选算不算「就是这首歌」：**它标的高亮词，在手上这段歌词里全都找得到**。
     * 单字和虚词不算证据；一个能当证据的词都没有时不算匹配（没有凭据）。
     */
    fun matchesLyric(words: List<String>, lyricText: String): Boolean {
        val haystack = flatten(lyricText)
        if (haystack.isEmpty()) return false
        val evidence = words
            .map { flatten(it) }
            .filter { it.length >= MIN_EVIDENCE_LENGTH && it !in NON_EVIDENCE }
            .distinct()
        if (evidence.isEmpty()) return false
        return evidence.all { haystack.contains(it) }
    }

    /**
     * 查一首歌的云缓存，结果是给 JS 的 JSON：
     *  - `{"status":"hit","matched":"exact"|"words","key":...,"payload":...,"candidates":N,"entries":[...]}`
     *  - `{"status":"miss"}` 云端没有
     *  - `{"status":"unavailable"}` 没网 / 服务端不对，前端照常生成
     */
    fun lookup(songTitle: String?, songArtist: String?, lyricText: String): String {
        val key = themeKey(songTitle, songArtist)
        if (key.isEmpty()) return JSONObject().put("status", "miss").toString()

        // 原生后台已经预取过：WebView 醒来后直接命中，不再等网络。
        cachedPayload(key)?.let { payload ->
            return JSONObject().apply {
                put("status", "hit")
                put("matched", "exact")
                put("key", key)
                put("payload", payload)
                put("candidates", 1)
                put("entries", JSONArray().put(JSONObject().put("key", key).put("payload", payload)))
            }.toString()
        }

        /* 一、精确键（只有 theme 是这么算的） */
        val exact = fetchTheme(THEME_KIND, key)
        if (exact != null && passesWordsCheck(exact, lyricText)) {
            storePrefetched(key, exact)
            return JSONObject().apply {
                put("status", "hit")
                put("matched", "exact")
                put("key", key)
                put("payload", exact)
                put("candidates", 1)
                put("entries", JSONArray().put(JSONObject().put("key", key).put("payload", exact)))
            }.toString()
        }

        /*
         * 二、按歌名兜底。`stage` 是要查的：线上绝大多数条目都存在这个 kind 下。
         * 多条候选同时匹配时**一次全带回去**，由前端挑，原生不替它决定。
         */
        val entries = JSONArray()
        var firstKey = ""
        var firstPayload = ""
        for (kind in listOf(STAGE_KIND, THEME_KIND)) {
            if (entries.length() >= MAX_MATCHES) break
            for ((candidateKey, words) in resolveCandidates(kind, songTitle.orEmpty())) {
                if (entries.length() >= MAX_MATCHES) break
                if (!matchesLyric(words, lyricText)) continue
                val payload = fetchTheme(kind, candidateKey) ?: continue
                if (firstKey.isEmpty()) {
                    firstKey = candidateKey
                    firstPayload = payload
                }
                entries.put(JSONObject().put("key", candidateKey).put("payload", payload).put("kind", kind))
            }
        }
        if (entries.length() == 0) return JSONObject().put("status", "miss").toString()
        return JSONObject().apply {
            put("status", "hit")
            put("matched", "words")
            put("key", firstKey)
            put("payload", firstPayload)
            put("candidates", entries.length())
            put("entries", entries)
        }.toString()
    }

    /** 有歌词时，「命中」那一档也要过高亮词这一关；没歌词就没得判，照旧放行。 */
    private fun passesWordsCheck(payloadJson: String, lyricText: String): Boolean {
        if (lyricText.isBlank()) return true
        val words = highlightWordsOf(payloadJson)
        if (words.isEmpty()) return true
        return matchesLyric(words, lyricText)
    }

    /** 取一份 payload 里 AI 标的高亮词（两种形状都收：整份主题 / `payload.theme`）。 */
    private fun highlightWordsOf(payloadJson: String): List<String> {
        val root = runCatching { JSONObject(payloadJson) }.getOrNull() ?: return emptyList()
        val theme = root.optJSONObject("theme") ?: root
        val out = ArrayList<String>()
        fun read(value: Any?) {
            val array = value as? JSONArray ?: return
            for (index in 0 until array.length()) {
                val entry = array.optJSONObject(index) ?: continue
                val word = entry.optString("word", "").trim()
                if (word.isNotEmpty() && !out.contains(word)) out.add(word)
            }
        }
        read(theme.opt("wordColors"))
        read(theme.optJSONObject("light")?.opt("wordColors"))
        read(theme.optJSONObject("dark")?.opt("wordColors"))
        return out
    }

    /**
     * 探一次云端：往返毫秒 + HTTP 状态。面板上那个「延迟检测」就是它。
     *
     * 时间只量**真正发生网络往返**的那一段：`openConnection()` 本身不建连，
     * 必须等到 `responseCode` 才会连上去 —— 之前把起点放在它前面量出来永远是 0~1ms。
     */
    fun ping(): String {
        val connection = open("api/ai-cache/songs?limit=1", "GET", null)
        val startedAt = System.currentTimeMillis()
        val status = runCatching { connection?.responseCode ?: 0 }.getOrDefault(0)
        val elapsedMs = System.currentTimeMillis() - startedAt
        runCatching { connection?.disconnect() }
        return JSONObject().apply {
            put("ok", status in 200..299)
            put("status", status)
            put("ms", elapsedMs)
        }.toString()
    }

    /**
     * 把刚生成的主题推到云端。带上 `songTitle` 是为了 `/stage` 能按歌名搜到；
     * **不带 `lyricHash`**：带了服务端就会拿平台上的歌词重算并比对，格式一有出入就
     * 400 拒收，而这里的目标只是「别人也能拿到这份答案」。不带即按未验证放行。
     */
    fun upload(songTitle: String?, songArtist: String?, payloadJson: String): Boolean {
        val key = themeKey(songTitle, songArtist)
        if (key.isEmpty()) return false
        val payload = runCatching { JSONObject(payloadJson) }.getOrNull() ?: return false
        if (payload.length() == 0) return false
        val body = JSONObject().apply {
            put("payload", payload)
            put("songTitle", songTitle.orEmpty().trim())
        }.toString()
        val data = readJson("api/ai-cache/$THEME_KIND/$key", "PUT", body) ?: return false
        return data.optBoolean("ok", false)
    }

    private fun payloadJsonString(payload: Any): String? = when (payload) {
        is JSONObject -> payload.toString()
        is JSONArray -> payload.toString()
        is String -> payload
        JSONObject.NULL -> null
        else -> payload.toString()
    }
}
