package com.folialite.lan

import android.os.SystemClock
import com.folialite.LockScreenActivity
import com.folialite.MainActivity
import com.folialite.Prefs
import com.folialite.overlay.OverlayService
import com.folialite.remote.RemoteWindowService
import org.json.JSONArray
import org.json.JSONObject

/**
 * 原生样式/主题同步中枢（task-10）。
 *
 * 背景：样式参数（mode/background/intensity/tuning）原来只存在各 WebView 自己的 zustand store 里，
 * 跨页面靠 localStorage(SettingsStore) 落盘但互不通知；LAN 样式同步则由每个页面各跑一份 useLanSync
 * 完成。结果：
 *   · 控制端在悬浮窗/妙控窗改样式时，OverlayBridge 没有 LAN 写回方法 → 被控端不动、超时回弹；
 *   · 被控端宿主代理只在主界面跑，主界面后台被冻结 / 其它页面改动都推不到 LanHost；
 *   · 多页面各自回滚/应用，表现不一致。
 *
 * 现在由这个 Kotlin 单例持有「权威本地样式 + 样式目录 + 本机主题」：
 *   · 任一页面通过 styleSyncReport 上报本地改动（origin=local）或应用原生广播后的真实结果（origin=applied）；
 *   · 原生负责跨 WebView 广播（main / overlay / remote / lock）与页面恢复时的 pull/hello 兜底；
 *   · 被控端：本地样式/主题变化直接 push 给 LanHost；控制端样式命令由原生合并/校验后应用并广播；
 *   · 控制端：接受样式时保存快照、远端样式全页面应用、任一页面本地改动由原生 diff 回写（乐观广播）、
 *     失败/超时全页面一致回滚；关闭接受/断开/切角色恢复快照；
 *   · device（KT 版）同样本地 canonical + 跨页面同步。
 *
 * 兼容：旧 web bundle 没有 styleSync 方法 → 不会有任何上报（[localStyle] 一直为空）→
 * LanHost 命令仍入旧队列由旧主界面宿主代理处理；同时 OverlayBridge 补了 LAN 方法，旧页面也能写回。
 */
object StyleSync {
    private const val PENDING_TIMEOUT_MS = 2_200L
    private const val APPLIED_ECHO_GUARD_MS = 800L

    private val lock = Any()

    private var initialized = false

    /** 本机权威样式：{mode, background, intensity, tuning{}}。 */
    private var localStyle: JSONObject? = null

    /** 本机样式目录：{modes:[...], backgrounds:[...]}（来自页面 buildHostStyles）。 */
    private var catalog: JSONObject? = null

    /** 当前模式的可调参数默认值（resetStyle 用）与它对应的模式。 */
    private var tuningDefaults: JSONObject? = null
    private var tuningDefaultsMode: String = ""

    /** 本机主题（flat，供被控端 LAN 推送）。 */
    private var localThemeFlat: JSONObject? = null

    /** 控制端接受样式时的本机快照（进入接受时保存；离开时恢复）。 */
    private var snapshot: JSONObject? = null
    private var acceptedActive: Boolean = false

    /** 控制端乐观写回：等待被控端 state 收敛的本地样式。 */
    private class Pending(val style: JSONObject, val base: JSONObject?, val at: Long, val seq: Int)
    private var pending: Pending? = null
    /** 控制端样式写回序号：命令线程回调只认最新一次写回，避免旧结果盖掉新改动。 */
    private var styleCommandSeq: Int = 0

    /** 当前生效样式（可能是远端 / 快照 / 乐观本地 / 回滚目标）与来源。 */
    private var effective: JSONObject? = null
    private var effectiveSource: String = "local"

    /** 被控端最近一次远端样式（控制端用：diff 基线/回滚目标）。 */
    private var lastRemote: JSONObject? = null
    private var lastRemoteStyleRev: Int = -1

    /** 生效样式版本号：每次内容变化并（广播/被 hello 读取）时 +1。 */
    private var rev: Int = 0
    private var lastBroadcastKey: String = ""

    /** 被控端命令：等待页面 applied 修正（模式切换后 tuning 以页面 registry 为准）。 */
    private var awaitingApplied: Boolean = false
    private var appliedAccepted: Boolean = false

    /** 最近一次推给 LanHost 的内容指纹，避免每次 hello 重复 push（LanHost 内部也会比内容）。 */
    private var lastPublishedHostKey: String = ""

    /* ------------------------------------------------------------ 小工具 */

    private fun normalizeIntensity(value: String?): String = when (value) {
        "calm" -> "calm"
        "chaotic" -> "chaotic"
        else -> "normal"
    }

