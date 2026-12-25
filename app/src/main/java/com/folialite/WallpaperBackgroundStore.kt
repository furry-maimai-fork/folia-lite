package com.folialite

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import org.json.JSONObject
import java.io.File
import java.util.UUID

/**
 * 「壁纸独立背景」：只在壁纸层使用的图片 / 视频，和全局的可视化背景（比如莫奈上传图、
 * Lite 的视频背景）完全分开存。文件复制到应用私有目录 `filesDir/wallpaper-bg/`，
 * 由壁纸 WebView 的 asset loader（稳定版）或 LocalAssetServer（Gecko 版）通过
 * `/wallpaper-bg/<文件名>` 提供。
 *
 * 当前用的是哪个文件 / 什么类型记在 [Prefs.wallpaperBackgroundFile] /
 * [Prefs.wallpaperBackgroundKind]，开关记在 [Prefs.wallpaperBackgroundEnabled]。
 * 每次只保留一个文件；重新上传会清掉旧的。
 */
object WallpaperBackgroundStore {
    const val KIND_IMAGE = "image"
    const val KIND_VIDEO = "video"
    const val MAX_VIDEO_BYTES = 200L * 1024 * 1024
    const val MAX_IMAGE_BYTES = 30L * 1024 * 1024
    private const val ROOT_DIR = "wallpaper-bg"

    private val VIDEO_EXTENSIONS = setOf("mp4", "webm", "mkv", "mov", "m4v", "3gp", "avi", "ts")
    private val IMAGE_EXTENSIONS = setOf("jpg", "jpeg", "png", "webp", "gif", "bmp", "avif", "heic", "heif")

    fun root(context: Context): File = File(context.filesDir, ROOT_DIR).apply { mkdirs() }

    /** 存在且非空的当前壁纸背景文件；Prefs 里的文件名丢了 / 文件被删了就返回 null。 */
    fun current(context: Context): File? {
        val name = Prefs.wallpaperBackgroundFile
        if (name.isBlank()) return null
        val file = File(root(context), name)
        return if (file.isFile && file.length() > 0) file else null
    }

    /** 当前壁纸背景的摘要（给 StateJson 用）：没有文件时 name 为空字符串。 */
    fun stateName(context: Context): String = current(context)?.name ?: ""

    /**
     * 把系统选择器返回的 uri 复制到私有目录。kind 是 "image" / "video"。
     * 成功时同时把 Prefs.wallpaperBackgroundFile / Kind 指向新文件，返回 {ok:true,name,kind,size}。
     */
    fun importUri(context: Context, uri: Uri, kind: String): JSONObject {
        val normalizedKind = if (kind == KIND_VIDEO) KIND_VIDEO else KIND_IMAGE
        val type = context.contentResolver.getType(uri).orEmpty()
        if (normalizedKind == KIND_IMAGE && type.isNotEmpty() && !type.startsWith("image/")) {
            return error("只能选择图片文件")
        }
        if (normalizedKind == KIND_VIDEO && type.isNotEmpty() && !type.startsWith("video/")) {
            return error("只能选择视频文件")
        }
        val maxBytes = if (normalizedKind == KIND_VIDEO) MAX_VIDEO_BYTES else MAX_IMAGE_BYTES
        val maxLabel = if (normalizedKind == KIND_VIDEO) "200 MB" else "30 MB"
        val size = querySize(context, uri)
        if (size > maxBytes) return error("文件太大了（最大 $maxLabel）")

        val extension = extensionFor(context, uri, type, normalizedKind)
        clearFiles(context)
        val target = File(root(context), "$normalizedKind-${UUID.randomUUID()}.$extension")
        var written = 0L
        runCatching {
            context.contentResolver.openInputStream(uri)?.use { input ->
                target.outputStream().use { output ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        val read = input.read(buffer)
                        if (read < 0) break
                        written += read
                        if (written > maxBytes) throw IllegalStateException("文件太大了（最大 $maxLabel）")
                        output.write(buffer, 0, read)
                    }
                }
            } ?: error("读不到选的文件")
        }.onFailure {
            target.delete()
            return error(it.message ?: "壁纸背景导入失败")
        }
        if (!target.isFile || target.length() <= 0L) {
            target.delete()
            return error("壁纸背景导入失败")
        }
        Prefs.wallpaperBackgroundKind = normalizedKind
        Prefs.wallpaperBackgroundFile = target.name
        return JSONObject().apply {
            put("ok", true)
            put("name", target.name)
            put("kind", normalizedKind)
            put("size", target.length())
        }
    }

    /** 清掉当前壁纸背景文件并断开 Prefs 的引用（不动开关和用户选的图片 / 视频类型）。 */
    fun clear(context: Context) {
        clearFiles(context)
        Prefs.wallpaperBackgroundFile = ""
    }

    private fun clearFiles(context: Context) {
        runCatching { root(context).listFiles()?.forEach { if (it.isFile) it.delete() } }
    }

    private fun extensionFor(context: Context, uri: Uri, type: String, kind: String): String {
        val fromMime = MimeTypeMap.getSingleton().getExtensionFromMimeType(type)?.lowercase()
        if (fromMime != null && fromMime in (if (kind == KIND_VIDEO) VIDEO_EXTENSIONS else IMAGE_EXTENSIONS)) {
            return fromMime
        }
        val name = runCatching {
            var result: String? = null
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (index >= 0) result = cursor.getString(index)
                }
            }
            result
        }.getOrNull() ?: uri.lastPathSegment.orEmpty()
        val fromName = name.substringAfterLast('.', "").lowercase()
        if (fromName in (if (kind == KIND_VIDEO) VIDEO_EXTENSIONS else IMAGE_EXTENSIONS)) return fromName
        return if (kind == KIND_VIDEO) "mp4" else "png"
    }

    private fun querySize(context: Context, uri: Uri): Long {
        return runCatching {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)
                ?.use { cursor -> if (cursor.moveToFirst()) cursor.getLong(0) else 0L } ?: 0L
        }.getOrDefault(0L)
    }

    private fun error(message: String): JSONObject = JSONObject().apply {
        put("ok", false)
        put("error", message)
    }
}
