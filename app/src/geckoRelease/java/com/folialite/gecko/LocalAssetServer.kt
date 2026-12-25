package com.folialite.gecko

import android.content.Context
import com.folialite.CappellaStore
import com.folialite.FontStore
import com.folialite.ModStore
import com.folialite.SpectrumStore
import com.folialite.VideoStore
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileInputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder

/**
 * Tiny read-only HTTP server for GeckoView.
 *
 * The system-WebView build uses WebViewAssetLoader. GeckoView has no equivalent
 * for app-private files, so the PoC serves the same URL space from localhost:
 * /webui, /user, /video, /font, /spectrum, /mods.
 */
class LocalAssetServer private constructor(private val context: Context) {
    private var socket: ServerSocket? = null
    private var worker: Thread? = null
    val port: Int get() = socket?.localPort ?: 0

    fun start(): LocalAssetServer {
        if (socket != null) return this
        // A stable origin keeps localStorage (theme, mods, visualizer settings)
        // alive across Activity recreation and background/foreground switches.
        val server = ServerSocket(PORT, 16, InetAddress.getByName("127.0.0.1"))
        socket = server
        worker = Thread({
            while (!server.isClosed) {
                val client = runCatching { server.accept() }.getOrNull() ?: continue
                Thread { handle(client) }.start()
            }
        }, "folia-gecko-http").apply { isDaemon = true; start() }
        return this
    }

    fun stop() {
        runCatching { socket?.close() }
        socket = null
    }

    companion object {
        private const val PORT = 47821

        @Volatile
        private var shared: LocalAssetServer? = null

        fun shared(context: Context): LocalAssetServer {
            shared?.let { return it }
            synchronized(this) {
                shared?.let { return it }
                val server = LocalAssetServer(context.applicationContext).start()
                shared = server
                return server
            }
        }
    }

    private fun handle(client: Socket) {
        client.use { socket ->
            val input = BufferedInputStream(socket.getInputStream())
            val output = BufferedOutputStream(socket.getOutputStream())
            val requestLine = readLine(input) ?: return
            val parts = requestLine.split(' ')
            if (parts.size < 2) return
            val method = parts[0].uppercase()
            var path = parts[1].substringBefore('?')
            path = URLDecoder.decode(path, "UTF-8")
            val headers = mutableMapOf<String, String>()
            while (true) {
                val line = readLine(input) ?: break
                if (line.isEmpty()) break
                val idx = line.indexOf(':')
                if (idx > 0) headers[line.substring(0, idx).trim().lowercase()] = line.substring(idx + 1).trim()
            }
            if (method != "GET" && method != "HEAD") {
                respond(output, method, 405, "text/plain", "Method Not Allowed".toByteArray(), null)
                return
            }
            if (path == "/") path = "/webui/index.html"
            val payload = resolve(path)
            if (payload == null) {
                respond(output, method, 404, "text/plain; charset=utf-8", "Not Found".toByteArray(), null)
                return
            }
            val (bytes, type, file) = payload
            val range = parseRange(headers["range"], bytes.size.toLong())
            if (range == null && headers.containsKey("range")) {
                respond(output, method, 416, "text/plain", "Range Not Satisfiable".toByteArray(), "bytes */${bytes.size}")
                return
            }
            if (range == null) {
                respond(output, method, 200, type, bytes, null)
            } else {
                val (start, end) = range
                val slice = bytes.copyOfRange(start.toInt(), (end + 1).toInt())
                respond(output, method, 206, type, slice, "bytes $start-$end/${bytes.size}")
            }
            if (file == null && bytes.isEmpty()) {
                // keep compiler honest about the tuple's third value
            }
        }
    }

    private data class Payload(val bytes: ByteArray, val type: String, val file: File?)

    private fun resolve(path: String): Payload? {
        if (path.startsWith("/webui/")) {
            val assetPath = path.removePrefix("/").removePrefix("/")
            val bytes = runCatching { context.assets.open(assetPath).use { it.readBytes() } }.getOrNull() ?: return null
            return Payload(bytes, mime(path), null)
        }
        val roots = listOf(
            "/user/" to CappellaStore.root(context),
            "/video/" to VideoStore.root(context),
            "/wallpaper-bg/" to com.folialite.WallpaperBackgroundStore.root(context),
            "/font/" to FontStore.root(context),
            "/spectrum/" to SpectrumStore.root(context),
            "/mods/" to ModStore.root(context),
        )
        for ((prefix, root) in roots) {
            if (!path.startsWith(prefix)) continue
            val rel = path.removePrefix(prefix)
            val file = File(root, rel).canonicalFile
            if (!file.path.startsWith(root.canonicalFile.path + File.separator)) return null
            if (!file.isFile) return null
            return Payload(file.readBytes(), mime(file.name), file)
        }
        return null
    }

    private fun parseRange(value: String?, size: Long): Pair<Long, Long>? {
        if (value == null || !value.startsWith("bytes=")) return null
        val spec = value.removePrefix("bytes=").substringBefore(',')
        val pieces = spec.split('-', limit = 2)
        if (pieces.size != 2) return null
        val start = pieces[0].toLongOrNull() ?: 0
        val end = pieces[1].toLongOrNull() ?: (size - 1)
        if (start !in 0 until size) return null
        return start to end.coerceAtMost(size - 1)
    }

    private fun respond(
        output: BufferedOutputStream,
        method: String,
        status: Int,
        type: String,
        bytes: ByteArray,
        contentRange: String?,
    ) {
        val reason = when (status) {
            200 -> "OK"; 206 -> "Partial Content"; 404 -> "Not Found"; 405 -> "Method Not Allowed"; 416 -> "Range Not Satisfiable"; else -> "OK"
        }
        val head = buildString {
            append("HTTP/1.1 $status $reason\r\n")
            append("Content-Type: $type\r\n")
            append("Content-Length: ${bytes.size}\r\n")
            append("Accept-Ranges: bytes\r\n")
            append("Access-Control-Allow-Origin: *\r\n")
            append("Cache-Control: no-store\r\n")
            if (contentRange != null) append("Content-Range: $contentRange\r\n")
            append("Connection: close\r\n\r\n")
        }
        output.write(head.toByteArray())
        if (method != "HEAD") output.write(bytes)
        output.flush()
    }

    private fun readLine(input: BufferedInputStream): String? {
        val out = StringBuilder()
        while (true) {
            val b = input.read()
            if (b < 0) return if (out.isEmpty()) null else out.toString()
            if (b == '\n'.code) return out.toString().trimEnd('\r')
            out.append(b.toChar())
            if (out.length > 8192) return null
        }
    }

    private fun mime(name: String): String = when (name.substringAfterLast('.', "").lowercase()) {
        "html", "htm" -> "text/html; charset=utf-8"
        "js", "mjs" -> "text/javascript; charset=utf-8"
        "css" -> "text/css; charset=utf-8"
        "json" -> "application/json; charset=utf-8"
        "png" -> "image/png"
        "jpg", "jpeg" -> "image/jpeg"
        "webp" -> "image/webp"
        "svg" -> "image/svg+xml"
        "woff2" -> "font/woff2"
        "ttf" -> "font/ttf"
        "otf" -> "font/otf"
        "mp3" -> "audio/mpeg"
        "wav" -> "audio/wav"
        "mp4", "webm" -> "video/mp4"
        "bin" -> "application/octet-stream"
        else -> "application/octet-stream"
    }
}