    private fun cloneJson(value: JSONObject?): JSONObject? =
        value?.let { runCatching { JSONObject(it.toString()) }.getOrNull() }

    private fun cloneTuning(value: JSONObject?): JSONObject = cloneJson(value) ?: JSONObject()

    private fun cloneStyle(value: JSONObject): JSONObject = JSONObject().apply {
        put("mode", value.optString("mode"))
        put("background", value.optString("background"))
        put("intensity", normalizeIntensity(value.optString("intensity")))
        put("tuning", cloneTuning(value.optJSONObject("tuning")))
    }

    private fun normalizeStyle(obj: JSONObject): JSONObject = JSONObject().apply {
        put("mode", obj.optString("mode"))
        put("background", obj.optString("background"))
        put("intensity", normalizeIntensity(obj.optString("intensity")))
        put("tuning", cloneTuning(obj.optJSONObject("tuning") ?: obj.optJSONObject("tuningValues")))
    }

    private fun styleFromLanStyles(styles: JSONObject): JSONObject = JSONObject().apply {
        put("mode", styles.optString("mode"))
        put("background", styles.optString("background"))
        put("intensity", normalizeIntensity(styles.optString("intensity")))
        put("tuning", cloneTuning(styles.optJSONObject("tuningValues")))
    }

    /** 线上/广播形状：{mode, background, intensity, tuningValues}。 */
    private fun payloadStyles(style: JSONObject): JSONObject = JSONObject().apply {
        put("mode", style.optString("mode"))
        put("background", style.optString("background"))
        put("intensity", normalizeIntensity(style.optString("intensity")))
        put("tuningValues", cloneTuning(style.optJSONObject("tuning")))
    }

    /** 稳定的值指纹：对象键排序，数字整数化，避免 JSON 键顺序/1 vs 1.0 造成误判。 */
    private fun canonicalValue(value: Any?): String = when (value) {
        null, JSONObject.NULL -> "null"
        is JSONObject -> {
            val keys = value.keys().asSequence().toList().sorted()
            keys.joinToString(",", "{", "}") { key -> JSONObject.quote(key) + ":" + canonicalValue(value.opt(key)) }
        }
        is JSONArray -> (0 until value.length()).joinToString(",", "[", "]") { canonicalValue(value.opt(it)) }
        is String -> JSONObject.quote(value)
        is Number -> {
            val d = value.toDouble()
            if (d.isFinite() && d == d.toLong().toDouble()) d.toLong().toString() else d.toString()
        }
        is Boolean -> value.toString()
        else -> JSONObject.quote(value.toString())
    }

    private fun styleKey(style: JSONObject): String = buildString {
        append(style.optString("mode")).append('\u0001')
        append(style.optString("background")).append('\u0001')
        append(normalizeIntensity(style.optString("intensity"))).append('\u0001')
        append(canonicalValue(style.optJSONObject("tuning") ?: JSONObject()))
    }

    private fun tuningKey(tuning: JSONObject?): String = canonicalValue(tuning ?: JSONObject())

    private fun catalogHasModeLocked(mode: String): Boolean {
        val modes = catalog?.optJSONArray("modes") ?: return false
        for (index in 0 until modes.length()) {
            if (modes.optJSONObject(index)?.optString("id") == mode) return true
        }
        return false
    }

    private fun catalogHasBackgroundLocked(id: String): Boolean {
        val backgrounds = catalog?.optJSONArray("backgrounds") ?: return false
        for (index in 0 until backgrounds.length()) {
            if (backgrounds.optJSONObject(index)?.optString("id") == id) return true
        }
        return false
    }

    private fun hasCatalogModesLocked(): Boolean = (catalog?.optJSONArray("modes")?.length() ?: 0) > 0

    private fun hasTuningDefaultsForLocked(mode: String): Boolean =
        tuningDefaults != null && tuningDefaultsMode == mode

    /* ------------------------------------------------------------ 初始化 / 持久化 */

    private fun ensureInitLocked() {
        if (initialized) return
        initialized = true
        val stored = runCatching { JSONObject(Prefs.styleSyncStateJson) }.getOrNull()
        stored?.optJSONObject("local")?.let { localStyle = cloneStyle(it) }
        stored?.optJSONObject("catalog")?.let { catalog = cloneJson(it) }
        stored?.optJSONObject("tuningDefaults")?.let {
            tuningDefaults = cloneJson(it)
            tuningDefaultsMode = stored.optString("tuningDefaultsMode")
        }
        stored?.optJSONObject("theme")?.let { localThemeFlat = cloneJson(it) }
        if (localThemeFlat == null) localThemeFlat = flatThemeFromSerialized(Prefs.activeThemeJson)
        if (localStyle != null) {
            effective = cloneStyle(localStyle!!)
            effectiveSource = "local"
        }
    }

