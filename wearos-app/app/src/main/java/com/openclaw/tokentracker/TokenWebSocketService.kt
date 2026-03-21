package com.openclaw.tokentracker

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.os.IBinder
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

private const val TAG = "TokenWebSocketService"
private const val CHANNEL_ID = "token_tracker_ws"
private const val NOTIFICATION_ID = 1

class TokenWebSocketService : Service() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var wsJob: Job? = null
    private lateinit var repository: TokenRepository

    override fun onCreate() {
        super.onCreate()
        repository = TokenRepository.getInstance(this)
        startForeground(NOTIFICATION_ID, buildNotification())
        startWebSocket()
    }

    override fun onDestroy() {
        super.onDestroy()
        wsJob?.cancel()
        repository.disconnectWs()
        scope.cancel()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun startWebSocket() {
        wsJob = scope.launch {
            var backoffMs = 1_000L
            while (isActive) {
                repository.connectWs()
                repository.wsUpdates().collect { data ->
                    backoffMs = 1_000L
                    repository.onWsPush(data)
                }
                Log.w(TAG, "WebSocket ended, reconnecting in ${backoffMs}ms")
                delay(backoffMs)
                backoffMs = (backoffMs * 2).coerceAtMost(60_000L)
            }
        }
    }

    private fun buildNotification(): Notification {
        val channel = NotificationChannel(
            CHANNEL_ID, "Token Tracker", NotificationManager.IMPORTANCE_LOW
        ).apply { setShowBadge(false) }
        getSystemService(NotificationManager::class.java).createNotificationChannel(channel)

        return Notification.Builder(this, CHANNEL_ID)
            .setContentTitle("OpenClaw")
            .setContentText("Tracking token usage")
            .setSmallIcon(R.drawable.ic_token)
            .setOngoing(true)
            .build()
    }
}
