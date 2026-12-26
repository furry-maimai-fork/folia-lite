package com.folialite.widget

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Presentation
import android.app.Service
import android.appwidget.AppWidgetManager
import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.ColorDrawable
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.Image
import android.media.ImageReader
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.RemoteViews
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewAssetLoader
import com.folialite.AssetPush
import com.folialite.CappellaStore
import com.folialite.FontStore
import com.folialite.MainActivity
import com.folialite.ModAssetHandler
import com.folialite.ModStore
import com.folialite.Prefs
import com.folialite.R
import com.folialite.SettingsStore
import com.folialite.SpectrumStore
import com.folialite.ThemePush
import com.folialite.VideoStore
import com.folialite.WallpaperBackgroundStore
import com.folialite.lyrics.LyricRepo
import com.folialite.media.MediaRepo
import com.folialite.overlay.ForegroundApps
import com.folialite.overlay.OverlayBridge
import org.json.JSONObject
import java.util.concurrent.CopyOnWriteArraySet
import kotlin.math.ceil
import kotlin.math.min
import kotlin.math.sqrt

/**
 * 桌面歌词小部件（Android AppWidget）的渲染服务。
 *
 * AppWidget 只能通过 RemoteViews 托管 ImageView 等有限控件，不能直接放 WebView / Surface。
 * 这里沿用壁纸显示的那套舞台：私有 VirtualDisplay + Presentation 里放一块硬件加速 WebView，
 * 把它的输出接到 ImageReader，再把每一帧 bitmap 通过 RemoteViews 推给桌面小部件的 ImageView。
 * 小部件被拉伸 / 压扁时按 AppWidgetManager 的尺寸重建虚拟屏，网页侧的 CSS / 画布跟着重排。
 *
 * 小部件的更新帧率上限固定 30fps；如果全局「帧率上限」开着且值更小（例如 10），以更小的为准。
 * 只在桌面小部件存在、屏幕点亮且桌面在前台时渲染；离开桌面 / 锁屏 / 灭屏时原地暂停 WebView，
 * 不再把帧推给 launcher，回到桌面直接 resume 并推送最新时间轴，不重载页面。小部件删光才销毁资源。
 */
class FoliaWidgetStageService : Service() {
    private val main = Handler(Looper.getMainLooper())
    private val slots = HashMap<String, RenderSlot>()
    private var widgetToSlot: Map<Int, String> = emptyMap()
    private var imageThread: HandlerThread? = null
    private var imageHandler: Handler? = null
    private var screenOn = true
    private var homeVisible = true
    private var lastGateDiag = ""
    private var lastLyricRev = -1
    private var lastMediaSig = ""