    private fun persistLocked() {
        val obj = JSONObject()
        localStyle?.let { obj.put("local", it) }
        catalog?.let { obj.put("catalog", it) }
        tuningDefaults?.let {
            obj.put("tuningDefaults", it)
            obj.put("tuningDefaultsMode", tuningDefaultsMode)
        }
        localThemeFlat?.let { obj.put("theme", it) }
        runCatching { Prefs.styleSyncStateJson = obj.toString() }
    }

    private fun flatThemeFromSerialized(raw: String?): JSONObject? {
        if (raw.isNullOrBlank()) return null
        val obj = runCatching { JSONObject(raw) }.getOrNull() ?: return null
        val source = obj.optJSONObject("dual")?.optJSONObject("dark")
            ?: obj.optJSONObject("dark")
            ?: obj
        val flat = JSONObject()
        listOf("name", "accentColor", "primaryColor", "secondaryColor", "backgroundColor").forEach { key ->
            source.optString(key).takeIf { it.isNotBlank() }?.let { flat.put(key, it) }
        }
        if (source.has("isDaylight")) flat.put("isDaylight", source.optBoolean("isDaylight", false))
        source.optJSONArray("wordColors")?.takeIf { it.length() > 0 }?.let { flat.put("wordColors", it) }
        return if (flat.length() == 0) null else flat
    }

    /* ------------------------------------------------------------ 广播 / 推送 */

    private fun sendScript(script: String) {
        runCatching { MainActivity.evaluateJsGlobal(script) }
        runCatching { OverlayService.evaluateJs(script) }
        runCatching { RemoteWindowService.evaluateJs(script) }
        runCatching { LockScreenActivity.evaluateJs(script) }
        runCatching { com.folialite.wallpaper.FoliaWallpaperService.evaluateJs(script) }
    }

    private fun broadcastApplyLocked(style: JSONObject, source: String) {
        val payload = JSONObject().apply {
            put("rev", rev)
            put("role", Prefs.lanTarget)
            put("acceptStyle", Prefs.lanAcceptStyle)
            put("source", source)
            put("styles", payloadStyles(style))
        }
        sendScript("window.__foliaStyleSyncApply&&window.__foliaStyleSyncApply(${payload.toString()})")
    }

    /** 让所有页面主动拉一次 styleSyncHello（onResume / 悬浮窗、妙控窗、锁屏恢复时调用）。 */
    fun broadcastPull() {
        sendScript("window.__foliaStyleSyncPull&&window.__foliaStyleSyncPull()")
    }

    /** 当前是否已经拿到任一页面的样式（旧 web bundle 永远为 false → 走旧兼容路径）。 */
    fun isReady(): Boolean = synchronized(lock) {
        ensureInitLocked()
        localStyle != null
    }

    /** 被控端是否可以由原生直接处理样式命令（需要样式目录校验 mode/background）。 */
    fun canHandleHostCommands(): Boolean = synchronized(lock) {
        ensureInitLocked()
        canHandleHostCommandsLocked()
    }

    private fun canHandleHostCommandsLocked(): Boolean = localStyle != null && hasCatalogModesLocked()

    /** 被控端当前样式（catalog + 当前值），与 LanHost 的 styles 同形；无数据时返回 null。 */
    private fun hostStylesLocked(): JSONObject {
        val style = localStyle ?: return JSONObject().apply {
            put("mode", "")
            put("modes", JSONArray())
            put("background", "")
            put("backgrounds", JSONArray())
            put("intensity", "")
            put("tuningValues", JSONObject())
        }
        val cat = catalog
        return JSONObject().apply {
            put("mode", style.optString("mode"))
            put("modes", cat?.optJSONArray("modes") ?: JSONArray())
            put("background", style.optString("background"))
            put("backgrounds", cat?.optJSONArray("backgrounds") ?: JSONArray())
            put("intensity", normalizeIntensity(style.optString("intensity")))
            put("tuningValues", cloneTuning(style.optJSONObject("tuning")))
        }
    }

