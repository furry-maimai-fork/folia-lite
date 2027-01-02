package com.folialite

import android.content.Context
import android.net.Uri
import com.folialite.util.Http
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Callable
import java.util.concurrent.ExecutorCompletionService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Mod market HTTP calls are made in Kotlin so the WebView never talks to the market directly.
 *
 * 目录探测会同时请求官方直连、备用直连镜像和只转发官方站点的 HTTPS 中继；先回来且目录足够新的
 * 一份直接采用，其余请求立即终止。旧版 vercel 部署只有 13 个模组（catalog v1），只在没有任何
 * 新鲜源可用时作最后兜底，不能因为响应快就抢跑。目录里的 `mirrors` 会加入后续的直连候选。
 * 下载与 README 也使用选中的源，失败时换下一个。
 */
object ModMarketClient {
    const val ORIGIN = "https://folium-compound.cielaniska.top"

    private const val LEGACY_VERCEL_ORIGIN = "https://folium-compound.vercel.app"
    private const val CATALOG_FORMAT = "folium-market-catalog"
    /** v3 才有完整的社区/先行测试渠道、预览和 README；v1 是旧站点的残缺目录。 */
    private const val MIN_FRESH_CATALOG_VERSION = 3
    private const val DELISTED_ERROR = "market-mod-delisted"
    private val MOD_ID_PATTERN = Regex("^[a-z0-9][a-z0-9-]*$")
    private val CONTROL_CHARS = Regex("[\\u0000-\\u001f\\u007f]+")

    private const val PROBE_TIMEOUT_MS = 6500
    private const val RELAY_TIMEOUT_MS = 10_000
    private const val PROBE_BUDGET_MS = 15_000L

    /** 一个可直接拼接路径的目录源。中继的 [base] 是转发前缀，[origin] 仍是官方站点身份。 */
    private data class MarketSource(
        val id: String,
        val origin: String,
        val base: String = origin,
        val timeoutMs: Int = PROBE_TIMEOUT_MS,
        val relay: Boolean = false,
    ) {
        fun url(path: String): String = base + path
    }

    private val OFFICIAL_SOURCE = MarketSource("official", ORIGIN)

    /**
     * 直接源：官方主站与旧 Vercel 部署。旧部署已停止更新，保留它仅为在所有新源失败时仍有
     * 一份可展示的目录；不会因为它响应快就选它。目录 `mirrors:[https://...]` 公布的新直连源
     * 会动态加入 [discoveredOrigins]，无需客户端更新。
     */
    private val DIRECT_SOURCE_BASES = listOf(ORIGIN, LEGACY_VERCEL_ORIGIN)

    /**
     * 通用 HTTPS 中继只把官方路径转发回来，不是新的市场运营方；它们只在直连不好时提供传输兜底。
     * 请求完成后仍按目录格式与版本校验，真正下载的 zip 再按目录给出的 SHA-256 校验。
     */
    private val RELAY_SOURCES = listOf(
        MarketSource(
            id = "relay-allorigins",
            origin = ORIGIN,
            base = "https://api.allorigins.win/raw?url=https%3A%2F%2Ffolium-compound.cielaniska.top",
            timeoutMs = RELAY_TIMEOUT_MS,
            relay = true,
        ),
        MarketSource(
            id = "relay-codetabs",
            origin = ORIGIN,
            base = "https://api.codetabs.com/v1/proxy?quest=https%3A%2F%2Ffolium-compound.cielaniska.top",
            timeoutMs = RELAY_TIMEOUT_MS,
            relay = true,
        ),
        MarketSource(
            id = "relay-cors-eu",
            origin = ORIGIN,
            base = "https://cors.eu.org/https://folium-compound.cielaniska.top",
            timeoutMs = RELAY_TIMEOUT_MS,
            relay = true,
        ),
    )

    @Volatile private var preferredSource: MarketSource = OFFICIAL_SOURCE
    @Volatile private var probeAt: Long = 0L

    /** 安装任务的进度（callbackId → JSON），由网页轮询读取。 */
    private val progress = java.util.concurrent.ConcurrentHashMap<String, String>()

