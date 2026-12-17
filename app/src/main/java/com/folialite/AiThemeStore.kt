package com.folialite

import org.json.JSONObject

/** Native AI-theme cache, keyed by song key, so every WebView sees the same generated theme. */
object AiThemeStore {
    private const val PREFIX = "ai_theme_"

    fun get(songKey: String): String =
        Prefs.sp.getString(PREFIX + songKey, null).orEmpty()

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