    private fun publishHostLocked() {
        if (Prefs.lanTarget != "host" || !LanHost.isRunning()) return
        val style = localStyle
        val theme = localThemeFlat
        if (style == null && theme == null) return
        val payload = JSONObject()
        var key = ""
        if (style != null) {
            val styles = hostStylesLocked()
            payload.put("styles", styles)
            key += canonicalValue(styles)
        }
        if (theme != null) {
            payload.put("theme", theme)
            key += "\u0001" + canonicalValue(theme)
        }
        if (key == lastPublishedHostKey) return
        lastPublishedHostKey = key
        runCatching { LanHost.push(payload.toString()) }
    }

    private fun publishHostThemeLocked() {
        if (Prefs.lanTarget != "host" || !LanHost.isRunning()) return
        val theme = localThemeFlat ?: return
        runCatching { LanHost.push(JSONObject().put("theme", theme).toString()) }
    }

    /* ------------------------------------------------------------ 生效样式计算 */

    private fun applyEffectiveLocked(style: JSONObject, source: String, force: Boolean) {
        val cloned = cloneStyle(style)
        effective = cloned
        effectiveSource = source
        val key = styleKey(cloned)
        if (force || key != lastBroadcastKey) {
            lastBroadcastKey = key
            rev += 1
            broadcastApplyLocked(cloned, source)
        }
    }

    private fun rollbackLocked() {
        pending = null
        val target = lastRemote ?: localStyle
        if (target != null) {
            // 强制广播：改了本机样式的那个页面必须被明确告知回滚，哪怕内容和上次广播相同。
            applyEffectiveLocked(target, "rollback", force = true)
        } else {
            effective = null
            effectiveSource = "rollback"
        }
    }

    /**
     * 控制端 applyStyle 命令线程的完成回调：
     *   · 失败（403/409/401/网络）：立刻全页面回滚到最近远端样式（不等超时）；
     *   · 成功：命令线程随后已 pollOnce，若远端样式已变化，syncStateLocked 已把 pending 清掉；
     *     若远端仍没变，说明被控端忽略了差异字段/无实际变化 → 以被控端实际样式为准收敛并广播。
     */
    private fun onStyleCommandResult(seq: Int, ok: Boolean) {
        synchronized(lock) {
            ensureInitLocked()
            if (seq != styleCommandSeq) return
            val current = pending ?: return
            if (current.seq != seq) return
            if (ok) {
                pending = null
                val target = lastRemote ?: localStyle
                if (target != null) {
                    applyEffectiveLocked(target, "rollback", force = true)
                } else {
                    effective = null
                    effectiveSource = "rollback"
                }
            } else {
                rollbackLocked()
            }
        }
    }

    /**
     * 根据角色 / 连接 / 接受开关 / 远端样式，收敛出当前生效样式并处理：
     * 进入/离开接受样式（快照）、远端变化、乐观写回成功/超时回滚。
     */
    private fun syncStateLocked() {
        val role = Prefs.lanTarget
        val accepted = role == "control" && Prefs.lanAcceptStyle && LanLink.connected
        val remote = LanLink.stylesJson()?.takeIf { it.length() > 0 }?.let { styleFromLanStyles(it) }
        val remoteRev = LanLink.styleRev()
        val now = SystemClock.elapsedRealtime()

        if (accepted && !acceptedActive) {
            // 进入「接受样式」：保存本机快照，应用被控端当前样式（若已有）。
            snapshot = localStyle?.let { cloneStyle(it) }
            acceptedActive = true
            pending = null
            lastRemote = remote?.let { cloneStyle(it) }
            lastRemoteStyleRev = remoteRev
            if (remote != null) {
                applyEffectiveLocked(remote, "remote", force = true)
            } else if (effective == null && localStyle != null) {
                applyEffectiveLocked(localStyle!!, "local", force = false)
            }
            persistLocked()
        } else if (!accepted && acceptedActive) {
            // 离开「接受样式」（关闭接受 / 断开 / 切角色）：恢复本机快照并全页面广播。
            acceptedActive = false
            pending = null
            val restored = snapshot
            snapshot = null
            if (restored != null) localStyle = cloneStyle(restored)
            lastRemote = null
            lastRemoteStyleRev = -1
            if (localStyle != null) {
                applyEffectiveLocked(localStyle!!, "snapshot", force = true)
            }
            persistLocked()
        } else if (accepted) {
            val remoteChanged = remote != null &&
                (lastRemote == null || styleKey(remote) != styleKey(lastRemote!!) || remoteRev != lastRemoteStyleRev)
            if (remote != null) {
                lastRemote = cloneStyle(remote)
                lastRemoteStyleRev = remoteRev
            }
            val currentPending = pending
            if (currentPending != null) {
                if (remoteChanged && remote != null) {
                    // 被控端已收敛：以它实际生效的样式为准（可能和乐观样式有细微差异，如被忽略的字段）。
                    pending = null
                    val key = styleKey(remote)
                    if (key != lastBroadcastKey) {
                        applyEffectiveLocked(remote, "remote", force = true)
                    } else {
                        effective = cloneStyle(remote)
                        effectiveSource = "remote"
                    }
                } else if (now - currentPending.at > PENDING_TIMEOUT_MS) {
                    // 超时没等到被控端变化：全页面回滚到最近一次远端样式（没有就回本机快照/当前值）。
                    pending = null
                    val target = lastRemote ?: localStyle
                    if (target != null) {
                        applyEffectiveLocked(target, "rollback", force = true)
                    } else {
                        effective = null
                        effectiveSource = "rollback"
                    }
                } else if (effective == null) {
                    applyEffectiveLocked(currentPending.style, "local", force = true)
                }
            } else if (remote != null) {
                val eff = effective
                if (eff == null || styleKey(remote) != styleKey(eff)) {
                    applyEffectiveLocked(remote, "remote", force = true)
                } else {
                    effective = cloneStyle(remote)
                    effectiveSource = "remote"
                }
            } else if (effective == null && localStyle != null) {
                applyEffectiveLocked(localStyle!!, "local", force = false)
            }
        } else {
            pending = null
            val local = localStyle
            if (local != null) {
                val eff = effective
                if (eff == null || styleKey(eff) != styleKey(local)) {
                    applyEffectiveLocked(local, "local", force = true)
                } else {
                    effectiveSource = "local"
                }
            }
        }

        if (role == "host") publishHostLocked()
    }

