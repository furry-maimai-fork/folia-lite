package com.folialite.lan

import android.content.Context
import android.media.AudioManager
import android.net.Uri
import android.os.SystemClock
import com.folialite.BuildConfig
import com.folialite.Prefs
import com.folialite.lyrics.LyricRepo
import com.folialite.media.MediaRepo
import com.folialite.media.PlaybackQueue
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.security.SecureRandom
import java.util.Collections
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 原生被控端（host）HTTP + UDP 发现服务。
 *
 * 角色与拓扑见 SYNC_V2_SPEC：被控端把本机播放/队列/歌词/主题/样式共享给同一 Wi-Fi 上的控制端，
 * 可同时服务多个控制端。这里不引任何第三方 HTTP 库——raw ServerSocket 足够：
 * 请求量很小（每台控制端 700ms 一次 state），协议是简单 JSON。
 *
 * - HTTP：端口 45871..45880 自动 +1，仅接受私网/回环来源；认证 x-folia-token。
 * - UDP 45870：应答控制端 probe，只回设备信息（不带配对码/token）。
 * - 播放/队列/歌词来自原生 MediaRepo / PlaybackQueue / LyricRepo；主题/样式由 Web 宿主代理经
 *   [push] 推送；样式类命令进队列由 Web 轮询执行（[commandsSince] / [ack]）。
 * - 配对：6 位码 5 分钟有效、成功即换码、一码一设备；连错 5 次换码并暂停 1 分钟；
 *   配对窗口只在被控端配对页打开时开启（默认 15 分钟）；token 30 天、最多 10 台、可按设备撤销。
 */
object LanHost {
    const val UDP_PORT = 45870
    const val PORT_START = 45871
    const val PORT_END = 45880
    private const val CODE_TTL_MS = 5 * 60 * 1000L
    private const val PAIR_WINDOW_MS = 15 * 60 * 1000L
    private const val MAX_WRONG_ATTEMPTS = 5
    private const val PAIR_BLOCK_MS = 60 * 1000L
    private const val TOKEN_TTL_MS = 30L * 24 * 60 * 60 * 1000L
    private const val MAX_TOKENS = 10
    private const val ONLINE_WINDOW_MS = 15_000L
    private const val TOUCH_PERSIST_MS = 10_000L
    private const val COMMAND_TTL_MS = 30_000L
    private const val MAX_COMMANDS = 100
    private const val MAX_BODY_BYTES = 512 * 1024
    private const val MAX_HEADER_LINE = 8192
    private const val MAX_HEADERS = 64
    private const val SOCKET_TIMEOUT_MS = 8000
    private const val MAX_CLIENTS_LIST = 50
    private const val WORKER_THREADS = 10

    private val running = AtomicBoolean(false)
    private val lock = Any()
    private val random = SecureRandom()

    @Volatile private var appContext: Context? = null
    @Volatile private var serverSocket: ServerSocket? = null
    @Volatile private var udpSocket: DatagramSocket? = null
    @Volatile private var workers: ExecutorService? = null

    /** 实际绑定的 HTTP 端口；未运行时是下次要用的起始端口。 */
    @Volatile var port: Int = PORT_START
        private set

    /* ------------------------------------------------------------ 配对状态（lock 保护） */

    private var code: String = ""
    private var codeExpiresAt: Long = 0L
    private var wrongAttempts: Int = 0
    private var pairBlockedUntil: Long = 0L
    private var pairWindowOpen: Boolean = false
    private var pairWindowOpenedAt: Long = 0L

    /* ------------------------------------------------------------ token 状态 */

    /** token -> 最近一次访问时间（毫秒）；online 判定用，避免每个请求都写盘。 */
    private val lastSeen = ConcurrentHashMap<String, Long>()
    /** token -> 上次把 lastSeen 写进 Prefs 的时间。 */
    private val persistedSeen = ConcurrentHashMap<String, Long>()

    /* ------------------------------------------------------------ Web 宿主推送 / 命令队列 */

    @Volatile private var hostStyles: JSONObject? = null
    @Volatile private var hostTheme: JSONObject? = null
    @Volatile private var styleRev: Int = 0
    @Volatile private var themeRev: Int = 0
    private var lastStylesSig = ""
    private var lastThemeSig = ""
    private var stateRev: Int = 1
    private var lastStateSig = ""

    private val styleCommands = ArrayDeque<JSONObject>()
    private var commandSeq: Int = 0
    private var ackedSeq: Int = 0

    /* ------------------------------------------------------------ 二维码缓存 */

    private var qrCacheLink = ""
    private var qrCacheData = ""

    /* ------------------------------------------------------------ 生命周期 */

    fun isRunning(): Boolean = running.get()

    /** 由 SyncHostService / App / 设置变更调用；只有角色=host 时才会真正启动。 */
    fun start(context: Context?) {
        if (context != null) appContext = context.applicationContext
        if (Prefs.lanTarget != "host") return
        synchronized(lock) {
            if (running.get()) return
            var bound: ServerSocket? = null
            var chosen = -1
            for (candidate in PORT_START..PORT_END) {
                try {
                    val socket = ServerSocket()
                    socket.reuseAddress = true
                    socket.bind(InetSocketAddress(candidate), 16)
                    bound = socket
                    chosen = candidate
                    break
                } catch (_: Exception) {
                    // 端口被占用：继续试下一个。
                }
            }
            if (bound == null) {
                port = PORT_START
                return
            }
            serverSocket = bound
            port = chosen
            // 新会话：Web 宿主代理会重新推样式/主题，命令队列从零开始。
            hostStyles = null
            hostTheme = null
            styleRev = 0
            themeRev = 0
            lastStylesSig = ""
            lastThemeSig = ""
            stateRev = 1
            lastStateSig = ""
            styleCommands.clear()
            commandSeq = 0
            ackedSeq = 0
            qrCacheLink = ""
            qrCacheData = ""
            val pool = Executors.newFixedThreadPool(WORKER_THREADS) { runnable ->
                Thread(runnable, "lanhost-worker").apply { isDaemon = true }
            }
            workers = pool
            running.set(true)
            Thread({ acceptLoop(bound, pool) }, "lanhost-accept").apply {
                isDaemon = true
                start()
            }
            startUdp()
        }
    }

    /** 停服务：关端口、断线程、关配对窗、清掉本次会话的主题/歌词覆盖。可重复调用。 */
    fun stop() {
        val wasRunning = running.getAndSet(false)
        val server: ServerSocket?
        val udp: DatagramSocket?
        val pool: ExecutorService?
        synchronized(lock) {
            server = serverSocket
            udp = udpSocket
            pool = workers
            serverSocket = null
            udpSocket = null
            workers = null
            pairWindowOpen = false
            pairWindowOpenedAt = 0L
            code = ""
            codeExpiresAt = 0L
            wrongAttempts = 0
            pairBlockedUntil = 0L
            hostStyles = null
            hostTheme = null
            styleCommands.clear()
            commandSeq = 0
            ackedSeq = 0
            qrCacheLink = ""
            qrCacheData = ""
        }
        runCatching { server?.close() }
        runCatching { udp?.close() }
        runCatching { pool?.shutdownNow() }
        if (wasRunning) {
            // 覆盖只在被控端角色/服务存活期间有效；切角色/关闭后恢复本机主题与歌词。
            Prefs.lanHostThemeOverride = null
            appContext?.let { ctx -> runCatching { LyricRepo.clearHostSync(ctx) } }
        }
    }

