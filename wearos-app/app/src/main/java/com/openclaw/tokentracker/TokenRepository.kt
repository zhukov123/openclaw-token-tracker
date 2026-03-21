package com.openclaw.tokentracker

import android.content.ComponentName
import android.content.Context
import android.util.Log
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import androidx.wear.watchface.complications.datasource.ComplicationDataSourceUpdateRequester
import com.openclaw.tokentracker.api.TokenApiService
import com.openclaw.tokentracker.api.TokenCountResponse
import com.openclaw.tokentracker.api.WebSocketManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory

private const val TAG = "TokenRepository"

private val Context.dataStore: DataStore<Preferences> by preferencesDataStore(name = "token_cache")

private object Keys {
    val TOTAL_TOKENS  = longPreferencesKey("total_tokens")
    val INPUT_TOKENS  = longPreferencesKey("input_tokens")
    val OUTPUT_TOKENS = longPreferencesKey("output_tokens")
    val LAST_UPDATED  = longPreferencesKey("last_updated")
}

class TokenRepository private constructor(private val context: Context) {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private val _tokenCount = MutableStateFlow(TokenCountResponse())
    val tokenCount: StateFlow<TokenCountResponse> = _tokenCount

    private val apiKey  = BuildConfig.API_KEY
    private val baseUrl = BuildConfig.API_BASE_URL.trimEnd('/') + "/"
    private val wsUrl   = BuildConfig.WS_BASE_URL

    private val apiService: TokenApiService = Retrofit.Builder()
        .baseUrl(baseUrl)
        .addConverterFactory(GsonConverterFactory.create())
        .build()
        .create(TokenApiService::class.java)

    private val wsManager = WebSocketManager(wsUrl, apiKey)

    fun start() { /* Wear OS wakes us via UPDATE_PERIOD_SECONDS */ }
    fun stop()  { /* no-op */ }

    // ─── WebSocket (driven by TokenWebSocketService) ─────────────────────────

    fun connectWs()    = wsManager.connect()
    fun disconnectWs() = wsManager.disconnect()
    fun wsUpdates(): SharedFlow<TokenCountResponse> = wsManager.updates

    /** Called by the foreground service when a WS push arrives. */
    fun onWsPush(data: TokenCountResponse) {
        _tokenCount.value = data
        persist(data)
    }

    // ─── HTTP fetch (called from onComplicationRequest) ───────────────────────

    suspend fun fetchAndGet(): TokenCountResponse {
        // If a WS push arrived within the last 5s, skip the HTTP round-trip
        val cached = _tokenCount.value
        if (cached.lastUpdated != null &&
            System.currentTimeMillis() - cached.lastUpdated < 5_000L) {
            return cached
        }
        return try {
            val data = apiService.getCount(apiKey)
            _tokenCount.value = data
            persist(data)
            data
        } catch (e: Exception) {
            Log.w(TAG, "Fetch failed: ${e.message}")
            cached
        }
    }

    // ─── Persist + trigger complication repaint ───────────────────────────────

    private fun persist(data: TokenCountResponse) {
        scope.launch {
            context.dataStore.edit { prefs ->
                prefs[Keys.TOTAL_TOKENS]  = data.totalTokens
                prefs[Keys.INPUT_TOKENS]  = data.inputTokens
                prefs[Keys.OUTPUT_TOKENS] = data.outputTokens
                data.lastUpdated?.let { prefs[Keys.LAST_UPDATED] = it }
            }
            ComplicationDataSourceUpdateRequester
                .create(context, ComponentName(context, TokenComplicationService::class.java))
                .requestUpdateAll()
        }
    }

    companion object {
        @Volatile private var INSTANCE: TokenRepository? = null

        fun getInstance(context: Context): TokenRepository =
            INSTANCE ?: synchronized(this) {
                INSTANCE ?: TokenRepository(context.applicationContext).also { INSTANCE = it }
            }
    }
}
