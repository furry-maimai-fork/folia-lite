package com.folialite.wallpaper

import android.app.KeyguardManager
import android.app.Presentation
import android.app.WallpaperManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.ColorDrawable
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.service.wallpaper.WallpaperService
import android.util.Log
import android.view.Gravity
import android.view.MotionEvent
import android.view.SurfaceHolder
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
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
import com.folialite.overlay.ForegroundApps
import com.folialite.overlay.OverlayBridge
import org.json.JSONObject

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
        private var engineVisible = false
        private var interactive = true
        private var pausedForHidden = false
        private var pageLoaded = false
        private var reloadWhenVisible = false
        private var lastLyricRev = -1
        private var lastMediaSig = ""
        private var rootView: FrameLayout? = null
        private var touchCancelled = false
        // 手指移过 touchSlop 后进入「拖动」：转发给页面，用来滚面板 / 拖滑杆。原地不动抬起仍是点击。
        private var touchDragging = false
        private var touchDownX = 0f
        private var touchDownY = 0f
        private val touchSlop by lazy { 24f * resources.displayMetrics.density }

        // 触摸代理窗（SYSTEM_ALERT_WINDOW 全屏透明层）：很多国产桌面根本不把触摸转给壁纸引擎，
        // 所以有「悬浮窗 + 使用情况访问」权限时改由桌面上的透明 overlay 收触摸，再回传页面。
        private var touchProxy: View? = null
        private var touchProxyRetryAt = 0L
        private var engineTouchEnabled: Boolean? = null

        private val assetLoader by lazy {
            WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", com.folialite.LiteAssetHandler(this@FoliaWallpaperService))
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
                .addPathHandler(
                    "/wallpaper-bg/",
                    WebViewAssetLoader.InternalStoragePathHandler(
                        this@FoliaWallpaperService,
                        com.folialite.WallpaperBackgroundStore.root(this@FoliaWallpaperService),
                    ),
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

        // 系统亮灭屏兜底：灭屏后即使 onVisibilityChanged(false) 迟到，也马上停止渲染。
        private val screenReceiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                when (intent?.action) {
                    Intent.ACTION_SCREEN_OFF -> {
                        interactive = false
                        pauseForHidden("screen-off")
                    }
                    Intent.ACTION_SCREEN_ON -> {
                        interactive = true
                        resumeIfVisible("screen-on")
                    }
                }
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
            // 触摸走 WallpaperService 自带的 API（setTouchEventsEnabled + Engine.onTouchEvent）：
            // 透明代理窗暂时关闭（TOUCH_PROXY_ENABLED=false），方便用 adb 确认引擎到底收不收得到桌面转发。
            instance = this
            interactive = getSystemService(PowerManager::class.java)?.isInteractive ?: true
            applyTouchStrategy()
            if (TOUCH_PROXY_ENABLED) handler.postDelayed(touchProxyTick, 600L)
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
            val screenFilter = IntentFilter().apply {
                addAction(Intent.ACTION_SCREEN_ON)
                addAction(Intent.ACTION_SCREEN_OFF)
            }
            ContextCompat.registerReceiver(
                this@FoliaWallpaperService,
                screenReceiver,
                screenFilter,
                ContextCompat.RECEIVER_NOT_EXPORTED,
            )
        }

        override fun onSurfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
            super.onSurfaceChanged(holder, format, width, height)
            if (width <= 0 || height <= 0) return
            surfaceReady = true
            surfaceW = width
            surfaceH = height
            Log.i(TAG, "surface changed ${width}x${height} visible=$engineVisible interactive=$interactive enabled=${Prefs.wallpaperDisplayEnabled}")
            if (!Prefs.wallpaperDisplayEnabled) {
                stopRendering()
                drawFallback(holder)
                return
            }
            val vd = display
            if (vd == null || web == null) {
                // 首次启动必须等壁纸可见且亮屏；已有页面在后台只是暂停，尺寸变化仍然同步。
                if (!engineVisible || !interactive) return
                startRendering(holder)
                return
            }
            // 转屏 / 折叠屏导致壁纸表面尺寸变化：直接改虚拟屏，页面收到 resize 后自己重排。
            runCatching {
                if (vd.surface != holder.surface) vd.surface = holder.surface
                vd.resize(width, height, resources.displayMetrics.densityDpi)
                applyOrientation()
                evaluate(REFRESH_JS)
            }.onFailure {
                Log.w(TAG, "resize virtual display failed, rebuilding", it)
                startRendering(holder)
            }
        }

        /**
         * 壁纸层的触摸：只吃「点击」。
         *
         * 系统（桌面）会把落在壁纸上的触摸也送一份到这里；滑动翻页等手势本来就被桌面消费。
         * 这里再滤一次：按下后位移超过 touchSlop、按住太久（> 600ms）或出现第二根手指就作废，
         * 只有原地抬手才当成一次点击。点击不再直接 dispatchTouchEvent（虚拟屏里的 WebView
         * 对合成 MotionEvent 的命中不稳定），而是把坐标换算成页面 CSS 坐标，调页面里的
         * `window.__foliaWallpaperTap(x, y)`：由它 elementFromPoint 命中元素并派发
         * pointerdown/up + click，跟真实点击走同一条 React 事件链。
         */
        override fun onTouchEvent(event: MotionEvent) {
            // 代理窗可用时引擎这路已被关掉，避免和代理窗重复收到同一笔点击（否则会点两次）。
            Log.d(TAG, "engine touch action=${event.actionMasked} x=${event.x} y=${event.y} ptrs=${event.pointerCount} touchEnabled=${Prefs.wallpaperTouchEnabled}")
            if (!Prefs.wallpaperTouchEnabled) return
            handleTapTracking(event, event.x, event.y)
        }

        /** 点击过滤器，给壁纸引擎 / 透明代理窗两路输入用；(x, y) 是壁纸表面像素坐标。 */
        private fun handleTapTracking(event: MotionEvent, x: Float, y: Float) {
            if (!Prefs.wallpaperTouchEnabled) return
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    touchCancelled = false
                    touchDragging = false
                    touchDownX = x
                    touchDownY = y
                }
                MotionEvent.ACTION_MOVE -> {
                    if (touchCancelled) return
                    if (event.pointerCount > 1) {
                        // 第二根手指：放弃本次点击 / 拖动，避免多指误触面板。
                        if (touchDragging) dispatchDragCancel()
                        touchDragging = false
                        touchCancelled = true
                        return
                    }
                    val moved = kotlin.math.abs(x - touchDownX) > touchSlop ||
                        kotlin.math.abs(y - touchDownY) > touchSlop
                    if (!moved) return
                    if (!touchDragging) {
                        touchDragging = true
                        Log.d(TAG, "drag start at down=$touchDownX,$touchDownY")
                        dispatchDragStart(touchDownX, touchDownY)
                    }
                    dispatchDragMove(x, y)
                }
                MotionEvent.ACTION_POINTER_DOWN -> {
                    if (touchDragging) dispatchDragCancel()
                    touchDragging = false
                    touchCancelled = true
                }
                MotionEvent.ACTION_UP -> {
                    val moved = kotlin.math.abs(x - touchDownX) > touchSlop ||
                        kotlin.math.abs(y - touchDownY) > touchSlop
                    val tooLong = event.eventTime - event.downTime > 600L
                    Log.d(TAG, "tap check moved=$moved tooLong=$tooLong cancelled=$touchCancelled dragging=$touchDragging")
                    if (touchDragging) {
                        dispatchDragEnd(x, y)
                        touchDragging = false
                    } else if (!touchCancelled && !moved && !tooLong) {
                        dispatchTap(x, y)
                    }
                    touchCancelled = false
                }
                MotionEvent.ACTION_CANCEL -> {
                    if (touchDragging) dispatchDragCancel()
                    touchDragging = false
                    touchCancelled = false
                }
            }
        }

        /**
         * 有没有条件走透明代理窗：需要「显示在其他应用上层」+「使用情况访问」（判断桌面是否在前台）。
         * 现在 TOUCH_PROXY_ENABLED=false：不用代理窗，只靠 WallpaperService.Engine.onTouchEvent。
         */
        private fun proxyCapable(): Boolean = TOUCH_PROXY_ENABLED && runCatching {
            Settings.canDrawOverlays(this@FoliaWallpaperService) &&
                ForegroundApps.hasUsageAccess(this@FoliaWallpaperService)
        }.getOrDefault(false)

        /**
         * 决定触摸走哪一路：代理窗可用 → 引擎这路关掉（只吃代理窗的一次点击）；
         * 没这两个权限 → 退回 Engine.onTouchEvent（有些桌面会转发，有些不转发）。
         */
        private fun applyTouchStrategy() {
            val want = Prefs.wallpaperTouchEnabled && !proxyCapable()
            if (engineTouchEnabled == want) return
            engineTouchEnabled = want
            runCatching { setTouchEventsEnabled(want) }.onFailure { Log.w(TAG, "setTouchEventsEnabled failed", it) }
        }

        private val touchProxyTick = object : Runnable {
            override fun run() {
                if (destroyed || !TOUCH_PROXY_ENABLED) return
                runCatching {
                    applyTouchStrategy()
                    syncTouchProxy()
                }.onFailure { Log.w(TAG, "touch proxy tick failed", it) }
                handler.postDelayed(this, 450L)
            }
        }

        /**
         * 只有「触摸支持开 + 壁纸显示开 + 当前是本应用的动态壁纸 + 亮屏解锁 + 桌面在前台」
         * 才挂透明触摸代理窗；切到别的 App / 锁屏 / 进后台立刻摘掉，不会挡住别的界面。
         */
        private fun syncTouchProxy() {
            val svc = this@FoliaWallpaperService
            if (!Prefs.wallpaperTouchEnabled || !Prefs.wallpaperDisplayEnabled || !proxyCapable() ||
                !running || web == null || !surfaceReady
            ) {
                hideTouchProxy()
                return
            }
            val interactive = svc.getSystemService(PowerManager::class.java)?.isInteractive ?: true
            val locked = svc.getSystemService(KeyguardManager::class.java)?.isKeyguardLocked == true
            val pkg = ForegroundApps.currentPackage(svc)
            val onHome = pkg != null && pkg != svc.packageName && ForegroundApps.isLauncher(svc, pkg)
            val show = interactive && !locked && onHome && isActiveWallpaper(svc)
            if (!show) {
                hideTouchProxy()
                return
            }
            if (touchProxy != null) return
            if (SystemClock.uptimeMillis() < touchProxyRetryAt) return
            val wm = svc.getSystemService(Context.WINDOW_SERVICE) as? WindowManager ?: return
            val params = WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                    WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                    WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or
                    WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS or
                    WindowManager.LayoutParams.FLAG_TRANSLUCENT_NAVIGATION or
                    WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
                PixelFormat.TRANSLUCENT,
            ).apply {
                gravity = Gravity.TOP or Gravity.START
                if (android.os.Build.VERSION.SDK_INT >= 30) {
                    layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                } else if (android.os.Build.VERSION.SDK_INT >= 28) {
                    layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                }
                title = "folia-wallpaper-touch"
            }
            val view = TouchProxyView(svc)
            try {
                wm.addView(view, params)
                touchProxy = view
                Log.i(TAG, "touch proxy attached on launcher=$pkg")
            } catch (error: Throwable) {
                touchProxyRetryAt = SystemClock.uptimeMillis() + 5000L
                Log.w(TAG, "add touch proxy failed", error)
            }
        }

        private fun hideTouchProxy() {
            val view = touchProxy ?: return
            touchProxy = null
            runCatching {
                (this@FoliaWallpaperService.getSystemService(Context.WINDOW_SERVICE) as? WindowManager)?.removeView(view)
            }.onFailure { Log.w(TAG, "remove touch proxy failed", it) }
            Log.i(TAG, "touch proxy detached")
        }

        /** 全屏透明触摸层：坐标按代理窗实际尺寸缩放到壁纸表面，再走同一个点击过滤器。 */
        private inner class TouchProxyView(context: Context) : View(context) {
            override fun onTouchEvent(event: MotionEvent): Boolean {
                val w = width.coerceAtLeast(1)
                val h = height.coerceAtLeast(1)
                if (surfaceW <= 0 || surfaceH <= 0) return true
                val sx = event.x * surfaceW / w
                val sy = event.y * surfaceH / h
                handleTapTracking(event, sx, sy)
                return true
            }
        }

        /**
         * 表面像素 → 页面 CSS 像素，调页面里的点击分发函数。
         * 强制横屏时 WebView 在容器里顺时针转了 90°（布局尺寸为长边 × 短边），坐标要逆变换：
         *   localX = surfaceY, localY = surfaceW - surfaceX
         * 普通模式 view 尺寸就是表面尺寸，直接按 density 换成 CSS px。
         */
        private fun cssPoint(surfaceX: Float, surfaceY: Float): Pair<Float, Float>? {
            val view = web ?: return null
            if (!running) return null
            val density = resources.displayMetrics.density.coerceAtLeast(0.5f)
            val forced = Prefs.forceLandscape && Prefs.forceLandscapeWallpaper && surfaceH > surfaceW
            val localX: Float
            val localY: Float
            if (forced) {
                localX = surfaceY
                localY = surfaceW - surfaceX
            } else {
                localX = surfaceX * (if (view.width > 0) view.width.toFloat() / surfaceW else 1f)
                localY = surfaceY * (if (view.height > 0) view.height.toFloat() / surfaceH else 1f)
            }
            return (localX / density) to (localY / density)
        }

        private fun dispatchTap(surfaceX: Float, surfaceY: Float) {
            val point = cssPoint(surfaceX, surfaceY) ?: return
            val (cssX, cssY) = point
            val view = web
            Log.d(TAG, "dispatchTap surface=$surfaceX,$surfaceY css=$cssX,$cssY view=${view?.width}x${view?.height}")
            evaluate("window.__foliaWallpaperTap&&window.__foliaWallpaperTap($cssX,$cssY)")
        }

        // 拖动只给「可滚动面板 / 滑杆」用：JS 会在按下位置找可滚动祖先或 input[type=range]，
        // 找不到就不做任何事（桌面上的滑动手势仍然只是别处的事，这里不会改变页面）。
        private fun dispatchDragStart(surfaceX: Float, surfaceY: Float) {
            val point = cssPoint(surfaceX, surfaceY) ?: return
            Log.d(TAG, "dispatchDragStart css=${point.first},${point.second}")
            evaluate("window.__foliaWallpaperDragStart&&window.__foliaWallpaperDragStart(${point.first},${point.second})")
        }

        private fun dispatchDragMove(surfaceX: Float, surfaceY: Float) {
            val point = cssPoint(surfaceX, surfaceY) ?: return
            evaluate("window.__foliaWallpaperDragMove&&window.__foliaWallpaperDragMove(${point.first},${point.second})")
        }

        private fun dispatchDragEnd(surfaceX: Float, surfaceY: Float) {
            val point = cssPoint(surfaceX, surfaceY)
            Log.d(TAG, "dispatchDragEnd css=${point?.first},${point?.second}")
            if (point == null) {
                evaluate("window.__foliaWallpaperDragCancel&&window.__foliaWallpaperDragCancel()")
            } else {
                evaluate("window.__foliaWallpaperDragEnd&&window.__foliaWallpaperDragEnd(${point.first},${point.second})")
            }
        }

        private fun dispatchDragCancel() {
            Log.d(TAG, "dispatchDragCancel")
            evaluate("window.__foliaWallpaperDragCancel&&window.__foliaWallpaperDragCancel()")
        }

        /**
         * 壁纸页被强制横屏时：和悬浮窗一样，不转系统，只把里面的 WebView 在容器里顺时针转 90°，
         * 让内容按「长边 × 短边」排版；只影响壁纸层（Prefs.forceLandscapeWallpaper）。
         */
        private fun applyOrientation() {
            val view = web ?: return
            val root = rootView ?: return
            if (surfaceW <= 0 || surfaceH <= 0) return
            val forced = Prefs.forceLandscape && Prefs.forceLandscapeWallpaper && surfaceH > surfaceW
            val child = (view.layoutParams as? FrameLayout.LayoutParams) ?: FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT,
            )
            if (forced) {
                val longSide = maxOf(surfaceW, surfaceH)
                val shortSide = minOf(surfaceW, surfaceH)
                child.width = longSide
                child.height = shortSide
                child.gravity = Gravity.TOP or Gravity.START
                view.layoutParams = child
                view.rotation = 90f
                view.translationX = -(longSide - shortSide) / 2f
                view.translationY = (longSide - shortSide) / 2f
            } else {
                child.width = FrameLayout.LayoutParams.MATCH_PARENT
                child.height = FrameLayout.LayoutParams.MATCH_PARENT
                child.gravity = Gravity.TOP or Gravity.START
                view.layoutParams = child
                view.rotation = 0f
                view.translationX = 0f
                view.translationY = 0f
            }
            view.requestLayout()
            root.requestLayout()
        }

        override fun onSurfaceDestroyed(holder: SurfaceHolder) {
            surfaceReady = false
            stopRendering()
            super.onSurfaceDestroyed(holder)
        }

        override fun onVisibilityChanged(visible: Boolean) {
            super.onVisibilityChanged(visible)
            Log.i(TAG, "visibility=$visible interactive=$interactive hasWeb=${web != null}")
            engineVisible = visible
            if (!visible) {
                // 不在桌面 / 锁屏：暂停现有 WebView 的渲染和 JS 定时器，但保留页面与舞台实例。
                pauseForHidden("visibility-hidden")
                return
            }
            if (!Prefs.wallpaperDisplayEnabled) {
                if (surfaceReady) drawFallback(surfaceHolder)
                return
            }
            if (!interactive) return
            // 恢复已有页面：不 reload、不重建 WebView，只 onResume + 推送当前状态和时间轴。
            resumeIfVisible("visibility-visible")
            runCatching { com.folialite.lan.StyleSync.broadcastPull() }
        }

        override fun onDestroy() {
            destroyed = true
            LyricRepo.removeListener(lyricListener)
            MediaRepo.removeListener(mediaListener)
            runCatching { this@FoliaWallpaperService.unregisterReceiver(themeReceiver) }
            runCatching { this@FoliaWallpaperService.unregisterReceiver(assetReceiver) }
            runCatching { this@FoliaWallpaperService.unregisterReceiver(screenReceiver) }
            if (instance === this) instance = null
            handler.removeCallbacks(touchProxyTick)
            hideTouchProxy()
            stopRendering()
            super.onDestroy()
        }

        /** 建私有虚拟屏 + Presentation，把壁纸页面放进这块硬件加速窗口。 */
        private fun startRendering(holder: SurfaceHolder) {
            if (destroyed || !engineVisible || !interactive || !Prefs.wallpaperDisplayEnabled) return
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
            // 包一层 FrameLayout：强制横屏（壁纸）时和 OverlayService 一样在里面旋转 WebView。
            val container = FrameLayout(this@FoliaWallpaperService).apply {
                clipChildren = false
                clipToPadding = false
                addView(
                    view,
                    FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT,
                        FrameLayout.LayoutParams.MATCH_PARENT,
                    ),
                )
            }
            p.setContentView(
                container,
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
            rootView = container
            web = view
            pageLoaded = false
            running = true
            pausedForHidden = false
            Log.i(TAG, "rendering started ${w}x${h} dpi=$dpi")
            applyOrientation()
            lastLyricRev = LyricRepo.revision
            lastMediaSig = mediaSignature()
            // 页面首帧 / 状态初始化完成后再催一次，免得错过启动瞬间的原生事件。
            handler.postDelayed({ evaluate(REFRESH_JS) }, 1200L)
        }

        /**
         * 隐藏 / 灭屏：只按 WebView 级别 onPause，保留已经加载的页面、图片和舞台实例。
         * 不销毁 Presentation / VirtualDisplay / WebView，返回前台时原页面直接 onResume，
         * 再由原生推送当前状态和时间轴，避免重新加载出现黑屏 / 闪一下。
         */
        private fun pauseForHidden(reason: String) {
            if (destroyed) return
            hideTouchProxy()
            val view = web ?: return
            // 页面还没 load 完时 onPause 会把 Chromium 的 canvas 留在 0×0，onResume 也回不来。
            // 首屏加载中的短暂不可见先不暂停；onPageFinished 时若仍隐藏再补暂停。
            if (!pageLoaded) return
            if (pausedForHidden) return
            pausedForHidden = true
            runCatching { view.onPause() }.onFailure { Log.w(TAG, "pause webview failed", it) }
            Log.i(TAG, "rendering paused in place: $reason visible=$engineVisible interactive=$interactive")
        }

        /** 回到桌面 / 锁屏 / 亮屏：只有壁纸真的可见且功能开着才恢复。 */
        private fun resumeIfVisible(reason: String) {
            Log.i(TAG, "resume check: $reason destroyed=$destroyed surfaceReady=$surfaceReady visible=$engineVisible interactive=$interactive enabled=${Prefs.wallpaperDisplayEnabled}")
            if (destroyed || !surfaceReady || !engineVisible || !interactive || !Prefs.wallpaperDisplayEnabled) return
            val view = web
            if (view == null || display == null) {
                Log.i(TAG, "rendering resume requested: $reason")
                startRendering(surfaceHolder)
                return
            }
            if (!pausedForHidden) return
            pausedForHidden = false
            applyOrientation()
            runCatching {
                view.onResume()
                view.resumeTimers()
                view.postInvalidate()
            }.onFailure { Log.w(TAG, "resume webview failed", it) }
            if (reloadWhenVisible) {
                reloadWhenVisible = false
                lastLyricRev = LyricRepo.revision
                lastMediaSig = mediaSignature()
                pageLoaded = false
                runCatching { view.reload() }
            } else {
                // 不重新渲染页面：只把暂停期间的最新状态 / 时间轴推给还活着的页面。
                handler.post { evaluate(REFRESH_JS) }
            }
            Log.i(TAG, "rendering resumed in place: $reason")
        }

        private fun stopRendering() {
            val view = web
            val p = presentation
            val vd = display
            // 先清字段：dismiss 会回调 OnDismissListener，别让它把下一次重建的状态清掉。
            web = null
            rootView = null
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
            touchDragging = false
            pausedForHidden = false
            pageLoaded = false
            reloadWhenVisible = false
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
                    if (view != null && this@FoliaEngine.web === view) {
                        pageLoaded = true
                        if (!engineVisible || !interactive) pauseForHidden("page-loaded-hidden")
                    }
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

        fun refreshOrientation() {
            handler.post { applyOrientation() }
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
                applyTouchStrategy()
                if (!surfaceReady) return@post
                syncTouchProxy()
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
                if (!engineVisible || !interactive) return@post
                if (display == null) {
                    startRendering(surfaceHolder)
                } else {
                    applyOrientation()
                    evaluate(REFRESH_JS)
                }
            }
        }

        fun reloadPage() {
            handler.post {
                if (destroyed) return@post
                if (!Prefs.wallpaperDisplayEnabled) {
                    syncWithPrefs()
                    return@post
                }
                val view = web
                if (view == null) {
                    syncWithPrefs()
                    return@post
                }
                // 后台暂停时不要偷偷 reload 消耗资源；记下来，等真正回到可见时再刷新页面。
                if (pausedForHidden || !engineVisible || !interactive) {
                    reloadWhenVisible = true
                    return@post
                }
                lastLyricRev = LyricRepo.revision
                lastMediaSig = mediaSignature()
                pageLoaded = false
                runCatching { view.reload() }
            }
        }
    }

    companion object {
        private const val TAG = "FoliaWallpaper"

        /**
         * 临时关掉「全屏透明触摸代理窗」（2.5.1 里那种靠 SYSTEM_ALERT_WINDOW 收点击的方式）。
         * 关掉后触摸只走壁纸自带 API：Engine.setTouchEventsEnabled(true) → Engine.onTouchEvent。
         * 等 adb 确认桌面是否把触摸转发给壁纸窗口之后，再决定要不要重新打开。
         */
        private const val TOUCH_PROXY_ENABLED = false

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
        fun reload() {
            instance?.reloadPage()
        }

        /** 壁纸显示开关切换后调用：开 → 开始渲染；关 → 停掉 WebView 并画深色底。 */
        fun syncConfig(@Suppress("UNUSED_PARAMETER") context: Context) {
            instance?.syncWithPrefs()
            com.folialite.widget.FoliaWidgetStageService.reloadAll()
        }

        /** 「强制横屏 → 壁纸」设置变化后调用：重排壁纸 WebView 的横竖方向。 */
        fun refreshOrientation(@Suppress("UNUSED_PARAMETER") context: Context) {
            instance?.refreshOrientation()
        }
    }
}