    /* ------------------------------------------------------------ 配对窗口 / 码 / 撤销 */

    fun setPairWindow(open: Boolean) {
        val now = System.currentTimeMillis()
        synchronized(lock) {
            if (open) {
                if (!pairWindowOpen) {
                    pairWindowOpen = true
                    pairWindowOpenedAt = now
                    // 新开一次配对窗换一份新码：旧二维码/旧码立即作废。
                    rotateCodeLocked(now)
                } else {
                    pairWindowOpenedAt = now
                    ensureCodeLocked(now)
                }
            } else {
                pairWindowOpen = false
                pairWindowOpenedAt = 0L
            }
        }
    }

    fun closePairWindow() = setPairWindow(false)

    /** 手动换码（界面「刷新」按钮）：新码 5 分钟有效，清掉错误计数。 */
    fun rotateCode() {
        val now = System.currentTimeMillis()
        synchronized(lock) { rotateCodeLocked(now) }
    }

    /** 撤销所有已配对控制端。 */
    fun revokeAll() {
        synchronized(lock) {
            Prefs.lanHostTokensJson = "{}"
            lastSeen.clear()
            persistedSeen.clear()
        }
    }

    /** 按设备撤销该设备的全部 token。 */
    fun revokeClient(id: String) {
        if (id.isBlank()) return
        synchronized(lock) {
            val tokens = loadTokensLocked()
            val removed = ArrayList<String>()
            val keys = tokens.keys()
            while (keys.hasNext()) {
                val token = keys.next()
                val record = tokens.optJSONObject(token) ?: continue
                if (record.optString("id") == id) {
                    tokens.remove(token)
                    removed.add(token)
                }
            }
            if (removed.isNotEmpty()) {
                saveTokensLocked(tokens)
                removed.forEach {
                    lastSeen.remove(it)
                    persistedSeen.remove(it)
                }
            }
        }
    }

    fun clearThemeOverride() {
        Prefs.lanHostThemeOverride = null
        synchronized(lock) { refreshRevsLocked() }
    }

    /* ------------------------------------------------------------ Web 宿主代理接口 */

    /**
     * Web 宿主代理推送本机真实的样式/主题：payload {"styles":{...},"theme":{...flat...}|null}。
     * 内容变化时 styleRev/themeRev 递增，控制端据此应用。
     */
    fun push(payload: String) {
        val json = runCatching { JSONObject(payload) }.getOrNull() ?: return
        synchronized(lock) {
            if (json.has("styles")) {
                val styles = json.optJSONObject("styles")
                hostStyles = styles?.takeIf { it.length() > 0 }
            }
            if (json.has("theme")) {
                // Web 在控制端主题覆盖生效期间会推 theme:null（表示「不改变覆盖层」）：
                // 这时保留上一次的本机主题，清掉覆盖后能立刻回退，不会闪一下空主题。
                val theme = json.optJSONObject("theme")
                if (theme != null) hostTheme = theme.takeIf { it.length() > 0 }
            }
            refreshRevsLocked()
        }
    }

    /** 控制端发来的样式类命令（未 ack）：[{"seq":1,"cmd":"setStyle","value":"x","at":...}]。 */
    fun commandsSince(since: Int): String = synchronized(lock) {
        pruneCommandsLocked()
        val array = JSONArray()
        styleCommands.forEach { command ->
            if (command.optInt("seq", 0) > since) array.put(command)
        }
        array.toString()
    }

    /** Web 应用完命令后确认；seq 及之前的命令不再下发。 */
    fun ack(seq: Int) {
        synchronized(lock) {
            if (seq > ackedSeq) ackedSeq = seq
            pruneCommandsLocked()
        }
    }

    /**
     * 原生 StyleSync 已经就绪时取走队列里积压的样式命令（页面首次上报前进来的那些）。
     * 取走即清空并推进 ackedSeq，避免旧 Web 宿主代理重复应用。
     */
    fun drainStyleCommands(): List<JSONObject> = synchronized(lock) {
        pruneCommandsLocked()
        val list = styleCommands.toList()
        styleCommands.clear()
        if (commandSeq > ackedSeq) ackedSeq = commandSeq
        list
    }

    /** 原生直接处理样式命令时给响应分配一个递增 seq（协议要求 {ok:true, seq}）。 */
    fun bumpCommandSeq(): Int = synchronized(lock) {
        commandSeq += 1
        commandSeq
    }

    private fun pruneCommandsLocked() {
        val now = System.currentTimeMillis()
        while (styleCommands.isNotEmpty()) {
            val first = styleCommands.first()
            if (first.optInt("seq", 0) <= ackedSeq || now - first.optLong("at", 0L) > COMMAND_TTL_MS) {
                styleCommands.removeFirst()
            } else {
                break
            }
        }
        while (styleCommands.size > MAX_COMMANDS) styleCommands.removeFirst()
    }

    private fun enqueueStyleCommandLocked(cmd: String, value: Any?): Int {
        pruneCommandsLocked()
        commandSeq += 1
        val entry = JSONObject().apply {
            put("seq", commandSeq)
            put("cmd", cmd)
            if (value != null) put("value", value) else put("value", JSONObject.NULL)
            put("at", System.currentTimeMillis())
        }
        styleCommands.addLast(entry)
        return commandSeq
    }

    /* ------------------------------------------------------------ 给界面/Bridge 的状态 */

    /**
     * lanHostStatus() 的 JSON：{running,port,id,name,code,codeExpiresInMs,linkUrl,qrDataUrl,addresses[],
     * pairWindowOpen,pairBlockedUntil,clients:[{id,name,platform,online,lastSeen}],permissions,themeOverride}。
     *
     * 二维码只在 link 变化时生成一次（zxing PNG data URL），之后走缓存；state 轮询里不带这些大字段。
     */
    fun statusJson(): String {
        val now = System.currentTimeMillis()
        val isRunning = running.get()
        val addresses = localAddresses()
        val status = JSONObject()
        if (!isRunning) {
            status.put("running", false)
                .put("port", port)
                .put("id", Prefs.lanDeviceId)
                .put("name", Prefs.lanDeviceName)
                .put("code", "")
                .put("codeExpiresInMs", 0)
                .put("linkUrl", "")
                .put("qrDataUrl", "")
                .put("addresses", JSONArray(addresses))
                .put("pairWindowOpen", false)
                .put("pairBlockedUntil", 0)
                .put("clients", JSONArray())
                .put("permissions", permissionsJson())
                .put("themeOverride", themeOverrideJson() ?: JSONObject.NULL)
            return status.toString()
        }
        val codeNow: String
        val expiresIn: Long
        val windowOpen: Boolean
        val blocked: Long
        synchronized(lock) {
            ensureCodeLocked(now)
            codeNow = code
            expiresIn = (codeExpiresAt - now).coerceAtLeast(0L)
            val open = pairWindowOpen && now - pairWindowOpenedAt <= PAIR_WINDOW_MS
            if (pairWindowOpen && !open) {
                pairWindowOpen = false
                pairWindowOpenedAt = 0L
            }
            windowOpen = pairWindowOpen
            if (pairBlockedUntil > 0L && now >= pairBlockedUntil) pairBlockedUntil = 0L
            blocked = pairBlockedUntil
        }
        val link = linkUrlFor(addresses, codeNow)
        val qr = qrFor(link)
        status.put("running", true)
            .put("port", port)
            .put("id", Prefs.lanDeviceId)
            .put("name", Prefs.lanDeviceName)
            .put("code", codeNow)
            .put("codeExpiresInMs", expiresIn)
            .put("linkUrl", link)
            .put("qrDataUrl", qr)
            .put("addresses", JSONArray(addresses))
            .put("pairWindowOpen", windowOpen)
            .put("pairBlockedUntil", blocked)
            .put("clients", clientsJson(now))
            .put("permissions", permissionsJson())
            .put("themeOverride", themeOverrideJson() ?: JSONObject.NULL)
        return status.toString()
    }

