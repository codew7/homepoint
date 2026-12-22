package ar.com.homepoint.colector;

import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.webkit.JavascriptInterface;
import android.widget.Toast;

/**
 * Lo que la página puede pedirle a Android. Se expone en JavaScript como
 * window.AppCaja y lo usa el shim assets/puente.js.
 */
public class PuenteAndroid {

    /** Nombre con el que aparece el puente en JavaScript. */
    public static final String NOMBRE = "AppCaja";

    private final MainActivity app;

    PuenteAndroid(MainActivity app) {
        this.app = app;
    }

    /** Versión instalada (versionName, p. ej. "1.0.3"), para mostrarla en el menú. */
    @JavascriptInterface
    public String versionApp() {
        try {
            return app.getPackageManager().getPackageInfo(app.getPackageName(), 0).versionName;
        } catch (Exception e) {
            return "";
        }
    }

    @JavascriptInterface
    public boolean lectorConectado() {
        return app.lectorConectado();
    }

    @JavascriptInterface
    public String nombreLector() {
        return app.nombreLector();
    }

    /** Las versiones sin este método no tienen permiso de cámara (camaraColector.js). */
    @JavascriptInterface
    public boolean admiteCamara() {
        return true;
    }

    /** Abre el panel nativo del modo kiosco (pide contraseña). */
    @JavascriptInterface
    public void abrirKiosco() {
        app.abrirKiosco();
    }

    @JavascriptInterface
    public boolean kioscoActivo() {
        return app.kioscoActivo();
    }

    /** Vibración corta al escanear (navigator.vibrate no siempre anda en WebView). */
    @JavascriptInterface
    public void vibrar(int ms) {
        if (ms <= 0) return;
        Vibrator v = (Vibrator) app.getSystemService(Context.VIBRATOR_SERVICE);
        if (v == null || !v.hasVibrator()) return;
        int dur = Math.min(ms, 400);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            v.vibrate(VibrationEffect.createOneShot(dur, VibrationEffect.DEFAULT_AMPLITUDE));
        } else {
            v.vibrate(dur);
        }
    }

    @JavascriptInterface
    public void copiar(String texto) {
        if (texto == null) return;
        android.content.ClipboardManager cb =
                (android.content.ClipboardManager) app.getSystemService(Context.CLIPBOARD_SERVICE);
        if (cb == null) return;
        cb.setPrimaryClip(android.content.ClipData.newPlainText("Caja", texto));
    }

    @JavascriptInterface
    public void abrirExterno(String url) {
        if (url == null || url.isEmpty()) return;
        app.runOnUiThread(() -> app.abrirAfuera(Uri.parse(url)));
    }

    @JavascriptInterface
    public void aviso(String mensaje) {
        if (mensaje == null) return;
        app.runOnUiThread(() -> Toast.makeText(app, mensaje, Toast.LENGTH_SHORT).show());
    }
}