    private data class CatalogCandidate(
        val source: MarketSource,
        val body: String,
        val elapsedMs: Long,
        val version: Int,
    )

    fun updateProgress(id: String, json: String) {
        if (id.isNotBlank()) progress[id] = json
    }

    fun progressOf(id: String): String = if (id.isBlank()) "" else progress[id].orEmpty()

    /** 根是 folium-market-catalog、至少有模组；返回版本号，坏数据返回 -1。 */
    private fun catalogVersion(body: String?): Int {
        if (body.isNullOrBlank()) return -1
        return runCatching {
            val root = JSONObject(body)
            val format = root.optString("format", "")
            if (format.isNotEmpty() && format != CATALOG_FORMAT) return@runCatching -1
            if ((root.optJSONArray("mods")?.length() ?: 0) <= 0) return@runCatching -1
            root.optInt("version", 1).takeIf { it >= 1 } ?: -1
        }.getOrDefault(-1)
    }

    private fun directSource(base: String): MarketSource {
        val clean = base.trim().trimEnd('/')
        return when (clean) {
            ORIGIN -> OFFICIAL_SOURCE
            LEGACY_VERCEL_ORIGIN -> MarketSource("vercel-legacy", clean)
            else -> {
                val host = runCatching { Uri.parse(clean).host }.getOrNull().orEmpty().ifBlank { clean }
                MarketSource("mirror:" + host, clean)
            }
        }
    }

    /** 目录里可选带 mirrors:[...]；收下 https 源，下一次探测一起试。 */
    private fun originsFromCatalog(body: String) {
        runCatching {
            val mirrors = JSONObject(body).optJSONArray("mirrors") ?: return
            // 没有持久化：下次只要拿到任一份目录就能再次发现；这里不额外信任不认识的字符串。
            val known = (DIRECT_SOURCE_BASES + discoveredOrigins).toMutableSet()
            for (index in 0 until mirrors.length()) {
                val raw = mirrors.optString(index).trim().trimEnd('/')
                if (raw.startsWith("https://") && raw.length < 160 && known.add(raw)) discover(raw)
            }
        }
    }

    @Volatile private var discoveredOrigins: List<String> = emptyList()

    private fun discover(origin: String) {
        synchronized(this) {
            if (origin !in discoveredOrigins) discoveredOrigins = discoveredOrigins + origin
        }
    }

    /** 优先源（上次最快）在前，其余官方直连、镜像和中继一起参与下一次竞速。 */
    private fun allSources(): List<MarketSource> {
        val direct = (DIRECT_SOURCE_BASES + discoveredOrigins).distinct().map(::directSource)
        return (listOf(preferredSource) + direct + RELAY_SOURCES).distinctBy { it.base }
    }

    /**
     * 并发探一遍所有源：先返回且版本足够新的目录直接采用；旧 Vercel v1 只记录为最后的兜底，
     * 不会因为比官方快而被当成最新目录。全部失败返回 null（调用方回退缓存）。
     */
    private fun fetchBestCatalog(): CatalogCandidate? {
        val sources = allSources()
        if (sources.isEmpty()) return null
        val pool = Executors.newFixedThreadPool(sources.size) { task ->
            Thread(task, "mod-market-probe").apply { isDaemon = true }
        }
        val service = ExecutorCompletionService<CatalogCandidate?>(pool)
        sources.forEach { source ->
            service.submit(Callable {
                val started = System.nanoTime()
                val body = Http.get(
                    source.url("/catalog.json"),
                    mapOf("Accept" to "application/json"),
                    source.timeoutMs,
                )
                val elapsed = (System.nanoTime() - started) / 1_000_000L
                val version = catalogVersion(body)
                if (version < 0) null else CatalogCandidate(source, body as String, elapsed, version)
            })
        }
        val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(PROBE_BUDGET_MS)
        var remaining = sources.size
        var fallback: CatalogCandidate? = null
        try {
            while (remaining > 0) {
                val left = deadline - System.nanoTime()
                if (left <= 0) break
                val future = runCatching { service.poll(left, TimeUnit.NANOSECONDS) }.getOrNull() ?: break
                remaining -= 1
                val answer = runCatching { future.get() }.getOrNull() ?: continue
                if (answer.version < MIN_FRESH_CATALOG_VERSION) {
                    if (fallback == null || answer.version > fallback.version) fallback = answer
                    continue
                }
                preferredSource = answer.source
                probeAt = System.currentTimeMillis()
                originsFromCatalog(answer.body)
                return answer
            }
            fallback?.let {
                preferredSource = it.source
                probeAt = System.currentTimeMillis()
                originsFromCatalog(it.body)
                return it
            }
            return null
        } finally {
            pool.shutdownNow()
        }
    }

