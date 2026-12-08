package com.folialite

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicBoolean

/**
 * In-app download page: embeds the route picker, downloads the chosen APK
 * natively, then opens the Android package installer.
 */
class LiteDownloadActivity : AppCompatActivity() {
    private lateinit var web: WebView
    private val downloading = AtomicBoolean(false)
    @Volatile private var cancelled = false
    @Volatile private var connection: HttpURLConnection? = null
    private var worker: Thread? = null
    private var pendingApk: File? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = android.graphics.Color.BLACK
        window.navigationBarColor = android.graphics.Color.BLACK

        web = WebView(this).apply {
            setBackgroundColor(android.graphics.Color.BLACK)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.mediaPlaybackRequiresUserGesture = false
            settings.loadWithOverviewMode = false
            settings.useWideViewPort = true
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    val host = request.url.host ?: return false
                    if (host == "dl.folia-ce.cn") return false
                    runCatching {
                        startActivity(Intent(Intent.ACTION_VIEW, request.url))
                    }
                    return true
                }
            }
            settings.cacheMode = android.webkit.WebSettings.LOAD_NO_CACHE
            addJavascriptInterface(DownloadBridge(), "FoliaDownload")
            val branch = intent?.getStringExtra("branch").orEmpty()
            val branchQuery = if (branch == "gecko") "&branch=gecko" else ""
            loadUrl("https://dl.folia-ce.cn/?download=lite&embed=lite$branchQuery&ts=${System.currentTimeMillis()}")
        }
        setContentView(web)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (downloading.get()) {
                    cancelDownload()
                    Toast.makeText(this@LiteDownloadActivity, "已取消下载", Toast.LENGTH_SHORT).show()
                } else {
                    finish()
                }
            }
        })
    }

    override fun onResume() {
        super.onResume()
        val pending = pendingApk ?: return
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || packageManager.canRequestPackageInstalls()) {
            pendingApk = null
            installApk(pending)
        }
    }

    override fun onDestroy() {
        cancelled = true
        connection?.disconnect()
        worker?.interrupt()
        super.onDestroy()
    }

    private inner class DownloadBridge {
        @JavascriptInterface
        fun start(url: String, filename: String) {
            runOnUiThread { startDownload(url, filename) }
        }

        @JavascriptInterface
        fun cancel() {
            runOnUiThread { cancelDownload() }
        }

        @JavascriptInterface
        fun close() {
            runOnUiThread { finish() }
        }
    }

    private fun startDownload(url: String, filename: String) {
        if (!url.startsWith("https://")) {
            sendError("只允许 HTTPS 下载地址")
            return
        }
        if (downloading.get()) cancelDownload()

        val safeName = filename
            .replace(Regex("[^A-Za-z0-9._-]"), "_")
            .take(96)
            .ifBlank { "Folia-Lite.apk" }
            .let { if (it.endsWith(".apk", ignoreCase = true)) it else "$it.apk" }
        val dir = File(cacheDir, "updates").apply { mkdirs() }
        dir.listFiles()?.forEach { old -> runCatching { old.delete() } }
        val target = File(dir, safeName)

        cancelled = false
        downloading.set(true)
        worker = Thread {
            var received = 0L
            var total = 0L
            val started = System.currentTimeMillis()
            var lastReport = 0L
            try {
                val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                    instanceFollowRedirects = true
                    connectTimeout = 15_000
                    readTimeout = 30_000
                    setRequestProperty("User-Agent", "Folia-Lite/${BuildConfig.VERSION_NAME}")
                    setRequestProperty("Accept", "application/vnd.android.package-archive,application/octet-stream,*/*")
                    setRequestProperty("Accept-Encoding", "identity")
                }
                connection = conn
                conn.connect()
                val code = conn.responseCode
                if (code !in 200..299) throw IOException("HTTP $code")
                total = conn.contentLengthLong

                FileOutputStream(target).use { out ->
                    conn.inputStream.use { input ->
                        val buffer = ByteArray(64 * 1024)
                        while (!cancelled) {
                            val read = input.read(buffer)
                            if (read < 0) break
                            out.write(buffer, 0, read)
                            received += read
                            val now = System.currentTimeMillis()
                            if (now - lastReport >= 120) {
                                lastReport = now
                                val speed = received * 1000L / (now - started).coerceAtLeast(1L)
                                sendProgress(received, total, speed)
                            }
                        }
                    }
                    out.flush()
                }
                if (cancelled) {
                    target.delete()
                    return@Thread
                }
                sendProgress(received, if (total > 0) total else received, 0)
                downloading.set(false)
                runOnUiThread {
                    sendDone()
                    installApk(target)
                }
            } catch (error: Exception) {
                if (!cancelled) {
                    target.delete()
                    downloading.set(false)
                    runOnUiThread { sendError(error.message ?: "下载失败") }
                }
            } finally {
                connection = null
            }
        }.also { it.start() }
    }

    private fun cancelDownload() {
        cancelled = true
        connection?.disconnect()
        worker?.interrupt()
        downloading.set(false)
    }

    private fun sendProgress(received: Long, total: Long, speed: Long) {
        evaluate("window.FoliaDownloadProgress && window.FoliaDownloadProgress($received,$total,$speed)")
    }

    private fun sendDone() {
        evaluate("window.FoliaDownloadDone && window.FoliaDownloadDone()")
    }

    private fun sendError(message: String) {
        evaluate("window.FoliaDownloadError && window.FoliaDownloadError(${JSONObject.quote(message)})")
    }

    private fun evaluate(script: String) {
        web.post {
            if (!isFinishing) web.evaluateJavascript(script, null)
        }
    }

    private fun installApk(file: File) {
        if (!file.exists()) {
            Toast.makeText(this, "安装包不存在", Toast.LENGTH_SHORT).show()
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
            pendingApk = file
            Toast.makeText(this, "请允许 Folia Lite 安装未知应用", Toast.LENGTH_LONG).show()
            runCatching {
                startActivity(
                    Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:$packageName"),
                    ),
                )
            }.onFailure {
                runCatching { startActivity(Intent(Settings.ACTION_MANAGE_APPLICATIONS_SETTINGS)) }
            }
            return
        }
        val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", file)
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        runCatching { startActivity(intent) }
            .onFailure { Toast.makeText(this, "无法打开安装程序", Toast.LENGTH_LONG).show() }
    }
}
