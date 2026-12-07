package com.folialite.gecko

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import com.folialite.LiteDownloadActivity
import com.folialite.Prefs
import com.folialite.StateJson
import com.folialite.UpdateChecker
import com.folialite.lyrics.LyricRepo
import com.folialite.media.MediaRepo
import com.folialite.media.PlaybackQueue
import org.json.JSONArray
import org.json.JSONObject

/**
 * The synchronous half of the Gecko PoC bridge.
 *
 * The WebUI calls window.FoliaNative.* synchronously. In GeckoView there is no
 * addJavascriptInterface, so the page shim turns each call into window.prompt()
 * with a JSON envelope; PromptDelegate handles it on the native side and
 * confirms with the return value. This keeps the existing bridge.ts unchanged.
 */
class GeckoNativeBridge(private val context: Context) {
    fun handle(payload: String): String {
        val request = runCatching { JSONObject(payload) }.getOrNull() ?: return ""
        val method = request.optString("method")
        val args = request.optJSONArray("args") ?: JSONArray()
        return runCatching {
            when (method) {
                "state" -> StateJson.build(context)
                "lyric" -> LyricRepo.docJson()
                "control" -> {
                    MediaRepo.control(args.optString(0), args.optLong(1, -1))
                    ""
                }
                "selectQueueItem" -> {
                    PlaybackQueue.select(args.optString(0)) { _, _ -> }
                    ""
                }
                "setPref" -> {
                    when (args.optString(0)) {
                        "offset" -> Prefs.lyricOffsetMs = args.optInt(1)
                        "keepScreenOn" -> Prefs.keepScreenOn = args.optBoolean(1)
                    }
                    ""
                }
                "setFrameRate" -> ""
                "checkUpdate" -> UpdateChecker.check(args.optBoolean(0, false)).toString()
                "ignoreUpdate" -> {
                    UpdateChecker.ignore(args.optString(0))
                    ""
                }
                "copyText" -> {
                    copyText(args.optString(0))
                    ""
                }
                "openUrl" -> {
                    openUrl(args.optString(0))
                    ""
                }
                "openPermission" -> {
                    openPermission(args.optString(0))
                    ""
                }
                "openDownloadPage" -> {
                    context.startActivity(Intent(context, LiteDownloadActivity::class.java))
                    ""
                }
                "exitApp" -> ""
                else -> ""
            }
        }.getOrDefault("")
    }

    private fun copyText(text: String) {
        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
        clipboard.setPrimaryClip(ClipData.newPlainText("Folia", text))
    }

    private fun openUrl(url: String) {
        if (url.isBlank()) return
        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
    }

    private fun openPermission(kind: String) {
        val intent = when (kind) {
            "notification" -> Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
            "overlay" -> Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${context.packageName}"))
            "usage" -> Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS)
            else -> return
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching { context.startActivity(intent) }
    }
}
