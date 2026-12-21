package com.folialite

import com.folialite.media.MediaRepo
import org.json.JSONArray
import org.json.JSONObject
import kotlin.random.Random

/**
 * 每首歌随机歌词动画的原生宿主：开关、随机池、当前结果都在 Kotlin 这边。
 *
 * 网页只负责把设置写进共享的 SettingsStore；换歌时由这里的 MediaRepo 监听器抽结果，
 * 写回 `visualizer_mode` 并广播 `__foliaRandomVisualizerMode` 给主界面 / 悬浮窗 / 妙控窗 / 锁屏。
 * 这样主界面 WebView 在后台被冻结时，悬浮窗或重新回到前台的页面仍会拿到同一个随机结果，
 * 不会一直停在上一种样式。
 */
object RandomVisualizerStore {
    private const val KEY_ENABLED = "random_visualizer_mode_per_song"
    private const val KEY_MODES = "random_visualizer_modes"
    private const val KEY_CURRENT_MODE = "visualizer_mode"

    /** 网页 store 在没写过 random_visualizer_modes 时用的默认池（内建样式）。 */
    // 必须和网页的 BUILTIN_VISUALIZER_MODES 完全一致：旧的 "tune" 已不存在，"moji" 才是内建样式。
    private val DEFAULT_MODES = listOf(
        "cadenza", "cappella", "claddagh", "classic", "diorama", "nebbia",
        "fume", "hanabi", "lumiere", "machi", "metaphor", "moji", "monet",
        "partita", "pendolo", "sonnet", "still", "tempera", "tilt",
    )

    private val VALID_MODES = DEFAULT_MODES.toSet()

    private val lock = Any()
    private var insideChoose = false

    /** 换歌（或播放源切换）时由 MediaRepo 监听器调用。 */
    fun onMediaStateChanged() = syncFromSettings()

    /** 网页通过 storageSet 改了随机开关 / 随机池后调用；其它 key 不用管。 */
    fun onSettingChanged(key: String?) {
        if (key == null || key == KEY_ENABLED || key == KEY_MODES) syncFromSettings()
    }

    private fun isEnabled(): Boolean = SettingsStore.get(KEY_ENABLED) == "true"

    private fun readModes(): List<String> {
        val raw = SettingsStore.get(KEY_MODES)
        if (raw.isNotBlank()) {
            val parsed = runCatching { JSONArray(raw) }.getOrNull()
            if (parsed != null) {
                val modes = (0 until parsed.length())
                    .mapNotNull { index -> parsed.optString(index).takeIf { it.isNotBlank() && it in VALID_MODES } }
                    .distinct()
                if (modes.isNotEmpty()) return modes
            }
        }
        return DEFAULT_MODES
    }

    /**
     * 网页的 getPlaybackSongKey() 给本地来源加 `local:` 前缀，而 MediaRepo.current.key 是裸的
     * `包名|id:…` / `包名|dur:…`。两边必须用同一个身份，否则主线程和网页会各抽一次、无限互盖。
     * 它只看 MediaSession 的 MEDIA_ID / 时长，绝不看标题——蓝牙歌词改标题不影响换歌判断。
     */
    private fun canonicalSongKey(songKey: String): String =
        if (songKey.startsWith("local:")) songKey else "local:$songKey"

    private fun signatureFor(songKey: String, modes: List<String>): String =
        "$songKey|${modes.sorted().joinToString(",")}"

    /** 已缓存的结果仍属于这首歌与这个池就继续用；否则真正随机一个新的（尽量避开当前样式）。 */
    private fun pickLocked(songKey: String, modes: List<String>, current: String): String {
        val signature = signatureFor(songKey, modes)
        val cached = Prefs.randomVisualizerMode
        // 每首歌只抽一次：同一首歌哪怕又收到设置/池变化回调，也继续用这首歌已抽到的结果。
        if (Prefs.randomVisualizerSong == songKey && cached != null && modes.contains(cached)) return cached
        val alternatives = if (modes.size > 1) modes.filter { it != current } else modes
        val pool = alternatives.ifEmpty { modes }
        val picked = pool[Random.nextInt(pool.size)]
        Prefs.randomVisualizerSong = songKey
        Prefs.randomVisualizerMode = picked
        Prefs.randomVisualizerSignature = signature
        return picked
    }

    private fun broadcast(mode: String, songKey: String, modes: List<String>) {
        val payload = JSONObject().apply {
            put("mode", mode)
            put("songKey", songKey)
            put("enabled", isEnabled())
            put("modes", JSONArray(modes))
        }
        val code = "window.__foliaRandomVisualizerMode&&window.__foliaRandomVisualizerMode(${payload})"
        runCatching { MainActivity.evaluateJsGlobal(code) }
        runCatching { com.folialite.overlay.OverlayService.evaluateJs(code) }
        runCatching { com.folialite.remote.RemoteWindowService.evaluateJs(code) }
        runCatching { LockScreenActivity.evaluateJs(code) }
    }

    /** 原生一侧的换歌/设置变化入口：选完直接落盘并广播，不依赖网页 JS 还在不在跑。 */
    private fun syncFromSettings() {
        synchronized(lock) {
            if (insideChoose || !isEnabled()) return
            val rawKey = MediaRepo.current?.key?.takeIf { it.isNotBlank() } ?: return
            val songKey = canonicalSongKey(rawKey)
            val modes = readModes()
            if (modes.isEmpty()) return
            val cached = Prefs.randomVisualizerMode
            val hasCache = Prefs.randomVisualizerSong == songKey && cached != null && modes.contains(cached)
            val storedMode = SettingsStore.get(KEY_CURRENT_MODE)
            val current = storedMode.ifBlank { Prefs.randomVisualizerMode.orEmpty() }
            if (hasCache) {
                val chosen = cached ?: return
                if (storedMode != chosen) {
                    insideChoose = true
                    try {
                        SettingsStore.set(KEY_CURRENT_MODE, chosen)
                    } finally {
                        insideChoose = false
                    }
                    broadcast(chosen, songKey, modes)
                }
                return
            }
            insideChoose = true
            try {
                val picked = pickLocked(songKey, modes, current)
                SettingsStore.set(KEY_CURRENT_MODE, picked)
                if (picked != current) broadcast(picked, songKey, modes)
            } finally {
                insideChoose = false
            }
        }
    }

    /**
     * 网页换歌后仍会调这个兜底（例如 Gecko 没有全局 evaluateJavascript、或从后台恢复后补一次）。
     * 返回的就是原生缓存的结果；首次选择时同时写回并广播给所有 WebView。
     */
    fun choose(songKey: String, modesJson: String, current: String): String {
        val canonical = canonicalSongKey(songKey)
        val requested = runCatching {
            val array = JSONArray(modesJson)
            (0 until array.length())
                .mapNotNull { index -> array.optString(index).takeIf { it.isNotBlank() } }
                .distinct()
        }.getOrDefault(emptyList())
        // 以共享设置里的随机池为准，别让旧 WebView 内存里的旧池把原生刚选的新结果盖回去。
        val modes = if (SettingsStore.get(KEY_MODES).isNotBlank()) readModes() else requested.ifEmpty { DEFAULT_MODES }
        if (modes.isEmpty()) return current
        synchronized(lock) {
            if (insideChoose) return current
            val picked = pickLocked(canonical, modes, current)
            if (SettingsStore.get(KEY_CURRENT_MODE) != picked) {
                insideChoose = true
                try {
                    SettingsStore.set(KEY_CURRENT_MODE, picked)
                    broadcast(picked, canonical, modes)
                } finally {
                    insideChoose = false
                }
            }
            return picked
        }
    }
}
