import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
}

val localProperties = Properties().apply {
    val file = rootProject.file("local.properties")
    if (file.exists()) {
        file.inputStream().use(::load)
    }
}

fun trackerConfig(name: String): String {
    val value = localProperties.getProperty(name) ?: System.getenv(name) ?: ""
    return value.replace("\\", "\\\\").replace("\"", "\\\"")
}

android {
    namespace = "com.openclaw.tokentracker"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.openclaw.tokentracker"
        minSdk = 30   // Wear OS 3 minimum; Pixel Watch ships with Wear OS 3/4
        targetSdk = 34
        versionCode = 1
        versionName = "1.0"

        buildConfigField("String", "API_BASE_URL", "\"${trackerConfig("OPENCLAW_TRACKER_API_BASE_URL")}\"")
        buildConfigField("String", "WS_BASE_URL",  "\"${trackerConfig("OPENCLAW_TRACKER_WS_BASE_URL")}\"")
        buildConfigField("String", "API_KEY",       "\"${trackerConfig("OPENCLAW_TRACKER_API_KEY")}\"")
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    // Wear OS complications API
    implementation(libs.wear.complications.data.source.ktx)
    implementation(libs.wear.complications.data)

    // Networking
    implementation(libs.okhttp)
    implementation(libs.retrofit)
    implementation(libs.retrofit.converter.gson)

    // Async
    implementation(libs.kotlinx.coroutines.android)

    // Persistent storage for cached count
    implementation(libs.datastore.preferences)

    // Core
    implementation(libs.core.ktx)
}