    /* ------------------------------------------------------------ 页面 → 原生 上报 */

    /**
     * 页面通过 bridge.styleSyncReport(json) 上报样式。json 形状：
     * {origin:"local"|"applied", mode, background, intensity, tuning:{}, tuningDefaults:{},
     *  catalog:{modes:[...], backgrounds:[...]}}
     *
     * origin=local：用户/本页 store 改动；origin=applied：应用了原生广播/hello 后的实际 store 快照。
     */
    fun onLocalReport(json: String) {
        val obj = runCatching { JSONObject(json) }.getOrNull() ?: return
        val origin = obj.optString("origin").ifBlank { "local" }
        val style = normalizeStyle(obj)
        val defaults = obj.optJSONObject("tuningDefaults")
        val catalogIn = obj.optJSONObject("catalog")
        var drain = false

        synchronized(lock) {
            ensureInitLocked()
            val oldCatKey = catalog?.let { canonicalValue(it) } ?: ""
            if (catalogIn != null) {
                val modes = catalogIn.optJSONArray("modes")
                if (modes != null && modes.length() > 0) {
                    catalog = JSONObject().apply {
                        put("modes", modes)
                        put("backgrounds", catalogIn.optJSONArray("backgrounds") ?: JSONArray())
                    }
                }
            }
            val catChanged = (catalog?.let { canonicalValue(it) } ?: "") != oldCatKey
            if (defaults != null) {
                tuningDefaults = cloneJson(defaults)
                tuningDefaultsMode = style.optString("mode")
            }
            val wasReady = localStyle != null
            val role = Prefs.lanTarget
            val accepted = role == "control" && Prefs.lanAcceptStyle && LanLink.connected
            val now = SystemClock.elapsedRealtime()

            // 先按当前角色/接受开关/远端状态收敛一次（进入/离开接受样式、远端变化、超时回滚）。
            syncStateLocked()

            if (origin == "applied") {
                if (role == "host") {
                    if (localStyle == null) {
                        // 兜底：未就绪时页面应报 local；真收到 applied 也当种子。
                        localStyle = cloneStyle(style)
                        effective = cloneStyle(style)
                        effectiveSource = "applied"
                        persistLocked()
                        publishHostLocked()
                        drain = true
                    } else if (awaitingApplied && !appliedAccepted) {
                        // 被控端命令应用后的真实结果修正：只修正「当前模式下的 tuning」
                        // （模式切换后新模式的参数以页面 registry 为准）。mode/background/intensity
                        // 已由原生按 catalog 校验；页面缺模组跳过（上报的 mode 不对）时忽略它的结果，
                        // 等一个认识该模式的页面来修正，不拿旧值把 authoritative 模式盖回去。
                        val current = localStyle
                        if (current != null) {
                            val reportedMode = style.optString("mode")
                            if (reportedMode == current.optString("mode")) {
                                appliedAccepted = true
                                awaitingApplied = false
                                val reportedTuning = cloneTuning(style.optJSONObject("tuning"))
                                if (tuningKey(reportedTuning) != tuningKey(current.optJSONObject("tuning"))) {
                                    val corrected = cloneStyle(current)
                                    corrected.put("tuning", reportedTuning)
                                    localStyle = corrected
                                    effective = cloneStyle(corrected)
                                    effectiveSource = "applied"
                                    val key = styleKey(corrected)
                                    if (key != lastBroadcastKey) {
                                        lastBroadcastKey = key
                                        rev += 1
                                        broadcastApplyLocked(corrected, "applied")
                                    }
                                    persistLocked()
                                    publishHostLocked()
                                }
                            }
                        }
                    }
                    if (catChanged) publishHostLocked()
                } else if (localStyle == null) {
                    // 兜底：非 host 首次收到 applied（未就绪）也当种子。
                    localStyle = cloneStyle(style)
                    effective = cloneStyle(style)
                    effectiveSource = "applied"
                    persistLocked()
                }
            } else if (role == "host") {
                val changed = localStyle == null || styleKey(style) != styleKey(localStyle!!)
                localStyle = cloneStyle(style)
                // 用户本机改动优先：取消等待中的命令 applied 修正，避免旧命令的迟到结果盖回来。
                awaitingApplied = false
                appliedAccepted = false
                val key = styleKey(style)
                effective = cloneStyle(style)
                effectiveSource = "local"
                if (key != lastBroadcastKey) {
                    lastBroadcastKey = key
                    rev += 1
                    broadcastApplyLocked(style, "local")
                }
                persistLocked()
                publishHostLocked()
                if (!wasReady) drain = true
            } else if (accepted) {
                // 首次拿到本机样式（native 之前没有 canonical）：这次上报的是本机原样式，
                // 作为本机快照/权威种子保存，绝不能当成「本地改动」写回被控端。
                val seeded = localStyle == null
                if (seeded) {
                    localStyle = cloneStyle(style)
                    if (snapshot == null) snapshot = cloneStyle(style)
                    persistLocked()
                }
                val eff = effective
                if (seeded || (eff != null && styleKey(style) == styleKey(eff))) {
                    // 首次引导 / 与当前生效样式相同（本页回显）：忽略。
                } else {
                    // 用户在任一页面改了本机样式。
                    if (!LanLink.canWriteStyle()) {
                        rollbackLocked()
                    } else {
                        val base = lastRemote ?: snapshot ?: localStyle
                        val patch = diffStyle(base, style)
                        if (patch.length() == 0) {
                            rollbackLocked()
                        } else {
                            val seq = ++styleCommandSeq
                            // 先占位 pending（命令线程回调可能很快返回），再发命令。
                            pending = Pending(cloneStyle(style), cloneJson(base), now, seq)
                            val sent = LanLink.applyStyleChecked(patch.toString()) { ok ->
                                onStyleCommandResult(seq, ok)
                            }
                            if (!sent) {
                                if (pending?.seq == seq) rollbackLocked()
                            } else if (pending?.seq == seq) {
                                // 乐观写回：先把本机改动广播到所有页面；被控端收敛/失败时再统一校准或回滚。
                                applyEffectiveLocked(style, "local", force = true)
                                persistLocked()
                            }
                        }
                    }
                }
            } else {
                // device（KT 版）或 控制端未接受样式：本机独立 + 跨页面同步。
                val changed = localStyle == null || styleKey(style) != styleKey(localStyle!!)
                localStyle = cloneStyle(style)
                val key = styleKey(style)
                effective = cloneStyle(style)
                effectiveSource = "local"
                if (key != lastBroadcastKey) {
                    lastBroadcastKey = key
                    rev += 1
                    broadcastApplyLocked(style, "local")
                }
                if (changed || catChanged) persistLocked()
            }
        }

        if (drain) drainQueuedCommands()
    }

