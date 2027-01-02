package com.folialite

import org.json.JSONObject

/**
 * 本地主题缓存：按歌曲键保存，主界面、悬浮窗和锁屏共用同一份。
 *
 * 新缓存使用独立前缀；旧版 AI 主题已经保存在本机，继续只读兼容，避免升级后丢失。
 * 生成过程本身不访问网络，模型和推理都在前端本地完成。
 */
object LocalThemeStore {
    private const val PREFIX = "local_theme_"
    private const val LEGACY_PREFIX = "ai_theme_"

    fun get(songKey: String): String {
        if (songKey.isBlank()) return ""
        return Prefs.sp.getString(PREFIX + songKey, null)
            ?: Prefs.sp.getString(LEGACY_PREFIX + songKey, null).orEmpty()
    }

    fun save(songKey: String, json: String) {
        if (songKey.isBlank() || json.isBlank()) return
        runCatching { JSONObject(json) }.onSuccess {
            Prefs.sp.edit().putString(PREFIX + songKey, json).apply()
        }
    }
}

object ThemePush {
    const val ACTION = "com.folialite.THEME_PUSH"
    const val EXTRA_JSON = "json"

    fun push(context: android.content.Context, json: String) {
        if (json.isBlank()) return
        Prefs.activeThemeJson = json
        // 任一页面本地主题变化都收口到原生 StyleSync：被控端角色下直接推给 LanHost，
        // 不再依赖主界面 Web 宿主代理（主界面后台被冻结也能同步主题）。
        runCatching { com.folialite.lan.StyleSync.onLocalThemeSerialized(json) }
        context.sendBroadcast(
            android.content.Intent(ACTION).setPackage(context.packageName).putExtra(EXTRA_JSON, json),
        )
    }
}
