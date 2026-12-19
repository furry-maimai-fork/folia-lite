package com.folialite.lyrics

import android.content.Context
import com.folialite.lan.CoverRepo
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * 手动歌词匹配的搜索任务：发起后轮询结果。
 *
 * 搜索结果先回来（封面先用 API 缓存 / 音源自带图 / 本地占位图），再并行通过初叶
 * Meting API 补真实封面；每查到一张就更新快照，页面继续轮询就能逐张看到封面。
 *
 * `done` 表示搜索结果已经齐了；`coversPending` 表示后台还在补封面，页面要继续轮询。
 */
object LyricSearchJobs {
    private val nextToken = AtomicInteger(1)
    private val latest = AtomicInteger(0)
    private val results = ConcurrentHashMap<Int, String>()
    private val publishLock = Any()

    /** 一次手动搜索最多补这么多张不同歌曲的封面，避免把公共接口打爆。 */
    private const val MAX_COVER_LOOKUPS = 48
    private const val COVER_THREADS = 6

    private val coverPool = Executors.newFixedThreadPool(COVER_THREADS) { runnable ->
        Thread(runnable, "lyric-search-cover").apply { isDaemon = true }
    }

    fun start(context: Context, query: String): Int {
        val token = nextToken.getAndIncrement()
        latest.set(token)
        results.clear()
        results[token] = JSONObject().apply {
            put("done", false)
            put("coversPending", false)
            put("items", JSONArray())
        }.toString()
        val ctx = context.applicationContext
        Thread({
            val candidates = runCatching { LyricRepo.search(ctx, query) }.getOrDefault(emptyList())
            if (!isCurrent(token)) return@Thread
            publish(token, candidates, coversPending = candidates.isNotEmpty())
            if (candidates.isNotEmpty()) fillCovers(token, candidates)
        }, "lyric-search").apply { isDaemon = true }.start()
        return token
    }

    fun poll(token: Int): String =
        results[token] ?: "{\"done\":true,\"coversPending\":false,\"items\":[]}"

    private fun isCurrent(token: Int): Boolean = latest.get() == token

    private fun fillCovers(token: Int, candidates: List<LyricCandidate>) {
        val targets = ArrayList<LyricCandidate>()
        val seen = HashSet<String>()
        for (candidate in candidates) {
            if (candidate.title.isBlank()) continue
            if (CoverRepo.cachedCover(candidate.title, candidate.artist) != null) continue
            val key = candidate.title.trim().lowercase() + "|" + candidate.artist.trim().lowercase()
            if (!seen.add(key)) continue
            targets.add(candidate)
            if (targets.size >= MAX_COVER_LOOKUPS) break
        }
        if (targets.isEmpty()) {
            publish(token, candidates, coversPending = false)
            return
        }
        val remaining = AtomicInteger(targets.size)
        val finished = AtomicBoolean(false)
        for (candidate in targets) {
            coverPool.execute {
                try {
                    if (isCurrent(token)) CoverRepo.lookup(candidate.title, candidate.artist)
                } catch (_: Throwable) {
                    // 查不到就保留占位图；CoverRepo 自己会记 miss，之后允许重试。
                } finally {
                    if (remaining.decrementAndGet() == 0) finished.set(true)
                    publishProgress(token, candidates, finished)
                }
            }
        }
    }

    /** 用当前的封面缓存重新生成整份结果快照；新搜索开始后旧任务的快照直接丢弃。 */
    private fun publish(token: Int, candidates: List<LyricCandidate>, coversPending: Boolean) {
        synchronized(publishLock) {
            if (!isCurrent(token)) return
            results[token] = buildPayload(candidates, coversPending)
        }
    }

    /**
     * 每查完一张封面刷新一次。`coversPending` 一定要在锁里读 finished：
     * 否则先算好 `true` 的线程可能晚一步拿到锁，把最后一个 `false` 覆盖回去。
     */
    private fun publishProgress(token: Int, candidates: List<LyricCandidate>, finished: AtomicBoolean) {
        synchronized(publishLock) {
            if (!isCurrent(token)) return
            results[token] = buildPayload(candidates, coversPending = !finished.get())
        }
    }

    private fun buildPayload(candidates: List<LyricCandidate>, coversPending: Boolean): String {
        val items = JSONArray()
        for (candidate in candidates) {
            items.put(JSONObject().apply {
                put("id", candidate.id)
                put("source", candidate.source)
                put("title", candidate.title)
                put("artist", candidate.artist)
                put("album", candidate.album)
                put("duration", candidate.durationMs)
                put("wordLevel", candidate.wordLevel)
                put("cover", coverOf(candidate))
            })
        }
        val payload = JSONObject().apply {
            put("done", true)
            put("coversPending", coversPending)
            put("items", items)
        }.toString()
        return payload
    }

    /**
     * 优先用新 API 查到的封面（缓存命中）；还没查到时先显示音源自带的封面，
     * 连自带的也没有才用本地占位图。API 查到后下一次快照会把它替换掉。
     */
    private fun coverOf(candidate: LyricCandidate): String =
        CoverRepo.cachedCover(candidate.title, candidate.artist)
            ?: candidate.cover.takeIf { it.isNotBlank() }
            ?: CoverRepo.fallbackCover(candidate.title)
}
