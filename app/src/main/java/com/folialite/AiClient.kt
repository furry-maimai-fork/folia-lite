package com.folialite

import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors

/**
 * OpenAI-compatible AI request bridge.
 *
 * The same prompt can be started by the player page and by the overlay page at the same time.
 * Requests are de-duplicated by prompt + endpoint + model + key, both while in flight and after
 * completion, so the overlay can safely ask first and the main page can join instead of sending
 * a second identical request.
 */
object AiClient {
    data class Result(
        val ok: Boolean,
        val content: String = "",
        val error: String = "",
        val cached: Boolean = false,
    )

    private val executor = Executors.newFixedThreadPool(2)
    private val lock = Any()
    private val inFlight = HashMap<String, MutableList<(Result) -> Unit>>()
    private val completed = object : LinkedHashMap<String, Result>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Result>?): Boolean =
            size > 32
    }

    fun settingsJson(): String = JSONObject().apply {
        put("baseUrl", Prefs.aiBaseUrl)
        put("model", Prefs.aiModel)
        put("hasKey", Prefs.aiApiKey.isNotBlank())
        put("apiKey", Prefs.aiApiKey)
    }.toString()

    fun saveSettings(baseUrl: String, apiKey: String, model: String) {
        val url = baseUrl.trim().ifBlank { "https://api.openai.com/v1" }
        Prefs.aiBaseUrl = url
        if (apiKey.isNotBlank()) Prefs.aiApiKey = apiKey.trim()
        Prefs.aiModel = model.trim().ifBlank { "gpt-4o-mini" }
    }

    /** Returns true when this call actually started the HTTP request, false when it joined one. */
    fun generate(prompt: String, callback: (Result) -> Unit): Boolean {
        if (Prefs.aiApiKey.isBlank()) {
            callback(Result(false, error = NativeTexts.aiNoApiKey()))
            return false
        }
        val key = requestKey(prompt)
        synchronized(lock) {
            completed[key]?.let {
                callback(it.copy(cached = true))
                return false
            }
            inFlight[key]?.let {
                it.add(callback)
                return false
            }
            inFlight[key] = mutableListOf(callback)
        }
        executor.execute {
            val result = runCatching { request(prompt) }.getOrElse {
                Result(false, error = it.message?.take(300) ?: NativeTexts.aiRequestFailed())
            }
            val callbacks: List<(Result) -> Unit>
            synchronized(lock) {
                if (result.ok) completed[key] = result
                callbacks = inFlight.remove(key) ?: listOf(callback)
            }
            callbacks.forEach { it(result) }
        }
        return true
    }

    private fun requestKey(prompt: String): String {
        val raw = "${Prefs.aiBaseUrl}\n${Prefs.aiModel}\n${Prefs.aiApiKey.hashCode()}\n$prompt"
        return MessageDigest.getInstance("SHA-256").digest(raw.toByteArray())
            .joinToString("") { "%02x".format(it) }
    }

    private fun endpoint(): String {
        val base = Prefs.aiBaseUrl.trim().trimEnd('/')
        if (base.endsWith("/chat/completions")) return base
        return "$base/chat/completions"
    }

    private fun request(prompt: String): Result {
        val conn = (URL(endpoint()).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 30_000
            readTimeout = 600_000
            doInput = true
            doOutput = true
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("Authorization", "Bearer ${Prefs.aiApiKey}")
        }
        val body = JSONObject().apply {
            put("model", Prefs.aiModel)
            put("temperature", 0.7)
            // 主题 JSON 很长；Agnes 等兼容服务的默认输出预算可能不足以写完。
            put("max_tokens", 8192)
            put("messages", JSONArray().put(JSONObject().apply {
                put("role", "user")
                put("content", prompt)
            }))
        }
        try {
            conn.outputStream.use { it.write(body.toString().toByteArray()) }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
            if (code !in 200..299) {
                return Result(false, error = "HTTP $code: ${text.take(300)}")
            }
            val json = JSONObject(text)
            val choice = json.optJSONArray("choices")?.optJSONObject(0)
            val message = choice?.optJSONObject("message")
            var content = extractText(message?.opt("content"))
            if (content.isBlank()) content = extractText(message?.opt("reasoning_content"))
            if (content.isBlank()) content = choice?.optString("text").orEmpty()
            // Responses API fallback.
            if (content.isBlank()) {
                val output = json.optJSONArray("output")
                if (output != null) {
                    val parts = mutableListOf<String>()
                    for (i in 0 until output.length()) {
                        val item = output.optJSONObject(i) ?: continue
                        val blocks = item.optJSONArray("content") ?: continue
                        for (j in 0 until blocks.length()) {
                            val block = blocks.optJSONObject(j) ?: continue
                            if (block.optString("type") == "output_text") {
                                blocks.optJSONObject(j)?.optString("text")?.let(parts::add)
                            }
                        }
                    }
                    content = parts.joinToString("\n")
                }
            }
            if (content.isBlank()) {
                val finish = choice?.optString("finish_reason").orEmpty()
                return Result(false, error = NativeTexts.aiEmptyResponse(finish))
            }
            return Result(true, content = stripFence(content))
        } finally {
            conn.disconnect()
        }
    }

    private fun extractText(value: Any?): String = when (value) {
        is String -> value
        is org.json.JSONArray -> buildString {
            for (i in 0 until value.length()) {
                val part = value.optJSONObject(i) ?: continue
                val text = part.optString("text")
                if (text.isNotBlank()) appendLine(text)
            }
        }.trim()
        else -> ""
    }

    private fun stripFence(value: String): String {
        val trimmed = value.trim()
        if (!trimmed.startsWith("```")) return trimmed
        return trimmed
            .removePrefix("```json").removePrefix("```JSON").removePrefix("```")
            .removeSuffix("```")
            .trim()
    }
}
