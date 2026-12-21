package com.folialite

import android.content.Context
import android.net.Uri
import android.webkit.MimeTypeMap
import org.json.JSONObject
import java.io.File
import java.util.UUID

/** Custom lyrics font copied into app-private storage and served to every WebView. */
object FontStore {
    const val MAX_BYTES = 20L * 1024 * 1024
    private const val ROOT_DIR = "fonts"

    fun root(context: Context): File = File(context.filesDir, ROOT_DIR).apply { mkdirs() }

    fun current(context: Context): File? =
        root(context).listFiles()?.filter { it.isFile && it.length() > 0 }?.maxByOrNull { it.lastModified() }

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
        val extension = MimeTypeMap.getSingleton()
            .getExtensionFromMimeType(type)
            ?.lowercase()
            ?.takeIf { it in setOf("ttf", "otf", "woff", "woff2") }
            ?: "ttf"
        val target = File(root(context), "${UUID.randomUUID()}.$extension")
        var written = 0L
        runCatching {
            context.contentResolver.openInputStream(uri)?.use { input ->
                target.outputStream().use { output ->
                    val buffer = ByteArray(32 * 1024)
                    while (true) {
                        val read = input.read(buffer)
                        if (read < 0) break
                        written += read
                        if (written > MAX_BYTES) throw IllegalStateException(NativeTexts.fontTooLarge())
                        output.write(buffer, 0, read)
                    }
                }
            } ?: error(NativeTexts.fontUnreadable())
        }.onFailure {
            target.delete()
            return JSONObject().apply {
                put("ok", false)
                put("error", it.message ?: NativeTexts.fontImportFailed())
            }
        }
        clearExcept(context, target)
        return JSONObject().apply {
            put("ok", true)
            put("name", target.name)
            put("path", target.name)
            put("size", target.length())
        }
    }

    private fun clearExcept(context: Context, keep: File) {
        root(context).listFiles()?.forEach { if (it != keep) it.delete() }
    }
}

object AssetPush {
    const val ACTION = "com.folialite.ASSET_PUSH"
    const val EXTRA_KIND = "kind"
    const val EXTRA_JSON = "json"

    fun push(context: Context, kind: String, json: String) {
        context.sendBroadcast(
            android.content.Intent(ACTION).setPackage(context.packageName)
                .putExtra(EXTRA_KIND, kind)
                .putExtra(EXTRA_JSON, json),
        )
    }
}