    /* ------------------------------------------------------------ 控制端远端状态 */

    /** LanLink 轮询到新 state / 连接变化 / 接受开关或角色变化后调用；收敛生效样式并处理超时回滚。 */
    fun onRemoteState() {
        synchronized(lock) {
            ensureInitLocked()
            syncStateLocked()
            if (Prefs.lanTarget == "host") publishHostLocked()
        }
    }

    fun onRoleOrAcceptChanged() {
        synchronized(lock) {
            ensureInitLocked()
            syncStateLocked()
            if (Prefs.lanTarget == "host") publishHostLocked()
        }
    }

    /* ------------------------------------------------------------ 原生 → 页面 hello */

    /**
     * 页面挂载/恢复/轮询时同步调用，返回当前权威状态：
     * {active:true, ready, rev, role, acceptStyle, connected, source, styles:{mode,background,intensity,tuningValues}|null, theme}
     *
     * 页面逻辑：ready && styles 且 rev/内容变化 → 应用并回 applied；ready=false → 上报一次 local 做首次引导；
     * ready && styles==null（控制端已接受但远端样式还没到）→ 什么都不做。
     */
    fun helloJson(): String {
        val result = JSONObject()
        synchronized(lock) {
            ensureInitLocked()
            syncStateLocked()
            val eff = effective
            if (eff != null) {
                val key = styleKey(eff)
                if (key != lastBroadcastKey) {
                    lastBroadcastKey = key
                    rev += 1
                }
            }
            result.put("active", true)
            result.put("ready", localStyle != null)
            result.put("rev", rev)
            result.put("role", Prefs.lanTarget)
            result.put("acceptStyle", Prefs.lanAcceptStyle)
            result.put("connected", LanLink.connected)
            result.put("source", effectiveSource)
            result.put("styles", eff?.let { payloadStyles(it) } ?: JSONObject.NULL)
            result.put("theme", localThemeFlat ?: JSONObject.NULL)
        }
        return result.toString()
    }

