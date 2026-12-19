package com.folialite.lan

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Shader
import android.graphics.Typeface
import android.util.Base64
import java.io.ByteArrayOutputStream
import com.folialite.util.Http
import org.json.JSONArray
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import kotlin.math.abs

/**
 * 给局域网联动补封面。
 *
 * 电脑那边的模组拿不到封面（Folium 的模组接口只有歌名/歌手/时长），所以手机自己按
 * 「歌名 + 歌手」去搜一张专辑图。两级兜底，保证封面位永远有东西：
 *
 *   1. 立刻返回一张**本地生成的渐变占位图**（按歌名散列出色相 + 首字），不等网络；
 *   2. 后台用初叶 Meting API（musicapi.bixygames.com）的 search 接口查一张真封面，
 *      拿到后回调替换占位图。
 *
 * 以前是直连酷狗、QQ 音乐、网易云、iTunes、Deezer 的搜索接口逐个查，慢且经常被限流；
 * 现在只走这个聚合接口：先用曲库最全的 `server=kugou`，没有合适的再试 `server=tencent`。
 *
 * 同一首歌只查一次；查不到也记一笔，但 10 分钟后允许重试——网络瞬时抽风不该让某首歌
 * 一整个会话都停在占位图上。
 */
object CoverRepo {
    private const val API = "https://musicapi.bixygames.com/api"

    /** 都走同一个 Meting API，只是搜索的平台不同；按命中质量排序。 */
    private val SEARCH_SERVERS = listOf("kugou", "tencent")

    private val cache = ConcurrentHashMap<String, String>()
    private val misses = ConcurrentHashMap<String, Long>()
    private val placeholders = ConcurrentHashMap<String, String>()
    private val executor = Executors.newSingleThreadExecutor()

    /** 没查到的歌多久后允许再查：一次 DNS/网络抖动不该永久判死刑。 */
    private const val MISS_TTL_MS = 10 * 60 * 1000L

    /**
     * 抢一次查询权：没有近期失败记录才返回 true。
     *
     * 失败时间戳先记上，避免同一首歌被轮询/队列线程同时打十几次；查到真图时再删掉。
     */
    private fun beginLookup(key: String): Boolean {
        val now = System.currentTimeMillis()
        val previous = misses.putIfAbsent(key, now)
        if (previous == null) return true
        if (now - previous < MISS_TTL_MS) return false
        return misses.replace(key, previous, now)
    }

    private fun finishLookup(key: String, url: String?) {
        if (url != null) {
            cache[key] = url
            misses.remove(key)
        }
    }

    private fun keyOf(title: String, artist: String) =
        "${title.trim().lowercase()}|${artist.trim().lowercase()}"

    /**
     * 当前曲的封面：有真图给真图，没有就立刻给占位图，并在后台查一次。
     * [onReady] 只在查到真图时调用（参数是图片 URL），调用方据此替换封面。
     */
    fun coverFor(title: String, artist: String, onReady: (String) -> Unit): String? {
        if (title.isBlank()) return null
        val key = keyOf(title, artist)
        cache[key]?.let { return it }
        val fallback = placeholders.getOrPut(key) { placeholder(title) }
        if (!beginLookup(key)) return fallback
        executor.execute {
            val url = search(title, artist)
            finishLookup(key, url)
            if (url != null) onReady(url)
        }
        return fallback
    }

    /** 只读缓存：已经搜到过真封面就回 URL，没有就 null（不会联网）。 */
    fun cachedCover(title: String, artist: String): String? =
        if (title.isBlank()) null else cache[keyOf(title, artist)]

    /** 队列里每一行的兜底封面：同一首歌永远同一张，纯本地生成，不打网络。 */
    fun fallbackCover(title: String): String {
        val key = title.trim().lowercase()
        return placeholders.getOrPut(key) { placeholder(title.ifBlank { "♪" }) }
    }

    /**
     * 同步查一次真实封面（命中缓存直接回；没查过就联网，失败记 miss）。
     *
     * 队列里逐行补封面用它：一次一首、可限速，调用方负责节奏。
     */
    fun lookup(title: String, artist: String): String? {
        if (title.isBlank()) return null
        val key = keyOf(title, artist)
        cache[key]?.let { return it }
        if (!beginLookup(key)) return null
        val url = search(title, artist)
        finishLookup(key, url)
        return url
    }

