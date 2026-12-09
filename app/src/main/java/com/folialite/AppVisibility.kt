package com.folialite

import android.net.Uri
import android.provider.Settings

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import org.json.JSONArray
import org.json.JSONObject

/** Per-kind allow-lists for the floating overlay and the magic window. */
object AppVisibility {
    const val OVERLAY = "overlay"
    const val REMOTE = "remote"

    fun listJson(context: Context): String {
        val manager = context.packageManager
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val apps = manager.queryIntentActivities(intent, 0)
            .mapNotNull { info ->
                val pkg = info.activityInfo?.packageName ?: return@mapNotNull null
                if (pkg == context.packageName) return@mapNotNull null
                JSONObject().apply {
                    put("package", pkg)
                    put("label", info.loadLabel(manager).toString())
                }
            }
            .distinctBy { it.optString("package") }
            .sortedBy { it.optString("label") }
        return JSONArray(apps).toString()
    }

    fun get(context: Context, kind: String): String {
        val enabled = if (kind == REMOTE) Prefs.remoteOnlyApps else Prefs.overlayOnlyApps
        val packages = if (kind == REMOTE) Prefs.remoteApps else Prefs.overlayApps
        val mode = if (kind == REMOTE) Prefs.remoteAppFilterMode else Prefs.overlayAppFilterMode
        return JSONObject().apply {
            put("enabled", enabled)
            put("packages", packages)
            put("mode", if (mode == "deny") "deny" else "allow")
        }.toString()
    }

    fun set(context: Context, kind: String, enabled: Boolean, packages: String, mode: String = "allow") {
        if (kind == REMOTE) {
            Prefs.remoteOnlyApps = enabled
            Prefs.remoteApps = packages
            Prefs.remoteAppFilterMode = if (mode == "deny") "deny" else "allow"
        } else {
            Prefs.overlayOnlyApps = enabled
            Prefs.overlayApps = packages
            Prefs.overlayAppFilterMode = if (mode == "deny") "deny" else "allow"
        }
        com.folialite.overlay.OverlayService.refreshVisibility()
        com.folialite.remote.RemoteWindowService.refreshVisibility()
        // 开关一开就要有常驻检测器；关掉才停。
        com.folialite.overlay.AppFilterWatchService.sync(context)
        if (enabled && !com.folialite.overlay.ForegroundApps.hasUsageAccess(context)) {
            openUsageAccessSettings(context)
        }
    }

    fun hasUsageAccess(context: Context): Boolean =
        com.folialite.overlay.ForegroundApps.hasUsageAccess(context)

    fun openUsageAccessSettings(context: Context) {
        val packageUri = Uri.parse("package:${context.packageName}")
        val specific = Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS, packageUri)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val generic = Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching { context.startActivity(specific) }
            .recoverCatching { context.startActivity(generic) }
    }

    fun isAllowed(kind: String, packageName: String?): Boolean {
        val enabled = if (kind == REMOTE) Prefs.remoteOnlyApps else Prefs.overlayOnlyApps
        if (!enabled) return true
        // 「仅在指定应用显示」开着时，识别不到前台包（UsageStats 返回 null）不能当成允许：
        // 以前这里返回 true，会在不该出现的 App 上闪一下窗口。
        if (packageName.isNullOrBlank()) return false
        val raw = if (kind == REMOTE) Prefs.remoteApps else Prefs.overlayApps
        val listed = raw.split(',').map { it.trim() }.filter { it.isNotEmpty() }.contains(packageName)
        val mode = if (kind == REMOTE) Prefs.remoteAppFilterMode else Prefs.overlayAppFilterMode
        return if (mode == "deny") !listed else listed
    }
}
