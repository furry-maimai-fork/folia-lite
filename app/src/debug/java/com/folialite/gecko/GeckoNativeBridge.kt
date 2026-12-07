package com.folialite.gecko

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.app.Activity
import android.view.WindowManager
import com.folialite.AiClient
import com.folialite.AiThemeStore
import com.folialite.AppVisibility
import com.folialite.CappellaStore
import com.folialite.FontStore
import com.folialite.LiteDownloadActivity
import com.folialite.ModMarketClient
import com.folialite.ModStore
import com.folialite.Prefs
import com.folialite.RandomVisualizerStore
import com.folialite.SpectrumStore
import com.folialite.StateJson
import com.folialite.UpdateChecker
import com.folialite.VideoStore
import com.folialite.lyrics.LyricRepo
import com.folialite.media.MediaRepo
import com.folialite.media.PlaybackQueue
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

/**
 * The synchronous half of the Gecko PoC bridge.
 *
 * The WebUI calls window.FoliaNative.* synchronously. In GeckoView there is no
 * addJavascriptInterface, so the page shim turns each call into window.prompt()
 * with a JSON envelope; PromptDelegate handles it on the native side and
 * confirms with the return value. This keeps the existing bridge.ts unchanged.
 */
class GeckoNativeBridge(private val context: Context) {
    private val searchTokens = AtomicInteger(1)
    private val searchResults = ConcurrentHashMap<Int, String>()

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
                        "keepScreenOn" -> setKeepScreenOn(args.optBoolean(1))
                    }
                    ""
                }
                "setKeepScreenOn" -> {
                    setKeepScreenOn(args.optBoolean(0))
                    ""
                }
                "setStartInPlayer" -> {
                    Prefs.startInPlayer = args.optBoolean(0)
                    ""
                }
                "getQueue" -> PlaybackQueue.snapshot().toString()
                "getSpectrumSettings" -> SpectrumStore.settingsJson(context)
                "setSpectrumSettings" -> SpectrumStore.applyJson(context, args.optString(0))
                "setLockScreenVisualizer" -> {
                    Prefs.lockScreenVisualizer = args.optBoolean(0)
                    ""
                }
                "setUiScale" -> {
                    Prefs.uiScale = args.optDouble(0, Prefs.uiScale.toDouble()).toFloat()
                    ""
                }
                "setForceLandscape" -> {
                    Prefs.forceLandscape = args.optBoolean(0)
                    Prefs.forceLandscapeMain = args.optBoolean(1)
                    ""
                }
                "setAiLyricMatch" -> {
                    Prefs.aiLyricMatchEnabled = args.optBoolean(0)
                    Prefs.aiLyricPackages = args.optString(1)
                    ""
                }
                "setFixedWake" -> {
                    Prefs.fixedWakeEnabled = args.optBoolean(0)
                    if (args.optBoolean(0)) Prefs.fixedWakePackage = args.optString(1)
                    ""
                }
                "setFrameRate" -> ""
                "notifySettingsChanged" -> ""
                "checkUpdate" -> UpdateChecker.check(args.optBoolean(0, false)).toString()
                "ignoreUpdate" -> {
                    UpdateChecker.ignore(args.optString(0))
                    ""
                }
                "aiSettings" -> AiClient.settingsJson()
                "setAiSettings" -> {
                    AiClient.saveSettings(args.optString(0), args.optString(1), args.optString(2))
                    ""
                }
                "themeCache" -> Prefs.activeThemeJson.orEmpty()
                "setThemeCache" -> {
                    Prefs.activeThemeJson = args.optString(0)
                    ""
                }
                "cappellaAssets" -> CappellaStore.list(context, args.optString(0)).toString()
                "videoAsset" -> VideoStore.currentJson(context)
                "fontAsset" -> FontStore.currentJson(context)
                "chooseRandomVisualizerMode" -> RandomVisualizerStore.choose(args.optString(0), args.optString(1), args.optString(2))
                "cachedAiTheme" -> AiThemeStore.get(args.optString(0))
                "saveAiTheme" -> {
                    AiThemeStore.save(args.optString(0), args.optString(1))
                    ""
                }
                "listMods" -> ModStore.listJson(context)
                "modMarketCatalog" -> ModMarketClient.catalog(context)
                "modMarketReadme" -> ModMarketClient.readme(context, args.optString(0))
                "listApps" -> AppVisibility.listJson(context)
                "getAppFilter" -> AppVisibility.get(context, args.optString(0))
                "setAppFilter" -> {
                    AppVisibility.set(context, args.optString(0), args.optBoolean(1), args.optString(2))
                    ""
                }
                "setModEnabled" -> {
                    ModStore.setEnabled(context, args.optString(0), args.optBoolean(1))
                    ""
                }
                "modsPath" -> ModStore.displayPath(context)
                "resumeSystemPlayback" -> MediaRepo.resumeSystemPlayback().toString()
                "startPreview" -> LyricRepo.startPreview(args.optString(0)).toString()
                "pollPreview" -> LyricRepo.pollPreview(args.optInt(0))
                "startSearch" -> startSearch(args.optString(0)).toString()
                "pollSearch" -> searchResults[args.optInt(0)] ?: "{\"done\":true,\"items\":[]}"
                "applyLyric" -> {
                    LyricRepo.applyCandidate(context, args.optString(0))
                    ""
                }
                "clearMatch" -> {
                    LyricRepo.clearManual(context)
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
                "openModsFolder" -> {
                    openModsFolder()
                    ""
                }
                "exitApp" -> {
                    (context as? Activity)?.moveTaskToBack(true)
                    ""
                }
                else -> ""
            }
        }.getOrDefault("")
    }

    private fun setKeepScreenOn(enabled: Boolean) {
        Prefs.keepScreenOn = enabled
        val activity = context as? Activity ?: return
        activity.runOnUiThread {
            if (enabled) activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    private fun startSearch(query: String): Int {
        val token = searchTokens.getAndIncrement()
        searchResults[token] = "{\"done\":false,\"items\":[]}"
        Thread {
            val array = JSONArray()
            LyricRepo.search(context, query).forEach { candidate ->
                array.put(JSONObject().apply {
                    put("id", candidate.id)
                    put("source", candidate.source)
                    put("title", candidate.title)
                    put("artist", candidate.artist)
                    put("album", candidate.album)
                    put("duration", candidate.durationMs)
                    put("wordLevel", candidate.wordLevel)
                })
            }
            searchResults[token] = JSONObject().apply {
                put("done", true)
                put("items", array)
            }.toString()
        }.start()
        return token
    }

    private fun openModsFolder() {
        val document = "primary:Android/data/${context.packageName}/files/mods"
        val tree = android.provider.DocumentsContract.buildTreeDocumentUri(
            "com.android.externalstorage.documents",
            document,
        )
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(tree, "vnd.android.document/directory")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        runCatching { context.startActivity(intent) }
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
