package com.folialite.media

import android.content.Context
import android.os.Handler
import android.os.Looper
import org.json.JSONArray
import org.json.JSONObject

/**
 * 原生播放队列。
 *
 * 队列不能放在 WebView 里：主界面进后台后 WebView 会暂停，光靠 JS 记录会在后台切歌时丢状态。
 * 这里在 MediaRepo 每次换歌时记录，切歌命令和落点校验也在原生侧跑，界面只读快照。
 */
object PlaybackQueue {
    private const val MAX_ENTRIES = 500
    private const val STEP_GAP_MS = 100L
    private const val FINAL_WAIT_MS = 2000L

    private data class Entry(
        val key: String,
        val title: String,
        val artist: String,
        val album: String,
        val durationMs: Long,
        val packageName: String,
        val coverFile: String?,
    )

    private val main = Handler(Looper.getMainLooper())
    // 主线程改、被控端 HTTP 线程读：写时复制列表，读侧不用加锁也不会撞上并发修改。
    private val entries = java.util.concurrent.CopyOnWriteArrayList<Entry>()
    private var cursor = 0
    private var jumpStreak = 0
    private var switching = false
    private var error = ""
    private var context: Context? = null
    private var initialized = false
    private var currentPackage = ""

    /**
     * 轻量状态每 700ms 就要一份队列快照。以前每次都重建 JSON、顺手从磁盘读回
     * 当前曲前后 41 张封面的 base64；队列没变时这些全是白烧的 IO。
     */
    private var cachedSnapshot: JSONObject? = null
    private var snapshotDirty = true

    /** 队列版本号：内容/当前曲变化就 +1（被控端 /api/state 与 /api/queue 用）。 */
    @Volatile private var rev = 1

    /** 队列内容/当前曲变化就 +1；轻量轮询只带这个号，变了才拉完整队列。 */
    fun revision(): Int = rev

    fun init(ctx: Context) {
        if (initialized) return
        initialized = true
        context = ctx.applicationContext
        currentPackage = ""
        // 队列只活在运行内存里：进程被杀/重启就从空开始，封面走磁盘缓存。
        entries.clear()
        cursor = 0
        jumpStreak = 0
    }

    fun onTrackChanged(track: Track?, previousKey: String?) {
        if (track == null) return
        initIfNeeded()
        // 每个音乐 App 一条独立队列；切平台时清空内存队列，不把别的平台歌混进来。
        if (track.packageName != currentPackage) {
            currentPackage = track.packageName
            entries.clear()
            cursor = 0
            jumpStreak = 0
        }
        val oldCursor = cursor
        val found = entries.indexOfFirst { it.key == track.key }
        val length = entries.size
        val nextIndex = if (oldCursor + 1 < length) oldCursor + 1 else if (length > 1) 0 else -1
        val prevIndex = if (oldCursor > 0) oldCursor - 1 else if (length > 1) length - 1 else -1

        // 同一首歌的补封面/补时长不参与“切歌方向”判断。
        // MediaRepo 每 500ms 调一次；字段没变就别重建条目——entryFor 会顺手把封面
        // base64 再写一次磁盘，这是播放时最没意义的一笔 IO。
        if (found >= 0 && found == oldCursor) {
            val old = entries[found]
            val coverArrived = track.coverUrl != null && old.coverFile == null
            if (!coverArrived && old.title == track.title && old.artist == track.displayArtist &&
                old.album == track.album && old.durationMs == track.durationMs
            ) return
            entries[found] = entryFor(track)
            persist()
            return
        }

        when {
            entries.isEmpty() -> {
                entries.add(entryFor(track))
                cursor = 0
                jumpStreak = 0
            }
            found >= 0 -> {
                entries[found] = entryFor(track)
                cursor = found
                if (found == nextIndex || found == prevIndex) {
                    jumpStreak = 0
                } else {
                    jumpStreak += 1
                    if (jumpStreak >= 3) {
                        resetTo(track)
                    } else {
                        while (entries.size > found + 1) entries.removeAt(entries.size - 1)
                        cursor = found
                    }
                }
            }
            previousKey != null && previousKey == track.key && oldCursor > 0 -> {
                entries.add(oldCursor, entryFor(track))
                cursor = oldCursor
                jumpStreak = 0
            }
            else -> {
                if (oldCursor < length - 1) jumpStreak += 1 else jumpStreak = 0
                while (entries.size > oldCursor + 1) entries.removeAt(entries.size - 1)
                entries.add(entryFor(track))
                cursor = entries.size - 1
                if (jumpStreak >= 3) resetTo(track)
            }
        }

        if (entries.size > MAX_ENTRIES) {
            val start = (cursor - MAX_ENTRIES + 1).coerceAtLeast(0)
            repeat(start) { entries.removeAt(0) }
            cursor -= start
        }
        persist()
    }

