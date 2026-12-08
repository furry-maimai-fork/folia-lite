package com.folialite

import android.net.Uri
import com.folialite.util.Http
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/** Mod market HTTP calls are made in Kotlin so the WebView never talks to the market directly. */
object ModMarketClient {
    const val ORIGIN = "https://folium-compound.cielaniska.top"

    fun catalog(context: android.content.Context): String {
        val cache = File(context.filesDir, "mod-market/catalog.json")
        val cached = runCatching { if (cache.exists()) cache.readText() else "" }.getOrDefault("")
        val body = Http.get("$ORIGIN/catalog.json", mapOf("Accept" to "application/json")) ?: cached
        if (body.isNotBlank() && body != cached) {
            runCatching {
                cache.parentFile?.mkdirs()
                cache.writeText(body)
            }
        }
        return JSONObject().apply {
            put("ok", body.isNotBlank())
            put("body", body)
        }.toString()
    }

    /** Never touches the network: used from the synchronous Gecko prompt bridge. */
    fun cachedCatalog(context: android.content.Context): String {
        val cache = File(context.filesDir, "mod-market/catalog.json")
        val body = runCatching { if (cache.exists()) cache.readText() else "" }.getOrDefault("")
        return JSONObject().apply {
            put("ok", body.isNotBlank())
            put("body", body)
            if (body.isBlank()) put("error", "市场正在加载，请稍后重试")
        }.toString()
    }

    fun prefetch(context: android.content.Context) {
        Thread {
            runCatching { catalog(context.applicationContext) }
        }.start()
    }

    fun readme(context: android.content.Context, url: String): String {
        val safe = url.trim()
        if (!safe.startsWith("$ORIGIN/readmes/") || safe.contains("..")) {
            return JSONObject().put("ok", false).put("error", "invalid-readme").toString()
        }
        val file = File(context.filesDir, "mod-market/readme-${safe.hashCode()}.md")
        val cached = runCatching { if (file.exists()) file.readText() else "" }.getOrDefault("")
        val body = Http.get(safe) ?: cached
        if (body.isNotBlank() && body != cached) {
            runCatching {
                file.parentFile?.mkdirs()
                file.writeText(body)
            }
        }
        return JSONObject().apply {
            put("ok", body.isNotBlank())
            put("body", body)
        }.toString()
    }

    fun install(context: android.content.Context, url: String, sha256: String): String {
        val safe = if (url.trim().startsWith("/")) ORIGIN + url.trim() else url.trim()
        if (!safe.startsWith("$ORIGIN/downloads/") || safe.contains("..")) {
            return JSONObject().put("ok", false).put("error", "下载地址不在市场域名内").toString()
        }
        val target = sha256.trim().lowercase()
        if (!Regex("^[0-9a-f]{64}$").matches(target)) {
            return JSONObject().put("ok", false).put("error", "市场校验值无效").toString()
        }
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(safe).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 20000
                readTimeout = 120000
                instanceFollowRedirects = true
            }
            if (conn.responseCode !in 200..299) error("下载失败：HTTP ${conn.responseCode}")
            val digest = MessageDigest.getInstance("SHA-256")
            val temp = File(context.cacheDir, "market-${System.nanoTime()}.zip")
            var total = 0L
            conn.inputStream.use { input ->
                temp.outputStream().use { output ->
                    val buffer = ByteArray(8192)
                    while (true) {
                        val read = input.read(buffer)
                        if (read <= 0) break
                        total += read
                        if (total > 64L * 1024 * 1024) error("模组包过大")
                        digest.update(buffer, 0, read)
                        output.write(buffer, 0, read)
                    }
                }
            }
            val actual = digest.digest().joinToString("") { "%02x".format(it) }
            if (actual != target) {
                temp.delete()
                return JSONObject().put("ok", false).put("error", "SHA-256 校验失败").toString()
            }
            val result = ModStore.importZip(context, Uri.fromFile(temp))
            temp.delete()
            result.toString()
        } catch (exception: Exception) {
            JSONObject().put("ok", false).put("error", exception.message ?: "安装失败").toString()
        } finally {
            conn?.disconnect()
        }
    }
}
