package com.helpdesk.sdk

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit

/** An error from the help desk server, with its message. */
class HelpDeskException(val status: Int, message: String) : Exception(message)

/** The Messenger's public API: every request names the app (X-Workspace-Id) and this person (X-Customer-Id). */
internal class ApiClient(val server: String, private val appId: String) {
    @Volatile var customerId: String? = null

    val http: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .addInterceptor { chain ->
            chain.proceed(chain.request().newBuilder().header("User-Agent", "HelpDesk-Android/${BuildConfig.SDK_VERSION}").build())
        }
        .build()

    private val jsonType = "application/json".toMediaType()

    private fun url(path: String) = server.trimEnd('/') + path

    private fun request(path: String) = Request.Builder().url(url(path)).header("X-Workspace-Id", appId).apply {
        customerId?.let { header("X-Customer-Id", it) }
    }

    private suspend fun send(req: Request): String = withContext(Dispatchers.IO) {
        http.newCall(req).execute().use { res ->
            val body = res.body?.string().orEmpty()
            if (!res.isSuccessful) {
                val msg = try { (json.parseToJsonElement(body) as? JsonObject)?.get("error")?.jsonPrimitive?.contentOrNull } catch (_: Exception) { null }
                throw HelpDeskException(res.code, msg ?: "Something went wrong (${res.code})")
            }
            body
        }
    }

    suspend fun getRaw(path: String): String = send(request(path).get().build())

    suspend inline fun <reified T> get(path: String): T = json.decodeFromString(getRaw(path))

    suspend fun sendJson(path: String, body: JsonElement, method: String = "POST"): String =
        send(request(path).method(method, json.encodeToString(JsonElement.serializer(), body).toRequestBody(jsonType)).build())

    suspend inline fun <reified T> post(path: String, body: JsonElement, method: String = "POST"): T = json.decodeFromString(sendJson(path, body, method))

    /** POST /api/attachments/upload (multipart field "file"). */
    suspend fun upload(bytes: ByteArray, filename: String, mimeType: String): HDAttachment {
        val part: RequestBody = bytes.toRequestBody(mimeType.toMediaType())
        val multipart = MultipartBody.Builder().setType(MultipartBody.FORM).addFormDataPart("file", filename, part).build()
        return json.decodeFromString(send(request("/api/attachments/upload").post(multipart).build()))
    }

    /** A full address for a server path such as /uploads/x.png. */
    fun absolute(path: String?): String? {
        if (path.isNullOrEmpty()) return null
        if (!path.startsWith("http")) return url(path)
        // A file URL the server made for its own machine (http://localhost…): reach it through the address
        // this device uses for the server instead (the emulator sees the computer as 10.0.2.2)
        val uri = runCatching { java.net.URI(path) }.getOrNull() ?: return path
        return if (uri.host in setOf("localhost", "127.0.0.1")) url(uri.rawPath + (uri.rawQuery?.let { "?$it" } ?: "")) else path
    }
}