    /* ------------------------------------------------------------ 本机主题收口 */

    /**
     * 任一页面本地主题变化（ThemePush.push / setThemeCache）时调用：解析 DualTheme 序列化为 flat，
     * 记到 StyleSync；被控端角色下立即 push 给 LanHost（不再依赖主界面宿主代理）。
     */
    fun onLocalThemeSerialized(raw: String?) {
        val flat = flatThemeFromSerialized(raw) ?: return
        val key = canonicalValue(flat)
        synchronized(lock) {
            ensureInitLocked()
            val oldKey = localThemeFlat?.let { canonicalValue(it) } ?: ""
            if (oldKey == key) return
            localThemeFlat = flat
            persistLocked()
            if (Prefs.lanTarget == "host" && LanHost.isRunning()) publishHostLocked()
        }
    }

    fun localThemeJson(): JSONObject? = synchronized(lock) {
        ensureInitLocked()
        cloneJson(localThemeFlat)
    }

    /* ------------------------------------------------------------ 被控端命令 / 启动 */

    /** 被控端服务启动（或切到 host 角色）后调用：把已有权威样式/主题推给 LanHost，并处理排队命令。 */
    fun onHostStarted() {
        synchronized(lock) {
            ensureInitLocked()
            lastPublishedHostKey = ""
            awaitingApplied = false
            appliedAccepted = false
            syncStateLocked()
            publishHostLocked()
        }
        if (canHandleHostCommands()) drainQueuedCommands()
    }