    private val openAppIntent: PendingIntent by lazy {
        PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).addFlags(
                Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP,
            ),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private val themeReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val json = intent?.getStringExtra(ThemePush.EXTRA_JSON) ?: return
            evaluateAll("window.__foliaThemePushed && window.__foliaThemePushed(${JSONObject.quote(json)})")
        }
    }

    private val assetReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val kind = intent?.getStringExtra(AssetPush.EXTRA_KIND) ?: return
            val json = intent.getStringExtra(AssetPush.EXTRA_JSON) ?: return
            evaluateAll(
                "window.__foliaAssetPushed && window.__foliaAssetPushed(" +
                    "${JSONObject.quote(kind)}, ${JSONObject.quote(json)})",
            )
        }
    }

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                Intent.ACTION_SCREEN_OFF -> {
                    screenOn = false
                    pauseAllSlots()
                }
                Intent.ACTION_SCREEN_ON -> {
                    screenOn = true
                    homeVisible = detectHomeVisible()
                    refreshWidgets()
                }
            }
        }
    }

    /**
     * 只有桌面在前台才渲染小部件。AppWidget 没有像壁纸那样的可见性回调，前台包只能问
     * UsageStats（已有的「使用情况访问」权限）。没有该权限时无法可靠判断，只能退回亮屏即更新。
     */
    private val homeGateTick = object : Runnable {
        override fun run() {
            if (instance === this@FoliaWidgetStageService) {
                if (screenOn) updateHomeVisibility()
                main.postDelayed(this, HOME_CHECK_INTERVAL_MS)
            }
        }
    }

    private fun detectHomeVisible(): Boolean {
        val access = ForegroundApps.hasUsageAccess(this)
        if (!access) return true
        val locked = getSystemService(KeyguardManager::class.java)?.isKeyguardLocked == true
        val pkg = ForegroundApps.currentPackage(this)
        val launcher = pkg != null && pkg != packageName && ForegroundApps.isLauncher(this, pkg)
        val diag = "access=$access locked=$locked pkg=$pkg launcher=$launcher"
        if (diag != lastGateDiag) {
            lastGateDiag = diag
            Log.i(TAG, "home gate: $diag")
        }
        return pkg != null && !locked && launcher
    }

    private fun updateHomeVisibility() {
        val visible = detectHomeVisible()
        if (visible == homeVisible) return
        homeVisible = visible
        Log.i(TAG, "launcher visible=$visible")
        if (visible && screenOn) refreshWidgets() else if (!visible) pauseAllSlots()
    }

    private val lyricListener: () -> Unit = {
        main.post {
            val rev = LyricRepo.revision
            if (rev != lastLyricRev) {
                lastLyricRev = rev
                evaluateAll(REFRESH_JS)
            }
        }
    }

    private val mediaListener: () -> Unit = {
        val sig = mediaSignature()
        if (sig != lastMediaSig) {
            lastMediaSig = sig
            main.post { evaluateAll(REFRESH_JS) }
        }
    }

    private val assetLoader by lazy {
        WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .addPathHandler(
                "/user/",
                WebViewAssetLoader.InternalStoragePathHandler(this, CappellaStore.root(this)),
            )
            .addPathHandler(
                "/video/",
                WebViewAssetLoader.InternalStoragePathHandler(this, VideoStore.root(this)),
            )
            .addPathHandler(
                "/font/",
                WebViewAssetLoader.InternalStoragePathHandler(this, FontStore.root(this)),
            )
            .addPathHandler(
                "/spectrum/",
                WebViewAssetLoader.InternalStoragePathHandler(this, SpectrumStore.root(this)),
            )
            .addPathHandler(
                "/wallpaper-bg/",
                WebViewAssetLoader.InternalStoragePathHandler(this, WallpaperBackgroundStore.root(this)),
            )
            .addPathHandler("/mods/", ModAssetHandler(ModStore.root(this)))
            .build()
    }

    override fun onCreate() {
        super.onCreate()
        instance = this
        screenOn = getSystemService(PowerManager::class.java)?.isInteractive ?: true
        homeVisible = detectHomeVisible()
        if (!ForegroundApps.hasUsageAccess(this)) {
            Log.i(TAG, "home visibility gate unavailable (no usage access); falling back to screen-on gating")
        }
        ensureNotificationChannel()
        startAsForeground()
        val thread = HandlerThread("FoliaWidgetFrames").also { it.start() }
        imageThread = thread
        imageHandler = Handler(thread.looper)
        LyricRepo.addListener(lyricListener)
        MediaRepo.addListener(mediaListener)
        ContextCompat.registerReceiver(this, themeReceiver, IntentFilter(ThemePush.ACTION), ContextCompat.RECEIVER_NOT_EXPORTED)
        ContextCompat.registerReceiver(this, assetReceiver, IntentFilter(AssetPush.ACTION), ContextCompat.RECEIVER_NOT_EXPORTED)
        val screenFilter = IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_SCREEN_OFF)
        }
        ContextCompat.registerReceiver(this, screenReceiver, screenFilter, ContextCompat.RECEIVER_NOT_EXPORTED)
        main.postDelayed(homeGateTick, HOME_CHECK_INTERVAL_MS)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }
        if (!hasWidgets()) {
            stopSelf()
            return START_NOT_STICKY
        }
        lastLyricRev = LyricRepo.revision
        lastMediaSig = mediaSignature()
        refreshWidgets()
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        if (instance === this) instance = null
        runCatching { LyricRepo.removeListener(lyricListener) }
        runCatching { MediaRepo.removeListener(mediaListener) }
        runCatching { unregisterReceiver(themeReceiver) }
        runCatching { unregisterReceiver(assetReceiver) }
        runCatching { unregisterReceiver(screenReceiver) }
        main.removeCallbacks(homeGateTick)
        stopAllSlots()
        imageThread?.quitSafely()
        imageThread = null
        imageHandler = null
        @Suppress("DEPRECATION")
        stopForeground(true)
        super.onDestroy()
    }

    private fun widgetSlots(manager: AppWidgetManager): Map<Int, Int> {
        val out = LinkedHashMap<Int, Int>()
        for (id in manager.getAppWidgetIds(ComponentName(this, FoliaWidgetProvider::class.java))) out[id] = 0
        for (id in manager.getAppWidgetIds(ComponentName(this, FoliaWidgetSlot1Provider::class.java))) out[id] = 1
        for (id in manager.getAppWidgetIds(ComponentName(this, FoliaWidgetSlot2Provider::class.java))) out[id] = 2
        for (id in manager.getAppWidgetIds(ComponentName(this, FoliaWidgetSlot3Provider::class.java))) out[id] = 3
        return out
    }

    private fun hasWidgets(): Boolean {
        val manager = AppWidgetManager.getInstance(this)
        return widgetSlots(manager).isNotEmpty()
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT < 26) return
        val nm = getSystemService(NotificationManager::class.java) ?: return
        runCatching {
            nm.createNotificationChannel(
                NotificationChannel(
                    CHANNEL_ID,
                    getString(R.string.folia_widget_channel),
                    NotificationManager.IMPORTANCE_LOW,
                ).apply {
                    description = getString(R.string.folia_widget_channel_desc)
                    setShowBadge(false)
                    enableLights(false)
                    enableVibration(false)
                    setSound(null, null)
                },
            )
        }
    }

    private fun startAsForeground() {
        val notification = Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(getString(R.string.folia_widget_notification_title))
            .setContentText(getString(R.string.folia_widget_notification_text))
            .setContentIntent(openAppIntent)
            .setCategory(Notification.CATEGORY_SERVICE)
            .setShowWhen(false)
            .setOnlyAlertOnce(true)
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun targetFps(): Double {
        val configured = SettingsStore.get("visualizer_frame_rate").trim().toDoubleOrNull()
        if (configured == null || configured <= 0.0) return MAX_FPS
        return min(MAX_FPS, configured).coerceAtLeast(1.0)
    }

    /** 根据每个实例的 AppWidget 选项重算所需的虚拟屏尺寸并创建 / 销毁对应 slot。 */
    private fun refreshWidgets() {
        val manager = AppWidgetManager.getInstance(this)
        val idToSlot = widgetSlots(manager)
        if (idToSlot.isEmpty()) {
            widgetToSlot = emptyMap()
            stopAllSlots()
            stopSelf()
            return
        }
        if (!screenOn || !homeVisible) {
            pauseAllSlots()
            return
        }
        val wanted = LinkedHashMap<Int, String>()
        for ((id, slotIndex) in idToSlot) {
            val spec = specFor(manager, id)
            // 0 号是「跟随」；1/2/3 号在设置里选了哪个样式，就通过 URL 把这页锁死在那个样式。
            val pinnedStyle = if (slotIndex == 0) null else Prefs.widgetSlotStyle(slotIndex).ifBlank { "classic" }
            val key = "${pinnedStyle ?: FOLLOW_KEY}|${spec.key}"
            wanted[id] = key
            if (!slots.containsKey(key)) {
                slots[key] = RenderSlot(key, spec.width, spec.height, spec.dpi, pinnedStyle).also { it.start() }
            }
        }
        val used = wanted.values.toSet()
        slots.keys.filter { it !in used }.forEach { slots.remove(it)?.stop() }
        widgetToSlot = wanted
        val grouped = wanted.entries.groupBy({ it.value }, { it.key })
        for ((key, slot) in slots) {
            slot.setWidgetIds(grouped[key].orEmpty().toSet())
            slot.resume()
        }
    }

    private data class Spec(val width: Int, val height: Int, val dpi: Int) {
        val key: String get() = "${width}x${height}@${dpi}"
    }

    private fun specFor(manager: AppWidgetManager, id: Int): Spec {
        val options = runCatching { manager.getAppWidgetOptions(id) }.getOrNull()
        val landscape = resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
        val minW = options?.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0) ?: 0
        val maxW = options?.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, 0) ?: 0
        val minH = options?.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0) ?: 0
        val maxH = options?.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0) ?: 0
        val wDp = (if (landscape) maxW else minW).takeIf { it > 0 } ?: DEFAULT_WIDTH_DP
        val hDp = (if (landscape) minH else maxH).takeIf { it > 0 } ?: DEFAULT_HEIGHT_DP
        val density = resources.displayMetrics.density.coerceAtLeast(0.5f)
        val rawW = (wDp * density).toInt().coerceAtLeast(64)
        val rawH = (hDp * density).toInt().coerceAtLeast(48)
        val area = rawW.toLong() * rawH.toLong()
        var scale = 1.0
        if (area > MAX_BITMAP_PIXELS) scale = sqrt(MAX_BITMAP_PIXELS.toDouble() / area.toDouble())
        val width = (rawW * scale).toInt().coerceAtLeast(64)
        val height = (rawH * scale).toInt().coerceAtLeast(48)
        val dpi = ((resources.displayMetrics.densityDpi * scale).toInt()).coerceAtLeast(120)
        return Spec(width, height, dpi)
    }

    private fun stopAllSlots() {
        slots.values.toList().forEach { it.stop() }
        slots.clear()
        widgetToSlot = emptyMap()
    }

    private fun pauseAllSlots() {
        slots.values.toList().forEach { it.pause() }
    }

    private fun evaluateAll(script: String) {
        main.post {
            for (slot in slots.values.toList()) slot.evaluate(script)
        }
    }

    private fun reloadAllSlots() {
        main.post {
            for (slot in slots.values.toList()) slot.reload()
        }
    }

    private fun createWebView(context: Context, slot: RenderSlot): WebView = WebView(context).apply {
        setBackgroundColor(Color.BLACK)
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.allowFileAccess = true
        settings.allowContentAccess = true
        settings.mediaPlaybackRequiresUserGesture = false
        settings.loadWithOverviewMode = false
        settings.useWideViewPort = true
        overScrollMode = View.OVER_SCROLL_NEVER
        isVerticalScrollBarEnabled = false
        isHorizontalScrollBarEnabled = false
        webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(message: ConsoleMessage): Boolean = true
        }
        webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest,
            ): WebResourceResponse? =
                assetLoader.shouldInterceptRequest(request.url) ?: super.shouldInterceptRequest(view, request)

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                slot.onPageFinished(view)
            }
        }
        addJavascriptInterface(
            OverlayBridge(
                this@FoliaWidgetStageService,
                onStageReady = { Log.i(TAG, "widget stage ready") },
                stageEvaluateJs = { script -> slot.evaluate(script) },
            ),
            "FoliaNative",
        )
        val style = slot.pinnedStyle
        loadUrl(if (style.isNullOrBlank()) WIDGET_URL else "$WIDGET_URL&style=${android.net.Uri.encode(style)}")
    }

    private fun updateWidget(bitmap: Bitmap, ids: Set<Int>) {
        if (ids.isEmpty()) return
        val manager = AppWidgetManager.getInstance(this)
        for (id in ids) {
            val views = RemoteViews(packageName, R.layout.folia_widget_stage)
            views.setImageViewBitmap(R.id.folia_widget_image, bitmap)
            views.setOnClickPendingIntent(R.id.folia_widget_image, openAppIntent)
            runCatching { manager.updateAppWidget(id, views) }.onFailure {
                Log.w(TAG, "update widget $id failed", it)
            }
        }
    }

    private inner class RenderSlot(
        val key: String,
        private val width: Int,
        private val height: Int,
        private val dpi: Int,
        val pinnedStyle: String?,
    ) {
        val widgetIds: CopyOnWriteArraySet<Int> = CopyOnWriteArraySet()
        private var reader: ImageReader? = null
        private var display: VirtualDisplay? = null
        private var presentation: Presentation? = null
        private var web: WebView? = null
        private var stopped = false
        private var paused = false
        private var pageLoaded = false
        private var reloadPending = false
        @Volatile
        private var lastPublishNs = 0L
        @Volatile
        private var lastBitmap: Bitmap? = null
        private var publishFrames = 0
        private var publishWindowStartNs = 0L

        fun start() {
            val r = try {
                ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 3)
            } catch (error: Throwable) {
                Log.w(TAG, "ImageReader create failed ${width}x$height", error)
                return
            }
            reader = r
            r.setOnImageAvailableListener({ it -> onImageAvailable(it) }, imageHandler)
            val dm = getSystemService(DisplayManager::class.java)
            if (dm == null) {
                stop()
                return
            }
            val vd = try {
                dm.createVirtualDisplay("folia-widget-$key", width, height, dpi, r.surface, 0)
            } catch (error: Throwable) {
                Log.w(TAG, "VirtualDisplay create failed $key", error)
                stop()
                return
            }
            display = vd
            val p = Presentation(this@FoliaWidgetStageService, vd.display, android.R.style.Theme_Black_NoTitleBar_Fullscreen)
            val view = createWebView(p.context, this)
            val container = FrameLayout(this@FoliaWidgetStageService).apply {
                clipChildren = false
                clipToPadding = false
                addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            }
            p.setContentView(container, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            p.window?.apply {
                setBackgroundDrawable(ColorDrawable(Color.BLACK))
                addFlags(WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED)
            }
            p.setOnDismissListener { if (presentation === p) stop() }
            try {
                p.show()
            } catch (error: Throwable) {
                Log.w(TAG, "widget presentation show failed $key", error)
                runCatching { view.destroy() }
                stop()
                return
            }
            presentation = p
            web = view
            paused = false
            pageLoaded = false
            reloadPending = false
            Log.i(TAG, "widget rendering started $key")
        }

        /** 离开桌面 / 锁屏：保住已经加载的 WebView 和最后一张图，只暂停它的渲染/定时器。 */
        fun pause() {
            if (stopped || paused || !pageLoaded) return
            paused = true
            runCatching { web?.onPause() }.onFailure { Log.w(TAG, "pause widget webview failed $key", it) }
            Log.i(TAG, "widget rendering paused in place $key")
        }

        /** 回到桌面：原 WebView 继续渲染，并立即推送最新歌词/时间轴，不 reload。 */
        fun resume() {
            if (stopped || !paused) return
            paused = false
            lastPublishNs = 0L
            val view = web ?: return
            runCatching {
                view.onResume()
                view.resumeTimers()
                view.postInvalidate()
            }.onFailure { Log.w(TAG, "resume widget webview failed $key", it) }
            if (reloadPending) {
                reloadPending = false
                lastLyricRev = LyricRepo.revision
                lastMediaSig = mediaSignature()
                pageLoaded = false
                runCatching { view.reload() }
            } else {
                view.evaluateJavascript(REFRESH_JS, null)
            }
            Log.i(TAG, "widget rendering resumed in place $key")
        }

        fun onPageFinished(view: WebView?) {
            if (stopped || web !== view) return
            pageLoaded = true
            if (!homeVisible || !screenOn) pause()
            evaluate(REFRESH_JS)
        }

        fun setWidgetIds(ids: Set<Int>) {
            val changed = widgetIds.size != ids.size || !widgetIds.containsAll(ids)
            widgetIds.clear()
            widgetIds.addAll(ids)
            val latest = lastBitmap
            if (changed && latest != null && !paused) main.post { updateWidget(latest, ids) }
        }

        fun evaluate(script: String) {
            if (stopped) return
            val view = web ?: return
            runCatching { view.evaluateJavascript(script, null) }
        }

        fun reload() {
            if (stopped) return
            if (paused) {
                reloadPending = true
                return
            }
            val view = web ?: return
            lastLyricRev = LyricRepo.revision
            lastMediaSig = mediaSignature()
            pageLoaded = false
            runCatching { view.reload() }
        }

        private fun onImageAvailable(ir: ImageReader) {
            val image: Image = try {
                ir.acquireLatestImage()
            } catch (error: Throwable) {
                Log.w(TAG, "acquire image failed", error)
                return
            } ?: return
            try {
                if (stopped || paused) return
                val now = SystemClock.elapsedRealtimeNanos()
                val fps = targetFps()
                val minInterval = (1_000_000_000.0 / fps).toLong()
                if (lastPublishNs != 0L && now - lastPublishNs < minInterval) return
                lastPublishNs = now
                val bitmap = imageToBitmap(image) ?: return
                if (stopped || paused) return
                lastBitmap = bitmap
                val ids = widgetIds.toSet()
                updateWidget(bitmap, ids)
                publishFrames++
                if (publishWindowStartNs == 0L) publishWindowStartNs = now
                val elapsed = now - publishWindowStartNs
                if (elapsed >= 2_000_000_000L) {
                    Log.i(TAG, "widget fps ${publishFrames * 1_000_000_000L / elapsed} cap=${"%.1f".format(fps)} $key")
                    publishFrames = 0
                    publishWindowStartNs = now
                }
            } catch (error: Throwable) {
                Log.w(TAG, "widget frame failed", error)
            } finally {
                runCatching { image.close() }
            }
        }

        private fun imageToBitmap(image: Image): Bitmap? {
            val plane = image.planes.firstOrNull() ?: return null
            val buffer = plane.buffer
            buffer.rewind()
            val pixelStride = plane.pixelStride
            val rowStride = plane.rowStride
            val rowPadding = rowStride - pixelStride * image.width
            return if (rowPadding == 0) {
                Bitmap.createBitmap(image.width, image.height, Bitmap.Config.ARGB_8888).also {
                    it.copyPixelsFromBuffer(buffer)
                }
            } else {
                val padded = Bitmap.createBitmap(image.width + rowPadding / pixelStride, image.height, Bitmap.Config.ARGB_8888)
                padded.copyPixelsFromBuffer(buffer)
                val cropped = Bitmap.createBitmap(padded, 0, 0, image.width, image.height)
                padded.recycle()
                cropped
            }
        }

        fun stop() {
            if (stopped) return
            stopped = true
            pageLoaded = false
            val view = web
            val p = presentation
            val vd = display
            val ir = reader
            web = null
            presentation = null
            display = null
            reader = null
            if (p != null) runCatching { p.dismiss() }
            if (view != null) {
                runCatching { view.stopLoading() }
                runCatching { view.destroy() }
            }
            runCatching { ir?.setOnImageAvailableListener(null, null) }
            if (ir != null) runCatching { ir.close() }
            if (vd != null) runCatching { vd.release() }
            lastBitmap = null
            widgetIds.clear()
            Log.i(TAG, "widget rendering stopped $key")
        }
    }

    companion object {
        private const val TAG = "FoliaWidget"
        private const val CHANNEL_ID = "folia_widget_stage"
        private const val NOTIFICATION_ID = 4471
        private const val ACTION_REFRESH = "com.folialite.widget.REFRESH"
        private const val ACTION_STOP = "com.folialite.widget.STOP"
        const val WIDGET_URL =
            "https://appassets.androidplatform.net/assets/webui/index.html?page=wallpaper&mode=overlay&wallpaper=1&widget=1"
        private const val REFRESH_JS =
            "window.__foliaOverlayRefresh && window.__foliaOverlayRefresh()"
        private const val MAX_FPS = 30.0
        // 中文 / 小字号歌词在 200k 像素（约 500×400）时会被放大发糊；
        // 提到 600k 后常见 3×2 小部件基本按设备原生像素渲染，不再先缩小再被 ImageView 拉伸。
        private const val MAX_BITMAP_PIXELS = 600_000L
        private const val DEFAULT_WIDTH_DP = 240
        private const val DEFAULT_HEIGHT_DP = 120
        private const val FOLLOW_KEY = "follow"
        private const val HOME_CHECK_INTERVAL_MS = 500L

        @Volatile
        private var instance: FoliaWidgetStageService? = null
        val isRunning: Boolean get() = instance != null

        fun requestRefresh(context: Context) {
            val app = context.applicationContext
            val intent = Intent(app, FoliaWidgetStageService::class.java).setAction(ACTION_REFRESH)
            try {
                ContextCompat.startForegroundService(app, intent)
            } catch (error: Throwable) {
                Log.w(TAG, "start widget service failed", error)
                runCatching { app.startService(intent) }
            }
        }

        fun stop(context: Context) {
            runCatching { context.stopService(Intent(context, FoliaWidgetStageService::class.java)) }
        }

        fun evaluateJs(script: String) {
            instance?.evaluateAll(script)
        }

        fun reloadAll() {
            instance?.reloadAllSlots()
        }

        private fun mediaSignature(): String {
            val track = MediaRepo.current
            return "${track?.key}|${track?.title}|${track?.artist}|${MediaRepo.playing}|${MediaRepo.playbackSpeed}"
        }
    }
}
