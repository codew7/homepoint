package ar.dev.homepoint.traspasos;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * Muestra Traspasos/index.html desde el sitio publicado: los cambios de la página
 * llegan solos, sin reinstalar. La app solo agrega el permiso de la cámara, el
 * botón Atrás, el aviso de "Sin conexión" y su propia actualización (ActualizadorApp).
 */
public class MainActivity extends Activity {

    private static final String HOST_APP = "home-point-admin.com.ar";
    private static final String URL_APP = "https://" + HOST_APP + "/Traspasos/index.html";
    private static final int PEDIDO_CAMARA = 1;

    private static final String SIN_CONEXION =
            "<!doctype html><html><head><meta name='viewport' content='width=device-width,initial-scale=1'>"
            + "<style>body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;"
            + "justify-content:center;gap:14px;background:#EEF1F4;color:#14213D;font-family:sans-serif;"
            + "text-align:center;padding:24px;box-sizing:border-box}h1{font-size:1.3rem;margin:0}"
            + "p{margin:0;color:#3D4A66}button{margin-top:10px;height:52px;padding:0 28px;border:0;"
            + "border-radius:16px;background:#14213D;color:#fff;font-size:1rem;font-weight:700}</style></head>"
            + "<body><h1>Sin conexión</h1><p>Revisá internet y probá de nuevo.</p>"
            + "<button onclick=\"location.href='" + URL_APP + "'\">Reintentar</button></body></html>";

    private WebView web;
    private PermissionRequest pedidoCamaraPendiente;

    /** Versión nueva del APK: se mira al abrir o volver y cada hora en pantalla. */
    private static final long REVISAR_MS = 60L * 60 * 1000;
    private final Handler hilo = new Handler(Looper.getMainLooper());
    private ActualizadorApp actualizador;
    private final Runnable revisar = new Runnable() {
        @Override
        public void run() {
            actualizador.alVolver();
            hilo.postDelayed(this, REVISAR_MS);
        }
    };

    @Override
    protected void onCreate(Bundle estado) {
        super.onCreate(estado);
        actualizador = new ActualizadorApp(this);
        web = new WebView(this);
        web.setBackgroundColor(0xFFEEF1F4);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUserAgentString(s.getUserAgentString() + " TraspasosApp/1.3");
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest pedido) {
                Uri u = pedido.getUrl();
                if (HOST_APP.equals(u.getHost())) return false;
                startActivity(new Intent(Intent.ACTION_VIEW, u));
                return true;
            }

            @Override
            public void onReceivedError(WebView v, WebResourceRequest pedido, WebResourceError error) {
                if (pedido.isForMainFrame()) mostrarSinConexion();
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest pedido) {
                runOnUiThread(() -> resolverCamara(pedido));
            }
        });

        if (estado != null) web.restoreState(estado);
        else web.loadUrl(URL_APP);
    }

    /** La página solo puede pedir la cámara (escáner de códigos). */
    private void resolverCamara(PermissionRequest pedido) {
        boolean pideCamara = false;
        for (String r : pedido.getResources()) {
            if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)) pideCamara = true;
        }
        if (!pideCamara) {
            pedido.deny();
        } else if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            pedido.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
        } else {
            pedidoCamaraPendiente = pedido;
            requestPermissions(new String[]{Manifest.permission.CAMERA}, PEDIDO_CAMARA);
        }
    }

    @Override
    public void onRequestPermissionsResult(int codigo, String[] permisos, int[] resultados) {
        if (codigo != PEDIDO_CAMARA || pedidoCamaraPendiente == null) return;
        if (resultados.length > 0 && resultados[0] == PackageManager.PERMISSION_GRANTED) {
            pedidoCamaraPendiente.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
        } else {
            pedidoCamaraPendiente.deny();
        }
        pedidoCamaraPendiente = null;
    }

    private void mostrarSinConexion() {
        web.loadDataWithBaseURL(URL_APP, SIN_CONEXION, "text/html", "utf-8", null);
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onSaveInstanceState(Bundle estado) {
        super.onSaveInstanceState(estado);
        web.saveState(estado);
    }

    @Override
    protected void onResume() {
        super.onResume();
        hilo.removeCallbacks(revisar);
        hilo.post(revisar);
    }

    @Override
    protected void onDestroy() {
        hilo.removeCallbacksAndMessages(null);
        actualizador.cerrar();
        super.onDestroy();
    }

    @Override
    protected void onPause() {
        super.onPause();
        hilo.removeCallbacks(revisar);
        CookieManager.getInstance().flush();
    }
}
