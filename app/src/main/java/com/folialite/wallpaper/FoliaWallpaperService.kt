package com.folialite.wallpaper

import android.app.Presentation
import android.app.WallpaperManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Paint
import android.graphics.drawable.ColorDrawable
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.service.wallpaper.WallpaperService
import android.util.Log
import android.view.MotionEvent
import android.view.PixelCopy
import android.view.SurfaceHolder
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewAssetLoader
import com.folialite.AssetPush
import com.folialite.CappellaStore
import com.folialite.FontStore
import com.folialite.ModAssetHandler
import com.folialite.ModStore
import com.folialite.Prefs
import com.folialite.SpectrumStore
import com.folialite.ThemePush
import com.folialite.VideoStore
import com.folialite.lyrics.LyricRepo
import com.folialite.media.MediaRepo
import com.folialite.overlay.OverlayBridge
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

/**
 * 「壁纸显示」：把和悬浮窗同一块可视化舞台（保留背景 / 视频背景 / 场景，去掉全部界面壳）
 * 画成动态壁纸。
 *
 * WallpaperService 给的 Surface 不能直接承载硬件加速的 WebView。每个 Engine 用一块私有
 * VirtualDisplay 接住这张 Surface，再在虚拟屏上 show 一个 Presentation，把 WebView 放进
 * Presentation 里：WebView 因此拿到完整的硬件加速窗口，WebGL 也就能跑（场景依赖它）。
 *
 * 数据不依赖主界面 WebView：进程里的 MediaRepo / LyricRepo / Prefs / SettingsStore 直接经
 * [OverlayBridge] 喂给壁纸页面；主题、资产、样式同步、频谱等原生推送也会 evaluateJs 到这里，
 * 歌词或媒体状态变化时由原生主动让页面刷新。主界面被冻结或 Activity 已经销毁都不影响。
 */
class FoliaWallpaperService : WallpaperService() {
    override fun onCreateEngine(): Engine = FoliaEngine()

