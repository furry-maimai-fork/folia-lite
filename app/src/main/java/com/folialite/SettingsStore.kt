package com.folialite

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Native source of truth for every WebView setting.
 *
 * Both the system-WebView build and the Gecko build use the same package and
 * therefore the same JSON file. Overlay/lock/remote/wallpaper WebViews read the same store
 * instead of keeping a per-origin localStorage copy.
 *
 * 每次写入还会在 `filesDir/settings-timeline/timeline.json` 追加一条带 rev / 时间 / 写入方
 * （main / stage / app）的时间轴记录。壁纸层和主界面可能一前一后各自改设置：主界面回到前台时
 * 用 `revision()` 和页面自己看到的 rev 比较，原生时间轴更新就重新加载页面，把新设置读回来。
 */
object SettingsStore {
    private const val FILE_NAME = "ui-settings.json"
    private const val TIMELINE_DIR = "settings-timeline"
    private const val TIMELINE_FILE = "timeline.json"
    private const val TIMELINE_LIMIT = 200
    private const val TIMELINE_VALUE_LIMIT = 160
    private val lock = Any()
    private var file: File? = null
    private var values: JSONObject? = null
    private var timelineFile: File? = null
    private var revision: Long = 0L
    private var lastWriteAt: Long = 0L
    private var lastWriter: String = ""
    private val timeline = JSONArray()

    fun init(context: Context) {
        synchronized(lock) {
            if (file != null) return
            val target = File(context.filesDir, FILE_NAME)
            file = target
            values = runCatching {
                if (target.exists()) JSONObject(target.readText(Charsets.UTF_8)) else JSONObject()
            }.getOrElse { JSONObject() }
            val dir = File(context.filesDir, TIMELINE_DIR).apply { mkdirs() }
            timelineFile = File(dir, TIMELINE_FILE)
            loadTimelineLocked()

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

    /** 当前设置时间轴的版本号（只增不减）；页面用它判断自己在后台时有没有更新的写入。 */
    fun revision(): Long = synchronized(lock) { revision }

    /** 时间轴的文件路径（文档 / 调试用）。 */
    fun timelinePath(context: Context): String =
        File(File(context.filesDir, TIMELINE_DIR), TIMELINE_FILE).absolutePath

    fun timelineJson(): String = synchronized(lock) {
        JSONObject().apply {
            put("rev", revision)
            put("updatedAt", lastWriteAt)
            put("writer", lastWriter)
            put("entries", timeline)
        }.toString()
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

    fun set(key: String, value: String, writer: String = "app") = synchronized(lock) {
        ensureLoaded()
        val previous = if (values!!.has(key)) values!!.optString(key) else null
        values!!.put(key, value)
        persistLocked()
        if (previous != value) recordLocked(key, value, writer)
        // 随机动画的开关 / 随机池也由原生这边记住；网页写完立刻重新抽一次并广播。
        runCatching { RandomVisualizerStore.onSettingChanged(key) }
    }

    fun remove(key: String, writer: String = "app") = synchronized(lock) {
        ensureLoaded()
        val existed = values!!.has(key)
        values!!.remove(key)
        persistLocked()
        if (existed) recordLocked(key, null, writer)
        runCatching { RandomVisualizerStore.onSettingChanged(key) }
    }

    fun clear(writer: String = "app") = synchronized(lock) {
        ensureLoaded()
        values = JSONObject()
        persistLocked()
        recordLocked("*", null, writer)
        runCatching { RandomVisualizerStore.onSettingChanged(null) }
    }

    fun importAll(raw: String, writer: String = "app") = synchronized(lock) {
        ensureLoaded()
        runCatching {
            val incoming = JSONObject(raw)
            var changed = false
            incoming.keys().forEach { key ->
                if (key != "__folia_sync_at" && !values!!.has(key)) {
                    values!!.put(key, incoming.optString(key))
                    changed = true
                }
            }
            persistLocked()
            if (changed) recordLocked("*", null, writer)
        }
        runCatching { RandomVisualizerStore.onSettingChanged(null) }
    }

    private fun loadTimelineLocked() {
        val target = timelineFile ?: return
        if (!target.exists()) return
        runCatching {
            val obj = JSONObject(target.readText(Charsets.UTF_8))
            revision = obj.optLong("rev", 0L)
            lastWriteAt = obj.optLong("updatedAt", 0L)
            lastWriter = obj.optString("writer", "")
            val entries = obj.optJSONArray("entries")
            if (entries != null) {
                for (index in 0 until entries.length()) timeline.put(entries.opt(index))
            }
        }
    }

    /** 追加一条时间轴记录并落盘。调用方已持有 lock。 */
    private fun recordLocked(key: String, value: String?, writer: String) {
        revision += 1
        lastWriteAt = System.currentTimeMillis()
        lastWriter = writer
        val entry = JSONObject().apply {
            put("rev", revision)
            put("at", lastWriteAt)
            put("writer", writer)
            put("key", key)
            if (value == null) {
                put("removed", true)
            } else {
                put("value", if (value.length <= TIMELINE_VALUE_LIMIT) value else value.substring(0, TIMELINE_VALUE_LIMIT) + "…")
            }
        }
        timeline.put(entry)
        while (timeline.length() > TIMELINE_LIMIT) timeline.remove(0)
        persistTimelineLocked()
    }

    private fun persistTimelineLocked() {
        val target = timelineFile ?: return
        runCatching {
            target.parentFile?.mkdirs()
            val obj = JSONObject().apply {
                put("rev", revision)
                put("updatedAt", lastWriteAt)
                put("writer", lastWriter)
                put("entries", timeline)
            }
            val temp = File(target.parentFile, "$TIMELINE_FILE.tmp")
            temp.writeText(obj.toString(), Charsets.UTF_8)
            if (target.exists()) target.delete()
            temp.renameTo(target)
        }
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
