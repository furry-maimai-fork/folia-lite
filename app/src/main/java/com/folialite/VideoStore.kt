package com.folialite

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import org.json.JSONObject
import java.io.File
import java.util.UUID

/**
 * A locally picked background video, copied into the app's private files directory so it
 * survives restarts and can be served to both the player and the overlay WebView.
 */
object VideoStore {
    const val MAX_BYTES = 200L * 1024 * 1024
    const val MAX_LABEL = "200 MB"
    private const val ROOT_DIR = "videos"

    fun root(context: Context): File = File(context.filesDir, ROOT_DIR).apply { mkdirs() }

    fun current(context: Context): File? =
        root(context).listFiles()
            ?.filter { it.isFile && it.length() > 0 }
            ?.maxByOrNull { it.lastModified() }

    fun currentJson(context: Context): String {
        val file = current(context) ?: return JSONObject().toString()
        return JSONObject().apply {
            put("name", file.name)
            put("path", file.name)
            put("size", file.length())
        }.toString()
    }

    fun clear(context: Context) {
        root(context).listFiles()?.forEach { it.delete() }
    }

    fun importUri(context: Context, uri: Uri): JSONObject {
        val type = context.contentResolver.getType(uri).orEmpty()
        if (type.isNotEmpty() && !type.startsWith("video/")) {
            return error(NativeTexts.onlyVideoFiles())
        }
        val size = querySize(context, uri)
        if (size > MAX_BYTES) return error(NativeTexts.videoTooLarge(MAX_LABEL))
        val extension = MimeTypeMap.getSingleton()
            .getExtensionFromMimeType(type)
            ?.lowercase()
            ?.takeIf { it in setOf("mp4", "webm", "mkv", "mov", "m4v", "3gp", "avi") }
            ?: "mp4"
        clear(context)
        val target = File(root(context), "${UUID.randomUUID()}.$extension")
        var written = 0L
        runCatching {
            context.contentResolver.openInputStream(uri)?.use { input ->
                target.outputStream().use { output ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        val read = input.read(buffer)
                        if (read < 0) break
                        written += read
                        if (written > MAX_BYTES) throw IllegalStateException(NativeTexts.videoTooLarge(MAX_LABEL))
                        output.write(buffer, 0, read)
                    }
                }
            } ?: error(NativeTexts.videoUnreadable())
        }.onFailure {
            target.delete()
            return error(it.message ?: NativeTexts.videoImportFailed())
        }
        return JSONObject().apply {
            put("ok", true)
            put("name", target.name)
            put("path", target.name)
            put("size", target.length())
        }
    }

    private fun querySize(context: Context, uri: Uri): Long {
        return runCatching {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)
                ?.use { cursor ->
                    if (cursor.moveToFirst()) cursor.getLong(0) else 0L
                } ?: 0L
        }.getOrDefault(0L)
    }

    private fun error(message: String): JSONObject = JSONObject().apply {
        put("ok", false)
        put("error", message)
    }
}