    fun snapshot(): JSONObject {
        val cached = cachedSnapshot
        if (cached != null && !snapshotDirty) return cached
        val result = JSONObject().apply {
            put("entries", JSONArray().apply {
                entries.forEachIndexed { index, entry ->
                    put(JSONObject().apply {
                        put("key", entry.key)
                        put("title", entry.title)
                        put("artist", entry.artist)
                        put("album", entry.album)
                        put("duration", entry.durationMs)
                        put("packageName", entry.packageName)
                        // 只给当前附近的卡带封面：整条 500 首的 base64 谁也用不上。
                        if (index in (cursor - 20)..(cursor + 20)) {
                            entry.coverFile?.let { name -> readCover(name)?.let { put("cover", it) } }
                        }
                    })
                }
            })
            put("cursor", cursor)
            put("error", error)
        }
        cachedSnapshot = result
        snapshotDirty = false
        return result
    }

    /** 被控端队列摘要：{rev,index,length,kind}（不含条目/封面）。 */
    fun hostSummary(): JSONObject = JSONObject()
        .put("rev", rev)
        .put("length", entries.size)
        .put("index", cursor)
        .put("kind", "native")

    /** 被控端队列条目：每行 {index,title,artist,key}，不带封面 base64。 */
    fun hostItems(): JSONArray = JSONArray().apply {
        entries.forEachIndexed { index, entry ->
            put(
                JSONObject().apply {
                    put("index", index)
                    put("title", entry.title)
                    put("artist", entry.artist)
                    put("key", entry.key)
                },
            )
        }
    }

    /** 按队列下标取曲目 key（被控端 playIndex 命令把 index 换算成 key）。 */
    fun keyAt(index: Int): String? = entries.getOrNull(index)?.key

    /** 当前队列里某首的下标；不在队列返回 -1。 */
    fun indexOfKey(key: String): Int = entries.indexOfFirst { it.key == key }

    /** 被控端 HTTP 线程点歌：切回主线程执行（队列状态由主线程串行维护）。 */
    fun selectOnMain(key: String) {
        main.post { select(key) }
    }

    /** 用户从队列里点一首：连续发 prev/next，最后只校验落点；失败按实际位置对齐。 */
    fun select(targetKey: String, onDone: (Boolean, String) -> Unit = { _, _ -> }) {
        if (switching) {
            onDone(false, com.folialite.NativeTexts.queueSwitching())
            return
        }
        val targetIndex = entries.indexOfFirst { it.key == targetKey }
        if (targetIndex < 0) {
            onDone(false, com.folialite.NativeTexts.queueTargetMissing())
            return
        }
        val currentKey = MediaRepo.current?.key ?: ""
        val currentIndex = entries.indexOfFirst { it.key == currentKey }
        if (currentIndex < 0) {
            error = com.folialite.NativeTexts.queueCurrentMissing()
            // 轻量轮询只带 rev 判断要不要取完整队列；改了 error 也必须让 rev 变化。
            persist()
            onDone(false, error)
            return
        }
        if (currentIndex == targetIndex) {
            cursor = targetIndex
            persist()
            onDone(true, "")
            return
        }

        switching = true
        error = ""
        persist()
        val direction = if (targetIndex > currentIndex) "next" else "prev"
        val steps = kotlin.math.abs(targetIndex - currentIndex)
        sendSteps(direction, steps)
        val startDelay = steps * STEP_GAP_MS + 250L
        main.postDelayed({ validate(targetKey, direction, 0, onDone) }, startDelay)
    }

