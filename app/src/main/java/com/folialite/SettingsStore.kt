package com.folialite

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Native source of truth for every WebView setting.
 *
 * Both the system-WebView build and the Gecko build use the same package and
 * therefore the same JSON file. Overlay/lock/remote WebViews read the same store
 * instead of keeping a per-origin localStorage copy.
 */
object SettingsStore {
    private const val FILE_NAME = "ui-settings.json"
    private val lock = Any()
    private var file: File? = null
    private var values: JSONObject? = null

    fun init(context: Context) {
        synchronized(lock) {
            if (file != null) return
            val target = File(context.filesDir, FILE_NAME)
            file = target
            values = runCatching {
                if (target.exists()) JSONObject(target.readText(Charsets.UTF_8)) else JSONObject()
            }.getOrElse { JSONObject() }

            // Seed from the 1.2.5 snapshot if this is the first native-store run.
            if (values!!.length() == 0) {
                val snapshot = Prefs.uiStorageJson
                if (!snapshot.isNullOrBlank()) {
                    runCatching {
                        val imported = JSONObject(snapshot)
                        imported.keys().forEach { key ->
                            if (key != "__folia_sync_at") values!!.put(key, imported.optString(key))
                        }
                        persistLocked()
                    }
                }
            }
        }
    }

    fun all(): String = synchronized(lock) {
        ensureLoaded()
        values!!.toString()
    }

    fun get(key: String): String = synchronized(lock) {
        ensureLoaded()
        if (!values!!.has(key)) "" else values!!.optString(key)
    }

    fun keys(): String = synchronized(lock) {
        ensureLoaded()
        JSONArray(values!!.keys().asSequence().toList()).toString()
    }

    fun set(key: String, value: String) = synchronized(lock) {
        ensureLoaded()
        values!!.put(key, value)
        persistLocked()
        // 随机动画的开关 / 随机池也由原生这边记住；网页写完立刻重新抽一次并广播。
        runCatching { RandomVisualizerStore.onSettingChanged(key) }
    }

    fun remove(key: String) = synchronized(lock) {
        ensureLoaded()
        values!!.remove(key)
        persistLocked()
        runCatching { RandomVisualizerStore.onSettingChanged(key) }
    }

    fun clear() = synchronized(lock) {
        ensureLoaded()
        values = JSONObject()
        persistLocked()
        runCatching { RandomVisualizerStore.onSettingChanged(null) }
    }

    fun importAll(raw: String) = synchronized(lock) {
        ensureLoaded()
        runCatching {
            val incoming = JSONObject(raw)
            incoming.keys().forEach { key ->
                if (key != "__folia_sync_at" && !values!!.has(key)) {
                    values!!.put(key, incoming.optString(key))
                }
            }
            persistLocked()
        }
        runCatching { RandomVisualizerStore.onSettingChanged(null) }
    }

    private fun ensureLoaded() {
        if (values == null) {
            val target = file ?: return
            values = runCatching {
                if (target.exists()) JSONObject(target.readText(Charsets.UTF_8)) else JSONObject()
            }.getOrElse { JSONObject() }
        }
    }

    private fun persistLocked() {
        val target = file ?: return
        runCatching {
            target.parentFile?.mkdirs()
            val temp = File(target.parentFile, "$FILE_NAME.tmp")
            temp.writeText(values!!.toString(), Charsets.UTF_8)
            if (target.exists()) target.delete()
            temp.renameTo(target)
        }
    }
}
