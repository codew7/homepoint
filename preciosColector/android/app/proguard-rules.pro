# El puente JavaScript se llama por reflexión desde la página.
-keepclassmembers class ar.com.homepoint.precioscolector.** {
    @android.webkit.JavascriptInterface <methods>;
}