    /** 轻量摘要给 StateJson.lan.hostService 用（不生成码/二维码）。 */
    fun summaryJson(): JSONObject {
        val now = System.currentTimeMillis()
        val isRunning = running.get()
        val windowOpen = synchronized(lock) {
            val open = pairWindowOpen && now - pairWindowOpenedAt <= PAIR_WINDOW_MS
            if (pairWindowOpen && !open) {
                pairWindowOpen = false
                pairWindowOpenedAt = 0L
            }
            pairWindowOpen
        }
        return JSONObject().apply {
            put("running", isRunning)
            put("port", port)
            put("id", Prefs.lanDeviceId)
            put("name", Prefs.lanDeviceName)
            put("pairWindowOpen", windowOpen)
            put("clientsOnline", if (isRunning) onlineCount(now) else 0)
            put("permissions", permissionsJson())
            put("themeOverride", themeOverrideJson() ?: JSONObject.NULL)
        }
    }

    private fun clientsJson(now: Long): JSONArray {
        val array = JSONArray()
        synchronized(lock) {
            val tokens = loadTokensLocked()
            val entries = ArrayList<JSONObject>()
            val keys = tokens.keys()
            while (keys.hasNext()) {
                val token = keys.next()
                val record = tokens.optJSONObject(token) ?: continue
                val seen = maxOf(record.optLong("lastSeen", 0L), lastSeen[token] ?: 0L)
                entries.add(
                    JSONObject().apply {
                        put("id", record.optString("id"))
                        put("name", record.optString("name"))
                        put("platform", record.optString("platform"))
                        put("online", now - seen <= ONLINE_WINDOW_MS)
                        put("lastSeen", seen)
                    },
                )
            }
            entries.sortByDescending { it.optLong("lastSeen", 0L) }
            entries.take(MAX_CLIENTS_LIST).forEach { array.put(it) }
        }
        return array
    }

    private fun onlineCount(now: Long): Int = synchronized(lock) {
        val tokens = loadTokensLocked()
        var count = 0
        val keys = tokens.keys()
        while (keys.hasNext()) {
            val token = keys.next()
            val record = tokens.optJSONObject(token) ?: continue
            val seen = maxOf(record.optLong("lastSeen", 0L), lastSeen[token] ?: 0L)
            if (now - seen <= ONLINE_WINDOW_MS) count += 1
        }
        count
    }

    private fun qrFor(link: String): String {
        synchronized(lock) {
            if (link.isNotEmpty() && link == qrCacheLink && qrCacheData.isNotEmpty()) return qrCacheData
        }
        val encoded = runCatching { QrImage.encodeDataUrl(link) }.getOrNull().orEmpty()
        synchronized(lock) {
            qrCacheLink = link
            qrCacheData = encoded
        }
        return encoded
    }

    private fun linkUrlFor(addresses: List<String>, codeValue: String): String {
        if (codeValue.isBlank()) return ""
        val ip = addresses.firstOrNull() ?: "127.0.0.1"
        return "https://dl.folia-ce.cn/#v=2&h=${Uri.encode(ip)}&p=$port&c=$codeValue" +
            "&n=${Uri.encode(Prefs.lanDeviceName)}&d=${Uri.encode(Prefs.lanDeviceId)}&r=host"
    }

    private fun permissionsJson(): JSONObject = JSONObject().apply {
        put("allowTransport", Prefs.lanAllowTransport)
        put("allowVolume", Prefs.lanAllowVolume)
        put("allowQueue", Prefs.lanAllowQueue)
        put("allowLyrics", Prefs.lanAllowLyrics)
        put("allowTheme", Prefs.lanAllowTheme)
        put("allowStyle", Prefs.lanAllowStyle)
        put("allowPair", Prefs.lanAllowPair)
    }

    private fun themeOverrideJson(): JSONObject? =
        Prefs.lanHostThemeOverride?.let { raw -> runCatching { JSONObject(raw) }.getOrNull()?.takeIf { it.length() > 0 } }

    /* ------------------------------------------------------------ 配对码 / token 内部实现 */

    private fun rotateCodeLocked(now: Long) {
        val previous = code
        var fresh: String
        do {
            fresh = String.format(java.util.Locale.US, "%06d", random.nextInt(1_000_000))
        } while (fresh == previous)
        code = fresh
        codeExpiresAt = now + CODE_TTL_MS
        wrongAttempts = 0
    }

    private fun ensureCodeLocked(now: Long) {
        if (code.isEmpty() || now >= codeExpiresAt) rotateCodeLocked(now)
    }

    private fun loadTokensLocked(): JSONObject = try {
        JSONObject(Prefs.lanHostTokensJson)
    } catch (_: Exception) {
        JSONObject()
    }

    private fun saveTokensLocked(tokens: JSONObject) {
        Prefs.lanHostTokensJson = tokens.toString()
    }

    private fun newToken(): String {
        val bytes = ByteArray(24)
        random.nextBytes(bytes)
        return android.util.Base64.encodeToString(
            bytes,
            android.util.Base64.URL_SAFE or android.util.Base64.NO_WRAP or android.util.Base64.NO_PADDING,
        )
    }

    private fun pruneTokensLocked(tokens: JSONObject, now: Long) {
        val expired = ArrayList<String>()
        val keys = tokens.keys()
        while (keys.hasNext()) {
            val token = keys.next()
            val record = tokens.optJSONObject(token) ?: continue
            if (now - record.optLong("at", 0L) > TOKEN_TTL_MS) expired.add(token)
        }
        expired.forEach { tokens.remove(it); lastSeen.remove(it); persistedSeen.remove(it) }
    }

