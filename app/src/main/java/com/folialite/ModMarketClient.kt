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
 * 目录和下载会同时探测可用站点（官方 + 备用镜像），选先响应的线路；下载失败会换下一个。
 */
object ModMarketClient {
    const val ORIGIN = "https://folium-compound.cielaniska.top"

    /**
     * 市场同内容的备用入口。官方目前只有 ciellaniska.top；旧文档里的 vercel.app 仍保留作兜底，
     * 再加上目录自己通过 `mirrors` 字段公布的地址（上游以后加镜像不用等客户端更新）。
     */
    private val ORIGIN_CANDIDATES = listOf(
        ORIGIN,
        "https://folium-compound.vercel.app",
    )

    @Volatile private var preferredOrigin: String = ORIGIN
    @Volatile private var probeAt: Long = 0L

    private const val PROBE_TIMEOUT_MS = 6500
    private const val PROBE_BUDGET_MS = 8000L

    /** 安装任务的进度（callbackId → JSON），由网页轮询读取。 */
    private val progress = java.util.concurrent.ConcurrentHashMap<String, String>()

    fun updateProgress(id: String, json: String) {
        if (id.isNotBlank()) progress[id] = json
    }

    fun progressOf(id: String): String = if (id.isBlank()) "" else progress[id].orEmpty()

    private fun validCatalog(body: String?): Boolean {
        if (body.isNullOrBlank()) return false
        return runCatching { JSONObject(body).optJSONArray("mods")?.length() ?: 0 }.getOrDefault(0) > 0
    }