    private inner class FoliaEngine : Engine() {
        private val handler = Handler(Looper.getMainLooper())
        private var display: VirtualDisplay? = null
        private var presentation: Presentation? = null
        private var web: WebView? = null
        private var surfaceW = 0
        private var surfaceH = 0
        private var surfaceReady = false
        private var destroyed = false
        private var lastLyricRev = -1
        private var lastMediaSig = ""
        private var touchCancelled = false
        private var touchDownX = 0f
        private var touchDownY = 0f
        private val touchSlop by lazy { 24f * resources.displayMetrics.density }
        private var dormantCaptured = false
        private var dormantBitmap: Bitmap? = null

        private fun dormantFile(): File = File(this@FoliaWallpaperService.filesDir, "wallpaper-dormant.png")

        private val assetLoader by lazy {
            WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this@FoliaWallpaperService))
                .addPathHandler(
                    "/user/",
                    WebViewAssetLoader.InternalStoragePathHandler(this@FoliaWallpaperService, CappellaStore.root(this@FoliaWallpaperService)),
                )
                .addPathHandler(
                    "/video/",
                    WebViewAssetLoader.InternalStoragePathHandler(this@FoliaWallpaperService, VideoStore.root(this@FoliaWallpaperService)),
                )
                .addPathHandler(
                    "/font/",
                    WebViewAssetLoader.InternalStoragePathHandler(this@FoliaWallpaperService, FontStore.root(this@FoliaWallpaperService)),
                )
                .addPathHandler(
                    "/spectrum/",
                    WebViewAssetLoader.InternalStoragePathHandler(this@FoliaWallpaperService, SpectrumStore.root(this@FoliaWallpaperService)),
                )
                .addPathHandler("/mods/", ModAssetHandler(ModStore.root(this@FoliaWallpaperService)))
                .build()
        }

        // 与悬浮窗 / 锁屏同一条广播：主界面或其它页面推来的主题、资产（背景图 / 字体 / 视频…）壁纸页也收。
        private val themeReceiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                val json = intent?.getStringExtra(ThemePush.EXTRA_JSON) ?: return
                evaluate("window.__foliaThemePushed && window.__foliaThemePushed(${JSONObject.quote(json)})")
            }
        }
        private val assetReceiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                val kind = intent?.getStringExtra(AssetPush.EXTRA_KIND) ?: return
                val json = intent.getStringExtra(AssetPush.EXTRA_JSON) ?: return
                evaluate(
                    "window.__foliaAssetPushed && window.__foliaAssetPushed(" +
                        "${JSONObject.quote(kind)}, ${JSONObject.quote(json)})",
                )
            }
        }

        private val lyricListener: () -> Unit = {
            handler.post {
                val rev = LyricRepo.revision
                if (rev != lastLyricRev) {
                    lastLyricRev = rev
                    evaluate(REFRESH_JS)
                }
            }
        }

        // MediaRepo 的监听只在「歌 / 播放态 / 倍速」真的变了时才回调，不会每个位置 tick 都来。
        private val mediaListener: () -> Unit = {
            val sig = mediaSignature()
            if (sig != lastMediaSig) {
                lastMediaSig = sig
                handler.post { evaluate(REFRESH_JS) }
            }
        }

        override fun onCreate(surfaceHolder: SurfaceHolder) {
            super.onCreate(surfaceHolder)
            // 只有「触摸支持」打开时才向系统要桌面上的触摸事件，否则桌面手势完全不受影响。
            setTouchEventsEnabled(Prefs.wallpaperTouchEnabled)
            instance = this
            LyricRepo.addListener(lyricListener)
            MediaRepo.addListener(mediaListener)
            ContextCompat.registerReceiver(
                this@FoliaWallpaperService,
                themeReceiver,
                IntentFilter(ThemePush.ACTION),
                ContextCompat.RECEIVER_NOT_EXPORTED,
            )
            ContextCompat.registerReceiver(
                this@FoliaWallpaperService,
                assetReceiver,
                IntentFilter(AssetPush.ACTION),
                ContextCompat.RECEIVER_NOT_EXPORTED,
            )
        }

        override fun onSurfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
            super.onSurfaceChanged(holder, format, width, height)
            if (width <= 0 || height <= 0) return
            surfaceReady = true
            surfaceW = width
            surfaceH = height
            if (!Prefs.wallpaperDisplayEnabled) {
                stopRendering()
                drawFallback(holder)
                return
            }
            if (Prefs.wallpaperDormant) {
                // 主界面被最近任务划掉后的休眠态：只画保存下来的那一帧背景，不创建 WebView、不更新。
                if (display != null || web != null) stopRendering()
                drawDormant(holder)
                return
            }
            val vd = display
            if (vd == null || web == null) {
                startRendering(holder)
                return
            }
            // 转屏 / 折叠屏导致壁纸表面尺寸变化：直接改虚拟屏，页面收到 resize 后自己重排。
            runCatching {
                if (vd.surface != holder.surface) vd.surface = holder.surface
                vd.resize(width, height, resources.displayMetrics.densityDpi)
                evaluate(REFRESH_JS)
            }.onFailure {
                Log.w(TAG, "resize virtual display failed, rebuilding", it)
                startRendering(holder)
            }
        }

        /**
         * 壁纸层的触摸：只吃「点击」。
         *
         * 系统（桌面）只会把落在壁纸上的触摸送到这里；滑动翻页等手势本来就被桌面消费。
         * 这里再滤一次：按下后位移超过 touchSlop、按住太久（> 600ms）或出现第二根手指就发
         * ACTION_CANCEL，不让 WebView 里的控件进入拖动 / 长按；只有原地抬手才作为一次点击
         * 转发给虚拟屏 Presentation 里的 WebView。虚拟屏没有真实输入设备，所以直接
         * dispatchTouchEvent，坐标按壁纸表面 → WebView 视图尺寸换算。
         */
        override fun onTouchEvent(event: MotionEvent) {
            if (!Prefs.wallpaperTouchEnabled) return
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    touchCancelled = false
                    touchDownX = event.x
                    touchDownY = event.y
                    forwardTouch(event, MotionEvent.ACTION_DOWN)
                }
                MotionEvent.ACTION_MOVE -> {
                    if (touchCancelled) return
                    val moved = kotlin.math.abs(event.x - touchDownX) > touchSlop ||
                        kotlin.math.abs(event.y - touchDownY) > touchSlop
                    if (moved || event.pointerCount > 1 ||
                        SystemClock.uptimeMillis() - event.downTime > 600L
                    ) {
                        touchCancelled = true
                        forwardTouch(event, MotionEvent.ACTION_CANCEL)
                    }
                }
                MotionEvent.ACTION_POINTER_DOWN -> {
                    if (!touchCancelled) {
                        touchCancelled = true
                        forwardTouch(event, MotionEvent.ACTION_CANCEL)
                    }
                }
                MotionEvent.ACTION_UP -> {
                    val moved = kotlin.math.abs(event.x - touchDownX) > touchSlop ||
                        kotlin.math.abs(event.y - touchDownY) > touchSlop
                    val tooLong = event.eventTime - event.downTime > 600L
                    if (!touchCancelled && !moved && !tooLong) {
                        forwardTouch(event, MotionEvent.ACTION_UP)
                    } else if (!touchCancelled) {
                        forwardTouch(event, MotionEvent.ACTION_CANCEL)
                    }
                    touchCancelled = false
                }
                MotionEvent.ACTION_CANCEL -> {
                    if (!touchCancelled) forwardTouch(event, MotionEvent.ACTION_CANCEL)
                    touchCancelled = false
                }
            }
        }

        private fun forwardTouch(event: MotionEvent, action: Int) {
            val view = web ?: return
            if (!running) return
            val sx = if (surfaceW > 0 && view.width > 0) view.width.toFloat() / surfaceW else 1f
            val sy = if (surfaceH > 0 && view.height > 0) view.height.toFloat() / surfaceH else 1f
            // 从原事件复制，保留 source / toolType / downTime；只改 action 和坐标。
            val copy = MotionEvent.obtain(event)
            copy.action = action
            copy.setLocation(event.x * sx, event.y * sy)
            try {
                view.dispatchTouchEvent(copy)
            } catch (error: Throwable) {
                Log.w(TAG, "dispatch touch failed", error)
            } finally {
                copy.recycle()
            }
        }

        override fun onSurfaceDestroyed(holder: SurfaceHolder) {
            surfaceReady = false
            stopRendering()
            super.onSurfaceDestroyed(holder)
        }

        override fun onVisibilityChanged(visible: Boolean) {
            super.onVisibilityChanged(visible)
            Log.d(TAG, "visibility=$visible hasWeb=${web != null}")
            if (!visible) return
            // 回到桌面：从原生重新拉一次状态（离开期间可能换了歌 / 主题 / 样式）。
            // 不在这里 onPause/onResume 整块 WebView：Presentation 挂在虚拟屏上时 onPause 会让
            // 页面变成 hidden、rAF 停摆（canvas 尺寸变成 0），而壁纸必须始终由原生数据驱动。
            val view = web ?: return
            runCatching {
                view.onResume()
                view.resumeTimers()
                view.postInvalidate()
            }
            handler.post { evaluate(REFRESH_JS) }
            runCatching { com.folialite.lan.StyleSync.broadcastPull() }
        }

        override fun onDestroy() {
            destroyed = true
            LyricRepo.removeListener(lyricListener)
            MediaRepo.removeListener(mediaListener)
            runCatching { this@FoliaWallpaperService.unregisterReceiver(themeReceiver) }
            runCatching { this@FoliaWallpaperService.unregisterReceiver(assetReceiver) }
            if (instance === this) instance = null
            stopRendering()
            dormantBitmap?.let { runCatching { it.recycle() } }
            dormantBitmap = null
            super.onDestroy()
        }

        /** 建私有虚拟屏 + Presentation，把壁纸页面放进这块硬件加速窗口。 */
        private fun startRendering(holder: SurfaceHolder) {
            stopRendering()
            val w = surfaceW
            val h = surfaceH
            if (w <= 0 || h <= 0) return
            val dm = getSystemService(DisplayManager::class.java) ?: return
            val dpi = resources.displayMetrics.densityDpi
            // flags = 0：只给本应用挂窗口的私有虚拟屏，不需要额外权限；输出直接进壁纸 Surface。
            val vd = try {
                dm.createVirtualDisplay("folia-wallpaper", w, h, dpi, holder.surface, 0)
            } catch (error: Throwable) {
                Log.w(TAG, "createVirtualDisplay failed", error)
                null
            } ?: return
            display = vd
            val p = Presentation(this@FoliaWallpaperService, vd.display, android.R.style.Theme_Black_NoTitleBar_Fullscreen)
            val view = createWebView(p.context)
            p.setContentView(
                view,
                ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
            )
            p.window?.apply {
                setBackgroundDrawable(ColorDrawable(Color.BLACK))
                addFlags(WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED)
            }
            p.setOnDismissListener {
                // 系统把 Presentation 撤掉（例如虚拟屏被移除）时把 WebView / 虚拟屏也清干净。
                if (presentation === p) stopRendering()
            }
            try {
                p.show()
            } catch (error: Throwable) {
                Log.w(TAG, "presentation show failed", error)
                runCatching { view.destroy() }
                runCatching { vd.release() }
                display = null
                return
            }
            presentation = p
            web = view
            running = true
            Log.i(TAG, "rendering started ${w}x${h} dpi=$dpi")
            lastLyricRev = LyricRepo.revision
            lastMediaSig = mediaSignature()
            // 页面首帧 / 状态初始化完成后再催一次，免得错过启动瞬间的原生事件。
            handler.postDelayed({ evaluate(REFRESH_JS) }, 1200L)
        }

        private fun stopRendering() {
            val view = web
            val p = presentation
            val vd = display
            // 先清字段：dismiss 会回调 OnDismissListener，别让它把下一次重建的状态清掉。
            web = null
            presentation = null
            display = null
            // 先把 Presentation 窗口摘掉（WebView 已不在 window 上），再 destroy / release。
            if (p != null) runCatching { p.dismiss() }
            if (view != null) {
                runCatching { view.stopLoading() }
                runCatching { view.destroy() }
            }
            if (vd != null) runCatching { vd.release() }
            touchCancelled = false
            running = false
        }

        /** 开关关闭但系统壁纸仍是本应用时，画一块安静的深色底，不留上一帧的歌词。 */
        private fun drawFallback(holder: SurfaceHolder) {
            runCatching {
                val canvas = holder.lockCanvas() ?: return
                try {
                    canvas.drawColor(Color.rgb(9, 9, 11))
                } finally {
                    holder.unlockCanvasAndPost(canvas)
                }
            }.onFailure { Log.w(TAG, "draw fallback failed", it) }
        }

        /* ────────────────── 最近任务划掉后的「一帧静态背景」休眠态 ────────────────── */

        /**
         * 主界面任务被划掉：让页面先隐藏歌词 / 控件、只画背景层；
         * 页面画好后会回调 [captureDormant]，兜底 1.5 秒后也抓一次。
         */
        fun enterDormant() {
            handler.post {
                if (destroyed) return@post
                if (!Prefs.wallpaperDormant) Prefs.wallpaperDormant = true
                if (dormantCaptured) return@post
                if (display == null || web == null) return@post
                evaluate("window.__foliaWallpaperBackgroundOnly && window.__foliaWallpaperBackgroundOnly()")
                handler.postDelayed({ captureDormant() }, 1500L)
            }
        }

        /** 把当前「只有背景」的画面抓成一帧存起来，然后销毁 WebView，只留这张静态图。 */
        fun captureDormant() {
            handler.post { captureDormantNow() }
        }

        private fun captureDormantNow() {
            if (destroyed || dormantCaptured) return
            if (!Prefs.wallpaperDormant) return
            val p = presentation ?: return
            val window = p.window ?: return
            val w = surfaceW
            val h = surfaceH
            if (w <= 0 || h <= 0) return
            dormantCaptured = true
            val bitmap = try {
                Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
            } catch (error: Throwable) {
                Log.w(TAG, "dormant bitmap alloc failed", error)
                null
            } ?: return
            try {
                PixelCopy.request(window, bitmap, { result ->
                    if (destroyed || !Prefs.wallpaperDormant) {
                        bitmap.recycle()
                        return@request
                    }
                    if (result == PixelCopy.SUCCESS) {
                        Log.i(TAG, "dormant frame captured ${bitmap.width}x${bitmap.height}")
                        saveDormantBitmap(bitmap)
                        freezeToDormantBitmap()
                    } else {
                        // 抓图失败：至少页面已经切成「只有背景」的静态画面，保持住等下次打开 App 重建。
                        Log.w(TAG, "PixelCopy failed: $result; keeping background-only page")
                        dormantCaptured = false
                        bitmap.recycle()
                    }
                }, handler)
            } catch (error: Throwable) {
                Log.w(TAG, "PixelCopy request failed", error)
                dormantCaptured = false
                bitmap.recycle()
            }
        }

        private fun saveDormantBitmap(bitmap: Bitmap) {
            runCatching {
                FileOutputStream(dormantFile()).use { out -> bitmap.compress(Bitmap.CompressFormat.PNG, 100, out) }
            }.onFailure { Log.w(TAG, "save dormant bitmap failed", it) }
            val previous = dormantBitmap
            dormantBitmap = bitmap
            if (previous != null && previous !== bitmap) runCatching { previous.recycle() }
        }

        /** 停掉 WebView / 虚拟屏（不再有任何更新），等 BufferQueue 放开后把静态帧画到壁纸表面。 */
        private fun freezeToDormantBitmap() {
            val holder = surfaceHolder
            stopRendering()
            handler.postDelayed({
                if (!destroyed && surfaceReady && Prefs.wallpaperDormant && display == null) drawDormant(holder)
            }, 350L)
        }

        private fun loadDormantBitmap(): Bitmap? {
            val file = dormantFile()
            if (!file.exists()) return null
            return runCatching { BitmapFactory.decodeFile(file.absolutePath) }.getOrNull()?.also { dormantBitmap = it }
        }

        /** 只画这一张静态图：全屏缩放、一次 lockCanvas，不跑任何 WebView / 动画。 */
        private fun drawDormant(holder: SurfaceHolder) {
            runCatching {
                val canvas = holder.lockCanvas() ?: return
                try {
                    canvas.drawColor(Color.rgb(9, 9, 11))
                    val bitmap = dormantBitmap ?: loadDormantBitmap()
                    if (bitmap != null && !bitmap.isRecycled) {
                        // 居中裁切铺满：转屏后静态帧比例变了也不拉伸变形。
                        val paint = Paint(Paint.FILTER_BITMAP_FLAG)
                        val dw = canvas.width.toFloat()
                        val dh = canvas.height.toFloat()
                        val bw = bitmap.width.toFloat()
                        val bh = bitmap.height.toFloat()
                        if (dw > 0f && dh > 0f && bw > 0f && bh > 0f) {
                            val scale = maxOf(dw / bw, dh / bh)
                            canvas.save()
                            canvas.translate((dw - bw * scale) / 2f, (dh - bh * scale) / 2f)
                            canvas.scale(scale, scale)
                            canvas.drawBitmap(bitmap, 0f, 0f, paint)
                            canvas.restore()
                        }
                    }
                } finally {
                    holder.unlockCanvasAndPost(canvas)
                }
            }.onFailure { Log.w(TAG, "draw dormant bitmap failed", it) }
        }

        /** 重新打开 App：清掉休眠、重建 WebView，恢复实时舞台。 */
        fun wakeFromDormant() {
            handler.post {
                if (destroyed) return@post
                if (!Prefs.wallpaperDormant) return@post
                Prefs.wallpaperDormant = false
                dormantCaptured = false
                dormantBitmap?.let { runCatching { it.recycle() } }
                dormantBitmap = null
                if (!surfaceReady || !Prefs.wallpaperDisplayEnabled) return@post
                startRendering(surfaceHolder)
            }
        }

        private fun createWebView(context: Context): WebView = WebView(context).apply {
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
                    request: android.webkit.WebResourceRequest,
                ): android.webkit.WebResourceResponse? {
                    val response = assetLoader.shouldInterceptRequest(request.url)
                        ?: super.shouldInterceptRequest(view, request)
                    return response
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    Log.i(TAG, "wallpaper page finished: $url")
                    handler.post { evaluate(REFRESH_JS) }
                }

                override fun onReceivedError(
                    view: WebView?,
                    request: android.webkit.WebResourceRequest?,
                    error: android.webkit.WebResourceError?,
                ) {
                    Log.w(TAG, "wallpaper page error: ${error?.description}")
                }
            }
            addJavascriptInterface(
                OverlayBridge(
                    this@FoliaWallpaperService,
                    onStageReady = { Log.i(TAG, "wallpaper stage ready") },
                    stageEvaluateJs = { script -> evaluate(script) },
                ),
                "FoliaNative",
            )
            loadUrl(WALLPAPER_URL)
        }

        fun evaluate(script: String) {
            if (destroyed) return
            handler.post {
                val view = web ?: return@post
                runCatching { view.evaluateJavascript(script, null) }
            }
        }

        /** 开关或样式变化后让原生侧和页面重新对齐；不重建 WebView，只有开关切换才启停渲染。 */
        fun syncWithPrefs() {
            handler.post {
                if (destroyed) return@post
                setTouchEventsEnabled(Prefs.wallpaperTouchEnabled)
                if (!surfaceReady) return@post
                // 休眠态只认 wake()；别因为旁路的设置同步把 WebView 又建起来。
                if (Prefs.wallpaperDormant) return@post
                if (!Prefs.wallpaperDisplayEnabled) {
                    if (display != null) {
                        stopRendering()
                        // VirtualDisplay.release() 到 BufferQueue 真正断开是异步的：等它放掉生产者
                        // 再 lockCanvas，否则会撞上 already connected。
                        val holder = surfaceHolder
                        handler.postDelayed({ drawFallback(holder) }, 350L)
                    }
                    return@post
                }
                if (display == null) startRendering(surfaceHolder) else evaluate(REFRESH_JS)
            }
        }

        fun reloadPage() {
            handler.post {
                if (destroyed) return@post
                if (Prefs.wallpaperDormant) return@post
                if (!Prefs.wallpaperDisplayEnabled) {
                    syncWithPrefs()
                    return@post
                }
                val view = web
                if (view == null) {
                    syncWithPrefs()
                    return@post
                }
                lastLyricRev = LyricRepo.revision
                lastMediaSig = mediaSignature()
                runCatching { view.reload() }
            }
        }
    }

    /**
     * 系统在最近任务里划掉本应用时会回调这里（部分 ROM 只在 Activity 侧回调，那里也接了一份）。
     * 划掉之后壁纸只留一帧静态背景，不再随媒体 / 歌词更新。
     */
    override fun onTaskRemoved(rootIntent: Intent?) {
        enterDormant(applicationContext)
        super.onTaskRemoved(rootIntent)
    }

    companion object {
        private const val TAG = "FoliaWallpaper"

        /** 和悬浮窗同一套舞台页，只是 wallpaper=1 时保留背景 / 场景并且整页不透明。 */
        const val WALLPAPER_URL =
            "https://appassets.androidplatform.net/assets/webui/index.html?page=wallpaper&mode=overlay&wallpaper=1"

        private const val REFRESH_JS =
            "window.__foliaOverlayRefresh && window.__foliaOverlayRefresh()"

        /** 至少有一个 Engine 正在渲染舞台（不是「系统当前壁纸是本应用」）。 */
        @Volatile
        var running = false
            private set

        @Volatile
        private var instance: FoliaEngine? = null

        private fun mediaSignature(): String {
            val track = MediaRepo.current
            return "${track?.key}|${track?.title}|${track?.artist}|${MediaRepo.playing}|${MediaRepo.playbackSpeed}"
        }

        /** 系统当前的动态壁纸是不是本应用的壁纸服务。 */
        fun isActiveWallpaper(context: Context): Boolean = runCatching {
            val info = WallpaperManager.getInstance(context).wallpaperInfo ?: return@runCatching false
            info.packageName == context.packageName && info.serviceName == FoliaWallpaperService::class.java.name
        }.getOrDefault(false)

        /** 所有其它 WebView 收到的原生推送（主题 / 样式 / 频谱 / 分词…）也往壁纸页面送一份。 */
        fun evaluateJs(script: String) {
            instance?.evaluate(script)
        }

        /** 主界面改了舞台参数：重载壁纸页，重新读同一份 SettingsStore。 */
        fun reload(@Suppress("UNUSED_PARAMETER") context: Context) {
            instance?.reloadPage()
        }

        /** 壁纸显示开关切换后调用：开 → 开始渲染；关 → 停掉 WebView 并画深色底。 */
        fun syncConfig(@Suppress("UNUSED_PARAMETER") context: Context) {
            instance?.syncWithPrefs()
        }

        /** 壁纸页已经把画面切成「只有背景」：开始抓这一帧。 */
        fun markBackgroundReady() {
            instance?.captureDormant()
        }

        /**
         * 最近任务把主界面划掉：壁纸进入「只显示一帧背景」的休眠态。
         * 先同步落盘标志（进程可能马上被系统收走），再让正在跑的 Engine 抓图并停掉 WebView。
         */
        fun enterDormant(@Suppress("UNUSED_PARAMETER") context: Context) {
            if (!Prefs.wallpaperDisplayEnabled) return
            if (!Prefs.wallpaperDormant) Prefs.wallpaperDormant = true
            instance?.enterDormant()
        }

        /** 用户重新打开 App：结束休眠，重建 WebView，恢复实时舞台。 */
        fun wake(@Suppress("UNUSED_PARAMETER") context: Context) {
            if (!Prefs.wallpaperDormant) return
            val engine = instance
            if (engine != null) engine.wakeFromDormant() else Prefs.wallpaperDormant = false
        }
    }
}
