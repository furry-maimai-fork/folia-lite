package com.folialite

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.io.File
import java.util.zip.ZipInputStream

/**
 * Installed mod packages. Only client-side visualizer/background registrations are supported;
 * packages with a Node `main` entry are kept but flagged so the UI can hide them.
 */
object ModStore {
    fun root(context: Context): File {
        val external = context.getExternalFilesDir(null)
        val dir = File(external ?: context.filesDir, "mods")
        val internal = File(context.filesDir, "mods")
        dir.mkdirs()
        // 老版本装在私有目录；外部目录可能已存在但为空，必须逐个补迁，不能只看根目录是否存在。
        internal.listFiles()?.forEach { old ->
            val target = File(dir, old.name)
            if (!target.exists()) {
                runCatching { old.copyRecursively(target, overwrite = false) }
            }
        }
        return dir
    }

    fun displayPath(context: Context): String = root(context).absolutePath

    private fun prefs(context: Context) = context.getSharedPreferences("mods", Context.MODE_PRIVATE)

    fun isEnabled(context: Context, id: String): Boolean = prefs(context).getBoolean("enabled_$id", true)

    fun setEnabled(context: Context, id: String, enabled: Boolean) {
        prefs(context).edit().putBoolean("enabled_$id", enabled).apply()
    }

    private const val MARKET_FINGERPRINT_PREFIX = "market_fingerprint_"

    /** 安装目录的内容指纹：用于确认“从市场安装的副本仍未被替换/改写”，只在原生私有偏好中保存。 */
    private fun directoryFingerprint(root: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        val files = root.walkTopDown().filter { it.isFile }
            .sortedBy { it.relativeTo(root).invariantSeparatorsPath }
        for (file in files) {
            digest.update(file.relativeTo(root).invariantSeparatorsPath.toByteArray(Charsets.UTF_8))
            digest.update(0.toByte())
            digest.update(file.length().toString().toByteArray(Charsets.UTF_8))
            digest.update(0.toByte())
            file.inputStream().use { input ->
                val buffer = ByteArray(16 * 1024)
                while (true) {
                    val read = input.read(buffer)
                    if (read <= 0) break
                    digest.update(buffer, 0, read)
                }
            }
            digest.update(0.toByte())
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    private fun findDir(context: Context, id: String): File? = root(context).listFiles()?.firstOrNull { dir ->
        dir.isDirectory && runCatching { JSONObject(File(dir, "mod.json").readText()).optString("id") == id }.getOrDefault(false)
    }

    private fun markMarketOrigin(context: Context, id: String) {
        val dir = findDir(context, id) ?: return
        prefs(context).edit().putString(MARKET_FINGERPRINT_PREFIX + id, directoryFingerprint(dir)).apply()
    }

    private fun clearMarketOrigin(context: Context, id: String) {
        prefs(context).edit().remove(MARKET_FINGERPRINT_PREFIX + id).apply()
    }

    /** 只有当前文件仍与市场安装完成时逐字节一致，才把它当作可确认的市场来源副本。 */
    private fun isMarketOriginIntact(context: Context, id: String): Boolean {
        val expected = prefs(context).getString(MARKET_FINGERPRINT_PREFIX + id, null) ?: return false
        val dir = findDir(context, id) ?: return false
        return runCatching { directoryFingerprint(dir) == expected }.getOrDefault(false)
    }

    fun listJson(context: Context): String {
        val array = JSONArray()
        root(context).listFiles()?.filter { it.isDirectory }?.forEach { dir ->
            val manifest = File(dir, "mod.json")
            if (!manifest.exists()) return@forEach
            runCatching {
                val json = JSONObject(manifest.readText())
                val id = json.optString("id", dir.name)
                array.put(JSONObject().apply {
                    put("dir", dir.name)
                    put("id", id)
                    put("name", json.optString("name", dir.name))
                    put("version", json.optString("version", ""))
                    put("author", json.optString("author", ""))
                    put("description", json.optString("description", ""))
                    put("client", json.optString("client", ""))
                    put("main", json.optString("main", ""))
                    put("hasMain", json.optString("main").isNotBlank())
                    put("enabled", isEnabled(context, id))
                    put("marketOrigin", isMarketOriginIntact(context, id))
                })
            }
        }
        return array.toString()
    }

    fun remove(context: Context, id: String) {
        val dir = root(context).listFiles()?.firstOrNull { dir ->
            dir.isDirectory && runCatching {
                JSONObject(File(dir, "mod.json").readText()).optString("id") == id
            }.getOrDefault(false)
        }
        dir?.deleteRecursively()
        clearMarketOrigin(context, id)
    }

    /** [marketOrigin] 只由市场下载器传 true；手动导入/文件管理导入会清掉同 id 的旧市场来源标记。 */
    fun importZip(context: Context, uri: Uri, marketOrigin: Boolean = false): JSONObject {
        val temp = File(context.cacheDir, "mod-import-${System.nanoTime()}.zip")
        runCatching {
            val input = if (uri.scheme == "file") {
                File(requireNotNull(uri.path)).inputStream()
            } else {
                context.contentResolver.openInputStream(uri)
            }
            input?.use { source -> temp.outputStream().use { output -> source.copyTo(output) } }
                ?: error("无法读取 zip")
        }.onFailure {
            temp.delete()
            return JSONObject().put("ok", false).put("code", "import_failed").put("error", NativeTexts.modImportError(it.message ?: NativeTexts.importFailed()))
        }

        val staging = File(context.cacheDir, "mod-staging-${System.nanoTime()}").apply { mkdirs() }
        return try {
            ZipInputStream(temp.inputStream()).use { zip ->
                while (true) {
                    val entry = zip.nextEntry ?: break
                    val name = entry.name.replace('\\', '/')
                    if (name.startsWith("/") || name.contains("..")) continue
                    val file = File(staging, name)
                    if (entry.isDirectory) {
                        file.mkdirs()
                    } else {
                        file.parentFile?.mkdirs()
                        file.outputStream().use { output -> zip.copyTo(output) }
                    }
                }
            }
            val manifest = staging.walkTopDown().firstOrNull { it.isFile && it.name == "mod.json" }
                ?: error("mod.json 不存在")
            val json = JSONObject(manifest.readText())
            val id = json.optString("id", manifest.parentFile?.name.orEmpty())
            if (id.isBlank()) error("mod.json 缺少 id")
            val source = manifest.parentFile!!
            val target = File(root(context), id)
            if (target.exists()) target.deleteRecursively()
            source.copyRecursively(target, overwrite = true)
            if (marketOrigin) markMarketOrigin(context, id) else clearMarketOrigin(context, id)
            JSONObject().put("ok", true).put("id", id)
        } catch (error: Exception) {
            val message = error.message ?: "解压失败"
            val code = when (message) {
                "无法读取 zip" -> "zip_unreadable"
                "mod.json 不存在" -> "manifest_missing"
                "mod.json 缺少 id" -> "mod_json_no_id"
                else -> "extract_failed"
            }
            JSONObject().put("ok", false).put("code", code).put("error", NativeTexts.modImportError(message))
        } finally {
            temp.delete()
            staging.deleteRecursively()
        }
    }
}