    /**
     * 把 preview 的相对路径改成当前胜出源的绝对地址，两个市场界面（Lite 自绘页和原版
     * ModsWindow）都能直接加载；缓存仍保存原始相对目录，换源后不会残留上一条线路的地址。
     */
    /**
     * 目录的下架名单和上游桌面版 normalizeCatalog 保持同一语义：
     * 只认合法 id，原因去掉控制字符并截到 500 字，重复 id 只留第一条，缺少/非数组视为空名单；
     * 下架项优先于同 id 的普通模组或 Awesome 条目，后两者不再下发给市场列表。
     * 缓存仍保存服务端原始正文，所以下架后重新上架时下一次刷新就能恢复。
     */
    private fun applyDelistedPolicy(root: JSONObject) {
        val normalized = org.json.JSONArray()
        val delistedIds = LinkedHashSet<String>()
        val rawDelisted = root.optJSONArray("delisted")
        if (rawDelisted != null) {
            for (index in 0 until rawDelisted.length()) {
                val item = rawDelisted.optJSONObject(index) ?: continue
                val id = (item.opt("id") as? String)?.takeIf { MOD_ID_PATTERN.matches(it) } ?: continue
                if (!delistedIds.add(id)) continue
                val rawReason = item.opt("reason") as? String
                val reason = rawReason
                    ?.replace(CONTROL_CHARS, " ")
                    ?.trim()
                    ?.take(500)
                    ?.takeIf { it.isNotEmpty() }
                normalized.put(JSONObject().apply {
                    put("id", id)
                    put("reason", reason ?: JSONObject.NULL)
                })
            }
        }
        root.put("delisted", normalized)
        if (delistedIds.isEmpty()) return
        for (key in listOf("mods", "awesome")) {
            val entries = root.optJSONArray(key) ?: continue
            val kept = org.json.JSONArray()
            for (index in 0 until entries.length()) {
                val entry = entries.optJSONObject(index) ?: continue
                if (entry.optString("id") !in delistedIds) kept.put(entry)
            }
            root.put(key, kept)
        }
    }

    private fun isDelistedIn(raw: String?, modId: String): Boolean {
        if (raw.isNullOrBlank() || !MOD_ID_PATTERN.matches(modId)) return false
        return runCatching {
            val entries = JSONObject(raw).optJSONArray("delisted") ?: return@runCatching false
            (0 until entries.length()).any { index ->
                val item = entries.optJSONObject(index) ?: return@any false
                (item.opt("id") as? String) == modId
            }
        }.getOrDefault(false)
    }

    private fun isListedIn(raw: String?, modId: String): Boolean {
        if (raw.isNullOrBlank() || !MOD_ID_PATTERN.matches(modId) || isDelistedIn(raw, modId)) return false
        return runCatching {
            val root = JSONObject(raw)
            val mods = root.optJSONArray("mods")
            if (mods != null && (0 until mods.length()).any { mods.optJSONObject(it)?.optString("id") == modId }) {
                return@runCatching true
            }
            val awesome = root.optJSONArray("awesome")
            awesome != null && (0 until awesome.length()).any { index ->
                val entry = awesome.optJSONObject(index) ?: return@any false
                entry.optString("id") == modId && entry.optJSONObject("download") != null
            }
        }.getOrDefault(false)
    }

    private fun readCachedRaw(context: Context): String {
        val cache = File(context.filesDir, "mod-market/catalog.json")
        return runCatching { if (cache.exists()) cache.readText() else "" }.getOrDefault("")
    }

