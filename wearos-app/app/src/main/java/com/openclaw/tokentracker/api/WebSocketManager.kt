package com.openclaw.tokentracker.api

import android.util.Log
import com.google.gson.Gson
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

private const val TAG = "WebSocketManager"
private const val NORMAL_CLOSURE_CODE = 1000

class WebSocketManager(
    private val wsUrl: String,
    private val apiKey: String,
) {
    private val gson = Gson()
    private val client = OkHttpClient.Builder()
        .pingInterval(30, TimeUnit.SECONDS) // keep-alive pings every 30s
        .build()

    private var webSocket: WebSocket? = null
    private val isConnected = AtomicBoolean(false)

    private val _updates = MutableSharedFlow<TokenCountResponse>(extraBufferCapacity = 16)
    val updates: SharedFlow<TokenCountResponse> = _updates

    fun connect() {
        if (isConnected.get()) return

        val url = "$wsUrl?token=$apiKey"
        val request = Request.Builder().url(url).build()

        webSocket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(ws: WebSocket, response: Response) {
                isConnected.set(true)
                Log.d(TAG, "WebSocket connected")
            }

            override fun onMessage(ws: WebSocket, text: String) {
                try {
                    val data = gson.fromJson(text, TokenCountResponse::class.java)
                    _updates.tryEmit(data)
                    Log.d(TAG, "Received: totalTokens=${data.totalTokens}")
                } catch (e: Exception) {
                    Log.w(TAG, "Failed to parse message: $text", e)
                }
            }

            override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) {
                isConnected.set(false)
                Log.w(TAG, "WebSocket failure: ${t.message}")
                // Reconnect is handled by TokenRepository with exponential backoff
            }

            override fun onClosed(ws: WebSocket, code: Int, reason: String) {
                isConnected.set(false)
                Log.d(TAG, "WebSocket closed: $reason")
            }
        })
    }

    fun disconnect() {
        webSocket?.close(NORMAL_CLOSURE_CODE, "Complication deactivated")
        webSocket = null
        isConnected.set(false)
    }

    fun isConnected(): Boolean = isConnected.get()
}
