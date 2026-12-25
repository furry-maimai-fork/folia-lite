package com.folialite

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.IntentFilter
import android.graphics.Color
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.view.WindowManager
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewClientCompat
import com.folialite.overlay.OverlayService
import com.folialite.audio.SystemAudioService
import org.json.JSONObject

class MainActivity : AppCompatActivity() {
    private lateinit var web: WebView

    /**
     * 全量模式：主 WebView 已经交给 B 站 Toy 上的完整版 Folia。
     * 这是单向的，没有回 Lite 的路径；不写任何偏好，下一次冷启动仍然是 Lite。
     */
    @Volatile
    private var fullMode = false
    private var fullModeHistoryCleared = false
    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null
    private var pendingCappellaKind: String? = null
    private var pendingCappellaCallback: String? = null
    private var pendingVideoCallback: String? = null
    private var pendingFontCallback: String? = null
    private var pendingModCallback: String? = null
    private var pendingAppIconCallback: String? = null
    private var pendingAudioPermissionRequest: PermissionRequest? = null
    private var pendingSystemAudioAfterPermission = false
    private var pendingMicrophoneAfterPermission = false
    private val modPicker = registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        val callbackId = pendingModCallback
        pendingModCallback = null
        if (callbackId == null) return@registerForActivityResult
        val json = if (uri == null) {
            JSONObject().put("ok", false).put("error", NativeTexts.notSelectedZip()).toString()
        } else {
            ModStore.importZip(this, uri).toString()
        }
        evaluateJs(
            "window.__foliaModPicked && window.__foliaModPicked(" +
                "${JSONObject.quote(callbackId)}, ${JSONObject.quote(json)})",
        )
    }
    private val themeReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val json = intent?.getStringExtra(ThemePush.EXTRA_JSON) ?: return
            evaluateJs(
                "window.__foliaThemePushed && window.__foliaThemePushed(${JSONObject.quote(json)})",
            )
        }
    }
    private val assetReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val kind = intent?.getStringExtra(AssetPush.EXTRA_KIND) ?: return
            val json = intent.getStringExtra(AssetPush.EXTRA_JSON) ?: return
            evaluateJs(
                "window.__foliaAssetPushed && window.__foliaAssetPushed(" +
                    "${JSONObject.quote(kind)}, ${JSONObject.quote(json)})",
            )
        }
    }
    private val cappellaPicker = registerForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris ->
        val kind = pendingCappellaKind
        val callbackId = pendingCappellaCallback
        pendingCappellaKind = null
        pendingCappellaCallback = null
        if (kind == null || callbackId == null) return@registerForActivityResult
        val json = CappellaStore.importUris(this, kind, uris.orEmpty())
        AssetPush.push(this, "cappella", json.toString())
        evaluateJs(
            "window.__foliaCappellaPicked && window.__foliaCappellaPicked(" +
                "${JSONObject.quote(callbackId)}, ${JSONObject.quote(json.toString())})",
        )
    }
    private var pendingWallpaperBgCallback: String? = null
    private var pendingWallpaperBgKind: String = "image"
    private val wallpaperBackgroundPicker = registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        val callbackId = pendingWallpaperBgCallback
        val kind = pendingWallpaperBgKind
        pendingWallpaperBgCallback = null
        if (callbackId == null) return@registerForActivityResult
        val json = if (uri == null) {
            JSONObject().put("ok", false).put("error", "未选择文件").toString()
        } else {
            WallpaperBackgroundStore.importUri(this, uri, kind).toString()
        }
        evaluateJs(
            "window.__foliaWallpaperBackgroundPicked && window.__foliaWallpaperBackgroundPicked(" +
                "${JSONObject.quote(callbackId)}, ${JSONObject.quote(json)})",
        )
    }
    private val videoPicker = registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        val callbackId = pendingVideoCallback
        pendingVideoCallback = null
        if (callbackId == null) return@registerForActivityResult
        val json = if (uri == null) {
            JSONObject().put("ok", false).put("error", NativeTexts.notSelectedVideo()).toString()
        } else {
            VideoStore.importUri(this, uri).toString()
        }
        if (uri != null) AssetPush.push(this, "video", json)
        evaluateJs(
            "window.__foliaVideoPicked && window.__foliaVideoPicked(" +
                "${JSONObject.quote(callbackId)}, ${JSONObject.quote(json)})",
        )
    }
    private val fontPicker = registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        val callbackId = pendingFontCallback
        pendingFontCallback = null
        if (callbackId == null) return@registerForActivityResult
        val json = if (uri == null) {
            JSONObject().put("ok", false).put("error", NativeTexts.notSelectedFont()).toString()
        } else {
            FontStore.importUri(this, uri).toString()
        }
        if (uri != null) AssetPush.push(this, "font", json)
        evaluateJs(
            "window.__foliaFontPicked && window.__foliaFontPicked(" +
            "${JSONObject.quote(callbackId)}, ${JSONObject.quote(json)})",
        )
    }
    private val appIconPicker = registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        val callbackId = pendingAppIconCallback
        pendingAppIconCallback = null
        if (callbackId == null) return@registerForActivityResult
        if (uri == null) {
            deliverAppIconResult(callbackId, JSONObject().put("ok", false).put("error", NativeTexts.notSelectedImage()).toString())
            return@registerForActivityResult
        }
        Thread {
            val json = AppIconManager.applyCustomFromUri(applicationContext, uri)
            runOnUiThread { deliverAppIconResult(callbackId, json) }
        }.start()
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
            .addPathHandler("/spectrum/", WebViewAssetLoader.InternalStoragePathHandler(this, SpectrumStore.root(this)))
            .addPathHandler("/mods/", ModAssetHandler(ModStore.root(this)))
            .build()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        instance = this
        /*
         * 系统返回必须挂在 OnBackPressedDispatcher 上。
         *
         * targetSdk 36 在 Android 15+ 默认开启预测性返回，平台只认 OnBackInvokedCallback：
         * 只重写 onBackPressed() 的话它一次都不会被调用，返回键退化成「结束 Activity」，
         * 再被系统丢到后台——表现就是「按返回直接最小化」，JS 的 __foliaHandleBack
         * （面板 / 弹窗 / 播放页 → 电台墙）整条链一次都收不到。
         * dispatcher 在旧系统上照样走 onBackPressed，所以这里是唯一的入口。
         */
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                handleSystemBack()
            }
        })
        applyForceLandscape()
        applySystemBars()
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.TRANSPARENT

        web = WebView(this).apply {
            setBackgroundColor(Color.BLACK)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = true
            settings.allowContentAccess = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.textZoom = 100
            settings.loadWithOverviewMode = false
            settings.useWideViewPort = true
            overScrollMode = View.OVER_SCROLL_NEVER
            isVerticalScrollBarEnabled = false
            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(
                    webView: WebView,
                    filePathCallback: ValueCallback<Array<Uri>>,
                    fileChooserParams: FileChooserParams,
                ): Boolean {
                    fileChooserCallback?.onReceiveValue(null)
                    fileChooserCallback = filePathCallback
                    return try {
                        startActivityForResult(fileChooserParams.createIntent(), FILE_CHOOSER_REQUEST)
                        true
                    } catch (_: Exception) {
                        fileChooserCallback = null
                        false
                    }
                }

                override fun onPermissionRequest(request: PermissionRequest) {
                    val wantsAudio = request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                    if (!wantsAudio) {
                        request.deny()
                        return
                    }
                    if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.RECORD_AUDIO)
                        == PackageManager.PERMISSION_GRANTED
                    ) {
                        request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                    } else {
                        pendingAudioPermissionRequest?.deny()
                        pendingAudioPermissionRequest = request
                        ActivityCompat.requestPermissions(
                            this@MainActivity,
                            arrayOf(Manifest.permission.RECORD_AUDIO),
                            AUDIO_PERMISSION_REQUEST,
                        )
                    }
                }
            }
            webViewClient = object : WebViewClientCompat() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: android.webkit.WebResourceRequest,
                ): android.webkit.WebResourceResponse? {
                    // 全量模式下 WebView 里是远端页面：本机文件（/user、/video、/font…）不再交给它。
                    if (fullMode) return null
                    return assetLoader.shouldInterceptRequest(request.url)
                        ?: super.shouldInterceptRequest(view, request)
                }

                override fun shouldOverrideUrlLoading(
                    view: WebView,
                    request: android.webkit.WebResourceRequest,
                ): Boolean {
                    // 全量模式是单向的：历史里万一还留着 Lite 那一页，也不允许跳回去。
                    if (fullMode && request.url.host == "appassets.androidplatform.net") {
                        view.loadUrl(FULL_MODE_URL)
                        return true
                    }
                    return super.shouldOverrideUrlLoading(view, request)
                }

                override fun onPageFinished(view: WebView, url: String) {
                    super.onPageFinished(view, url)
                    // 页面加载完成前注入的 CSS 变量可能丢失；这里补发当前安全区，
                    // 顶部返回/HUD 才能按状态栏高度避让。内容仍然是全屏的。
                    FullscreenCutout.publishCurrentInsets(view)
                    if (!fullMode) return
                    // 进全量模式后清一次历史：返回键只会在 Toy 页面内部后退，不会回到 Lite。
                    if (!fullModeHistoryCleared && url.startsWith(BILIBILI_TOY_PREFIX)) {
                        fullModeHistoryCleared = true
                        view.clearHistory()
                    }
                    applyFullModeChrome(view)
                }
            }
            addJavascriptInterface(NativeBridge(this@MainActivity), "FoliaNative")
            // 设置里选了「启动直接进入歌词动画」就直接开播放页（stage）；默认还是电台墙。
            val startPage = if (Prefs.startInPlayer) "stage" else "wall"
            loadUrl("https://appassets.androidplatform.net/assets/webui/index.html?page=$startPage")
        }
        setContentView(web)
        // 系统栏是否常显由设置控制；内容保持全屏，只让顶部按钮避开系统栏。
        applySystemBars()
        ContextCompat.registerReceiver(
            this,
            themeReceiver,
            IntentFilter(ThemePush.ACTION),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        ContextCompat.registerReceiver(
            this,
            assetReceiver,
            IntentFilter(AssetPush.ACTION),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        applyKeepScreenOn()
        // 扫码进来的（App Link / folialite://）：拿到主机地址和配对码就直接连电脑。
        handleLinkIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleLinkIntent(intent)
    }

    /**
     * 解析「一个二维码两种归宿」的链接：
     *
     * `https://dl.folia-ce.cn/?h=<ip>&p=<port>&c=<配对码>[&n=<名字>]`
     *   —— 装了 App 就是 App Link，直接进来配对；没装就是浏览器打开下载页。
     * `folialite://pair?h=…&p=…&c=…`
     *   —— 自定义 scheme，App Link 没验证通过时也能用。
     *
     * 参数里不放 token：二维码会被截图转发，放一次性配对码更安全（配对成功后电脑自己换码）。
     */
    private fun handleLinkIntent(intent: Intent?) {
        val data = intent?.data ?: return
        // 全量模式是单向的，别在这里改网络状态；先退出再扫码。
        if (fullMode) return
        if (!com.folialite.lan.LanLink.connectFromLinkText(data.toString())) return
        // 让网页立刻反映「已选电脑版 / 连接中」，不等下一次 700ms 轮询。
        evaluateJs("window.__foliaResume && window.__foliaResume()")
    }

    /** 从相册挑一张二维码图片来配对（相机扫码交给系统相机，不额外要相机权限）。 */
    fun pickQrImage() {
        runOnUiThread {
            val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
                type = "image/*"
                addCategory(Intent.CATEGORY_OPENABLE)
            }
            runCatching { startActivityForResult(intent, QR_PICK_REQUEST) }
                .onFailure { evaluateJs("window.__foliaQueueToast && window.__foliaQueueToast(${JSONObject.quote(NativeTexts.noGalleries())})") }
        }
    }

    override fun onResume() {
        super.onResume()
        // 从系统壁纸预览 / 授权页回来：下次 state() 立刻看到新的壁纸归属与权限。
        StateJson.invalidatePermissionCache()
        applyForceLandscape()
        applySystemBars()
        OverlayService.setAppForeground(true)
        if (Prefs.overlayEnabled && Settings.canDrawOverlays(this)) OverlayService.start(this)
        if (Prefs.remoteWindowEnabled && Settings.canDrawOverlays(this)) {
            com.folialite.remote.RemoteWindowService.start(this)
        }
        com.folialite.statusbar.StatusBarLyricsService.sync(this)
        com.folialite.liveupdate.LiveUpdateLyricsService.sync(this)
        runCatching { com.folialite.liveupdate.LiveUpdateLyricsService.refreshNow() }
        // 回到前台：补拉多端同步被控端前台服务（上次若因 Android 12+ 后台限制只起了进程内服务）。
        com.folialite.lan.SyncHostService.sync(this)
        if (Prefs.lockScreenVisualizer) LockScreenService.start(this)
        com.folialite.overlay.AppFilterWatchService.sync(this)
        applyKeepScreenOn()
        if (::web.isInitialized) {
            web.onResume()
            web.resumeTimers()
            if (!fullMode) {
                web.evaluateJavascript("window.__foliaResume && window.__foliaResume()", null)
            }
        }
        // 回到前台/各 WebView 可能刚解冻：让所有页面主动拉一次原生 StyleSync 权威样式。
        runCatching { com.folialite.lan.StyleSync.broadcastPull() }
    }

    override fun onStop() {
        super.onStop()
        // 离开页面/进后台：被控端配对窗立即关闭（已配对的控制端不受影响，继续轮询）。
        com.folialite.lan.LanHost.closePairWindow()
    }

    fun evaluateJs(script: String) {
        // 全量模式下页面来自 B 站，不能把 Lite 的脚本（桥回调、推送）注进去。
        if (fullMode) return
        if (::web.isInitialized) {
            runOnUiThread { web.evaluateJavascript(script, null) }
        }
    }

    /** 设置里选麦克风时先要 Android 录音权限；WebView 的 getUserMedia 会等在 onPermissionRequest。 */
    fun requestMicrophonePermission() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            evaluateJs("window.__foliaMicPermission&&window.__foliaMicPermission(true)")
            return
        }
        ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.RECORD_AUDIO), AUDIO_PERMISSION_REQUEST)
    }

    /** 设置里选频谱音频：显式 ACTION_OPEN_DOCUMENT，避免部分 ROM 上 GetContent 没有处理器。 */
    fun pickSpectrumAudio() {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "audio/*"
            putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("audio/*"))
        }
        runCatching { startActivityForResult(intent, SPECTRUM_AUDIO_REQUEST) }
            .onFailure { error ->
                evaluateJs(
                    "window.__foliaSpectrumPickFailed&&window.__foliaSpectrumPickFailed(" +
                        "${JSONObject.quote(error.message ?: NativeTexts.noFileManager())})",
                )
            }
    }

    /** 麦克风频谱：原生 AudioRecord 采集，不再依赖 WebView 的 getUserMedia。 */
    fun startMicrophoneSpectrum() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            pendingMicrophoneAfterPermission = true
            ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.RECORD_AUDIO), AUDIO_PERMISSION_REQUEST)
            return
        }
        SystemAudioService.startMicrophone(this)
    }

    /** 系统音频要一次 MediaProjection 授权，结果在 onActivityResult 里交给前台服务。 */
    fun requestSystemAudioCapture() {
        if (android.os.Build.VERSION.SDK_INT < 29) {
            evaluateJs("window.__foliaSystemAudioState&&window.__foliaSystemAudioState('error',${JSONObject.quote(NativeTexts.errNeedAndroid10())})")
            return
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            pendingSystemAudioAfterPermission = true
            ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.RECORD_AUDIO), AUDIO_PERMISSION_REQUEST)
            return
        }
        runCatching {
            val manager = getSystemService(MediaProjectionManager::class.java)
            startActivityForResult(manager.createScreenCaptureIntent(), SYSTEM_AUDIO_REQUEST)
        }.onFailure { error ->
            evaluateJs(
                "window.__foliaSystemAudioState&&window.__foliaSystemAudioState('error'," +
                    "${JSONObject.quote(error.message ?: "无法请求系统音频授权")})",
            )
        }
    }

    /** Native image picker; files are copied into filesDir/cappella and served via /user/. */
    fun pickCappellaImages(kind: String, callbackId: String) {
        if (pendingCappellaCallback != null) return
        pendingCappellaKind = kind
        pendingCappellaCallback = callbackId
        runOnUiThread {
            runCatching { cappellaPicker.launch("image/*") }.onFailure {
                pendingCappellaKind = null
                pendingCappellaCallback = null
                evaluateJs(
                    "window.__foliaCappellaPicked && window.__foliaCappellaPicked(" +
                        "${JSONObject.quote(callbackId)}, \"[]\")",
                )
            }
        }
    }

    fun pickVideo(callbackId: String) {
        if (pendingVideoCallback != null) return
        pendingVideoCallback = callbackId
        runOnUiThread {
            runCatching { videoPicker.launch("video/*") }.onFailure {
                pendingVideoCallback = null
                evaluateJs(
                    "window.__foliaVideoPicked && window.__foliaVideoPicked(" +
                        "${JSONObject.quote(callbackId)}, ${JSONObject.quote(JSONObject().put("ok", false).put("error", NativeTexts.cannotOpenVideoPicker()).toString())})",
                )
            }
        }
    }

    /** 壁纸独立背景：选择图片 / 视频（只看壁纸层用，不写全局背景设置）。 */
    fun pickWallpaperBackground(kind: String, callbackId: String) {
        if (pendingWallpaperBgCallback != null) return
        pendingWallpaperBgCallback = callbackId
        pendingWallpaperBgKind = if (kind == "video") "video" else "image"
        val mime = if (pendingWallpaperBgKind == "video") "video/*" else "image/*"
        runOnUiThread {
            runCatching { wallpaperBackgroundPicker.launch(mime) }.onFailure {
                pendingWallpaperBgCallback = null
                val json = JSONObject().put("ok", false).put("error", "打不开文件选择器").toString()
                evaluateJs(
                    "window.__foliaWallpaperBackgroundPicked && window.__foliaWallpaperBackgroundPicked(" +
                        "${JSONObject.quote(callbackId)}, ${JSONObject.quote(json)})",
                )
            }
        }
    }

    fun pickFont(callbackId: String) {
        if (pendingFontCallback != null) return
        pendingFontCallback = callbackId
        runOnUiThread {
            runCatching { fontPicker.launch("*/*") }.onFailure {
                pendingFontCallback = null
                evaluateJs(
                    "window.__foliaFontPicked && window.__foliaFontPicked(" +
                        "${JSONObject.quote(callbackId)}, ${JSONObject.quote(JSONObject().put("ok", false).put("error", NativeTexts.cannotOpenFontPicker()).toString())})",
                )
            }
        }
    }

    fun pickAppIcon(callbackId: String) {
        if (pendingAppIconCallback != null) return
        pendingAppIconCallback = callbackId
        runOnUiThread {
            runCatching { appIconPicker.launch("image/*") }.onFailure {
                pendingAppIconCallback = null
                deliverAppIconResult(
                    callbackId,
                    JSONObject().put("ok", false).put("error", NativeTexts.cannotOpenImagePicker()).toString(),
                )
            }
        }
    }

    fun deliverAppIconResult(callbackId: String, json: String) {
        evaluateJs(
            "window.__foliaAppIconResult && window.__foliaAppIconResult(" +
                "${JSONObject.quote(callbackId)}, ${JSONObject.quote(json)})",
        )
    }

    fun pickModZip(callbackId: String) {
        if (pendingModCallback != null) return
        pendingModCallback = callbackId
        runOnUiThread {
            runCatching { modPicker.launch("application/zip") }.onFailure {
                pendingModCallback = null
                evaluateJs(
                    "window.__foliaModPicked && window.__foliaModPicked(" +
                        "${JSONObject.quote(callbackId)}, ${JSONObject.quote(JSONObject().put("ok", false).put("error", NativeTexts.cannotOpenZipPicker()).toString())})",
                )
            }
        }
    }

    /** 主界面强制横屏；关闭后恢复系统方向。 */
    fun applyForceLandscape() {
        requestedOrientation = if (Prefs.forceLandscape && Prefs.forceLandscapeMain) {
            ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        } else {
            ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        }
    }

    /**
     * 系统栏是否显示由设置控制。画面始终保持全屏，不缩小 WebView；只把状态栏/刘海
     * 安全区作为 CSS 变量发给网页，让顶部返回/HUD 按钮避开系统栏。
     */
    fun applySystemBars(always: Boolean = Prefs.alwaysShowSystemBars) {
        FullscreenCutout.enabled = true
        WindowInsetsControllerCompat(window, window.decorView).apply {
            if (always) {
                show(WindowInsetsCompat.Type.systemBars())
            } else {
                hide(WindowInsetsCompat.Type.systemBars())
                systemBarsBehavior =
                    WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            }
        }
        // 画面保持全屏（WebView 不整体缩进去），只由 FullscreenCutout 把状态栏/刘海
        // 安全区作为 CSS 变量发给网页，顶部返回和 HUD 按钮据此避让。
        FullscreenCutout.apply(this, if (::web.isInitialized) web else null)
        // 改系统栏布局会让部分 ROM 清掉窗口标志，重挂一次常亮。
        applyKeepScreenOn()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        // 从文件选择器/设置页回来时窗口标志可能被系统清掉，重新按当前开关挂上。
        if (hasFocus) applyKeepScreenOn()
    }

    override fun onPause() {
        OverlayService.setAppForeground(false)
        // 退到后台后，前台应用检测由原生常驻服务继续做（WebView 可能被系统冻结）。
        // 服务已在跑时 start 是幂等的；被系统回收过就这里重新拉起，检测不会断。
        if (Prefs.overlayEnabled) runCatching { OverlayService.start(this) }
        if (Prefs.remoteWindowEnabled) {
            runCatching { com.folialite.remote.RemoteWindowService.start(this) }
        }
        runCatching { com.folialite.statusbar.StatusBarLyricsService.sync(this) }
        if (Prefs.lockScreenVisualizer) runCatching { LockScreenService.start(this) }
        com.folialite.overlay.AppFilterWatchService.sync(this)
        if (::web.isInitialized) {
            web.onPause()
        }
        super.onPause()
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == SPECTRUM_AUDIO_REQUEST) {
            val uri = data?.data
            if (resultCode == RESULT_OK && uri != null) {
                val context = applicationContext
                Thread { SpectrumStore.savePickedAudio(context, uri) }.start()
            }
            return
        }
        if (requestCode == SYSTEM_AUDIO_REQUEST) {
            if (resultCode == RESULT_OK && data != null) {
                SystemAudioService.start(this, resultCode, data)
            } else {
                evaluateJs("window.__foliaSystemAudioState&&window.__foliaSystemAudioState('error',${JSONObject.quote(NativeTexts.errAudioAuthCancelled())})")
            }
            return
        }
        if (requestCode == QR_PICK_REQUEST) {
            val uri = data?.data
            if (resultCode == RESULT_OK && uri != null) {
                // 解码几十毫秒到几百毫秒，放后台线程，别卡住界面。
                Thread {
                    val text = com.folialite.lan.QrImage.decode(applicationContext, uri)
                    val ok = text != null && com.folialite.lan.LanLink.connectFromLinkText(text)
                    evaluateJs(
                        if (ok) "window.__foliaResume && window.__foliaResume()"
                        else "window.__foliaQueueToast && window.__foliaQueueToast(${JSONObject.quote(NativeTexts.qrNotRecognized())})",
                    )
                }.start()
            }
            return
        }
        if (requestCode != FILE_CHOOSER_REQUEST) return
        val callback = fileChooserCallback ?: return
        fileChooserCallback = null
        callback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data))
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == com.folialite.liveupdate.LiveUpdateLyricsService.NOTIFICATION_PERMISSION_REQUEST) {
            com.folialite.liveupdate.LiveUpdateLyricsService.refreshNow()
            return
        }
        if (requestCode != AUDIO_PERMISSION_REQUEST) return
        val granted = grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED
        val pending = pendingAudioPermissionRequest
        pendingAudioPermissionRequest = null
        if (pending != null) {
            if (granted) pending.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) else pending.deny()
        }
        if (pendingSystemAudioAfterPermission) {
            pendingSystemAudioAfterPermission = false
            if (granted) requestSystemAudioCapture()
            else evaluateJs("window.__foliaSystemAudioState&&window.__foliaSystemAudioState('error',${JSONObject.quote(NativeTexts.errNoRecordPermissionSystemAudio())})")
        }
        if (pendingMicrophoneAfterPermission) {
            pendingMicrophoneAfterPermission = false
            if (granted) SystemAudioService.startMicrophone(this)
            else evaluateJs("window.__foliaSystemAudioState&&window.__foliaSystemAudioState('error',${JSONObject.quote(NativeTexts.errNoRecordPermission())})")
        }
        evaluateJs("window.__foliaMicPermission&&window.__foliaMicPermission($granted)")
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        runCatching { unregisterReceiver(themeReceiver) }
        runCatching { unregisterReceiver(assetReceiver) }
        if (::web.isInitialized) {
            web.destroy()
        }
        super.onDestroy()
    }

    /** 系统返回：先让网页里打开的层（面板/弹窗）消费，再退页；都到头了才退到后台。 */
    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        // targetSdk 36 + Android 15 起平台走 OnBackPressedDispatcher（见 onCreate），
        // 这个重写只剩旧系统的兜底和代码里主动调用的路径。
        handleSystemBack()
    }

    private fun handleSystemBack() {
        if (fullMode) {
            // 全量模式没有回 Lite 的路：能退就退 Toy 页自己的历史，退到头就退到后台。
            if (fullModeCanGoBack()) {
                web.goBack()
            } else {
                runCatching { web.clearHistory() }
                moveTaskToBack(true)
            }
            return
        }
        if (::web.isInitialized) {
            web.evaluateJavascript(
                "(function(){try{return !!(window.__foliaHandleBack&&window.__foliaHandleBack())}catch(e){return false}})()",
            ) { handled ->
                if (handled == "true") return@evaluateJavascript
                if (web.canGoBack()) web.goBack() else moveTaskToBack(true)
            }
            return
        }
        moveTaskToBack(true)
    }

    /** 全量模式只有指回 B 站的历史项才算「页内后退」，别的（例如 Lite 的本地页）一律不回去。 */
    private fun fullModeCanGoBack(): Boolean {
        if (!::web.isInitialized) return false
        val list = web.copyBackForwardList()
        val item = list.getItemAtIndex(list.currentIndex - 1) ?: return false
        val url = item.url ?: return false
        return url.startsWith("https://www.bilibili.com/") || url.startsWith("https://www.bilibilitoy.com/")
    }

    /**
     * Toy 外壳给舞台留了 6px 边和圆角（`.toy-shell-stage` / iframe），平板上还有一条 64px 侧栏；
     * 全量模式要真正铺满，这里补一条只属于全量模式的样式。白条本身由 UA 挡掉，这里再兜一层。
     */
    private fun applyFullModeChrome(view: WebView) {
        view.evaluateJavascript(
            "(function(){" +
                "if(document.getElementById('folia-full-mode-css'))return;" +
                "var s=document.createElement('style');s.id='folia-full-mode-css';" +
                "s.textContent='.toy-shell-stage{padding:0!important}" +
                "iframe{border-radius:0!important}" +
                ".toy-shell-sidebar,#toy-shell-sidebar{display:none!important}" +
                "m-open-app{display:none!important}';" +
                "document.head.appendChild(s);})()",
            null,
        )
    }

    fun openNotificationAccess() {
        runCatching {
            startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
        }.onFailure {
            startActivity(Intent(Settings.ACTION_SETTINGS))
        }
    }

    fun openOverlayPermission() {
        runCatching {
            startActivity(
                Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:$packageName"),
                ),
            )
        }.onFailure {
            startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION))
        }
    }

    fun openUsageAccess() {
        runCatching {
            startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS))
        }.onFailure {
            startActivity(Intent(Settings.ACTION_SETTINGS))
        }
    }

    /** 面板里的「保持屏幕常亮」：记下来并立刻改窗口标志，下次启动继续生效。 */
    fun setKeepScreenOn(enabled: Boolean) {
        Prefs.keepScreenOn = enabled
        runOnUiThread { applyKeepScreenOn() }
    }

    /** HUD 投影：亮度拉满并保持常亮；退出时恢复系统亮度并回到「保持屏幕常亮」的设置。 */
    fun setHudMode(enabled: Boolean) {
        runOnUiThread {
            val attrs = window.attributes
            attrs.screenBrightness = if (enabled) 1f else WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
            window.attributes = attrs
            if (enabled) {
                window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                if (::web.isInitialized) web.setKeepScreenOn(true)
            } else {
                applyKeepScreenOn()
            }
        }
    }

    /**
     * 全量模式：把主 WebView 切到 B 站 Toy 上的完整版 Folia。
     *
     * 只能从播放控制面板进来，而且是单向的：不写任何偏好，下一次冷启动仍然是 Lite；
     * 进来后历史会被清掉，返回键只会在 Toy 页面内部后退，退到头就退到后台，不会再回 Lite。
     *
     * Toy 页在移动端会给「非站内环境」画一条 44px 的「B站内打开」白条，它的判定只看 UA 里
     * 有没有 `BiliApp`（见 B 站 `/bfs/seed/toy/app/addon/index.js` 里的 `r()`），所以这里给
     * 默认 UA 追加一段站内 App 的 UA，白条就不会出现。
     */
    fun enterFullMode() {
        runOnUiThread {
            if (fullMode) return@runOnUiThread
            fullMode = true
            // 远端页面不该再拿得到 FoliaNative 桥（否则 bilibili.com 能直接调原生方法）。
            runCatching { web.removeJavascriptInterface("FoliaNative") }
            val defaultUa = runCatching { web.settings.userAgentString }.getOrNull()
                ?: WebSettings.getDefaultUserAgent(this)
            val model = Build.MODEL.replace(' ', '_')
            web.settings.userAgentString = defaultUa +
                " BiliApp/7940200 os/android model/$model" +
                " mobi_app/android build/7940200 channel/master innerVer/7940200" +
                " osVer/${Build.VERSION.RELEASE} network/2"
            web.loadUrl(FULL_MODE_URL)
        }
    }

    private fun applyKeepScreenOn() {
        val enabled = Prefs.keepScreenOn
        if (enabled) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
        // 两层一起设/清：Window 标志控制整窗，WebView 自己的 keepScreenOn 防止某些 ROM 只看 View 的标志。
        if (::web.isInitialized) web.setKeepScreenOn(enabled)
    }

    companion object {
        /** B 站 Toy 上的完整版 Folia（全量模式）。 */
        private const val FULL_MODE_URL = "https://www.bilibili.com/toy/foila"
        private const val BILIBILI_TOY_PREFIX = "https://www.bilibili.com/toy/"

        private const val FILE_CHOOSER_REQUEST = 4104
        private const val QR_PICK_REQUEST = 4105
        private const val AUDIO_PERMISSION_REQUEST = 4105
        private const val SYSTEM_AUDIO_REQUEST = 4106
        private const val SPECTRUM_AUDIO_REQUEST = 4107

        @Volatile
        private var instance: MainActivity? = null

        /** 原生服务把频谱推给主界面时用；没有实例就丢弃。 */
        fun evaluateJsGlobal(script: String) {
            instance?.evaluateJs(script)
        }
    }
}