    private fun issueTokenLocked(clientId: String, clientName: String, clientPlatform: String, now: Long): String {
        val tokens = loadTokensLocked()
        pruneTokensLocked(tokens, now)
        // 同一台设备重新配对：旧 token 作废，避免反复配对占满 10 台。
        if (clientId.isNotBlank()) {
            val existing = ArrayList<String>()
            val keys = tokens.keys()
            while (keys.hasNext()) {
                val token = keys.next()
                if (tokens.optJSONObject(token)?.optString("id") == clientId) existing.add(token)
            }
            existing.forEach {
                tokens.remove(it)
                lastSeen.remove(it)
                persistedSeen.remove(it)
            }
        }
        // 超出 10 台：淘汰最早配对的。
        while (tokens.length() >= MAX_TOKENS) {
            var oldestToken: String? = null
            var oldestAt = Long.MAX_VALUE
            val keys = tokens.keys()
            while (keys.hasNext()) {
                val token = keys.next()
                val at = tokens.optJSONObject(token)?.optLong("at", 0L) ?: 0L
                if (at < oldestAt) {
                    oldestAt = at
                    oldestToken = token
                }
            }
            if (oldestToken == null) break
            tokens.remove(oldestToken)
            lastSeen.remove(oldestToken)
            persistedSeen.remove(oldestToken)
        }
        val token = newToken()
        tokens.put(
            token,
            JSONObject().apply {
                put("id", clientId)
                put("name", clientName)
                put("platform", clientPlatform)
                put("at", now)
                put("lastSeen", now)
            },
        )
        saveTokensLocked(tokens)
        lastSeen[token] = now
        persistedSeen[token] = now
        return token
    }

    /** 校验 token 是否存在且未过期；[touch] 时更新 lastSeen（用于在线状态/30 天续期）。 */
    private fun authenticateToken(token: String?, touch: Boolean): Boolean {
        if (token.isNullOrBlank()) return false
        val now = System.currentTimeMillis()
        synchronized(lock) {
            val tokens = loadTokensLocked()
            val record = tokens.optJSONObject(token) ?: return false
            if (now - record.optLong("at", 0L) > TOKEN_TTL_MS) {
                tokens.remove(token)
                saveTokensLocked(tokens)
                lastSeen.remove(token)
                persistedSeen.remove(token)
                return false
            }
            if (touch) {
                lastSeen[token] = now
                val lastPersist = persistedSeen[token] ?: 0L
                if (now - lastPersist > TOUCH_PERSIST_MS) {
                    record.put("lastSeen", now)
                    tokens.put(token, record)
                    saveTokensLocked(tokens)
                    persistedSeen[token] = now
                }
            }
            return true
        }
    }

    /* ------------------------------------------------------------ HTTP 服务 */

    private fun acceptLoop(server: ServerSocket, pool: ExecutorService) {
        while (running.get() && !server.isClosed) {
            val socket = try {
                server.accept()
            } catch (_: Exception) {
                if (!running.get() || server.isClosed) break
                continue
            }
            try {
                pool.execute {
                    runCatching { handleClient(socket) }.onFailure { runCatching { socket.close() } }
                }
            } catch (_: Exception) {
                runCatching { socket.close() }
            }
        }
    }

    private class HttpRequest(
        val method: String,
        val path: String,
        val headers: Map<String, String>,
        val body: String,
    )

    private fun handleClient(socket: Socket) {
        socket.use { client ->
            client.soTimeout = SOCKET_TIMEOUT_MS
            val input = BufferedInputStream(client.getInputStream())
            val output = client.getOutputStream()
            val remote = client.inetAddress
            if (!isPrivateAddress(remote)) {
                respond(output, 403, JSONObject().put("error", "forbidden").toString())
                return
            }
            val request = readRequest(input) ?: run {
                respond(output, 400, JSONObject().put("error", "bad-request").toString())
                return
            }
            if (request.body == "__TOO_LARGE__") {
                respond(output, 413, JSONObject().put("error", "too-large").toString())
                return
            }
            val result = runCatching { route(request) }.getOrElse {
                runCatching { 500 to JSONObject().put("error", "internal").toString() }
                    .getOrElse { 500 to "{\"error\":\"internal\"}" }
            }
            respond(output, result.first, result.second)
        }
    }

    private fun readRequest(input: InputStream): HttpRequest? {
        val requestLine = readLine(input) ?: return null
        val parts = requestLine.trim().split(" ")
        if (parts.size < 2) return null
        val method = parts[0].uppercase()
        val target = parts[1]
        val path = target.substringBefore('?')
        val headers = HashMap<String, String>()
        var headerCount = 0
        while (true) {
            val line = readLine(input) ?: break
            if (line.isEmpty()) break
            if (++headerCount > MAX_HEADERS) return null
            val colon = line.indexOf(':')
            if (colon <= 0) continue
            headers[line.substring(0, colon).trim().lowercase()] = line.substring(colon + 1).trim()
        }
        val contentLength = headers["content-length"]?.toLongOrNull() ?: 0L
        if (contentLength > MAX_BODY_BYTES) return HttpRequest(method, path, headers, "__TOO_LARGE__")
        val body = if (contentLength > 0L) {
            val buffer = ByteArray(contentLength.toInt())
            var offset = 0
            while (offset < buffer.size) {
                val read = input.read(buffer, offset, buffer.size - offset)
                if (read < 0) break
                offset += read
            }
            String(buffer, 0, offset, Charsets.UTF_8)
        } else {
            ""
        }
        return HttpRequest(method, path, headers, body)
    }

    /** 逐字节读到 CRLF/LF；返回不含换行的文本，EOF 返回 null。 */
    private fun readLine(input: InputStream): String? {
        val out = ByteArrayOutputStream()
        while (true) {
            val value = input.read()
            if (value < 0) return if (out.size() == 0) null else out.toString("UTF-8")
            if (value == '\n'.code) break
            if (value == '\r'.code) continue
            out.write(value)
            if (out.size() > MAX_HEADER_LINE) return null
        }
        return out.toString("UTF-8")
    }

    private fun respond(output: OutputStream, status: Int, body: String) {
        val reason = when (status) {
            200 -> "OK"
            400 -> "Bad Request"
            401 -> "Unauthorized"
            403 -> "Forbidden"
            404 -> "Not Found"
            405 -> "Method Not Allowed"
            409 -> "Conflict"
            413 -> "Payload Too Large"
            429 -> "Too Many Requests"
            else -> "Internal Server Error"
        }
        val bytes = body.toByteArray(Charsets.UTF_8)
        val head = buildString {
            append("HTTP/1.1 ").append(status).append(' ').append(reason).append("\r\n")
            append("Content-Type: application/json; charset=utf-8\r\n")
            append("Content-Length: ").append(bytes.size).append("\r\n")
            append("Cache-Control: no-store\r\n")
            append("Access-Control-Allow-Origin: *\r\n")
            append("Connection: close\r\n\r\n")
        }.toByteArray(Charsets.UTF_8)
        runCatching {
            output.write(head)
            output.write(bytes)
            output.flush()
        }
    }

