# Keep Retrofit and Gson model classes
-keepattributes Signature
-keepattributes *Annotation*
-keep class com.openclaw.tokentracker.api.** { *; }
-keep class retrofit2.** { *; }
-dontwarn retrofit2.**
-keep class com.google.gson.** { *; }
-dontwarn okhttp3.**
-dontwarn okio.**
