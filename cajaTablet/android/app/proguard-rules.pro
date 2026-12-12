# El puente JavaScript se llama por reflexión desde la página.
-keepclassmembers class ar.com.homepoint.cajatablet.** {
    @android.webkit.JavascriptInterface <methods>;
}