    private fun writeCachedRaw(context: Context, raw: String) {
        if (raw.isBlank()) return
        runCatching {
            val cache = File(context.filesDir, "mod-market/catalog.json")
            cache.parentFile?.mkdirs()
            cache.writeText(raw)
        }
    }

    private fun catalogForWeb(raw: String, source: MarketSource): String {
        if (raw.isBlank()) return raw
        return runCatching {
            val root = JSONObject(raw)
            applyDelistedPolicy(root)
            val mods = root.optJSONArray("mods") ?: return raw
            val base = source.base.trimEnd('/')
            for (index in 0 until mods.length()) {
                val mod = mods.optJSONObject(index) ?: continue
                val preview = mod.optJSONObject("preview") ?: continue
                val url = preview.optString("url", "")
                if (url.startsWith("/")) preview.put("url", base + url)
            }
            root.toString()
        }.getOrDefault(raw)
    }

    private fun putSource(answer: JSONObject, source: MarketSource) {
        answer.put("origin", source.origin)
        answer.put("assetBase", source.base)
        answer.put("source", source.id)
        answer.put("relay", source.relay)
        answer.put("mirror", source.id != OFFICIAL_SOURCE.id)
    }

    fun catalog(context: Context): String {
        val cache = File(context.filesDir, "mod-market/catalog.json")
        val cached = runCatching { if (cache.exists()) cache.readText() else "" }.getOrDefault("")
        val best = fetchBestCatalog()
        val raw = best?.body ?: cached
        if (best != null && raw.isNotBlank() && raw != cached) {
            runCatching {
                cache.parentFile?.mkdirs()
                cache.writeText(raw)
            }
        }
        val source = best?.source ?: preferredSource
        return JSONObject().apply {
            put("ok", raw.isNotBlank())
            put("body", catalogForWeb(raw, source))
            putSource(this, source)
            if (best != null) put("probeMs", best.elapsedMs)
        }.toString()
    }

    /** Never touches the network: used from the synchronous Gecko prompt bridge. */
    fun cachedCatalog(context: Context): String {
        val cache = File(context.filesDir, "mod-market/catalog.json")
        val raw = runCatching { if (cache.exists()) cache.readText() else "" }.getOrDefault("")
        val source = preferredSource
        return JSONObject().apply {
            put("ok", raw.isNotBlank())
            put("body", catalogForWeb(raw, source))
            putSource(this, source)
            if (raw.isBlank()) put("error", NativeTexts.marketLoading())
        }.toString()
    }

    fun prefetch(context: Context) {
        Thread {
            runCatching { catalog(context.applicationContext) }
        }.start()
    }

    private fun pathOf(url: String): String? {
        val text = url.trim()
        if (text.startsWith("/")) return text
        val uri = runCatching { Uri.parse(text) }.getOrNull() ?: return null
        if (uri.scheme != "https") return null
        val host = uri.host ?: return null
        val knownHosts = (DIRECT_SOURCE_BASES + discoveredOrigins).mapNotNull { runCatching { Uri.parse(it).host }.getOrNull() }
        if (host !in knownHosts) return null
        val path = uri.encodedPath ?: return null
        return path
    }

    private fun originForAbsolute(url: String): String? {
        val uri = runCatching { Uri.parse(url.trim()) }.getOrNull() ?: return null
        if (uri.scheme != "https") return null
        val host = uri.host ?: return null
        val known = (DIRECT_SOURCE_BASES + discoveredOrigins).firstOrNull {
            runCatching { Uri.parse(it).host == host }.getOrDefault(false)
        }
        return known?.trimEnd('/')
    }

