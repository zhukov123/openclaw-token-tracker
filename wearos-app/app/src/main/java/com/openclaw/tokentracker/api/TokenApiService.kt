package com.openclaw.tokentracker.api

import retrofit2.http.GET
import retrofit2.http.Header

data class TokenCountResponse(
    val totalTokens: Long = 0,
    val inputTokens: Long = 0,
    val outputTokens: Long = 0,
    val lastUpdated: Long? = null,
)

interface TokenApiService {
    @GET("count")
    suspend fun getCount(
        @Header("x-api-key") apiKey: String,
    ): TokenCountResponse
}