    private fun route(request: HttpRequest): Pair<Int, String> {
        val path = request.path
        val method = request.method
        return when {
            path == "/api/ping" && method == "GET" -> 200 to buildPing(request.headers).toString()
            path == "/api/pair" && method == "POST" -> pairResponse(request.body)
            path == "/api/state" && method == "GET" -> {
                if (!authenticateToken(request.headers["x-folia-token"], touch = true)) {
                    return 401 to JSONObject().put("error", "token").toString()
                }
                200 to buildState().toString()
            }
            path == "/api/queue" && method == "GET" -> {
                if (!authenticateToken(request.headers["x-folia-token"], touch = true)) {
                    return 401 to JSONObject().put("error", "token").toString()
                }
                val summary = PlaybackQueue.hostSummary()
                val body = JSONObject().apply {
                    put("rev", summary.optInt("rev"))
                    put("index", summary.optInt("index"))
                    put("kind", "native")
                    put("items", PlaybackQueue.hostItems())
                }
                200 to body.toString()
            }
            path == "/api/lyrics" && method == "GET" -> {
                if (!authenticateToken(request.headers["x-folia-token"], touch = true)) {
                    return 401 to JSONObject().put("error", "token").toString()
                }
                200 to LyricRepo.wireDocJson().toString()
            }
            path == "/api/cmd" && method == "POST" -> {
                if (!authenticateToken(request.headers["x-folia-token"], touch = true)) {
                    return 401 to JSONObject().put("error", "token").toString()
                }
                val parsed = runCatching { JSONObject(request.body) }.getOrNull()
                    ?: return 400 to JSONObject().put("error", "bad-request").toString()
                cmdResponse(parsed)
            }
            path == "/api/ack" && method == "POST" -> {
                if (!authenticateToken(request.headers["x-folia-token"], touch = true)) {
                    return 401 to JSONObject().put("error", "token").toString()
                }
                // v1 的歌词/队列回执：目前只需要 200，控制端收到即可。
                200 to JSONObject().put("ok", true).toString()
            }
            path.startsWith("/api/") -> 404 to JSONObject().put("error", "not-found").toString()
            else -> 404 to JSONObject().put("error", "not-found").toString()
        }
    }

    /* ------------------------------------------------------------ GET /api/ping */

    private fun buildPing(headers: Map<String, String>): JSONObject {
        val now = System.currentTimeMillis()
        val tokenValid = authenticateToken(headers["x-folia-token"], touch = false)
        val windowOpen: Boolean
        val blocked: Long
        synchronized(lock) {
            val open = pairWindowOpen && now - pairWindowOpenedAt <= PAIR_WINDOW_MS
            if (pairWindowOpen && !open) {
                pairWindowOpen = false
                pairWindowOpenedAt = 0L
            }
            windowOpen = pairWindowOpen
            if (pairBlockedUntil > 0L && now >= pairBlockedUntil) pairBlockedUntil = 0L
            blocked = pairBlockedUntil
        }
        return JSONObject().apply {
            put("ok", true)
            put("app", "folia-link")
            put("product", "folia-sync")
            put("proto", 2)
            put("id", Prefs.lanDeviceId)
            put("name", Prefs.lanDeviceName)
            put("platform", "android")
            put("version", BuildConfig.VERSION_NAME)
            put("needsPair", !tokenValid)
            put("allowPair", Prefs.lanAllowPair)
            put("pairWindowOpen", windowOpen)
            put("pairBlockedUntil", blocked)
            put("allowControl", Prefs.lanAllowTransport && Prefs.lanAllowVolume && Prefs.lanAllowQueue)
            put("port", port)
        }
    }

    /* ------------------------------------------------------------ POST /api/pair */

    private fun pairResponse(rawBody: String): Pair<Int, String> {
        val now = System.currentTimeMillis()
        val body = runCatching { JSONObject(rawBody) }.getOrNull()
            ?: return 400 to JSONObject().put("error", "bad-request").toString()
        if (!Prefs.lanAllowPair) return 403 to JSONObject().put("error", "pairing-closed").toString()
        val client = body.optJSONObject("client")
        var clientId = client?.optString("id")?.trim().orEmpty().take(64)
        if (clientId.isBlank()) {
            // 旧端 body 只有 {code}：补一个稳定的匿名 id，客户端列表能显示、也能按设备撤销。
            val randomBytes = ByteArray(6)
            random.nextBytes(randomBytes)
            clientId = "legacy-" + randomBytes.joinToString("") { String.format(java.util.Locale.US, "%02x", it) }
        }
        val clientName = client?.optString("name")?.trim()?.take(32).orEmpty().ifBlank { "未知设备" }
        val clientPlatform = client?.optString("platform")?.trim()?.take(16).orEmpty().ifBlank { "unknown" }

        synchronized(lock) {
            if (pairBlockedUntil > 0L) {
                if (now < pairBlockedUntil) {
                    return 429 to JSONObject().put("error", "pair-blocked").put("until", pairBlockedUntil).toString()
                }
                pairBlockedUntil = 0L
            }
            val windowOpen = pairWindowOpen && now - pairWindowOpenedAt <= PAIR_WINDOW_MS
            if (pairWindowOpen && !windowOpen) {
                pairWindowOpen = false
                pairWindowOpenedAt = 0L
            }
            if (!windowOpen) return 403 to JSONObject().put("error", "pair-window-closed").toString()
            if (code.isEmpty() || now >= codeExpiresAt) {
                rotateCodeLocked(now)
                return 400 to JSONObject().put("error", "code-expired").toString()
            }
            val given = body.optString("code").filter { it.isDigit() }
            if (given.length != 6 || given != code) {
                wrongAttempts += 1
                if (wrongAttempts >= MAX_WRONG_ATTEMPTS) {
                    // 连错 5 次：换码 + 暂停 1 分钟。
                    wrongAttempts = 0
                    rotateCodeLocked(now)
                    pairBlockedUntil = now + PAIR_BLOCK_MS
                    return 429 to JSONObject().put("error", "pair-blocked").put("until", pairBlockedUntil).toString()
                }
                return 400 to JSONObject().put("error", "code-mismatch").toString()
            }
            val token = issueTokenLocked(clientId, clientName, clientPlatform, now)
            // 成功即换码：一码一设备，旧码立刻作废。
            rotateCodeLocked(now)
            val response = JSONObject().apply {
                put("ok", true)
                put("token", token)
                put("host", JSONObject().put("id", Prefs.lanDeviceId).put("name", Prefs.lanDeviceName))
                put("permissions", permissionsJson())
                put("now", now)
            }
            return 200 to response.toString()
        }
    }

    /* ------------------------------------------------------------ GET /api/state */

