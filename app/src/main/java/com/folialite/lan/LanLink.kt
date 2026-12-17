package com.folialite.lan

import android.content.Context
import android.net.Uri
import android.os.SystemClock
import com.folialite.Prefs
import com.folialite.lyrics.LyricDoc
import com.folialite.lyrics.LyricRepo
import com.folialite.media.MediaRepo
import com.folialite.media.Track
import org.json.JSONArray
import org.json.JSONObject
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.SocketTimeoutException
import java.net.URL
import java.util.Collections
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * 多端同步的控制端（control）：找到同一 Wi-Fi 上的被控端（Android/PC），读它正在放什么，
 * 并把控制/样式/主题/歌词回写命令发回去。
 *
 * 发现：UDP 45870 广播探测优先（快），/24 × 45871..45880 HTTP 扫描兜底；结果按设备 id 去重。
 * 协议见 SYNC_V2_SPEC 第 4 节：/api/ping、/api/pair、/api/state、/api/queue、/api/lyrics、/api/cmd、/api/ack。
 * 状态用 700ms 轮询；命令单独一条线程（轮询循环会占死单线程池，两个必须分开）。
 *
 * 角色：只有 Prefs.lanTarget == "control" 且总开关打开时才跑；被控端/本机 KT 由 refresh() 切换。
 */
object LanLink {
    const val DEFAULT_PORT = 45871
    private const val PROBE_PORT = 45870
    private const val PORT_START = 45871
    private const val PORT_COUNT = 10
    private const val POLL_MS = 700L
    private const val RETRY_MS = 3_000L
    private const val SCAN_CONNECT_TIMEOUT_MS = 300
    private const val SCAN_THREADS = 48
    private const val SCAN_MAX_WAIT_MS = 20_000L
    private const val UDP_COLLECT_MS = 1_400L
    private const val MAX_COVER_LOOKUPS = 400
    private const val NO_TRACK_FALLBACK_POLLS = 3
    private const val LYRICS_RETRY_MS = 5_000L
    private const val REQUEST_TIMEOUT_MS = 2_500
    private const val LYRICS_TIMEOUT_MS = 6_000
    private val REMOTE_SOURCE: String get() = LyricRepo.REMOTE_SOURCE

    /** 扫描到的一台被控端。id/name/platform 来自 /api/ping 或 UDP 应答；兼容旧端时 id 可能为空。 */
    data class Peer(
        val id: String,
        val name: String,
        val host: String,
        val port: Int,
        val platform: String = "",
        val paired: Boolean = false,
    ) {
        fun toJson(): JSONObject = JSONObject().apply {
            put("id", id)
            put("name", name)
            put("host", host)
            put("port", port)
            put("platform", platform)
            put("paired", paired)
        }
    }

    private data class PingInfo(
        val id: String,
        val name: String,
        val platform: String,
        val allowPair: Boolean,
        val pairWindowOpen: Boolean,
        val needsPair: Boolean,
    )

    private data class PingResult(val code: Int, val body: String?, val timedOut: Boolean)