    private fun sendSteps(direction: String, count: Int) {
        for (index in 0 until count) {
            main.postDelayed({ MediaRepo.control(direction) }, index * STEP_GAP_MS)
        }
    }

    private fun validate(
        targetKey: String,
        direction: String,
        attempt: Int,
        onDone: (Boolean, String) -> Unit,
    ) {
        val deadline = System.currentTimeMillis() + FINAL_WAIT_MS
        pollTarget(targetKey, deadline, direction, attempt, onDone)
    }

    private fun pollTarget(
        targetKey: String,
        deadline: Long,
        direction: String,
        attempt: Int,
        onDone: (Boolean, String) -> Unit,
    ) {
        val actual = MediaRepo.current?.key ?: ""
        if (actual == targetKey) {
            val index = entries.indexOfFirst { it.key == actual }
            cursor = if (index >= 0) index else cursor
            switching = false
            persist()
            onDone(true, "")
            return
        }
        if (System.currentTimeMillis() < deadline) {
            main.postDelayed({ pollTarget(targetKey, deadline, direction, attempt, onDone) }, 120)
            return
        }

        // 第一次落点不对：按实际歌重新算剩余格数补切一次；第二次还不对就抛失败并重建。
        val actualIndex = entries.indexOfFirst { it.key == actual }
        if (actualIndex >= 0) cursor = actualIndex
        if (attempt == 0 && actualIndex >= 0) {
            val targetIndex = entries.indexOfFirst { it.key == targetKey }
            if (targetIndex >= 0 && targetIndex != actualIndex) {
                val nextDirection = if (targetIndex > actualIndex) "next" else "prev"
                val steps = kotlin.math.abs(targetIndex - actualIndex)
                sendSteps(nextDirection, steps)
                main.postDelayed({
                    validate(targetKey, nextDirection, 1, onDone)
                }, steps * STEP_GAP_MS + 250L)
                return
            }
        }

        switching = false
        error = com.folialite.NativeTexts.queueAlignFailed()
        val actualTrack = MediaRepo.current
        if (actualTrack != null) resetTo(actualTrack)
        persist()
        onDone(false, error)
    }

    private fun resetTo(track: Track) {
        entries.clear()
        entries.add(entryFor(track))
        cursor = 0
        jumpStreak = 0
    }

    private fun entryFor(track: Track): Entry = Entry(
        key = track.key,
        title = track.title,
        artist = track.displayArtist,
        album = track.album,
        durationMs = track.durationMs,
        packageName = track.packageName,
        coverFile = track.coverUrl?.let { writeCover(it) },
    )

    /** 封面放磁盘缓存，队列条目只留文件名，不把 base64 常驻内存。 */
    private fun writeCover(url: String): String? {
        val ctx = context ?: return null
        val name = "queue_cover_${Integer.toHexString(url.hashCode())}.b64"
        // 同一张封面只要写一次：以前每次 onTrackChanged 都重写，播放时等于每 500ms
        // 一次磁盘写，是屏幕亮着却没操作时也照样耗电的隐形大头。
        val file = java.io.File(ctx.filesDir, name)
        if (file.exists() && file.length() > 0) return name
        return try {
            ctx.openFileOutput(name, Context.MODE_PRIVATE).use { it.write(url.toByteArray()) }
            name
        } catch (_: Exception) {
            null
        }
    }

    private fun readCover(name: String): String? {
        val ctx = context ?: return null
        return try {
            ctx.openFileInput(name).bufferedReader().use { it.readText() }
        } catch (_: Exception) {
            null
        }
    }

    private fun initIfNeeded() {
        if (!initialized) {
            initialized = true
        }
    }

    private fun persist() {
        snapshotDirty = true
        rev += 1
        // 队列不落盘：只活在运行内存里，进程结束就清空。封面单独走磁盘缓存。
    }
}
