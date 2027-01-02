package com.folialite

import android.content.Context
import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader

/**
 * Serves the bundled web UI. The asset loader guesses MIME from the platform's table, which
 * does not consistently know `.mjs`; Chromium refuses module scripts without a JavaScript MIME.
 * The local theme models are ES modules, so fix their response type explicitly.
 */
class LiteAssetHandler(context: Context) : WebViewAssetLoader.PathHandler {
    private val assets = WebViewAssetLoader.AssetsPathHandler(context)

    override fun handle(path: String): WebResourceResponse? {
        val response = assets.handle(path) ?: return null
        if (path.substringBefore('?').endsWith(".mjs", ignoreCase = true)) {
            response.mimeType = "text/javascript"
            response.encoding = "utf-8"
        }
        return response
    }
}
