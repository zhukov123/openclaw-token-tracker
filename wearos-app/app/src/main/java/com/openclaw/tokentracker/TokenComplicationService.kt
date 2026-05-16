package com.openclaw.tokentracker

import android.content.Intent
import android.util.Log
import androidx.wear.watchface.complications.data.ComplicationData
import androidx.wear.watchface.complications.data.ComplicationType
import androidx.wear.watchface.complications.data.LongTextComplicationData
import androidx.wear.watchface.complications.data.PlainComplicationText
import androidx.wear.watchface.complications.data.RangedValueComplicationData
import androidx.wear.watchface.complications.data.ShortTextComplicationData
import androidx.wear.watchface.complications.datasource.ComplicationRequest
import androidx.wear.watchface.complications.datasource.SuspendingComplicationDataSourceService
import kotlinx.coroutines.flow.first

private const val TAG = "TokenComplication"

// Default daily target for the ranged value arc (like steps goal)
private const val DEFAULT_DAILY_TARGET = 100_000f

class TokenComplicationService : SuspendingComplicationDataSourceService() {

    private lateinit var repository: TokenRepository

    override fun onCreate() {
        super.onCreate()
        repository = TokenRepository.getInstance(this)
        repository.start()
    }

    override fun onDestroy() {
        super.onDestroy()
        repository.stop()
    }

    override fun onComplicationActivated(complicationInstanceId: Int, type: ComplicationType) {
        Log.d(TAG, "Complication activated: id=$complicationInstanceId type=$type")
        startForegroundService(Intent(this, TokenWebSocketService::class.java))
    }

    override fun onComplicationDeactivated(complicationInstanceId: Int) {
        Log.d(TAG, "Complication deactivated: id=$complicationInstanceId")
        stopService(Intent(this, TokenWebSocketService::class.java))
    }

    override suspend fun onComplicationRequest(request: ComplicationRequest): ComplicationData {
        val data = repository.fetchAndGet()
        return buildComplicationData(request.complicationType, data.totalTokens)
    }

    override fun getPreviewData(type: ComplicationType): ComplicationData =
        buildComplicationData(type, sampleTokenCount = 42_300L)

    // ─── Build complication data by type ────────────────────────────────────

    private fun buildComplicationData(type: ComplicationType, sampleTokenCount: Long): ComplicationData {
        val formatted = formatTokenCount(sampleTokenCount)

        return when (type) {
            ComplicationType.RANGED_VALUE -> RangedValueComplicationData.Builder(
                value = sampleTokenCount.toFloat().coerceAtMost(DEFAULT_DAILY_TARGET),
                min   = 0f,
                max   = DEFAULT_DAILY_TARGET,
                contentDescription = PlainComplicationText.Builder("Token usage").build(),
            )
                .setText(PlainComplicationText.Builder(formatted).build())
                .setTitle(PlainComplicationText.Builder("Tkn").build())
                .build()

            ComplicationType.SHORT_TEXT -> ShortTextComplicationData.Builder(
                text               = PlainComplicationText.Builder(formatted).build(),
                contentDescription = PlainComplicationText.Builder("Token usage: $sampleTokenCount").build(),
            )
                .setTitle(PlainComplicationText.Builder("Tkn").build())
                .build()

            ComplicationType.LONG_TEXT -> LongTextComplicationData.Builder(
                text               = PlainComplicationText.Builder(formatted).build(),
                contentDescription = PlainComplicationText.Builder("Token usage: $sampleTokenCount").build(),
            )
                .setTitle(PlainComplicationText.Builder("Tkn").build())
                .build()

            else -> ShortTextComplicationData.Builder(
                text               = PlainComplicationText.Builder(formatted).build(),
                contentDescription = PlainComplicationText.Builder("Token usage").build(),
            ).build()
        }
    }

    // ─── Format helpers ──────────────────────────────────────────────────────

    private fun formatTokenCount(count: Long): String = when {
        count >= 1_000_000 -> "%.1fM".format(count / 1_000_000.0)
        else               -> "%.1fk".format(count / 1_000.0)
    }
}