    private val pollExecutor = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "lan-poll").apply { isDaemon = true }
    }
    private val commandExecutor = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "lan-command").apply { isDaemon = true }
    }
    private val scanExecutor = Executors.newFixedThreadPool(SCAN_THREADS) { runnable ->
        Thread(runnable, "lan-scan-worker").apply { isDaemon = true }
    }
    private val running = AtomicBoolean(false)
    private val generation = AtomicInteger(0)
    private val scanGeneration = AtomicInteger(0)

    /** 最后一次扫描到的候选（UDP 优先，按配对/名称/地址排序）。 */
    val peers = CopyOnWriteArrayList<Peer>()

    /** 当前选中的 peer id（扫描列表点选 / 二维码 d 参数 / 连上后的设备 id）。 */
    @Volatile private var selectedId: String = ""

    /** Application context：取歌词文档、切角色/停被控端服务用的，由 App 启动时挂上。 */
    @Volatile private var appContext: Context? = null

    fun attach(context: Context) {
        appContext = context.applicationContext
    }

    @Volatile var scanning = false
        private set
    @Volatile var connected = false
        private set
    @Volatile var error: String? = null
        private set

    /** 队列版本号：内容（或当前曲）变了就 +1，网页据此决定要不要重拉。 */
    @Volatile private var queueRev = 0
    @Volatile private var queueJson: JSONObject? = null

    /** 被控端当前有效主题（flat；被控端有覆盖时就是覆盖后的主题）。控制端接受主题时直接套用。 */
    @Volatile private var lanTheme: JSONObject? = null

    /** 被控端可选的歌词样式/背景 + 当前选中项。 */
    @Volatile private var lanStyles: JSONObject? = null

    /** 被控端音量（0..1）和静音；联动设置里的音量条用它回显。 */
    @Volatile private var lanVolume: Float = 0f
    @Volatile private var lanMuted: Boolean = false

    /** 被控端权限 / 能力（v2 状态缓存；旧端按 allowControl 规则补齐）。 */
    @Volatile private var remotePermissions: JSONObject? = null
    @Volatile private var remoteCapabilities: JSONObject? = null

    @Volatile private var remoteStyleRev: Int = 0
    @Volatile private var remoteThemeRev: Int = 0

    fun stylesJson(): JSONObject? = lanStyles

    fun themeJson(): JSONObject? = lanTheme

    fun permissionsJson(): JSONObject? = remotePermissions

    fun capabilitiesJson(): JSONObject? = remoteCapabilities

    fun styleRev(): Int = remoteStyleRev

    fun themeRev(): Int = remoteThemeRev

    fun volume(): Float = lanVolume

    fun muted(): Boolean = lanMuted

    fun selectedPeerId(): String = selectedId.ifBlank { Prefs.lanHostId ?: "" }

    /** 队列版本号：状态/队列变化就 +1，网页据此决定要不要重拉整份队列。 */
    fun revision(): Int = queueRev

    /** 远端队列快照（entries/cursor）；没连上/还没拉到是 null。 */
    fun queueSnapshot(): JSONObject? = queueJson

    /* ------------------------------------------------------------ 角色 / 开关 */

    /** App 启动时调用：按当前偏好收敛控制端轮询与被控端服务。 */
    fun startIfEnabled() {
        if (Prefs.foliaLinkEnabled && Prefs.lanTarget == "control") start()
    }

    /**
     * 偏好（角色 / 总开关）变化后统一收敛：控制端轮询、被控端前台服务、配对窗、覆盖主题。
     * 由 setPref、App 启动、角色切换调用。
     */
    fun refresh() {
        val target = Prefs.lanTarget
        val enabled = Prefs.foliaLinkEnabled
        if (enabled && target == "control") start() else stop()
        if (target != "host" || !enabled) {
            // 离开被控端/关闭总开关：配对窗立即关，主题覆盖清空（歌词覆盖由 LanHost.stop 清）。
            LanHost.closePairWindow()
            if (target != "host") Prefs.lanHostThemeOverride = null
        }
        val ctx = appContext
        if (ctx != null) {
            SyncHostService.sync(ctx)
        } else if (enabled && target == "host") {
            LanHost.start(null)
            runCatching { StyleSync.onHostStarted() }
        }
        // 角色/总开关变化后收敛样式：控制端离开接受恢复快照；host 时把已有权威样式推给 LanHost。
        runCatching { StyleSync.onRoleOrAcceptChanged() }
    }

    fun start() {
        // 总开关关着、或不是控制端角色：不跑轮询。
        if (!Prefs.foliaLinkEnabled || Prefs.lanTarget != "control") {
            stop()
            return
        }
        if (running.getAndSet(true)) return
        // 不要一开就抢占 MediaRepo：被控端没在放时，手机自己的播放器还得能读（见 applyState）。
        val token = generation.incrementAndGet()
        pollExecutor.execute { pollLoop(token) }
    }

    fun stop() {
        val wasActive = running.getAndSet(false) || connected
        generation.incrementAndGet()
        connected = false
        queueJson = null
        queueRows = emptyList()
        queueCoverGeneration += 1
        lastLyricsRev = -1
        lastQueueRev = -1
        appliedLyricsTrack = ""
        lastLyricsAttemptTrack = ""
        remoteLyricsLines = 0
        remoteLyricsKey = ""
        lanStyles = null
        lanTheme = null
        lanVolume = 0f
        lanMuted = false
        remotePermissions = null
        remoteCapabilities = null
        remoteStyleRev = 0
        remoteThemeRev = 0
        noTrackPolls = 0
        MediaRepo.setExternalActive(false)
        if (wasActive) {
            // 歌词解除远端锁定，回到本机匹配（否则断开后一直停在「等待被控端发送歌词」）。
            runCatching { LyricRepo.onLanDisconnected() }
        }
        // 断开/切角色：控制端若在「接受样式」，StyleSync 会恢复本机快照并广播全页面。
        runCatching { StyleSync.onRoleOrAcceptChanged() }
    }

    /** 换目标/换连接时用：先停再起，旧线程靠 generation 自己退出。 */
    fun restart() {
        stop()
        if (Prefs.foliaLinkEnabled && Prefs.lanTarget == "control") start()
    }

    /** 接受开关：歌词（关掉即清远端锁并触发本机匹配，打开立刻重拉）。 */
    fun setAcceptLyrics(enabled: Boolean) {
        if (Prefs.lanAcceptLyrics == enabled) return
        Prefs.lanAcceptLyrics = enabled
        if (enabled) requestLyricsNow()
        runCatching { LyricRepo.onLanAcceptChanged() }
    }

    fun setAcceptTheme(enabled: Boolean) {
        Prefs.lanAcceptTheme = enabled
    }

    fun setAcceptStyle(enabled: Boolean) {
        if (Prefs.lanAcceptStyle == enabled) return
        Prefs.lanAcceptStyle = enabled
        // 控制端接受样式开关变化：StyleSync 负责快照/应用远端/恢复本机并广播全页面。
        runCatching { StyleSync.onRoleOrAcceptChanged() }
    }

    /* ------------------------------------------------------------ 扫描 */

    /**
     * 扫一遍局域网：UDP 45870 探测优先（快，一般 1～2 秒），同时 /24 × 45871..45880 HTTP 扫描兜底。
     *
     * 只扫本机所在的那几个 /24；HTTP 扫描对每个地址按端口顺序试——连接被拒绝（端口没开）很快，
     * 超时才说明地址不在线，直接放弃该地址；结果按设备 id 去重，UDP 先到的会先显示出来。
     */
    fun scan() {
        if (scanning) return
        error = null
        val hosts = localPrefixes()
        if (hosts.isEmpty()) {
            error = "没有找到局域网地址，先连上 Wi-Fi"
            return
        }
        scanning = true
        val gen = scanGeneration.incrementAndGet()
        val found = CopyOnWriteArrayList<Peer>()
        Thread({
            try {
                // 1) UDP 探测：发广播并收集应答，再用 /api/ping 核实 id/name/platform。
                val udpPeers = runCatching { udpDiscover(hosts, gen) }.getOrDefault(emptyList())
                udpPeers.forEach { mergePeer(found, it) }
                if (found.isNotEmpty()) publishPeers(found)
                // 2) HTTP 扫描兜底：与 UDP 结果合并去重。
                if (gen == scanGeneration.get()) {
                    val count = AtomicInteger(hosts.size * 254)
                    val basePort = PORT_START
                    hosts.forEach { prefix ->
                        for (last in 1..254) {
                            scanExecutor.execute {
                                try {
                                    if (gen != scanGeneration.get()) return@execute
                                    val host = "$prefix.$last"
                                    for (offset in 0 until PORT_COUNT) {
                                        if (gen != scanGeneration.get()) return@execute
                                        val port = basePort + offset
                                        val result = httpPing(host, port, SCAN_CONNECT_TIMEOUT_MS)
                                        if (result.code == 200 && result.body?.contains("folia-link") == true) {
                                            val json = runCatching { JSONObject(result.body) }.getOrNull()
                                            if (json != null) {
                                                val id = json.optString("id")
                                                mergePeer(
                                                    found,
                                                    Peer(
                                                        id = id,
                                                        name = json.optString("name").trim().ifBlank { "Folia（$host）" },
                                                        host = host,
                                                        port = port,
                                                        platform = json.optString("platform"),
                                                        paired = isPaired(id, host, port),
                                                    ),
                                                )
                                                publishPeers(found)
                                            }
                                            break
                                        }
                                        // 连接被拒绝（端口没开）不贵，继续试下一个端口；超时=地址不在线，放弃。
                                        if (result.timedOut) break
                                    }
                                } catch (_: Exception) {
                                    // 扫不到很正常
                                } finally {
                                    count.decrementAndGet()
                                }
                            }
                        }
                    }
                    val deadline = SystemClock.elapsedRealtime() + SCAN_MAX_WAIT_MS
                    while (count.get() > 0 && gen == scanGeneration.get() &&
                        SystemClock.elapsedRealtime() < deadline
                    ) {
                        runCatching { Thread.sleep(60) }
                    }
                }
            } finally {
                if (gen == scanGeneration.get()) {
                    scanning = false
                    peers.clear()
                    peers.addAll(sortPeers(found))
                    if (selectedId.isBlank() || peers.none { it.id == selectedId }) {
                        // 已配对的设备优先选中，否则保持/选第一台。
                        selectedId = peers.firstOrNull { it.paired }?.id
                            ?: peers.firstOrNull { it.id == Prefs.lanHostId }?.id
                            ?: peers.firstOrNull()?.id.orEmpty()
                    }
                    if (peers.isEmpty()) {
                        error = "没找到设备：确认对方已开启多端同步且在同一 Wi-Fi"
                    }
                }
            }
        }, "lan-scan").apply {
            isDaemon = true
            start()
        }
    }

    private fun sortPeers(list: List<Peer>): List<Peer> =
        list.sortedWith(
            compareBy<Peer> { if (it.paired) 0 else 1 }
                .thenBy { it.name.lowercase() }
                .thenBy { it.host }
                .thenBy { it.port },
        )

    private fun publishPeers(found: List<Peer>) {
        peers.clear()
        peers.addAll(sortPeers(found))
    }

    /** 合并候选：按设备 id 去重（id 为空时按 host:port），新信息补全旧信息。 */
    private fun mergePeer(list: CopyOnWriteArrayList<Peer>, incoming: Peer) {
        synchronized(list) {
            val index = list.indexOfFirst { existing ->
                (incoming.id.isNotBlank() && existing.id == incoming.id) ||
                    (existing.host == incoming.host && existing.port == incoming.port)
            }
            if (index >= 0) {
                val old = list[index]
                list[index] = Peer(
                    id = incoming.id.ifBlank { old.id },
                    name = incoming.name.ifBlank { old.name },
                    host = incoming.host.ifBlank { old.host },
                    port = if (incoming.port > 0) incoming.port else old.port,
                    platform = incoming.platform.ifBlank { old.platform },
                    paired = incoming.paired || old.paired,
                )
            } else {
                list.add(incoming)
            }
        }
    }

    /** 旧端/新端：当前设备是否已有配对 token。 */
    private fun isPaired(id: String, host: String, port: Int): Boolean {
        val token = Prefs.lanToken?.takeIf { it.isNotBlank() } ?: return false
        if (id.isNotBlank() && Prefs.lanHostId == id) return true
        return Prefs.lanHost == host && Prefs.lanPort == port
    }

    /** 本机所在网段的前三段，例如 192.168.31。 */
    private fun localPrefixes(): List<String> = runCatching {
        Collections.list(NetworkInterface.getNetworkInterfaces())
            .filter { it.isUp && !it.isLoopback }
            .flatMap { Collections.list(it.inetAddresses) }
            .filterIsInstance<Inet4Address>()
            .mapNotNull { address ->
                val bytes = address.address
                val prefix = "${bytes[0].toInt() and 0xFF}.${bytes[1].toInt() and 0xFF}.${bytes[2].toInt() and 0xFF}"
                if (prefix == "127.0.0") null else prefix
            }
            .distinct()
    }.getOrDefault(emptyList())

    /**
     * UDP 探测：向 255.255.255.255 + 各 /24 广播 + 回环发 probe，收集 host 应答，
     * 再逐台 /api/ping 核实（UDP 应答不带端口窗口之外的信息，也防止伪造）。
     */
    private fun udpDiscover(hosts: List<String>, gen: Int): List<Peer> {
        val socket = DatagramSocket()
        try {
            socket.broadcast = true
            socket.soTimeout = 250
            val probe = JSONObject().apply {
                put("folia", "sync")
                put("v", 2)
                put("op", "probe")
                put("clientId", Prefs.lanDeviceId)
            }.toString().toByteArray(Charsets.UTF_8)
            val targets = LinkedHashSet<String>()
            targets.add("255.255.255.255")
            hosts.forEach { targets.add("$it.255") }
            targets.add("127.0.0.1")
            targets.forEach { target ->
                runCatching {
                    socket.send(DatagramPacket(probe, probe.size, InetAddress.getByName(target), PROBE_PORT))
                }
            }
            val discovered = LinkedHashMap<String, Peer>()
            val buffer = ByteArray(2048)
            val deadline = SystemClock.elapsedRealtime() + UDP_COLLECT_MS
            while (gen == scanGeneration.get() && SystemClock.elapsedRealtime() < deadline) {
                val packet = DatagramPacket(buffer, buffer.size)
                try {
                    socket.receive(packet)
                } catch (_: SocketTimeoutException) {
                    continue
                } catch (_: Exception) {
                    break
                }
                val text = String(packet.data, packet.offset, packet.length, Charsets.UTF_8)
                val json = runCatching { JSONObject(text) }.getOrNull() ?: continue
                if (json.optString("folia") != "sync" || json.optString("op") != "host") continue
                val address = packet.address ?: continue
                if (!LanHost.isPrivateAddress(address)) continue
                val host = address.hostAddress ?: continue
                val port = json.optInt("port", DEFAULT_PORT).takeIf { it in PORT_START until PORT_START + PORT_COUNT }
                    ?: DEFAULT_PORT
                val id = json.optString("id").trim()
                val key = if (id.isNotBlank()) id else "$host:$port"
                discovered[key] = Peer(
                    id = id,
                    name = json.optString("name").trim().ifBlank { "Folia（$host）" },
                    host = host,
                    port = port,
                    platform = json.optString("platform"),
                    paired = false,
                )
            }
            if (discovered.isEmpty()) return emptyList()
            // 用 /api/ping 核实（设备 id/名字/平台以 HTTP 为准；UDP 端口可能被改）。
            val verified = LinkedHashMap<String, Peer>()
            discovered.values.forEach { candidate ->
                val info = pingPeer(candidate.host, candidate.port)
                val peer = if (info != null) {
                    Peer(
                        id = info.id.ifBlank { candidate.id },
                        name = info.name.ifBlank { candidate.name },
                        host = candidate.host,
                        port = candidate.port,
                        platform = info.platform.ifBlank { candidate.platform },
                        paired = isPaired(info.id.ifBlank { candidate.id }, candidate.host, candidate.port),
                    )
                } else {
                    candidate.copy(paired = isPaired(candidate.id, candidate.host, candidate.port))
                }
                val key = if (peer.id.isNotBlank()) peer.id else "${peer.host}:${peer.port}"
                verified[key] = peer
            }
            return verified.values.toList()
        } finally {
            runCatching { socket.close() }
        }
    }

    /** /api/ping 核实一台设备（顺带带已存 token，needsPair 更准）。 */
    private fun pingPeer(host: String, port: Int): PingInfo? {
        val token = Prefs.lanToken?.takeIf { it.isNotBlank() && Prefs.lanHost == host }
        val answer = request("http://$host:$port/api/ping", "GET", null, token, SCAN_CONNECT_TIMEOUT_MS)
        if (answer.first != 200) return null
        val body = answer.second ?: return null
        if (!body.contains("folia-link")) return null
        val json = runCatching { JSONObject(body) }.getOrNull() ?: return null
        return PingInfo(
            id = json.optString("id"),
            name = json.optString("name"),
            platform = json.optString("platform"),
            allowPair = json.optBoolean("allowPair", true),
            pairWindowOpen = json.optBoolean("pairWindowOpen", false),
            needsPair = json.optBoolean("needsPair", true),
        )
    }

    /* ------------------------------------------------------------ 选择 / 连接 */

    /** 在扫描列表里选中一台设备；之后 lanConnect(code) 连选中的这台。返回当前状态 JSON。 */
    fun selectPeer(id: String): String {
        val target = peers.firstOrNull { it.id == id && id.isNotBlank() }
            ?: peers.firstOrNull { it.host == id }
            ?: peers.firstOrNull { "${it.host}:${it.port}" == id }
        if (target != null) {
            selectedId = target.id.ifBlank { "${target.host}:${target.port}" }
            // 选中动作本身不改变连接；但清掉上一次的错误提示，界面更干净。
            if (!connected) error = null
        } else if (id.isBlank()) {
            selectedId = ""
        }
        return statusJson()
    }

    /** 连接到选中设备：code 为 6 位配对码（已配对且 token 有效时可留空）。返回 null=成功。 */
    fun connect(code: String): String? {
        val peer = resolveTargetPeer() ?: return "先扫描，找到设备再连"
        Prefs.lanPort = peer.port
        val saved = Prefs.lanToken?.takeIf { it.isNotBlank() && sameTarget(peer) }
        var savedRejected = false
        if (saved != null) {
            val answer = request("http://${peer.host}:${peer.port}/api/state", "GET", null, saved, REQUEST_TIMEOUT_MS)
            if (answer.first == 200) {
                val json = runCatching { JSONObject(answer.second ?: "") }.getOrNull()
                val hostJson = json?.optJSONObject("host")
                val hostId = hostJson?.optString("id").orEmpty().ifBlank { peer.id }
                val hostName = hostJson?.optString("name").orEmpty().ifBlank { peer.name }
                val changedHost = Prefs.lanHost != peer.host
                Prefs.lanHost = peer.host
                Prefs.lanPort = peer.port
                if (hostId.isNotBlank()) Prefs.lanHostId = hostId else if (changedHost) Prefs.lanHostId = null
                if (hostName.isNotBlank()) Prefs.lanName = hostName
                selectedId = hostId.ifBlank { selectedId }
                markPeerPaired(hostId, peer.host, peer.port, hostName, peer.platform)
                begin()
                return null
            }
            if (answer.first == 0) return "连不上设备（${peer.host}:${peer.port}）"
            // 401：token 失效，清掉；如果这次带了配对码就继续换新 token。
            Prefs.lanToken = null
            savedRejected = true
        }
        val digits = code.filter { it.isDigit() }
        if (digits.length != 6) {
            return if (savedRejected || saved != null) "配对失效，请重新扫码或输入被控端显示的 6 位配对码" else "配对码是 6 位数字（被控端设置页上有）"
        }
        val client = JSONObject().apply {
            put("id", Prefs.lanDeviceId)
            put("name", Prefs.lanDeviceName)
            put("platform", "android")
        }
        val body = JSONObject().put("code", digits).put("client", client).toString()
        val answer = request("http://${peer.host}:${peer.port}/api/pair", "POST", body, null, REQUEST_TIMEOUT_MS)
        val json = answer.second?.let { runCatching { JSONObject(it) }.getOrNull() }
        val token = json?.optString("token").orEmpty()
        if (answer.first != 200 || token.isBlank()) {
            return when (json?.optString("error")) {
                "code-mismatch" -> "配对码不对，看被控端上的那 6 位"
                "code-expired" -> "配对码过期了，让被控端刷新一个"
                "pairing-closed" -> "被控端关掉了「允许新设备配对」"
                "pair-window-closed" -> "被控端还没打开配对页，先在对方设备上进入多端同步设置"
                "pair-blocked" -> "配对已暂停，等一分钟再试"
                else -> "配对失败（${answer.first}）"
            }
        }
        val hostJson = json?.optJSONObject("host")
        val hostId = hostJson?.optString("id").orEmpty().ifBlank { peer.id }
        val hostName = hostJson?.optString("name").orEmpty().ifBlank { peer.name }
        val changedHost = Prefs.lanHost != peer.host
        Prefs.lanHost = peer.host
        Prefs.lanPort = peer.port
        Prefs.lanToken = token
        if (hostId.isNotBlank()) Prefs.lanHostId = hostId else if (changedHost) Prefs.lanHostId = null
        if (hostName.isNotBlank()) Prefs.lanName = hostName
        selectedId = hostId.ifBlank { selectedId }
        markPeerPaired(hostId, peer.host, peer.port, hostName, peer.platform)
        begin()
        return null
    }

    private fun resolveTargetPeer(): Peer? {
        val selected = selectedPeerId()
        return peers.firstOrNull { it.id == selected && selected.isNotBlank() }
            ?: peers.firstOrNull { it.id == Prefs.lanHostId && it.id.isNotBlank() }
            ?: peers.firstOrNull { it.host == Prefs.lanHost && it.port == Prefs.lanPort }
            ?: peers.firstOrNull()
    }

    private fun sameTarget(peer: Peer): Boolean {
        if (peer.id.isNotBlank() && Prefs.lanHostId == peer.id) return true
        return Prefs.lanHost == peer.host
    }

    private fun markPeerPaired(id: String, host: String, port: Int, name: String, platform: String) {
        val merged = Peer(
            id = id,
            name = name.ifBlank { "Folia（$host）" },
            host = host,
            port = port,
            platform = platform,
            paired = true,
        )
        mergePeer(peers, merged)
        val sorted = sortPeers(peers)
        peers.clear()
        peers.addAll(sorted)
        if (selectedId.isBlank() && id.isNotBlank()) selectedId = id
    }

    fun disconnect() {
        stop()
        Prefs.lanToken = null
        error = null
        markAllPeersUnpaired()
    }

    /** 清掉扫描列表里的「已配对」标记（断开/401 后没有 token 了，不能让人误以为可免码直连）。 */
    private fun markAllPeersUnpaired() {
        if (peers.isEmpty()) return
        val updated = peers.map { if (it.paired) it.copy(paired = false) else it }
        peers.clear()
        peers.addAll(updated)
    }

    /**
     * 从一段二维码/链接文本里取参数并连接（相册扫码、App Link 共用）。
     *
     * 只认两种来源：https://dl.folia-ce.cn/…（新码参数在 # 片段，旧码在 ? 查询）和
     * folialite://pair?…——别把随手扫到的任何 URL 都当成本机的联动指令。
     * 新码字段：h=ip, p=port, c=6位码, n=名字, d=deviceId, r=host；旧码只有 h/p/c/n。
     */
    fun connectFromLinkText(text: String): Boolean {
        val uri = runCatching { Uri.parse(text.trim()) }.getOrNull() ?: return false
        val trustedHost = uri.scheme.equals("https", true) && uri.host.equals("dl.folia-ce.cn", true)
        val customScheme = uri.scheme.equals("folialite", true)
        if (!trustedHost && !customScheme) return false
        // 参数放在 # 片段里（浏览器不会把它发给网站）；老二维码是 ? 查询，两种都认。
        val raw = uri.fragment?.takeIf { it.contains("=") } ?: uri.query.orEmpty()
        if (raw.isBlank()) return false
        val params = runCatching { Uri.parse("https://folia.invalid/?$raw") }.getOrNull() ?: return false
        val host = params.getQueryParameter("h")?.trim()?.takeIf { it.isNotBlank() } ?: return false
        val port = params.getQueryParameter("p")?.toIntOrNull()?.takeIf { it in 1024..65535 } ?: DEFAULT_PORT
        val code = params.getQueryParameter("c")?.filter { it.isDigit() }.orEmpty()
        val name = params.getQueryParameter("n").orEmpty().trim()
        val deviceId = params.getQueryParameter("d").orEmpty().trim()
        connectFromLink(host, port, code, name, deviceId)
        return true
    }

    /**
     * 从二维码链接连被控端：切到控制端（停掉本机被控端服务/配对窗），选中并连接。
     *
     * 链接里带的是被控端现显示的一次性配对码，不放 token。已配对（同 host 或同 deviceId 存着 token）
     * 会先试 token 直连；token 失效且有配对码时自动换新 token。网络请求在后台线程，失败原因写进 error。
     * 扫到本机自己的码直接忽略并给出提示。
     */
    fun connectFromLink(host: String, port: Int, code: String, name: String, deviceId: String = "") {
        if (host.isBlank()) return
        if (deviceId.isNotBlank() && deviceId == Prefs.lanDeviceId) {
            error = "这是本机自己的二维码，请扫另一台设备"
            return
        }
        // 切到控制端：停被控端前台服务、关配对窗（不确定当前角色，直接收尾）。
        Prefs.lanTarget = "control"
        LanHost.closePairWindow()
        val ctx = appContext
        if (ctx != null) SyncHostService.stop(ctx) else LanHost.stop()
        runCatching { StyleSync.onRoleOrAcceptChanged() }
        val previousHost = Prefs.lanHost
        if (previousHost != null && previousHost != host) {
            // 换了一台设备：旧的设备 id 不能留着，否则「已配对」判断会串台。
            Prefs.lanHostId = null
            selectedId = ""
            Prefs.lanToken = null
        }
        Prefs.lanHost = host
        Prefs.lanPort = port.coerceIn(1024, 65535)
        if (name.isNotBlank()) Prefs.lanName = name
        if (deviceId.isNotBlank()) {
            Prefs.lanHostId = deviceId
            selectedId = deviceId
        }
        val peerName = if (name.isNotBlank()) name else "Folia（$host）"
        val linkPeer = Peer(
            id = deviceId,
            name = peerName,
            host = host,
            port = Prefs.lanPort,
            platform = "",
            paired = isPaired(deviceId, host, Prefs.lanPort),
        )
        mergePeer(peers, linkPeer)
        if (deviceId.isBlank()) selectedId = "${host}:${Prefs.lanPort}"
        Thread({
            val message = connect(code)
            reportError(message)
        }, "lan-connect").apply {
            isDaemon = true
            start()
        }
    }

    /** 连接结果（失败原因）由这里回给界面；connect 本身跑在后台线程。 */
    fun reportError(message: String?) {
        error = message
    }

    /** 给设置页看的连接状态（与 StateJson.lan 同形，含旧字段）。 */
    fun statusJson(): String = JSONObject().apply {
        put("enabled", Prefs.foliaLinkEnabled)
        put("target", Prefs.lanTarget)
        put("role", Prefs.lanTarget)
        put("connected", connected)
        put("scanning", scanning)
        put("host", Prefs.lanHost ?: "")
        put("port", Prefs.lanPort)
        put("name", Prefs.lanName ?: "")
        put("hostId", Prefs.lanHostId ?: "")
        put("error", error ?: "")
        put("peers", JSONArray().apply { peers.forEach { put(it.toJson()) } })
        put("selectedPeerId", selectedPeerId())
        put("permissions", remotePermissions ?: JSONObject.NULL)
        put("capabilities", remoteCapabilities ?: JSONObject.NULL)
        put("accept", acceptJson())
        put("styles", lanStyles ?: JSONObject.NULL)
        put("styleRev", remoteStyleRev)
        put("themeRev", remoteThemeRev)
        put("volume", lanVolume.toDouble())
        put("muted", lanMuted)
        put("hostService", LanHost.summaryJson())
    }.toString()

    private fun acceptJson(): JSONObject = JSONObject().apply {
        put("lyrics", Prefs.lanAcceptLyrics)
        put("theme", Prefs.lanAcceptTheme)
        put("style", Prefs.lanAcceptStyle)
    }

    private fun begin() {
        error = null
        Prefs.lanTarget = "control"
        // 角色 = 控制端：本机不应再有被控端服务/配对窗。
        LanHost.closePairWindow()
        appContext?.let { runCatching { SyncHostService.stop(it) } }
        runCatching { StyleSync.onRoleOrAcceptChanged() }
        start()
    }

    /* ------------------------------------------------------------ 轮询 */

    private fun pollLoop(token: Int) {
        while (running.get() && generation.get() == token) {
            val ok = pollOnce()
            if (!running.get() || generation.get() != token) return
            sleep(if (ok) POLL_MS else RETRY_MS)
        }
    }

    private fun pollOnce(): Boolean {
        val host = Prefs.lanHost?.takeIf { it.isNotBlank() } ?: run {
            // 还没连过任何设备：保持安静（不把「还没连」当错误显示在设置页）。
            connected = false
            return false
        }
        val token = Prefs.lanToken?.takeIf { it.isNotBlank() } ?: run {
            // 没 token（刚切到控制端 / 刚被 401 清掉）：保留已有提示（如「配对失效」），不覆盖成噪音。
            connected = false
            return false
        }
        val answer = request("http://$host:${Prefs.lanPort}/api/state", "GET", null, token, REQUEST_TIMEOUT_MS)
        if (answer.first == 401) {
            connected = false
            error = "配对失效，请重新扫码"
            Prefs.lanToken = null
            markAllPeersUnpaired()
            runCatching { StyleSync.onRemoteState() }
            return false
        }
        val json = answer.second?.let { runCatching { JSONObject(it) }.getOrNull() }
        if (answer.first != 200 || json == null) {
            connected = false
            error = "连不上被控端（$host:${Prefs.lanPort}）"
            // 连接断了：控制端若正在接受样式，StyleSync 需要立刻恢复本机快照并广播。
            runCatching { StyleSync.onRemoteState() }
            return false
        }
        if (!connected) {
            error = null
            // 刚连上（首次连接或断线重连）：队列和歌词必须强制拉一次。
            // 否则被控端那边的版本号还是上次的，「版本没变」就永远不拉。
            lastQueueRev = -1
            lastLyricsRev = -1
            appliedLyricsTrack = ""
            lastLyricsAttemptTrack = ""
            noTrackPolls = 0
        }
        connected = true
        applyState(json)
        return true
    }

    private fun applyState(json: JSONObject) {
        // 被控端身份：补/更新 lanHostId、名字与 peers 里的条目。
        val hostJson = json.optJSONObject("host")
        if (hostJson != null) {
            val hostId = hostJson.optString("id").trim()
            val hostName = hostJson.optString("name").trim()
            if (hostId.isNotBlank()) {
                if (Prefs.lanHostId != hostId) Prefs.lanHostId = hostId
                if (selectedId != hostId) selectedId = hostId
            }
            if (hostName.isNotBlank() && Prefs.lanName != hostName) Prefs.lanName = hostName
            val host = Prefs.lanHost
            if (host != null && (hostId.isNotBlank() || hostName.isNotBlank())) {
                val existing = peers.firstOrNull { it.id == hostId && hostId.isNotBlank() }
                    ?: peers.firstOrNull { it.host == host && it.port == Prefs.lanPort }
                if (existing != null) {
                    if ((hostId.isNotBlank() && existing.id != hostId) ||
                        (hostName.isNotBlank() && existing.name != hostName) ||
                        !existing.paired
                    ) {
                        markPeerPaired(
                            hostId.ifBlank { existing.id },
                            existing.host,
                            existing.port,
                            hostName.ifBlank { existing.name },
                            hostJson.optString("platform").ifBlank { existing.platform },
                        )
                    }
                } else {
                    // 用已存 token 直连（App 重启/扫码直连）时 peers 可能是空的：补一条当前连接，
                    // 这样 selectedPeerId / 已配对标记在设置页里都有对应项。
                    markPeerPaired(
                        hostId,
                        host,
                        Prefs.lanPort,
                        hostName.ifBlank { "Folia（$host）" },
                        hostJson.optString("platform"),
                    )
                }
            }
        }
        remotePermissions = parsePermissions(json)
        remoteCapabilities = parseCapabilities(json)
        remoteStyleRev = json.optInt("styleRev", 0)
        remoteThemeRev = json.optInt("themeRev", 0)

        // 时长在快照顶层（track 里只有标题/歌手/专辑），位置也一样。
        val durationMs = (json.optDouble("duration", 0.0) * 1000).toLong()
        val trackJson = json.optJSONObject("track")
        val track = trackJson?.let {
            val title = it.optString("title")
            val artist = it.optString("artist")
            val trackKey = "lan:" + it.optString("key").ifBlank { "$title|$artist" }
            // 被控端会带当前封面；能直接加载就直接用，拿不到再按歌名/歌手自己搜。
            val remoteCover = it.optString("cover").takeIf { url ->
                url.startsWith("https://") || url.startsWith("http://") || url.startsWith("data:image/")
            }
            val cover = remoteCover ?: CoverRepo.coverFor(title, artist) { url -> MediaRepo.updateExternalCover(trackKey, url) }
            Track(
                // 前缀让局域网曲目和系统媒体会话的 key 不会撞：撞了会误判成「同一首」而不重建。
                key = trackKey,
                title = title,
                artist = artist,
                album = it.optString("album"),
                durationMs = durationMs,
                coverUrl = cover,
                packageName = "lan",
                lookupTitle = title,
            )
        }
        val playing = json.optBoolean("playing", false)
        val positionMs = (json.optDouble("position", 0.0) * 1000).toLong()
        // 被控端的有效主题（有覆盖时就是覆盖后的主题）：接受主题时直接套用。
        lanTheme = json.optJSONObject("theme")?.takeIf { it.length() > 0 }
        // 被控端的歌词样式/背景列表与当前值：接受样式时应用，也可在「被控端样式」里直接改。
        lanStyles = json.optJSONObject("styles")?.takeIf { it.length() > 0 }
        // 音量/静音：联动设置里的音量条回显，拖一下把 volume 命令发回去。
        lanVolume = json.optDouble("volume", 0.0).toFloat().coerceIn(0f, 1f)
        lanMuted = json.optBoolean("muted", false)
        // 远端样式/连接状态变了：原生 StyleSync 负责应用远端、收敛乐观写回、超时回滚并广播全页面。
        runCatching { StyleSync.onRemoteState() }
        /*
         * 谁在放谁说了算：
         *   · 被控端真有歌 → 接管 MediaRepo（手机显示被控端的内容，系统会话暂停轮询）；
         *   · 被控端没歌 / 还没连上 → 交回系统媒体，手机自己的播放器照样能读。
         */
        val hasTrack = track != null && track.title.isNotBlank()
        if (hasTrack) {
            noTrackPolls = 0
            if (!MediaRepo.isExternal()) MediaRepo.setExternalActive(true)
        } else if (MediaRepo.isExternal()) {
            noTrackPolls += 1
            if (noTrackPolls >= NO_TRACK_FALLBACK_POLLS) {
                MediaRepo.setExternalActive(false)
                return
            }
        }
        MediaRepo.applyExternal(
            track.takeIf { it != null && it.title.isNotBlank() },
            playing,
            positionMs,
            durationMs,
        )

        // 队列：状态里只带版本号和条数，正文等真变了再去 /api/queue 取整份。
        val queue = json.optJSONObject("queue")
        val queueVersion = queue?.optInt("rev", -1) ?: -1
        val queueLength = queue?.optInt("length", 0) ?: 0
        if (queueLength > 0 && (queueVersion != lastQueueRev || queueJson == null)) {
            lastQueueRev = queueVersion
            if (!fetchQueue()) lastQueueRev = -1
        }

        // 歌词：默认用被控端歌词；关掉「接受歌词」后完全不拉取、不套用，走本机在线匹配。
        val lyrics = json.optJSONObject("lyrics")
        val lyricsVersion = lyrics?.optInt("rev", -1) ?: -1
        val lyricsLines = lyrics?.optInt("lines", 0) ?: 0
        remoteLyricsLines = lyricsLines
        remoteLyricsKey = lyrics?.optString("key").orEmpty()
        if (!Prefs.lanAcceptLyrics) {
            // 不接受：清掉远端套用记录，避免切回接受时误判「已套用」。
            appliedLyricsTrack = ""
            lastLyricsAttemptTrack = ""
            return
        }
        val currentKey = track?.key.orEmpty()
        // 被控端那份歌词是不是当前这首的：不是就别拿它当「有歌词」，也别为它反复拉。
        val remoteHasCurrent = hasRemoteLyricsFor(currentKey)
        // 换歌（哪怕版本号没变）也要重新取一次歌词；同一首没套上时靠下面的 5 秒自愈，不每帧重拉。
        val lyricStale = remoteHasCurrent &&
            (lyricsVersion != lastLyricsRev ||
                (appliedLyricsTrack != currentKey && lastLyricsAttemptTrack != currentKey))
        /*
         * 自愈：被控端明明有这首的歌词，手机却没在用，就每 5 秒重拉一次。
         */
        val nowMs = SystemClock.elapsedRealtime()
        val notApplied = currentKey.isNotBlank() && remoteHasCurrent &&
            !LyricRepo.remoteApplied(currentKey) &&
            nowMs - lastLyricsFetchAt > LYRICS_RETRY_MS
        if (lyricStale || notApplied) {
            lastLyricsRev = lyricsVersion
            lastLyricsFetchAt = nowMs
            lastLyricsAttemptTrack = currentKey
            if (!fetchLyrics()) lastLyricsRev = -1
        }
    }

    /** 旧端缺 permissions 时：allowControl=false → 写权限全 false；否则全 true（允许配对按 allowPair）。 */
    private fun parsePermissions(json: JSONObject): JSONObject {
        val existing = json.optJSONObject("permissions")
        if (existing != null) return existing
        val allow = json.optBoolean("allowControl", true)
        return JSONObject().apply {
            put("allowTransport", allow)
            put("allowVolume", allow)
            put("allowQueue", allow)
            put("allowLyrics", allow)
            put("allowTheme", allow)
            put("allowStyle", allow)
            put("allowPair", json.optBoolean("allowPair", allow))
        }
    }

    /**
     * 旧端缺 capabilities 时按保守默认：旧模组支持 transport/seek/volume/queue 点歌/打乱/样式写入，
     * 不支持 loop/like，也不支持主题/歌词写入（那是 v2 新增）；新端会带完整 capabilities。
     */
    private fun parseCapabilities(json: JSONObject): JSONObject {
        val existing = json.optJSONObject("capabilities")
        if (existing != null) return existing
        return JSONObject().apply {
            put("transport", true)
            put("seek", true)
            put("volume", true)
            put("loop", false)
            put("like", false)
            put("queuePlayIndex", true)
            put("queueShuffle", true)
            put("styleWrite", true)
            put("themeWrite", false)
            put("lyricsWrite", false)
        }
    }

    /* ------------------------------------------------------------ 歌词 */

    @Volatile private var remoteLyricsLines = 0
    /** 状态里那份歌词的曲目 key；老被控端不写这个字段时留空，按「有歌词就算」。 */
    @Volatile private var remoteLyricsKey = ""

    /**
     * 被控端有没有当前这首的歌词。
     *
     * 只看行数不行：切歌瞬间状态里还是上一首的歌词（行数 > 1），手机就会一直等一份永远不来的
     * 文档；带上 key 才能分清「被控端有这首的歌词」和「被控端还停在上一首」。
     * 关掉「接受歌词」后恒为 false：不等待、不拉取，直接走本机匹配。
     */
    fun hasRemoteLyricsFor(trackKey: String): Boolean {
        if (!Prefs.lanAcceptLyrics) return false
        if (remoteLyricsLines <= 1) return false
        val lyricsKey = remoteLyricsKey.trim()
        if (lyricsKey.isEmpty()) return true
        return trackKey == "lan:$lyricsKey"
    }

    /**
     * 「现在就重拉一次歌词」：轮询线程在 700ms 内会看到版本号被清掉，立刻去取。
     * 歌词被清空/本地匹配抢跑/重新打开接受时，不用干等 5 秒的自愈间隔。
     */
    fun requestLyricsNow() {
        lastLyricsRev = -1
        lastLyricsFetchAt = 0L
        lastLyricsAttemptTrack = ""
    }

    @Volatile private var lastLyricsRev = -1
    /** 上次尝试拉歌词的时间；见自愈重试。 */
    @Volatile private var lastLyricsFetchAt = 0L
    /** 已经成功套用过被控端歌词的曲目 key：换歌后必须重新取，不能只看版本号。 */
    @Volatile private var appliedLyricsTrack = ""
    /** 这一首已经为它尝试过一次拉取：失败后交给 5 秒自愈，别每 700ms 重拉一整份歌词。 */
    @Volatile private var lastLyricsAttemptTrack = ""

    /**
     * 取被控端上正在显示的歌词，交给 LyricRepo。
     *
     * 为什么不用手机自己匹配：被控端那边有原版的歌词源和手动匹配结果，屏幕上是什么这里就是什么，
     * 而且逐字时间直接从宿主拿，不用再猜。只在接受歌词时执行。
     */
    private fun fetchLyrics(): Boolean {
        if (!Prefs.lanAcceptLyrics) return false
        val host = Prefs.lanHost ?: return false
        val token = Prefs.lanToken ?: return false
        val context = appContext ?: return false
        val answer = request("http://$host:${Prefs.lanPort}/api/lyrics", "GET", null, token, LYRICS_TIMEOUT_MS)
        val json = answer.second?.let { runCatching { JSONObject(it) }.getOrNull() } ?: return false
        // 老模组可能不写 key：退回「标题|歌手」，和状态里的兜底 key 保持同一种形状。
        val rawKey = json.optString("key").trim()
            .ifBlank { "${json.optString("title")}|${json.optString("artist")}" }
        val trackKey = "lan:$rawKey"
        val doc: LyricDoc = LyricRepo.parseWireDoc(json, sourceOverride = REMOTE_SOURCE) ?: return false
        if (doc.lines.size < 2) return false
        LyricRepo.applyRemote(context, trackKey, doc)
        // 只有真的套上了才记「这首已经用远端歌词」：否则自愈重试会误以为成功。
        if (LyricRepo.remoteApplied(MediaRepo.current?.key ?: trackKey)) {
            appliedLyricsTrack = MediaRepo.current?.key ?: trackKey
        }
        // 回执：被控端等这个握手，没收到会重推（切歌太快时丢的那份靠它补）。
        ack("lyrics", json.optInt("rev", 0))
        return true
    }

    /** 告诉被控端「这份我收到了」。失败无所谓，被控端超时会自己重推。 */
    private fun ack(kind: String, rev: Int) {
        if (rev <= 0) return
        val host = Prefs.lanHost ?: return
        val token = Prefs.lanToken ?: return
        val body = JSONObject().put("kind", kind).put("rev", rev).toString()
        commandExecutor.execute {
            runCatching {
                request("http://$host:${Prefs.lanPort}/api/ack", "POST", body, token, REQUEST_TIMEOUT_MS)
            }
        }
    }

    @Volatile private var lastQueueRev = -1
    /** 连续多少帧被控端没给曲目；见 applyState 里的防抖。 */
    @Volatile private var noTrackPolls = 0

    /** 队列里一行：绝对位置 + 歌名/歌手 + 当前封面（占位或真图）。 */
    private class QueueRow(val absolute: Int, val title: String, val artist: String) {
        @Volatile var cover: String = ""
        /** 已经拿到真封面（不是占位图）。 */
        @Volatile var resolved: Boolean = false
    }

    @Volatile private var queueRows: List<QueueRow> = emptyList()
    @Volatile private var queueCursor = 0
    private val queueLock = Any()
    /** 换一次队列就 +1，老的补封面线程看到代次变了就自己退出。 */
    @Volatile private var queueCoverGeneration = 0

    /**
     * 取完整队列（只在版本号变化时）。
     *
     * 封面：先全部给本地占位图，再开一条低优先级线程按 4 首/秒 逐行补真图，
     * 每拿到 6 张重建一次队列 JSON——手机上看到的就是「先有图、慢慢变真」。
     */
    private fun fetchQueue(): Boolean {
        val host = Prefs.lanHost ?: return false
        val token = Prefs.lanToken ?: return false
        val answer = request("http://$host:${Prefs.lanPort}/api/queue", "GET", null, token, REQUEST_TIMEOUT_MS)
        val json = answer.second?.let { runCatching { JSONObject(it) }.getOrNull() } ?: return false
        val items = json.optJSONArray("items") ?: JSONArray()
        if (items.length() == 0) return false
        val current = json.optInt("index", -1)
        val rows = ArrayList<QueueRow>(items.length())
        var cursor = 0
        for (position in 0 until items.length()) {
            val item = items.optJSONObject(position) ?: continue
            val absolute = item.optInt("index", position)
            if (absolute == current) cursor = position
            val title = item.optString("title")
            val row = QueueRow(absolute, title, item.optString("artist"))
            // 先塞占位图：队列立即可画，不用等联网。
            val cached = CoverRepo.cachedCover(title, row.artist)
            row.cover = cached ?: CoverRepo.fallbackCover(title)
            row.resolved = cached != null
            rows.add(row)
        }
        synchronized(queueLock) {
            queueRows = rows
            queueCursor = cursor
            rebuildQueueJsonLocked()
        }
        startQueueCoverLoader(rows)
        ack("queue", json.optInt("rev", 0))
        return true
    }

    /** 按队列行重新拼 queueJson；调用方持 queueLock 或本身就是唯一写者。 */
    private fun rebuildQueueJsonLocked() {
        val entries = JSONArray()
        queueRows.forEach { row ->
            entries.put(
                JSONObject().apply {
                    // key 里带的是被控端队列里的绝对位置，点歌时原样发回去。
                    put("key", "lan:${row.absolute}")
                    put("title", row.title)
                    put("artist", row.artist)
                    put("album", "")
                    put("duration", 0L)
                    put("packageName", "lan")
                    put("cover", row.cover)
                },
            )
        }
        queueJson = JSONObject()
            .put("entries", entries)
            .put("cursor", queueCursor)
        queueRev += 1
    }

    /**
     * 逐行补真封面。限速 4 首/秒、每份队列最多查 MAX_COVER_LOOKUPS 首；换队列/断开时代次变了就停。
     */
    private fun startQueueCoverLoader(rows: List<QueueRow>) {
        val generation = ++queueCoverGeneration
        Thread({
            var resolved = 0
            var checked = 0
            var dirty = false
            for (row in rows) {
                if (generation != queueCoverGeneration || !running.get()) return@Thread
                if (row.resolved) continue
                if (checked >= MAX_COVER_LOOKUPS) break
                checked += 1
                val url = runCatching { CoverRepo.lookup(row.title, row.artist) }.getOrNull()
                if (url != null && generation == queueCoverGeneration) {
                    row.cover = url
                    row.resolved = true
                    resolved += 1
                    dirty = true
                }
                // 攒几首再推一次，避免每秒几十次状态重绘。
                if (dirty && resolved % 6 == 0) {
                    synchronized(queueLock) { if (generation == queueCoverGeneration) rebuildQueueJsonLocked() }
                    dirty = false
                }
                sleep(250L)
            }
            if (dirty && generation == queueCoverGeneration) {
                synchronized(queueLock) { if (generation == queueCoverGeneration) rebuildQueueJsonLocked() }
            }
        }, "lan-queue-covers").apply {
            isDaemon = true
            start()
        }
    }

    /* ------------------------------------------------------------ 权限 / 能力 */

    /**
     * 本地权限校验：远程 permissions 里关掉的项直接拒绝并写 error，命令不发出去。
     * 服务端仍会再校验一遍（403）；这里只是让界面即时得到反馈、少一次无效请求。
     */
    private fun hasPermission(key: String): Boolean = remotePermissions?.optBoolean(key, true) ?: true

    private fun hasCapability(key: String): Boolean = remoteCapabilities?.optBoolean(key, true) ?: true

    private fun permissionMessage(permission: String): String = when (permission) {
        "transport" -> "对方未开放播放控制权限"
        "volume" -> "对方未开放音量控制权限"
        "queue" -> "对方未开放队列控制权限"
        "lyrics" -> "对方未开放歌词回写权限"
        "theme" -> "对方未开放主题修改权限"
        "style" -> "对方未开放样式修改权限"
        else -> "对方未开放该操作权限"
    }

    /** 命令归属的权限组。 */
    private fun permissionFor(cmd: String): String? = when (cmd) {
        "play", "pause", "toggle", "next", "prev", "seek", "seekLyric", "loop", "like" -> "transport"
        "volume", "mute" -> "volume"
        "playIndex", "shuffle" -> "queue"
        "setLyrics", "clearLyrics" -> "lyrics"
        "setTheme" -> "theme"
        "setStyle", "setBackground", "setIntensity", "setTuning", "resetStyle", "applyStyle" -> "style"
        else -> null
    }

    private fun allowKeyFor(permission: String): String = "allow" + permission.replaceFirstChar { it.uppercase() }

    /* ------------------------------------------------------------ 控制 */

    fun control(action: String, seekMs: Long = -1) {
        val mapped = when (action) {
            "prev", "next", "toggle", "play", "pause" -> action
            "seek" -> if (seekMs >= 0) "seek" else return
            else -> return
        }
        if (!hasPermission("allowTransport")) {
            error = permissionMessage("transport")
            return
        }
        if (mapped == "seek") {
            if (!hasCapability("seek")) {
                error = "对方不支持进度跳转"
                return
            }
            command(mapped, seekMs / 1000.0)
            return
        }
        command(mapped, null)
    }

    fun selectQueueItem(key: String): Boolean {
        if (!hasPermission("allowQueue")) {
            error = permissionMessage("queue")
            return false
        }
        if (!hasCapability("queuePlayIndex")) {
            error = "对方不支持从队列点歌"
            return false
        }
        val index = key.removePrefix("lan:").toIntOrNull() ?: return false
        return command("playIndex", index)
    }

    fun shuffle(): Boolean {
        if (!hasPermission("allowQueue")) {
            error = permissionMessage("queue")
            return false
        }
        if (!hasCapability("queueShuffle")) {
            error = "对方不支持打乱队列"
            return false
        }
        return command("shuffle", null)
    }

    fun setVolume(value: Float) {
        if (!hasPermission("allowVolume")) {
            error = permissionMessage("volume")
            return
        }
        command("volume", value.coerceIn(0f, 1f))
    }

    fun setMuted(muted: Boolean) {
        if (!hasPermission("allowVolume")) {
            error = permissionMessage("volume")
            return
        }
        command("mute", muted)
    }

    /* ------------------------------------------------------------ 样式（显式改被控端） */

    /** 让被控端切歌词样式；id 来自 stylesJson 的 modes。 */
    fun setStyle(id: String) {
        if (id.isBlank()) return
        if (!styleWritable()) return
        command("setStyle", id)
    }

    /** 让被控端切背景；id 来自 stylesJson 的 backgrounds。 */
    fun setBackground(id: String) {
        if (id.isBlank()) return
        if (!styleWritable()) return
        command("setBackground", id)
    }

    /** 让被控端改动画强度：calm / normal / chaotic。 */
    fun setIntensity(value: String) {
        if (value.isBlank()) return
        if (!styleWritable()) return
        command("setIntensity", value)
    }

    /** 改被控端当前样式的一项或几项参数；patchJson 是 {key: value}。 */
    fun setTuning(mode: String, patchJson: String) {
        if (mode.isBlank()) return
        val patch = runCatching { JSONObject(patchJson) }.getOrNull() ?: return
        if (patch.length() == 0) return
        if (!styleWritable()) return
        command("setTuning", JSONObject().put("mode", mode).put("patch", patch))
    }

    /** 被控端当前样式的参数恢复默认（内置样式写回 defaultValue），动画强度回「标准」。 */
    fun resetStyle() {
        if (!styleWritable()) return
        command("resetStyle", null)
    }

    private fun styleWritable(): Boolean {
        if (!hasPermission("allowStyle")) {
            error = permissionMessage("style")
            return false
        }
        if (!hasCapability("styleWrite")) {
            error = "对方不支持样式回写"
            return false
        }
        return true
    }

    /** 控制端现在能不能改被控端样式（权限 allowStyle + 能力 styleWrite）；StyleSync 用它决定写回还是回滚。 */
    fun canWriteStyle(): Boolean = hasPermission("allowStyle") && hasCapability("styleWrite")

    /**
     * 控制端：把「控制端本机当前样式」或被控端样式修改合并成 applyStyle 发给被控端。
     *
     * json 接受两种形状：{mode?,background?,intensity?,tuning?{key:value}}（推荐，applyStyle 的 value）
     * 或完整 styles 对象（含 tuningValues，自动映射成 tuning）。只带非空字段；未知字段忽略。
     */
    fun applyStyle(json: String) {
        applyStyleChecked(json)
    }

    /**
     * 同 applyStyle，但返回是否真的进了命令线程（供原生 StyleSync 判断乐观写回还是立刻回滚）。
     * 权限/能力/数据不合法时写 error 并返回 false。
     */
    fun applyStyleChecked(json: String, onResult: ((Boolean) -> Unit)? = null): Boolean {
        val obj = runCatching { JSONObject(json) }.getOrNull() ?: run {
            error = "样式数据无效"
            onResult?.invoke(false)
            return false
        }
        val patch = JSONObject()
        obj.optString("mode").trim().takeIf { it.isNotEmpty() }?.let { patch.put("mode", it) }
        obj.optString("background").trim().takeIf { it.isNotEmpty() }?.let { patch.put("background", it) }
        obj.optString("intensity").trim().takeIf { it.isNotEmpty() }?.let { patch.put("intensity", it) }
        val tuning = obj.optJSONObject("tuning") ?: obj.optJSONObject("tuningValues")
        if (tuning != null && tuning.length() > 0) patch.put("tuning", tuning)
        if (patch.length() == 0) {
            error = "样式数据里没有可应用字段"
            onResult?.invoke(false)
            return false
        }
        if (!styleWritable()) {
            onResult?.invoke(false)
            return false
        }
        return command("applyStyle", patch, onResult)
    }

    /* ------------------------------------------------------------ 主题 / 歌词回写 */

    /**
     * 控制端：用本机主题覆盖被控端（setTheme，flat theme）。
     * json 为 flat theme（{name,accentColor,primaryColor,secondaryColor,backgroundColor,isDaylight,wordColors}），
     * 也兼容 {theme:{...}} 包裹。只保留已知字段。
     */
    fun pushTheme(json: String) {
        if (!hasPermission("allowTheme")) {
            error = permissionMessage("theme")
            return
        }
        if (!hasCapability("themeWrite")) {
            error = "对方不支持主题回写"
            return
        }
        val obj = runCatching { JSONObject(json) }.getOrNull() ?: run {
            error = "主题数据无效"
            return
        }
        val source = obj.optJSONObject("theme")?.takeIf { it.length() > 0 } ?: obj
        val flat = JSONObject()
        listOf(
            "name", "accentColor", "primaryColor", "secondaryColor", "backgroundColor",
            "isDaylight", "wordColors",
        ).forEach { key ->
            if (source.has(key) && !source.isNull(key)) {
                val raw = source.opt(key)
                if (key == "wordColors" && raw !is JSONArray) return@forEach
                if (raw != null) flat.put(key, raw)
            }
        }
        if (flat.length() == 0) {
            error = "主题里没有可识别字段"
            return
        }
        command("setTheme", flat)
    }

    /**
     * 控制端：把本机当前歌词显式同步到被控端（setLyrics，覆盖被控端当前歌词，直到被控端本机换歌词）。
     * 返回 JSON 字符串：{"ok":true} 已发出；{"ok":false,"error":"..."} 没发（未连接/无权限/本机无歌词）。
     * 服务端拒绝（403/409）会异步写进 state.lan.error。
     */
    fun pushLyrics(): String {
        fun fail(message: String): String {
            error = message
            return JSONObject().put("ok", false).put("error", message).toString()
        }
        if (!connected) return fail("还没连上被控端")
        if (!hasPermission("allowLyrics")) return fail(permissionMessage("lyrics"))
        if (!hasCapability("lyricsWrite")) return fail("对方不支持歌词回写")
        val doc = LyricRepo.doc
        if (doc == null || doc.lines.size < 2) return fail("本机当前没有可推送的歌词")
        if (doc.source == REMOTE_SOURCE) return fail("当前歌词来自被控端，无需回写")
        val wire = LyricRepo.wireDocJson()
        if ((wire.optJSONArray("lines")?.length() ?: 0) < 2) return fail("本机当前没有可推送的歌词")
        if (!command("setLyrics", wire)) return fail("还没连上被控端")
        return JSONObject().put("ok", true).toString()
    }

    /* ------------------------------------------------------------ 命令通道 */

    private fun command(cmd: String, value: Any?, onResult: ((Boolean) -> Unit)? = null): Boolean {
        val host = Prefs.lanHost?.takeIf { it.isNotBlank() } ?: return false
        val token = Prefs.lanToken?.takeIf { it.isNotBlank() } ?: return false
        val permission = permissionFor(cmd)
        if (permission != null && !hasPermission(allowKeyFor(permission))) {
            error = permissionMessage(permission)
            return false
        }
        val body = JSONObject().apply {
            put("cmd", cmd)
            if (value != null) put("value", value)
        }.toString()
        commandExecutor.execute {
            val answer = request("http://$host:${Prefs.lanPort}/api/cmd", "POST", body, token, REQUEST_TIMEOUT_MS)
            if (answer.first == 200) {
                // 命令成功：清掉之前被拒/连接类提示，再立刻刷一帧（按下按钮到画面变化不等 700ms）。
                error = null
                pollOnce()
                runCatching { onResult?.invoke(true) }
            } else if (answer.first == 401) {
                Prefs.lanToken = null
                connected = false
                error = "配对失效，请重新扫码"
                markAllPeersUnpaired()
                runCatching { StyleSync.onRemoteState() }
                runCatching { onResult?.invoke(false) }
            } else {
                error = commandError(answer.first, answer.second)
                runCatching { onResult?.invoke(false) }
            }
        }
        return true
    }

    private fun commandError(code: Int, body: String?): String {
        val json = body?.let { runCatching { JSONObject(it) }.getOrNull() }
        return when (code) {
            403 -> {
                val permission = json?.optString("permission").orEmpty()
                if (permission.isNotBlank()) permissionMessage(permission) else "对方拒绝操作（无权限）"
            }
            409 -> "对方不支持该操作"
            400 -> "命令参数有误"
            else -> "对方拒绝操作（$code）"
        }
    }

    /* ------------------------------------------------------------ HTTP */

    /**
     * 一次最简单的 HTTP 请求：返回 (状态码, 正文)，连不上时状态码是 0。
     *
     * 不复用 util.Http 是因为这里要区分 401 和「连不上」——前者说明配对失效，
     * 后者只是被控端关了，两件事界面要说不同的话。
     */
    private fun request(
        url: String,
        method: String,
        body: String?,
        token: String?,
        timeoutMs: Int,
    ): Pair<Int, String?> {
        var connection: HttpURLConnection? = null
        return try {
            connection = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = method
                connectTimeout = timeoutMs
                readTimeout = timeoutMs
                instanceFollowRedirects = false
                setRequestProperty("Accept", "application/json")
                if (token != null) setRequestProperty("x-folia-token", token)
                if (body != null) {
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                    outputStream.use { it.write(body.toByteArray()) }
                }
            }
            val code = connection.responseCode
            val stream = if (code in 200..299) connection.inputStream else connection.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() }
            code to text
        } catch (_: Exception) {
            0 to null
        } finally {
            connection?.disconnect()
        }
    }

    /** 扫描专用 ping：区分「连接被拒绝」（快，继续试下一个端口）和「超时」（地址不在线，放弃）。 */
    private fun httpPing(host: String, port: Int, timeoutMs: Int): PingResult {
        var connection: HttpURLConnection? = null
        return try {
            connection = (URL("http://$host:$port/api/ping").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = timeoutMs
                readTimeout = timeoutMs
                instanceFollowRedirects = false
                setRequestProperty("Accept", "application/json")
            }
            val code = connection.responseCode
            val stream = if (code in 200..299) connection.inputStream else connection.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() }
            PingResult(code, text, false)
        } catch (_: SocketTimeoutException) {
            PingResult(0, null, true)
        } catch (_: Exception) {
            PingResult(0, null, false)
        } finally {
            connection?.disconnect()
        }
    }

    private fun sleep(ms: Long) {
        try {
            Thread.sleep(ms)
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
        }
    }
}
