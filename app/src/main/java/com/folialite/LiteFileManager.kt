package com.folialite

import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Small file-manager backend for the Lite mods screen. The right pane may
 * browse the whole shared storage; the left pane is always the mods folder.
 * Only directories that contain a valid mod.json can be copied or moved.
 */
object LiteFileManager {
    fun list(context: Context, rawPath: String?): JSONObject {
        val path = rawPath?.takeIf { it.isNotBlank() }
            ?: Environment.getExternalStorageDirectory().absolutePath
        val directory = File(path)
        if (!directory.exists()) return error("目录不存在")
        if (!directory.isDirectory) return error("不是目录")
        if (!directory.canRead()) return error("没有读取权限")
        val entries = JSONArray()
        directory.listFiles()
            ?.sortedWith(compareBy({ !it.isDirectory }, { it.name.lowercase() }))
            ?.forEach { file ->
                entries.put(JSONObject().apply {
                    put("name", file.name)
                    put("path", file.absolutePath)
                    put("dir", file.isDirectory)
                    put("size", if (file.isFile) file.length() else 0L)
                    put("mod", file.isDirectory && isModDir(file))
                    put("zip", file.isFile && file.extension.equals("zip", ignoreCase = true))
                })
            }
        return JSONObject().apply {
            put("ok", true)
            put("path", directory.absolutePath)
            put("parent", directory.parentFile?.absolutePath ?: directory.absolutePath)
            put("entries", entries)
        }
    }

    fun copy(context: Context, src: String, dst: String, move: Boolean): JSONObject {
        val source = File(src)
        val destination = File(dst)
        if (!source.exists()) return error("源文件不存在")
        if (!source.isDirectory) return error("只能复制模组文件夹")
        if (!isModDir(source)) return error("不是有效模组：缺少 mod.json")
        if (!destination.isDirectory) return error("目标不是目录")
        if (destination.absolutePath.startsWith(source.absolutePath + File.separator)) {
            return error("不能复制到自身内部")
        }
        val target = File(destination, source.name)
        if (target.exists()) return error("目标已存在：${source.name}")
        return try {
            if (move) {
                if (!source.renameTo(target)) {
                    source.copyRecursively(target, overwrite = false)
                    source.deleteRecursively()
                }
            } else {
                source.copyRecursively(target, overwrite = false)
            }
            JSONObject().put("ok", true).put("target", target.absolutePath)
        } catch (error: Exception) {
            runCatching { if (target.exists()) target.deleteRecursively() }
            error(error.message ?: "复制失败")
        }
    }

    fun extractMod(context: Context, zipPath: String): JSONObject {
        val zip = File(zipPath)
        if (!zip.isFile || !zip.extension.equals("zip", ignoreCase = true)) {
            return error("请选择一个 zip 文件")
        }
        val result = ModStore.importZip(context, Uri.fromFile(zip))
        return if (result.optBoolean("ok")) {
            JSONObject().put("ok", true).put("id", result.optString("id"))
        } else {
            error(result.optString("error", "解压失败"))
        }
    }

    fun isModDir(directory: File): Boolean {
        if (!directory.isDirectory) return false
        val manifest = File(directory, "mod.json")
        if (!manifest.isFile) return false
        return runCatching {
            JSONObject(manifest.readText()).optString("id").isNotBlank()
        }.getOrDefault(false)
    }

    fun hasAllFilesAccess(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Environment.isExternalStorageManager()
        } else {
            true
        }
    }

    private fun error(message: String): JSONObject =
        JSONObject().put("ok", false).put("error", message)
}