    /**
     * 原生处理被控端样式命令（setStyle/setBackground/setIntensity/setTuning/resetStyle/applyStyle）。
     * 返回 false 表示原生还没就绪（没有页面上报过样式目录）→ 调用方继续走旧命令队列兜底。
     */
    fun handleHostCommand(cmd: String, value: Any?): Boolean {
        synchronized(lock) {
            ensureInitLocked()
            if (!canHandleHostCommandsLocked()) return false
            val style = localStyle?.let { cloneStyle(it) } ?: JSONObject().apply {
                put("mode", "")
                put("background", "")
                put("intensity", "normal")
                put("tuning", JSONObject())
            }
            val oldKey = styleKey(style)
            when (cmd) {
                "setStyle" -> {
                    val id = value as? String
                    if (!id.isNullOrBlank() && catalogHasModeLocked(id)) {
                        if (style.optString("mode") != id) {
                            style.put("mode", id)
                            // 新模式的参数本机未知：先清空，等页面应用后 applied 上报修正。
                            style.put("tuning", JSONObject())
                        }
                    }
                }
                "setBackground" -> {
                    val id = value as? String
                    if (!id.isNullOrBlank() && catalogHasBackgroundLocked(id)) style.put("background", id)
                }
                "setIntensity" -> {
                    val id = value as? String
                    if (id == "calm" || id == "normal" || id == "chaotic") style.put("intensity", id)
                }
                "setTuning" -> {
                    val payload = value as? JSONObject
                    val mode = payload?.optString("mode").orEmpty()
                    val patch = payload?.optJSONObject("patch")
                    if (patch != null && patch.length() > 0 && mode == style.optString("mode")) {
                        val tuning = cloneTuning(style.optJSONObject("tuning"))
                        val acceptUnknown = tuning.length() == 0
                        patch.keys().forEach { key ->
                            if (acceptUnknown || tuning.has(key)) tuning.put(key, patch.opt(key))
                        }
                        style.put("tuning", tuning)
                    }
                }
                "resetStyle" -> {
                    style.put("intensity", "normal")
                    if (hasTuningDefaultsForLocked(style.optString("mode"))) {
                        style.put("tuning", cloneTuning(tuningDefaults))
                    }
                }
                "applyStyle" -> {
                    val payload = value as? JSONObject
                    if (payload != null) {
                        val oldMode = style.optString("mode")
                        val newMode = payload.optString("mode").trim()
                        var modeChanged = false
                        if (newMode.isNotEmpty() && catalogHasModeLocked(newMode) && newMode != oldMode) {
                            style.put("mode", newMode)
                            modeChanged = true
                        }
                        val background = payload.optString("background").trim()
                        if (background.isNotEmpty() && catalogHasBackgroundLocked(background)) {
                            style.put("background", background)
                        }
                        val intensity = payload.optString("intensity").trim()
                        if (intensity == "calm" || intensity == "normal" || intensity == "chaotic") {
                            style.put("intensity", intensity)
                        }
                        val tuning = payload.optJSONObject("tuning") ?: payload.optJSONObject("tuningValues")
                        if (tuning != null && tuning.length() > 0) {
                            if (modeChanged) {
                                style.put("tuning", cloneTuning(tuning))
                            } else {
                                val currentTuning = cloneTuning(style.optJSONObject("tuning"))
                                val acceptUnknown = currentTuning.length() == 0
                                tuning.keys().forEach { key ->
                                    if (acceptUnknown || currentTuning.has(key)) currentTuning.put(key, tuning.opt(key))
                                }
                                style.put("tuning", currentTuning)
                            }
                        } else if (modeChanged) {
                            style.put("tuning", JSONObject())
                        }
                    }
                }
                else -> return false
            }
            val changed = styleKey(style) != oldKey
            if (changed) {
                localStyle = style
                effective = cloneStyle(style)
                effectiveSource = "command"
                awaitingApplied = true
                appliedAccepted = false
                val key = styleKey(style)
                if (key != lastBroadcastKey) {
                    lastBroadcastKey = key
                    rev += 1
                    broadcastApplyLocked(style, "command")
                }
                persistLocked()
                publishHostLocked()
            }
            return true
        }
    }

    /** 处理原生未就绪期间 LanHost 队列里积压的样式命令（页面首次上报后调用）。 */
    private fun drainQueuedCommands() {
        val queued = runCatching { LanHost.drainStyleCommands() }.getOrDefault(emptyList())
        queued.forEach { command ->
            runCatching { handleHostCommand(command.optString("cmd"), command.opt("value")) }
        }
    }

    /* ------------------------------------------------------------ diff */

    /** 本机相对基线（最近远端/快照）的样式差；与 web 的 computeStyleDiff 规则一致。 */
    private fun diffStyle(base: JSONObject?, current: JSONObject): JSONObject {
        val patch = JSONObject()
        val curMode = current.optString("mode")
        val curBackground = current.optString("background")
        val curIntensity = normalizeIntensity(current.optString("intensity"))
        val curTuning = current.optJSONObject("tuning") ?: JSONObject()
        if (base == null) {
            if (curMode.isNotBlank()) patch.put("mode", curMode)
            if (curBackground.isNotBlank()) patch.put("background", curBackground)
            patch.put("intensity", curIntensity)
            if (curTuning.length() > 0) patch.put("tuning", cloneTuning(curTuning))
            return patch
        }
        val baseMode = base.optString("mode")
        val baseBackground = base.optString("background")
        val baseIntensity = normalizeIntensity(base.optString("intensity"))
        if (baseMode != curMode) {
            if (curMode.isNotBlank()) patch.put("mode", curMode)
            if (baseBackground != curBackground && curBackground.isNotBlank()) patch.put("background", curBackground)
            if (baseIntensity != curIntensity) patch.put("intensity", curIntensity)
            return patch
        }
        if (baseBackground != curBackground && curBackground.isNotBlank()) patch.put("background", curBackground)
        if (baseIntensity != curIntensity) patch.put("intensity", curIntensity)
        val baseTuning = base.optJSONObject("tuning") ?: JSONObject()
        val tuning = JSONObject()
        curTuning.keys().forEach { key ->
            if (canonicalValue(baseTuning.opt(key)) != canonicalValue(curTuning.opt(key))) {
                tuning.put(key, curTuning.opt(key))
            }
        }
        if (tuning.length() > 0) patch.put("tuning", tuning)
        return patch
    }
}