    /** 目录里可选带 mirrors:[...]；收下 https 源，下一次探测一起试。 */
    private fun originsFromCatalog(body: String) {
        runCatching {
            val mirrors = JSONObject(body).optJSONArray("mirrors") ?: return
            // 没有持久化：下次只要拿到任一份目录就能再次发现；这里不额外信任不认识的字符串。
            val known = ORIGIN_CANDIDATES.toMutableSet()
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

    private fun allOrigins(): List<String> = (listOf(preferredOrigin) + ORIGIN_CANDIDATES + discoveredOrigins).distinct()

    /** 并发探一遍各站点的目录，先用最快回来的；通通失败返回 null（调用方回退缓存）。 */
    private fun fetchBestCatalog(): Triple<String, String, Long>? {
        val origins = allOrigins()
        if (origins.isEmpty()) return null
        val pool = Executors.newFixedThreadPool(origins.size) { task ->
            Thread(task, "mod-market-probe").apply { isDaemon = true }
        }
        val service = ExecutorCompletionService<Triple<String, String, Long>>(pool)
        origins.forEach { origin ->
            service.submit(Callable {
                val started = System.nanoTime()
                val body = Http.get("$origin/catalog.json", mapOf("Accept" to "application/json"), PROBE_TIMEOUT_MS)
                val elapsed = (System.nanoTime() - started) / 1_000_000L
                if (validCatalog(body)) Triple(body as String, origin, elapsed) else null
            })
        }
        val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(PROBE_BUDGET_MS)
        var remaining = origins.size
        while (remaining > 0) {
            val left = deadline - System.nanoTime()
            if (left <= 0) break
            val future = runCatching { service.poll(left, TimeUnit.NANOSECONDS) }.getOrNull() ?: break
            remaining -= 1
            val answer = runCatching { future.get() }.getOrNull() ?: continue
            pool.shutdownNow()
            preferredOrigin = answer.second
            probeAt = System.currentTimeMillis()
            originsFromCatalog(answer.first)
            return answer
        }
        pool.shutdownNow()
        return null
    }

    fun catalog(context: Context): String {
        val cache = File(context.filesDir, "mod-market/catalog.json")
        val cached = runCatching { if (cache.exists()) cache.readText() else "" }.getOrDefault("")
        val best = fetchBestCatalog()
        val body = best?.first ?: cached
        if (best != null && body.isNotBlank() && body != cached) {
            runCatching {
                cache.parentFile?.mkdirs()
                cache.writeText(body)
            }
        }
        return JSONObject().apply {
            put("ok", body.isNotBlank())
            put("body", body)
            if (best != null) {
                put("origin", best.second)
                put("mirror", best.second != ORIGIN)
                put("probeMs", best.third)
            }
        }.toString()
    }

    /** Never touches the network: used from the synchronous Gecko prompt bridge. */
    fun cachedCatalog(context: Context): String {
        val cache = File(context.filesDir, "mod-market/catalog.json")
        val body = runCatching { if (cache.exists()) cache.readText() else "" }.getOrDefault("")
        return JSONObject().apply {
            put("ok", body.isNotBlank())
            put("body", body)
            if (body.isBlank()) put("error", NativeTexts.marketLoading())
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
        val knownHosts = (ORIGIN_CANDIDATES + discoveredOrigins).mapNotNull { runCatching { Uri.parse(it).host }.getOrNull() }
        if (host !in knownHosts) return null
        val path = uri.encodedPath ?: return null
        return path
    }

    private fun originForAbsolute(url: String): String? {
        val uri = runCatching { Uri.parse(url.trim()) }.getOrNull() ?: return null
        if (uri.scheme != "https") return null
        val host = uri.host ?: return null
        val known = (ORIGIN_CANDIDATES + discoveredOrigins).firstOrNull {
            runCatching { Uri.parse(it).host == host }.getOrDefault(false)
        }
        return known?.trimEnd('/')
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
        val file = File(context.filesDir, "mod-market/readme-" + (preferredOrigin + path).hashCode() + ".md")
        val cached = runCatching { if (file.exists()) file.readText() else "" }.getOrDefault("")
        var body: String? = null
        for (origin in allOrigins()) {
            body = Http.get("$origin$path", timeoutMs = PROBE_TIMEOUT_MS)
            if (!body.isNullOrBlank()) {
                preferredOrigin = origin
                break
            }
        }
        val result = body ?: cached
        if (result.isNotBlank() && result != cached) {
            runCatching {
                file.parentFile?.mkdirs()
                file.writeText(result)
            }
        }
        return JSONObject().apply {
            put("ok", result.isNotBlank())
            put("body", result)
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

    private fun downloadFrom(context: Context, origin: String, path: String, target: String, onProgress: ((JSONObject) -> Unit)?): JSONObject {
        val safeUrl = origin + path
        val temp = File(context.cacheDir, "market-" + System.nanoTime() + ".zip")
        var conn: HttpURLConnection? = null
        try {
            conn = (URL(safeUrl).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 10000
                readTimeout = 30000
                instanceFollowRedirects = true
                setRequestProperty("User-Agent", "Folia-Lite/" + BuildConfig.VERSION_NAME)
                setRequestProperty("Accept-Encoding", "identity")
            }
            if (conn.responseCode !in 200..299) error(NativeTexts.downloadFailedHttp(conn.responseCode))
            val digest = MessageDigest.getInstance("SHA-256")
            val total = conn.contentLengthLong.takeIf { it > 0 } ?: 0L
            var received = 0L
            var lastReport = 0L
            report(onProgress, "download", 0, total, origin)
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
                            report(onProgress, "download", received, total, origin)
                        }
                    }
                }
            }
            report(onProgress, "download", received, total.let { if (it > 0) it else received }, origin)
            val actual = digest.digest().joinToString("") { "%02x".format(it) }
            if (actual != target) {
                temp.delete()
                return JSONObject().put("ok", false).put("error", NativeTexts.shaFailed()).put("retry", true)
            }
            report(onProgress, "install", received, total, origin)
            val result = ModStore.importZip(context, Uri.fromFile(temp))
            temp.delete()
            return result
        } catch (exception: Exception) {
            temp.delete()
            return JSONObject().put("ok", false).put("error", exception.message ?: NativeTexts.downloadFailed()).put("retry", true)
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
        val origins = if (absoluteOrigin != null) listOf(absoluteOrigin) + allOrigins().filter { it != absoluteOrigin } else allOrigins()
        var lastError = NativeTexts.downloadFailed()
        for (origin in origins) {
            val result = downloadFrom(context, origin, path, target, onProgress)
            if (result.optBoolean("ok")) {
                preferredOrigin = origin
                report(onProgress, "done", origin = origin)
                return result
            }
            lastError = result.optString("error", lastError)
            if (!result.optBoolean("retry")) return result
        }
        report(onProgress, "error", error = lastError)
        return JSONObject().put("ok", false).put("error", lastError)
    }

    fun install(context: Context, url: String, sha256: String, onProgress: ((JSONObject) -> Unit)? = null): String =
        try { installAt(context, url, sha256, onProgress).toString() } catch (exception: Exception) {
            JSONObject().put("ok", false).put("error", exception.message ?: NativeTexts.installFailed()).toString()
        }
}
