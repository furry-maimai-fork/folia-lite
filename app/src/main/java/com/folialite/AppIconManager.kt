package com.folialite

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.net.Uri
import android.util.Base64
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.content.res.ResourcesCompat
import androidx.core.graphics.drawable.IconCompat
import com.folialite.media.MediaRepo
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * 桌面图标：
 *   · 预设图标用 activity-alias 切换（系统只认安装包里的静态资源，运行时改不了 app 图标资源）；
 *   · 当前歌曲封面 / 上传图片做成固定到桌面的快捷方式，图标可以从 Bitmap 动态生成。
 */
object AppIconManager {
    const val DEFAULT_PRESET = "lite"
    private const val PREFS = "lite_app_icon"
    private const val KEY_PRESET = "preset"
    private const val KEY_CUSTOM_MODE = "custom_mode"
    private const val KEY_LAST_COVER_SIG = "last_cover_sig"
    private const val SHORTCUT_ID = "lite_custom_icon_v2"
    private const val LEGACY_SHORTCUT_ID = "lite_custom_icon"
    private const val CUSTOM_MODE_COVER = "cover"
    private const val CUSTOM_MODE_UPLOAD = "upload"

    private val followExecutor = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "lite-icon-follow").apply { isDaemon = true }
    }

    @Volatile
    private var lastFollowSignature: String = ""

    /** id -> AndroidManifest 里的 activity-alias 类名（相对包名）。 */
    private val PRESETS = linkedMapOf(
        "lite" to ".LauncherLite",
        "classic" to ".LauncherClassic",
        "sonnet" to ".LauncherSonnet",
        "folia_black" to ".LauncherFoliaBlack",
        "folia_color" to ".LauncherFoliaColor",
    )
    private val PRESET_ICONS = mapOf(
        "lite" to R.mipmap.ic_launcher,
        "classic" to R.mipmap.ic_launcher_classic,
        "sonnet" to R.mipmap.ic_launcher_sonnet,
        "folia_black" to R.mipmap.ic_launcher_folia_black,
        "folia_color" to R.mipmap.ic_launcher_folia_color,
    )

    private fun prefs(context: Context) = context.applicationContext
        .getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /**
     * ComponentName(Context, String) 不会把 ".LauncherSonnet" 补全成包名+类名。
     * 这里的类名要按 AndroidManifest 的 namespace（com.folialite）补全；
     * applicationId（folia.maimai.cn）和 namespace 不同，不能拿 applicationId 拼类名。
     */
    private fun aliasComponent(context: Context, alias: String): ComponentName =
        ComponentName(
            context.packageName,
            MainActivity::class.java.name.substringBeforeLast('.') + alias,
        )

    private fun currentPreset(context: Context): String {
        val stored = prefs(context).getString(KEY_PRESET, DEFAULT_PRESET)
        return stored?.takeIf { PRESETS.containsKey(it) } ?: DEFAULT_PRESET
    }

    private fun customMode(context: Context): String {
        val stored = prefs(context).getString(KEY_CUSTOM_MODE, "") ?: ""
        return stored.takeIf { it == CUSTOM_MODE_COVER || it == CUSTOM_MODE_UPLOAD } ?: ""
    }

    private fun coverSignature(coverUrl: String): String = "${coverUrl.length}:${coverUrl.hashCode()}"

    private fun isPinned(context: Context, id: String = SHORTCUT_ID): Boolean = runCatching {
        ShortcutManagerCompat.getShortcuts(context, ShortcutManagerCompat.FLAG_MATCH_PINNED)
            .any { it.id == id }
    }.getOrDefault(false)

    fun stateJson(context: Context): String {
        val app = context.applicationContext
        val result = JSONObject()
        result.put("ok", true)
        result.put("current", currentPreset(app))
        result.put("presets", JSONArray(PRESETS.keys.toList()))
        result.put("shortcutSupported", runCatching {
            ShortcutManagerCompat.isRequestPinShortcutSupported(app)
        }.getOrDefault(false))
        result.put("customShortcutPinned", isPinned(app))
        result.put("legacyShortcutPinned", isPinned(app, LEGACY_SHORTCUT_ID))
        result.put("customMode", customMode(app))
        return result.toString()
    }

    fun applyPreset(context: Context, id: String): String {
        val app = context.applicationContext
        val target = PRESETS[id]
            ?: return error(NativeTexts.noThisIcon()).put("current", currentPreset(app)).toString()
        val previousPreset = currentPreset(app)
        return runCatching {
            // 快捷方式和偏好必须在切 activity-alias 之前写完：有些桌面会立刻结束当前任务，
            // 放在 setComponentEnabledSetting 后面的更新就来不及落盘，图标会卡在旧图上。
            stopCustomMode(app)
            val shortcutUpdated = syncPinnedShortcutToPreset(app, id)
            if (id != previousPreset) {
                prefs(app).edit().putString(KEY_PRESET, id).apply()
                val pm = app.packageManager
                // 先开目标再关旧的，避免中间出现「一个 Launcher 都没有」的状态。
                pm.setComponentEnabledSetting(
                    aliasComponent(app, target),
                    PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
                    PackageManager.DONT_KILL_APP,
                )
                PRESETS.values.forEach { alias ->
                    if (alias != target) {
                        pm.setComponentEnabledSetting(
                            aliasComponent(app, alias),
                            PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                            PackageManager.DONT_KILL_APP,
                        )
                    }
                }
            }
            JSONObject().put("ok", true).put("current", id)
                .put("customMode", "").put("shortcutUpdated", shortcutUpdated)
        }.getOrElse { error(it.message ?: NativeTexts.switchIconFailed()) }.toString()
    }

    /** 相册选图：Android 文件选择器返回的 Uri。 */
    fun applyCustomFromUri(context: Context, uri: Uri): String {
        val app = context.applicationContext
        return runCatching {
            val bitmap = decodeUri(app, uri)
                ?: throw IllegalArgumentException(NativeTexts.imageUnreadable())
            val result = publishShortcut(app, square(bitmap))
            if (result.optBoolean("ok")) {
                prefs(app).edit()
                    .putString(KEY_CUSTOM_MODE, CUSTOM_MODE_UPLOAD)
                    .remove(KEY_LAST_COVER_SIG)
                    .apply()
                lastFollowSignature = ""
                result.put("customMode", CUSTOM_MODE_UPLOAD)
            }
            result
        }.getOrElse { error(it.message ?: NativeTexts.setImageFailed()) }.toString()
    }

    /** 当前歌曲封面：选一次后进入跟随模式，后续换歌会一直更新这个桌面快捷方式。 */
    fun applyCustomFromCover(context: Context, coverUrl: String): String {
        val app = context.applicationContext
        return runCatching {
            val bitmap = decodeCover(app, coverUrl)
                ?: throw IllegalArgumentException(NativeTexts.noCover())
            val result = publishShortcut(app, square(bitmap))
            if (result.optBoolean("ok")) {
                val signature = coverSignature(coverUrl)
                prefs(app).edit()
                    .putString(KEY_CUSTOM_MODE, CUSTOM_MODE_COVER)
                    .putString(KEY_LAST_COVER_SIG, signature)
                    .apply()
                lastFollowSignature = signature
                result.put("customMode", CUSTOM_MODE_COVER)
            }
            result
        }.getOrElse { error(it.message ?: NativeTexts.setCoverFailed()) }.toString()
    }

    private fun stopCustomMode(context: Context) {
        prefs(context).edit()
            .remove(KEY_CUSTOM_MODE)
            .remove(KEY_LAST_COVER_SIG)
            .apply()
        lastFollowSignature = ""
    }

    /**
     * 原生 MediaRepo / StateJson 拿到当前封面时调用。
     * 只有用户选了「当前歌曲封面」跟随模式才会更新，而且用签名去重，不会每 700ms 重做图标。
     */
    fun updateFollowCover(context: Context, coverUrl: String?) {
        if (coverUrl.isNullOrBlank()) return
        val app = context.applicationContext
        if (customMode(app) != CUSTOM_MODE_COVER) return
        if (lastFollowSignature.isEmpty()) {
            lastFollowSignature = prefs(app).getString(KEY_LAST_COVER_SIG, "") ?: ""
        }
        val signature = coverSignature(coverUrl)
        if (signature == lastFollowSignature) return
        // 用户把快捷方式从桌面删掉后就别再把自动更新变成反复弹出“添加到桌面”确认框。
        if (!isPinned(app)) return
        lastFollowSignature = signature
        followExecutor.execute {
            try {
                if (customMode(app) != CUSTOM_MODE_COVER) {
                    lastFollowSignature = ""
                    return@execute
                }
                // 换歌很快时，旧封面的任务到达后直接跳过，避免把新封面盖回旧的。
                if (signature != lastFollowSignature) return@execute
                val bitmap = decodeCover(app, coverUrl)
                    ?: throw IllegalArgumentException(NativeTexts.noCover())
                val result = publishShortcut(app, square(bitmap))
                if (result.optBoolean("ok")) {
                    prefs(app).edit().putString(KEY_LAST_COVER_SIG, signature).apply()
                } else if (signature == lastFollowSignature) {
                    lastFollowSignature = ""
                }
            } catch (_: Throwable) {
                if (signature == lastFollowSignature) lastFollowSignature = ""
            }
        }
    }

    /** 系统媒体会话里当前曲目的封面更新（普通/外部音源）。 */
    fun onNowPlayingChanged(context: Context) {
        val app = context.applicationContext
        if (customMode(app) != CUSTOM_MODE_COVER) return
        updateFollowCover(app, MediaRepo.current?.coverUrl)
    }

    private fun error(message: String): JSONObject = JSONObject().put("ok", false).put("error", message)

    /**
     * 快捷方式已经固定在桌面时，切预设图标也要让这个“自己创建的图标”同步变化。
     * 没固定时不去碰快捷方式（尤其不能把切预设变成弹一次添加桌面确认）。
     */
    private fun syncPinnedShortcutToPreset(context: Context, id: String): Boolean {
        if (!isPinned(context)) return false
        val iconRes = PRESET_ICONS[id] ?: return false
        val drawable = ResourcesCompat.getDrawable(context.resources, iconRes, context.theme) ?: return false
        val bitmap = Bitmap.createBitmap(432, 432, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        drawable.setBounds(0, 0, bitmap.width, bitmap.height)
        drawable.draw(canvas)
        // 始终用 Bitmap 更新快捷方式：同一张固定快捷方式在“资源图标 → 图片图标”
        // 混用时，有些桌面不会刷新第二次；统一成自适应 Bitmap 后切换更可靠。
        val result = publishShortcut(context, bitmap)
        return result.optBoolean("ok")
    }

    private fun publishShortcut(context: Context, bitmap: Bitmap): JSONObject =
        publishShortcutIcon(context, IconCompat.createWithAdaptiveBitmap(bitmap))

    private fun publishShortcutIcon(context: Context, icon: IconCompat): JSONObject {
        val label = context.getString(R.string.app_name)
        val intent = Intent(context, MainActivity::class.java).apply {
            action = Intent.ACTION_MAIN
            addCategory(Intent.CATEGORY_LAUNCHER)
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val info = ShortcutInfoCompat.Builder(context, SHORTCUT_ID)
            .setShortLabel(label)
            .setLongLabel(label)
            .setIcon(icon)
            // 明确绑定到始终启用的 MainActivity；不设置时系统会关联到当时的 Launcher alias，
            // 切预设禁用旧 alias 后快捷方式可能失效/消失，或在之后不再刷新图标。
            .setActivity(ComponentName(context, MainActivity::class.java))
            .setIntent(intent)
            .setLongLived(true)
            .build()
        // Android 8 的 requestPinShortcut 要求这个 id 已经是一个动态快捷方式。
        val pushed = runCatching { ShortcutManagerCompat.pushDynamicShortcut(context, info) }.getOrDefault(false)
        val pinned = isPinned(context)
        if (pinned) {
            val updated = runCatching {
                ShortcutManagerCompat.updateShortcuts(context, listOf(info))
            }.getOrDefault(false)
            val result = JSONObject().put("ok", true).put("updated", true).put("pinned", true)
            if (!updated && !pushed) result.put("warning", NativeTexts.shortcutMaybeNotRefreshed())
            return result
        }
        val requested = runCatching {
            ShortcutManagerCompat.requestPinShortcut(context, info, null)
        }.getOrDefault(false)
        if (!requested) return error(NativeTexts.shortcutUnsupported())
        return JSONObject().put("ok", true).put("requested", true).put("pinned", false)
    }

    private fun square(bitmap: Bitmap): Bitmap {
        val size = 432
        val side = minOf(bitmap.width, bitmap.height).coerceAtLeast(1)
        val output = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(output)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
        canvas.drawBitmap(
            bitmap,
            Rect((bitmap.width - side) / 2, (bitmap.height - side) / 2,
                (bitmap.width - side) / 2 + side, (bitmap.height - side) / 2 + side),
            Rect(0, 0, size, size),
            paint,
        )
        return output
    }

    private fun decodeUri(context: Context, uri: Uri): Bitmap? {
        val resolver = context.contentResolver
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / sample > 1024) sample *= 2
        val opts = BitmapFactory.Options().apply { inSampleSize = sample }
        return resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, opts) }
    }

    private fun decodeCover(context: Context, url: String): Bitmap? {
        val value = url.trim()
        if (value.isEmpty()) return null
        if (value.startsWith("data:")) {
            val comma = value.indexOf(',')
            if (comma <= 0) return null
            val meta = value.substring(0, comma)
            val payload = value.substring(comma + 1)
            val bytes = if (meta.contains(";base64", ignoreCase = true)) {
                Base64.decode(payload, Base64.DEFAULT)
            } else {
                Uri.decode(payload).toByteArray()
            }
            return BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        }
        if (value.startsWith("content:")) return decodeUri(context, Uri.parse(value))
        if (value.startsWith("file:")) return decodeUri(context, Uri.parse(value))
        if (value.startsWith("http://") || value.startsWith("https://")) {
            val connection = (URL(value).openConnection() as HttpURLConnection).apply {
                connectTimeout = 8000
                readTimeout = 10000
                instanceFollowRedirects = true
                setRequestProperty("User-Agent", "Folia-Lite")
            }
            return connection.inputStream.use { BitmapFactory.decodeStream(it) }
        }
        return null
    }
}