    /** README 同样跑一遍多源竞速；任何一个先返回非空正文就直接用它，不再按列表慢慢等超时。 */
    private fun fetchBestReadme(path: String): Pair<MarketSource, String>? {
        val sources = allSources()
        if (sources.isEmpty()) return null
        val pool = Executors.newFixedThreadPool(sources.size) { task ->
            Thread(task, "mod-market-readme-probe").apply { isDaemon = true }
        }
        val service = ExecutorCompletionService<Pair<MarketSource, String>?>(pool)
        sources.forEach { source ->
            service.submit(Callable {
                val body = Http.get(source.url(path), timeoutMs = source.timeoutMs)
                if (body.isNullOrBlank()) null else Pair(source, body)
            })
        }
        val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(PROBE_BUDGET_MS)
        var remaining = sources.size
        try {
            while (remaining > 0) {
                val left = deadline - System.nanoTime()
                if (left <= 0) break
                val future = runCatching { service.poll(left, TimeUnit.NANOSECONDS) }.getOrNull() ?: break
                remaining -= 1
                val answer = runCatching { future.get() }.getOrNull() ?: continue
                preferredSource = answer.first
                probeAt = System.currentTimeMillis()
                return answer
            }
            return null
        } finally {
            pool.shutdownNow()
        }
    }

    fun readme(context: Context, url: String): String {
        val text = url.trim()
        val path = when {
            text.startsWith("/readmes/") -> text
            text.startsWith("https://") -> pathOf(text)?.takeIf { it.startsWith("/readmes/") }
            else -> null
        }
        if (path == null || path.contains("..")) {
            return JSONObject().put("ok", false).put("error", "invalid-readme").toString()
        }
        val file = File(context.filesDir, "mod-market/readme-" + (ORIGIN + path).hashCode() + ".md")
        val cached = runCatching { if (file.exists()) file.readText() else "" }.getOrDefault("")
        val winner = fetchBestReadme(path)
        val body = winner?.second ?: cached
        if (winner != null && body != cached) {
            runCatching {
                file.parentFile?.mkdirs()
                file.writeText(body)
            }
        }
        return JSONObject().apply {
            put("ok", body.isNotBlank())
            put("body", body)
            if (winner != null) {
                put("source", winner.first.id)
                put("origin", winner.first.origin)
            }
        }.toString()
    }

    private fun report(onProgress: ((JSONObject) -> Unit)?, phase: String, received: Long = 0, total: Long = 0, origin: String = "", error: String? = null) {
        val json = JSONObject().apply {
            put("phase", phase)
            if (phase == "download") {
                put("received", received)
                if (total > 0) put("total", total)
            }
            if (origin.isNotBlank()) put("origin", origin)
            if (error != null) put("error", error)
        }
        runCatching { onProgress?.invoke(json) }
    }

    private fun downloadFrom(context: Context, source: MarketSource, path: String, target: String, onProgress: ((JSONObject) -> Unit)?): JSONObject {
        val safeUrl = source.url(path)
        val temp = File(context.cacheDir, "market-" + System.nanoTime() + ".zip")
        var conn: HttpURLConnection? = null
        var httpStatus = 0
        try {
            conn = (URL(safeUrl).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 10000
                readTimeout = 30000
                instanceFollowRedirects = true
                setRequestProperty("User-Agent", "Folia-Lite/" + BuildConfig.VERSION_NAME)
                setRequestProperty("Accept-Encoding", "identity")
            }
            httpStatus = conn.responseCode
            if (httpStatus !in 200..299) error(NativeTexts.downloadFailedHttp(httpStatus))
            val digest = MessageDigest.getInstance("SHA-256")
            val total = conn.contentLengthLong.takeIf { it > 0 } ?: 0L
            var received = 0L
            var lastReport = 0L
            report(onProgress, "download", 0, total, source.origin)
            conn.inputStream.use { input ->
                temp.outputStream().use { output ->
                    val buffer = ByteArray(16 * 1024)
                    while (true) {
                        val read = input.read(buffer)
                        if (read <= 0) break
                        received += read
                        if (received > 64L * 1024 * 1024) error(NativeTexts.modTooLarge())
                        digest.update(buffer, 0, read)
                        output.write(buffer, 0, read)
                        val now = System.currentTimeMillis()
                        if (now - lastReport >= 120) {
                            lastReport = now
                            report(onProgress, "download", received, total, source.origin)
                        }
                    }
                }
            }
            report(onProgress, "download", received, total.let { if (it > 0) it else received }, source.origin)
            val actual = digest.digest().joinToString("") { "%02x".format(it) }
            if (actual != target) {
                temp.delete()
                return JSONObject().put("ok", false).put("error", NativeTexts.shaFailed()).put("retry", true)
            }
            report(onProgress, "install", received, total, source.origin)
            val result = ModStore.importZip(context, Uri.fromFile(temp), marketOrigin = true)
            temp.delete()
            return result
        } catch (exception: Exception) {
            temp.delete()
            return JSONObject()
                .put("ok", false)
                .put("error", exception.message ?: NativeTexts.downloadFailed())
                .put("retry", true)
                .apply { if (httpStatus > 0) put("httpStatus", httpStatus) }
        } finally {
            conn?.disconnect()
        }
    }