    /**
     * 调初叶 Meting API 搜封面。
     *
     * 每次请求只问一个平台（`server` 参数），拿到匹配的封面就返回；这个平台没有结果/出错
     * 再问下一个。任何异常都只是跳过，不影响后面的兜底。
     */
    private fun search(title: String, artist: String): String? {
        for (server in SEARCH_SERVERS) {
            val cover = runCatching { searchServer(server, title, artist) }.getOrNull()
            if (!cover.isNullOrBlank()) return cover
        }
        return null
    }

    /**
     * 问一次 Meting API 的 search 接口。
     *
     * 返回的是播放列表式的 JSON 数组，每首歌带 `title` / `author` / `pic`（可能为空字符串）。
     * 搜索会带出翻唱、Live、同名歌：优先要歌名和歌手都对得上的那条，其次歌名完全一致的，
     * 最后才接受歌名包含关键词的结果，沿用以前「标题对不上就不拿它的封面」的保守做法。
     */
    private fun searchServer(server: String, title: String, artist: String): String? {
        val query = URLEncoder.encode("$title $artist".trim(), "UTF-8")
        val url = "$API?server=$server&type=search&id=$query"
        val text = Http.get(url) ?: return null
        val list = runCatching { JSONArray(text) }.getOrNull() ?: return null
        val wantedTitle = plainName(title)
        if (wantedTitle.isEmpty()) return null
        val wantedArtist = plainName(artist)
        var exactTitle: String? = null
        var loose: String? = null
        for (index in 0 until list.length()) {
            val song = list.optJSONObject(index) ?: continue
            val pic = https(song.optString("pic"))
            if (!pic.startsWith("https://")) continue
            val name = plainName(song.optString("title"))
            if (name.isEmpty()) continue
            val sameTitle = name == wantedTitle
            if (!sameTitle && !name.contains(wantedTitle)) continue
            val sameArtist = wantedArtist.isNotEmpty() &&
                plainName(song.optString("author")).contains(wantedArtist)
            if (sameTitle && sameArtist) return pic
            if (sameTitle && exactTitle == null) exactTitle = pic
            if (loose == null) loose = pic
        }
        return exactTitle ?: loose
    }

    /** 接口给的图片地址有 http 也有 https：统一升到 https，免得 WebView 把混合内容拦掉。 */
    private fun https(url: String): String {
        val trimmed = url.trim()
        return if (trimmed.startsWith("http://")) {
            "https://" + trimmed.removePrefix("http://")
        } else {
            trimmed
        }
    }

    /* ------------------------------------------------------------ 占位图 */

    /**
     * 占位封面：画一张渐变 + 首字的 PNG，转成 data URL。
     *
     * 不要用 SVG：WebView 里 `data:image/svg+xml` 时不时被当成不支持，整列变成破图。
     * PNG 走 base64 和 Lite 原来的封面是同一条路，一定能渲染。
     */
    private fun placeholder(title: String): String {
        val size = 180
        return try {
            val seed = abs(title.trim().hashCode())
            val hue = (seed % 360).toFloat()
            val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bitmap)
            val paint = Paint(Paint.ANTI_ALIAS_FLAG)
            val colors = intArrayOf(
                Color.HSVToColor(floatArrayOf(hue, 0.52f, 0.46f)),
                Color.HSVToColor(floatArrayOf((hue + 42f) % 360f, 0.58f, 0.22f)),
            )
            paint.shader = LinearGradient(
                0f, 0f, size.toFloat(), size.toFloat(), colors, null, Shader.TileMode.CLAMP,
            )
            canvas.drawRect(0f, 0f, size.toFloat(), size.toFloat(), paint)
            paint.shader = null
            paint.color = Color.argb(225, 255, 255, 255)
            paint.textSize = size * 0.52f
            paint.textAlign = Paint.Align.CENTER
            paint.typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
            canvas.drawText(title.trim().take(1).ifBlank { "♪" }, size / 2f, size * 0.68f, paint)
            val out = ByteArrayOutputStream()
            bitmap.compress(Bitmap.CompressFormat.PNG, 90, out)
            bitmap.recycle()
            "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
        } catch (_: Throwable) {
            ""
        }
    }

    /* ------------------------------------------------------------ 在线封面 */

    /** 搜索结果里的标题可能带 `<em>` 高亮：比对前先剥掉标签、压掉多余空白。 */
    private fun plainName(value: String?): String =
        value.orEmpty().replace(Regex("<[^>]*>"), "").replace(Regex("\\s+"), " ").trim().lowercase()
}