    private fun buildState(): JSONObject {
        val now = System.currentTimeMillis()
        val context = appContext
        val current = MediaRepo.current
        val playingNow = MediaRepo.playing && current != null
        val positionMs = MediaRepo.livePositionMs().coerceAtLeast(0L)
        val durationMs = (MediaRepo.durationMs.takeIf { it > 0L } ?: current?.durationMs ?: 0L)
        val (volumeNow, mutedNow) = readVolume(context)
        val currentDoc = LyricRepo.doc
        val currentTrack = LyricRepo.currentTrack
        val lyricKey = (currentTrack?.key ?: current?.key ?: "").removePrefix("lan:")

        val effectiveTheme: JSONObject?
        val themesRev: Int
        val stylesOut: JSONObject
        val stylesRevOut: Int
        synchronized(lock) {
            refreshRevsLocked()
            effectiveTheme = effectiveThemeLocked()
            themesRev = themeRev
            stylesOut = hostStyles ?: JSONObject().apply {
                put("mode", "")
                put("modes", JSONArray())
                put("background", "")
                put("backgrounds", JSONArray())
                put("intensity", "")
                put("tuningValues", JSONObject())
            }
            stylesRevOut = styleRev
        }
        val queue = PlaybackQueue.hostSummary()
        val online = onlineCount(now)
        val perms = permissionsJson()
        val state = JSONObject().apply {
            put("proto", 2)
            put("now", now)
            put("stale", false)
            put(
                "host",
                JSONObject().apply {
                    put("id", Prefs.lanDeviceId)
                    put("name", Prefs.lanDeviceName)
                    put("platform", "android")
                    put("version", BuildConfig.VERSION_NAME)
                },
            )
            put("permissions", perms)
            put(
                "capabilities",
                JSONObject().apply {
                    put("transport", true)
                    put("seek", MediaRepo.supportsSeek())
                    put("volume", true)
                    put("loop", false)
                    put("like", false)
                    put("queuePlayIndex", true)
                    put("queueShuffle", false)
                    put("styleWrite", true)
                    put("themeWrite", true)
                    put("lyricsWrite", true)
                },
            )
            put(
                "track",
                if (current == null) {
                    JSONObject.NULL
                } else {
                    JSONObject().apply {
                        put("key", current.key)
                        put("title", current.title)
                        put("artist", current.displayArtist)
                        put("album", current.album)
                        current.coverUrl?.takeIf { it.isNotBlank() }?.let { put("cover", it) }
                        put("source", current.packageName)
                    }
                },
            )
            put("playing", playingNow)
            put("state", if (current == null) "idle" else if (playingNow) "playing" else "paused")
            put("position", positionMs / 1000.0)
            put("duration", durationMs / 1000.0)
            put("volume", volumeNow.toDouble())
            put("muted", mutedNow)
            put("loop", "off")
            put("liked", false)
            put("canLike", false)
            put("theme", effectiveTheme ?: JSONObject.NULL)
            put("themeRev", themesRev)
            put("styles", stylesOut)
            put("styleRev", stylesRevOut)
            put(
                "queue",
                JSONObject().apply {
                    put("rev", queue.optInt("rev"))
                    put("length", queue.optInt("length"))
                    put("index", queue.optInt("index"))
                    put("kind", "native")
                },
            )
            put(
                "lyrics",
                JSONObject().apply {
                    put("rev", LyricRepo.revision)
                    put("lines", currentDoc?.lines?.size ?: 0)
                    put("key", lyricKey)
                    put("title", currentDoc?.title?.takeIf { it.isNotBlank() } ?: current?.title.orEmpty())
                    put("artist", currentDoc?.artist?.takeIf { it.isNotBlank() } ?: current?.displayArtist.orEmpty())
                    put("source", currentDoc?.source ?: "")
                },
            )
            put("clients", JSONObject().put("online", online))
        }
        val signature = buildString {
            append(state.optString("state")).append('|')
            append(state.optJSONObject("track")?.toString() ?: "null").append('|')
            append(state.optBoolean("playing")).append('|')
            append((state.optDouble("duration", 0.0) * 1000).toLong()).append('|')
            append((state.optDouble("volume", 0.0) * 1000).toInt()).append('|')
            append(state.optBoolean("muted")).append('|')
            append(state.optInt("themeRev")).append('|')
            append(state.optInt("styleRev")).append('|')
            append(state.optJSONObject("queue")?.optInt("rev", queue.optInt("rev")) ?: queue.optInt("rev")).append('|')
            append(queue.optInt("index")).append('|')
            append(LyricRepo.revision).append('|')
            append(online).append('|')
            append(perms.toString())
        }
        val rev: Int = synchronized(lock) {
            if (signature != lastStateSig) {
                lastStateSig = signature
                stateRev += 1
            }
            stateRev
        }
        state.put("rev", rev)
        return state
    }

    private fun readVolume(context: Context?): Pair<Float, Boolean> {
        val audio = context?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return 0f to false
        return try {
            val max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
            val current = audio.getStreamVolume(AudioManager.STREAM_MUSIC)
            val volume = if (max > 0) (current.toFloat() / max).coerceIn(0f, 1f) else 0f
            volume to (current <= 0)
        } catch (_: Exception) {
            0f to false
        }
    }

