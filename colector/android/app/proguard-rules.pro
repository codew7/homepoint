# El puente JavaScript se llama por reflexión desde la página.
-keepclassmembers class ar.com.homepoint.colector.** {
    @android.webkit.JavascriptInterface <methods>;
}