    private fun installAt(context: Context, url: String, sha256: String, onProgress: ((JSONObject) -> Unit)? = null): JSONObject {
        val path = pathOf(url) ?: return JSONObject().put("ok", false).put("error", NativeTexts.downloadUrlOutsideMarket())
        if (!path.startsWith("/downloads/") || path.contains("..")) {
            return JSONObject().put("ok", false).put("error", NativeTexts.downloadUrlOutsideMarket())
        }
        val target = sha256.trim().lowercase()
        if (!Regex("^[0-9a-f]{64}$").matches(target)) {
            return JSONObject().put("ok", false).put("error", NativeTexts.marketChecksumInvalid())
        }
        val absoluteOrigin = originForAbsolute(url)
        val all = allSources()
        val sources = if (absoluteOrigin != null) {
            // 绝对地址明确属于某个直连源时先试它；同身份的其余源保持上次胜出优先。
            all.sortedBy { if (it.origin == absoluteOrigin) 0 else 1 }
        } else all
        var lastError = NativeTexts.downloadFailed()
        for (source in sources) {
            val result = downloadFrom(context, source, path, target, onProgress)
            if (result.optBoolean("ok")) {
                preferredSource = source
                report(onProgress, "done", origin = source.origin)
                return result
            }
            lastError = result.optString("error", lastError)
            if (!result.optBoolean("retry")) return result
        }
        report(onProgress, "error", error = lastError)
        return JSONObject().put("ok", false).put("error", lastError)
    }

    /**
     * 安装/更新前按 modId 核对目录：本地缓存的目录没列出它，或把它标成下架，就强制重新读取目录。
     * 新目录确认下架时拒绝安装并返回稳定错误码 `market-mod-delisted`；重新上架后可正常安装。
     * 已缓存安装包实际返回 404 时也复查一次，避免刚下架的商品仍被旧目录安装。
     * 不带 modId 的旧调用（旧版 WebView / Gecko 桥）保持原有直接安装行为。
     */
    fun install(
        context: Context,
        url: String,
        sha256: String,
        onProgress: ((JSONObject) -> Unit)? = null,
        modId: String = "",
    ): String {
        return try {
        var raw = if (modId.isNotBlank()) readCachedRaw(context) else ""
        if (modId.isNotBlank() && !isListedIn(raw, modId)) {
            val fresh = fetchBestCatalog()
            if (fresh != null) {
                raw = fresh.body
                writeCachedRaw(context, raw)
            }
        }
        if (modId.isNotBlank() && isDelistedIn(raw, modId)) {
            report(onProgress, "error", error = DELISTED_ERROR)
            return JSONObject().put("ok", false).put("error", DELISTED_ERROR).toString()
        }
        if (modId.isNotBlank() && !isListedIn(raw, modId)) {
            report(onProgress, "error", error = "market-mod-not-found")
            return JSONObject().put("ok", false).put("error", "market-mod-not-found").toString()
        }
        val result = installAt(context, url, sha256, onProgress)
        if (!result.optBoolean("ok") && modId.isNotBlank() && result.optInt("httpStatus", 0) == 404) {
            val fresh = fetchBestCatalog()
            val refreshed = fresh?.body
            if (refreshed != null) writeCachedRaw(context, refreshed)
            if (isDelistedIn(refreshed, modId)) {
                report(onProgress, "error", error = DELISTED_ERROR)
                return JSONObject().put("ok", false).put("error", DELISTED_ERROR).toString()
            }
        }
            result.toString()
        } catch (exception: Exception) {
            JSONObject().put("ok", false).put("error", exception.message ?: NativeTexts.installFailed()).toString()
        }
    }
}