    private fun applyVolume(context: Context?, volume: Float): Boolean {
        val audio = context?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return false
        return try {
            val max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
            if (max <= 0) return false
            val target = (volume.coerceIn(0f, 1f) * max).toInt().coerceIn(0, max)
            audio.setStreamVolume(AudioManager.STREAM_MUSIC, target, 0)
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun effectiveThemeLocked(): JSONObject? {
        val override = Prefs.lanHostThemeOverride?.let { raw -> runCatching { JSONObject(raw) }.getOrNull() }
        if (override != null && override.length() > 0) return override
        return hostTheme?.takeIf { it.length() > 0 }
    }

    private fun refreshRevsLocked() {
        val stylesSig = hostStyles?.toString() ?: ""
        if (stylesSig != lastStylesSig) {
            lastStylesSig = stylesSig
            styleRev += 1
        }
        val themeSig = effectiveThemeLocked()?.toString() ?: ""
        if (themeSig != lastThemeSig) {
            lastThemeSig = themeSig
            themeRev += 1
        }
    }

    /* ------------------------------------------------------------ POST /api/cmd */

    private fun cmdResponse(json: JSONObject): Pair<Int, String> {
        val cmd = json.optString("cmd").trim()
        val value = json.opt("value")
        if (cmd.isEmpty()) return 400 to JSONObject().put("error", "bad-request").toString()
        val context = appContext
        return when (cmd) {
            "play", "pause", "toggle", "next", "prev", "seek", "seekLyric", "loop", "like" ->
                transportCmd(cmd, value)
            "volume", "mute" -> volumeCmd(cmd, value, context)
            "playIndex", "shuffle" -> queueCmd(cmd, value)
            "setLyrics", "clearLyrics" -> lyricsCmd(cmd, value, context)
            "setTheme" -> themeCmd(value)
            "setStyle", "setBackground", "setIntensity", "setTuning", "resetStyle", "applyStyle" ->
                styleCmd(cmd, value)
            else -> 409 to JSONObject().put("error", "unsupported").toString()
        }
    }

    private fun ok(seq: Int = commandSeq): Pair<Int, String> =
        200 to JSONObject().put("ok", true).put("seq", seq).toString()

    private fun denied(permission: String): Pair<Int, String> =
        403 to JSONObject().put("error", "permission").put("permission", permission).toString()

    private fun unsupported(message: String = ""): Pair<Int, String> =
        409 to JSONObject().apply {
            put("error", "unsupported")
            if (message.isNotBlank()) put("message", message)
        }.toString()

    private fun badRequest(message: String = ""): Pair<Int, String> =
        400 to JSONObject().apply {
            put("error", "bad-request")
            if (message.isNotBlank()) put("message", message)
        }.toString()

    private fun transportCmd(cmd: String, value: Any?): Pair<Int, String> {
        if (!Prefs.lanAllowTransport) return denied("transport")
        return when (cmd) {
            "play", "pause", "toggle", "next", "prev" -> {
                MediaRepo.control(cmd)
                ok()
            }
            "seek", "seekLyric" -> {
                if (!MediaRepo.supportsSeek()) return unsupported("当前播放器不支持精确跳转")
                val targetMs = resolveSeekMs(cmd, value) ?: return badRequest("缺少跳转位置")
                MediaRepo.control("seek", targetMs.coerceAtLeast(0L))
                ok()
            }
            "loop", "like" -> unsupported("Android 被控端不支持 $cmd")
            else -> unsupported()
        }
    }

    /** seek 的 value：秒（数字/字符串）或 {seconds|position|sec|ms}；seekLyric 另支持 {index}。 */
    private fun resolveSeekMs(cmd: String, value: Any?): Long? {
        if (value == null || value == JSONObject.NULL) return null
        if (value is JSONObject) {
            if (cmd == "seekLyric") {
                val index = value.optInt("index", -1)
                if (index >= 0) {
                    val lines = LyricRepo.doc?.lines
                    if (lines != null && index < lines.size) return lines[index].startMs
                }
            }
            value.optDouble("ms", Double.NaN).takeIf { !it.isNaN() }?.let { return it.toLong() }
            value.optDouble("seconds", Double.NaN).takeIf { !it.isNaN() }?.let { return (it * 1000).toLong() }
            value.optDouble("position", Double.NaN).takeIf { !it.isNaN() }?.let { return (it * 1000).toLong() }
            value.optDouble("sec", Double.NaN).takeIf { !it.isNaN() }?.let { return (it * 1000).toLong() }
            return null
        }
        val raw = numberValue(value) ?: return null
        // 协议里 seek 的位置是秒；万一有端直接发毫秒（数值很大），按毫秒兜底。
        return if (raw > 100_000.0) raw.toLong() else (raw * 1000).toLong()
    }

    private fun volumeCmd(cmd: String, value: Any?, context: Context?): Pair<Int, String> {
        if (!Prefs.lanAllowVolume) return denied("volume")
        val audio = context?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
            ?: return unsupported("没有音频服务")
        return try {
            val max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
            if (max <= 0) return unsupported("没有可调音量")
            when (cmd) {
                "volume" -> {
                    val target = numberValue(value) ?: return badRequest("音量需要 0..1 的数字")
                    val level = ((target.toFloat().coerceIn(0f, 1f)) * max).toInt().coerceIn(0, max)
                    if (level > 0) lastNonZeroLevel = level
                    audio.setStreamVolume(AudioManager.STREAM_MUSIC, level, 0)
                    ok()
                }
                "mute" -> {
                    val muted = booleanValue(value) ?: return badRequest("mute 需要布尔值")
                    if (muted) {
                        val current = audio.getStreamVolume(AudioManager.STREAM_MUSIC)
                        if (current > 0) lastNonZeroLevel = current
                        audio.setStreamVolume(AudioManager.STREAM_MUSIC, 0, 0)
                    } else {
                        val restore = lastNonZeroLevel.coerceIn(1, max)
                        audio.setStreamVolume(AudioManager.STREAM_MUSIC, restore, 0)
                    }
                    ok()
                }
                else -> unsupported()
            }
        } catch (_: Exception) {
            unsupported("音量调整失败")
        }
    }

    @Volatile private var lastNonZeroLevel: Int = 5

    private fun queueCmd(cmd: String, value: Any?): Pair<Int, String> {
        if (!Prefs.lanAllowQueue) return denied("queue")
        return when (cmd) {
            "playIndex" -> {
                var key: String? = null
                var index = -1
                when (value) {
                    is JSONObject -> {
                        key = value.optString("key").takeIf { it.isNotBlank() }
                        index = value.optInt("index", value.optInt("value", -1))
                    }
                    is Number -> index = value.toInt()
                    is String -> {
                        val trimmed = value.trim()
                        val asInt = trimmed.toIntOrNull()
                        if (asInt != null) index = asInt else key = trimmed.takeIf { it.isNotBlank() }
                    }
                }
                if (key == null && index >= 0) key = PlaybackQueue.keyAt(index)
                if (key.isNullOrBlank()) return badRequest("队列里没有这一条")
                if (PlaybackQueue.indexOfKey(key) < 0) return badRequest("队列里没有这一条")
                // 队列状态由主线程串行维护：HTTP 线程只做校验，真切换 post 回主线程。
                PlaybackQueue.selectOnMain(key)
                ok()
            }
            "shuffle" -> unsupported("Android 被控端不支持打乱队列")
            else -> unsupported()
        }
    }

    private fun lyricsCmd(cmd: String, value: Any?, context: Context?): Pair<Int, String> {
        if (!Prefs.lanAllowLyrics) return denied("lyrics")
        val ctx = context ?: return unsupported("服务未就绪")
        return when (cmd) {
            "setLyrics" -> {
                val obj = parseObject(value) ?: return badRequest("歌词数据无效")
                val doc = LyricRepo.parseWireDoc(obj, sourceOverride = "推送歌词") ?: return badRequest("歌词行无效")
                val trackKey = obj.optString("key").takeIf { it.isNotBlank() }
                if (!LyricRepo.applyHostSync(ctx, doc, trackKey)) {
                    unsupported("歌词不属于当前播放的歌曲或行数不足")
                } else {
                    ok()
                }
            }
            "clearLyrics" -> {
                LyricRepo.clearHostSync(ctx)
                ok()
            }
            else -> unsupported()
        }
    }

    private fun themeCmd(value: Any?): Pair<Int, String> {
        if (!Prefs.lanAllowTheme) return denied("theme")
        val obj = parseObject(value) ?: return badRequest("主题数据无效")
        val source = obj.optJSONObject("theme")?.takeIf { it.length() > 0 } ?: obj
        val flat = JSONObject()
        val keys = listOf(
            "name", "accentColor", "primaryColor", "secondaryColor", "backgroundColor",
            "isDaylight", "wordColors",
        )
        keys.forEach { key ->
            if (source.has(key) && !source.isNull(key)) {
                val raw = source.opt(key)
                if (key == "wordColors" && raw !is JSONArray) return@forEach
                if (raw != null) flat.put(key, raw)
            }
        }
        if (flat.length() == 0) return badRequest("主题里没有可识别字段")
        Prefs.lanHostThemeOverride = flat.toString()
        synchronized(lock) { refreshRevsLocked() }
        return ok()
    }

    private fun styleCmd(cmd: String, value: Any?): Pair<Int, String> {
        if (!Prefs.lanAllowStyle) return denied("style")
        val normalized: Any? = when (cmd) {
            "setStyle", "setBackground", "setIntensity" -> {
                val text = when (value) {
                    is String -> value
                    is Number -> value.toString()
                    else -> ""
                }.trim()
                if (text.isEmpty()) return badRequest("$cmd 需要字符串值")
                text
            }
            "setTuning" -> {
                val obj = parseObject(value) ?: return badRequest("setTuning 需要 {mode,patch}")
                val mode = obj.optString("mode").trim()
                val patch = obj.optJSONObject("patch")
                if (mode.isEmpty() || patch == null || patch.length() == 0) return badRequest("setTuning 需要 {mode,patch}")
                JSONObject().put("mode", mode).put("patch", patch)
            }
            "resetStyle" -> null
            "applyStyle" -> {
                val obj = parseObject(value) ?: return badRequest("applyStyle 需要对象")
                val patch = JSONObject()
                obj.optString("mode").trim().takeIf { it.isNotEmpty() }?.let { patch.put("mode", it) }
                obj.optString("background").trim().takeIf { it.isNotEmpty() }?.let { patch.put("background", it) }
                obj.optString("intensity").trim().takeIf { it.isNotEmpty() }?.let { patch.put("intensity", it) }
                val tuning = obj.optJSONObject("tuning") ?: obj.optJSONObject("tuningValues")
                if (tuning != null && tuning.length() > 0) patch.put("tuning", tuning)
                if (patch.length() == 0) return badRequest("applyStyle 里没有可应用字段")
                patch
            }
            else -> return unsupported()
        }
        // 原生 StyleSync 已就绪（有页面报过样式目录）：直接由 Kotlin 合并/校验/应用并广播全页面，
        // 不再依赖主界面 Web 宿主代理（后台被冻结也能切）；未就绪时仍入旧队列，兼容旧 web bundle。
        if (StyleSync.handleHostCommand(cmd, normalized)) {
            return ok(bumpCommandSeq())
        }
        val seq = synchronized(lock) { enqueueStyleCommandLocked(cmd, normalized) }
        return ok(seq)
    }

    private fun numberValue(value: Any?): Double? = when (value) {
        is Number -> value.toDouble()
        is String -> value.trim().toDoubleOrNull()
        else -> null
    }

    private fun booleanValue(value: Any?): Boolean? = when (value) {
        is Boolean -> value
        is Number -> value.toInt() != 0
        is String -> when (value.trim().lowercase()) {
            "true", "1", "yes", "on" -> true
            "false", "0", "no", "off" -> false
            else -> null
        }
        else -> null
    }

    private fun parseObject(value: Any?): JSONObject? = when (value) {
        is JSONObject -> value
        is String -> runCatching { JSONObject(value) }.getOrNull()
        else -> null
    }

    /* ------------------------------------------------------------ UDP 45870 发现应答 */

    private fun startUdp() {
        Thread({
            var socket: DatagramSocket? = null
            try {
                socket = DatagramSocket(null).apply {
                    reuseAddress = true
                    broadcast = true
                    bind(InetSocketAddress(UDP_PORT))
                }
                udpSocket = socket
                val buffer = ByteArray(2048)
                while (running.get() && !socket.isClosed) {
                    val packet = DatagramPacket(buffer, buffer.size)
                    try {
                        socket.receive(packet)
                    } catch (_: Exception) {
                        if (!running.get() || socket.isClosed) break
                        continue
                    }
                    runCatching { answerProbe(socket, packet) }
                }
            } catch (_: Exception) {
                // UDP 45870 被占用/不可用：只是发现的加速通道，HTTP 扫描兜底照常工作。
            } finally {
                runCatching { socket?.close() }
            }
        }, "lanhost-udp").apply {
            isDaemon = true
            start()
        }
    }

    private fun answerProbe(socket: DatagramSocket, packet: DatagramPacket) {
        if (!isPrivateAddress(packet.address)) return
        val text = String(packet.data, packet.offset, packet.length, Charsets.UTF_8)
        val json = runCatching { JSONObject(text) }.getOrNull() ?: return
        if (json.optString("folia") != "sync") return
        if (json.optString("op") != "probe") return
        val now = System.currentTimeMillis()
        val windowOpen: Boolean
        synchronized(lock) {
            val open = pairWindowOpen && now - pairWindowOpenedAt <= PAIR_WINDOW_MS
            if (pairWindowOpen && !open) {
                pairWindowOpen = false
                pairWindowOpenedAt = 0L
            }
            windowOpen = pairWindowOpen
        }
        val reply = JSONObject().apply {
            put("folia", "sync")
            put("v", 2)
            put("op", "host")
            put("proto", 2)
            put("id", Prefs.lanDeviceId)
            put("name", Prefs.lanDeviceName)
            put("platform", "android")
            put("port", port)
            put("pairWindowOpen", windowOpen)
            put("allowPair", Prefs.lanAllowPair)
        }.toString().toByteArray(Charsets.UTF_8)
        runCatching {
            socket.send(DatagramPacket(reply, reply.size, packet.address, packet.port))
        }
    }

    /* ------------------------------------------------------------ 地址工具 */

    /** 仅私网/回环来源：公网地址一律 403。 */
    fun isPrivateAddress(address: InetAddress?): Boolean {
        if (address == null) return false
        if (address.isLoopbackAddress || address.isSiteLocalAddress || address.isLinkLocalAddress) return true
        val bytes = address.address
        if (bytes.size == 4) return isPrivateV4(bytes)
        if (bytes.size == 16) {
            // IPv4-mapped IPv6 (::ffff:a.b.c.d)
            val mapped = bytes.sliceArray(0 until 10).all { it.toInt() == 0 } &&
                (bytes[10].toInt() and 0xFF) == 0xFF && (bytes[11].toInt() and 0xFF) == 0xFF
            if (mapped) return isPrivateV4(bytes.copyOfRange(12, 16))
            val b0 = bytes[0].toInt() and 0xFF
            // fc00::/7 唯一本地地址、fe80::/10 链路本地
            if ((b0 and 0xFE) == 0xFC) return true
            if (b0 == 0xFE && (bytes[1].toInt() and 0xC0) == 0x80) return true
            return false
        }
        return false
    }

    private fun isPrivateV4(bytes: ByteArray): Boolean {
        val b0 = bytes[0].toInt() and 0xFF
        val b1 = bytes[1].toInt() and 0xFF
        return b0 == 10 ||
            (b0 == 172 && b1 in 16..31) ||
            (b0 == 192 && b1 == 168) ||
            (b0 == 169 && b1 == 254) ||
            (b0 == 100 && b1 in 64..127) ||
            b0 == 127
    }

    /** 本机局域网 IPv4（按网卡顺序去重）；没有 Wi-Fi 时为空。 */
    fun localAddresses(): List<String> = runCatching {
        Collections.list(NetworkInterface.getNetworkInterfaces())
            .filter { it.isUp && !it.isLoopback }
            .flatMap { Collections.list(it.inetAddresses) }
            .filterIsInstance<Inet4Address>()
            .filter { !it.isLoopbackAddress && isPrivateV4(it.address) }
            .map { it.hostAddress ?: "" }
            .filter { it.isNotBlank() }
            .distinct()
    }.getOrDefault(emptyList())

    /** 给其它类（如同步服务通知）用的运行摘要。 */
    fun runningPort(): Int = if (running.get()) port else 0

    /** 调试/诊断用：当前是否还会接受配对（窗口开着且未被暂停）。 */
    fun pairWindowOpenNow(): Boolean {
        val now = System.currentTimeMillis()
        return synchronized(lock) {
            val open = pairWindowOpen && now - pairWindowOpenedAt <= PAIR_WINDOW_MS
            if (pairWindowOpen && !open) {
                pairWindowOpen = false
                pairWindowOpenedAt = 0L
            }
            pairWindowOpen && (pairBlockedUntil == 0L || now >= pairBlockedUntil)
        }
    }
}
