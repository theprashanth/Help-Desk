package com.helpdesk.sdk

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.math.min
import kotlin.math.pow

/**
 * A minimal Socket.IO v4 client (Engine.IO v4 over an OkHttp WebSocket), enough for the Messenger:
 * join the customer's room, receive events, send typing. Reconnects by itself with back-off.
 */
internal class Realtime(
    server: String,
    private val http: OkHttpClient,
    private val onConnect: () -> Unit,
    private val onEvent: (String, JsonElement) -> Unit,
) {
    private val url = server.trimEnd('/').replaceFirst("http", "ws") + "/socket.io/?EIO=4&transport=websocket"
    private val scheduler = Executors.newSingleThreadScheduledExecutor()
    @Volatile private var socket: WebSocket? = null
    @Volatile private var stopped = true
    private var attempt = 0
    /** The live connection dropped (called once per drop, not on every reconnect attempt) */
    @Volatile var onDisconnect: (() -> Unit)? = null

    fun start() {
        if (!stopped) return
        stopped = false
        open()
    }

    fun stop() {
        stopped = true
        socket?.close(1000, null)
        socket = null
    }

    fun emit(event: String, payload: Map<String, String>) {
        val arr = buildJsonArray {
            add(JsonPrimitive(event))
            add(buildJsonObject { payload.forEach { (k, v) -> put(k, JsonPrimitive(v)) } })
        }
        socket?.send("42$arr")
    }

    private fun open() {
        val ws = http.newBuilder().pingInterval(0, TimeUnit.SECONDS).build()
            .newWebSocket(Request.Builder().url(url).build(), object : WebSocketListener() {
                override fun onMessage(webSocket: WebSocket, text: String) = handle(webSocket, text)
                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = reconnect(webSocket)
                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = reconnect(webSocket)
            })
        socket = ws
    }

    private fun handle(ws: WebSocket, text: String) {
        when (text.firstOrNull()) {
            '0' -> ws.send("40")            // Engine.IO open → connect to namespace "/"
            '2' -> ws.send("3")             // ping → pong
            '4' -> {
                val packet = text.drop(1)
                if (packet.startsWith("0")) {
                    attempt = 0
                    onConnect()
                } else if (packet.startsWith("2")) {
                    val body = packet.drop(1).dropWhile { it.isDigit() }
                    val arr = try { json.parseToJsonElement(body) as? JsonArray } catch (_: Exception) { null } ?: return
                    val name = arr.firstOrNull()?.jsonPrimitive?.contentOrNull ?: return
                    onEvent(name, arr.getOrNull(1) ?: JsonNull)
                }
            }
        }
    }

    private fun reconnect(ws: WebSocket) {
        if (stopped || ws !== socket) return
        socket = null
        attempt++
        if (attempt == 1) onDisconnect?.invoke()
        val delayMs = (min(30.0, 2.0.pow(min(attempt, 5)) * 0.5) * 1000).toLong()
        scheduler.schedule({ if (!stopped && socket == null) open() }, delayMs, TimeUnit.MILLISECONDS)
    }
}
