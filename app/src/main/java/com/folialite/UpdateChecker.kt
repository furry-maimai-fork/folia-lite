package com.folialite

import com.folialite.util.Http
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 版本更新检查：
 * - 默认读 GitHub Releases 的 latest（仓库必须是公开的，否则 API 404）；
 * - 仓库私有就把 BuildConfig.UPDATE_MANIFEST_URL 指向一个公开 JSON，
 *   形如 {"version":"1.0.3","url":"https://.../Folia-Lite-1.0.3.apk"}。
 *
 * 只做检查，不自动下载安装；下载按钮打开 release / APK 地址，交给系统浏览器。
 */
object UpdateChecker {
    @Volatile var checking: Boolean = false
        private set
    @Volatile var latestVersion: String = ""
        private set
    @Volatile var updateUrl: String = ""
        private set
    /** Release 正文（GitHub Release 的 body，或清单里的 notes/body/changelog）。 */
    @Volatile var updateNotes: String = ""
        private set
    @Volatile var error: String = ""
        private set

    private val inFlight = AtomicBoolean(false)
    private var checkedAt = 0L

    fun updateAvailable(): Boolean =
        compareVersions(latestVersion, BuildConfig.VERSION_NAME) > 0 &&
            latestVersion != Prefs.ignoredUpdateVersion

    fun ignore(version: String) {
        if (version.isNotBlank()) Prefs.ignoredUpdateVersion = version
    }

    fun check(force: Boolean): Boolean {
        val now = System.currentTimeMillis()
        if (!force && (checking || now - checkedAt < 5 * 60_000L)) return false
        if (!inFlight.compareAndSet(false, true)) return false
        checking = true
        error = ""
        Thread {
            try {
                val result = if (BuildConfig.UPDATE_MANIFEST_URL.isNotBlank()) {
                    fetchManifest()
                } else {
                    fetchGitHubRelease()
                }
                if (result == null) {
                    error = NativeTexts.checkFailed()
                } else {
                    // 先写地址和更新日志，最后写版本号：页面看到 updateAvailable 时弹窗内容已经齐了。
                    updateUrl = result.url
                    updateNotes = result.notes
                    latestVersion = result.version.trim().removePrefix("v")
                    checkedAt = System.currentTimeMillis()
                }
            } catch (_: Exception) {
                error = NativeTexts.checkFailed()
            } finally {
                checking = false
                inFlight.set(false)
            }
        }.start()
        return true
    }

    private data class ReleaseInfo(val version: String, val url: String, val notes: String)

    private fun fetchGitHubRelease(): ReleaseInfo? {
        val text = Http.get(
            "https://api.github.com/repos/${BuildConfig.UPDATE_REPO}/releases/latest",
            mapOf(
                "Accept" to "application/vnd.github+json",
                "User-Agent" to "Folia-Lite/${BuildConfig.VERSION_NAME}",
            ),
        ) ?: return null
        val json = runCatching { JSONObject(text) }.getOrNull() ?: return null
        val tag = json.optString("tag_name").takeIf { it.isNotBlank() } ?: return null
        var url = json.optString("html_url")
        val assets = json.optJSONArray("assets")
        if (assets != null) {
            val wantGecko = BuildConfig.GECKO_BUILD
            for (index in 0 until assets.length()) {
                val asset = assets.optJSONObject(index) ?: continue
                val name = asset.optString("name")
                if (!name.endsWith(".apk", ignoreCase = true)) continue
                val isGecko = name.contains("gecko", ignoreCase = true)
                if (isGecko != wantGecko) continue
                url = asset.optString("browser_download_url", url)
                break
            }
        }
        val notes = (json.opt("body") as? String).orEmpty().trim()
        return ReleaseInfo(tag, url, notes)
    }

    private fun fetchManifest(): ReleaseInfo? {
        val text = Http.get(BuildConfig.UPDATE_MANIFEST_URL) ?: return null
        val json = runCatching { JSONObject(text) }.getOrNull() ?: return null
        val version = json.optString("version").ifBlank { json.optString("tag_name") }
        if (version.isBlank()) return null
        val url = json.optString("url").ifBlank { json.optString("html_url") }
        val notes = listOf("notes", "body", "changelog")
            .firstNotNullOfOrNull { key -> (json.opt(key) as? String)?.takeIf(String::isNotBlank) }
            .orEmpty()
            .trim()
        return ReleaseInfo(version, url, notes)
    }

    private fun compareVersions(a: String, b: String): Int {
        fun parts(value: String): List<Int> = Regex("\\d+")
            .findAll(value.trim().removePrefix("v"))
            .map { it.value.toIntOrNull() ?: 0 }
            .toList()
        val left = parts(a)
        val right = parts(b)
        val size = maxOf(left.size, right.size)
        for (index in 0 until size) {
            val x = left.getOrElse(index) { 0 }
            val y = right.getOrElse(index) { 0 }
            if (x != y) return x.compareTo(y)
        }
        return 0
    }
}
