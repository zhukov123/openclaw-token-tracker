plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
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

        // Replace these at build time or via a local.properties injection
        buildConfigField("String", "API_BASE_URL", "\"https://b1q4xl8cgi.execute-api.us-east-1.amazonaws.com/prod\"")
        buildConfigField("String", "WS_BASE_URL",  "\"wss://z898n61rh3.execute-api.us-east-1.amazonaws.com/prod\"")
        buildConfigField("String", "API_KEY",       "\"openclaw-tracker-key-2026\"")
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
