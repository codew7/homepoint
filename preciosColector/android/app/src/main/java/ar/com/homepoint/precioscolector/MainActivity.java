package ar.com.homepoint.precioscolector;

import android.annotation.SuppressLint;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewRenderProcess;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;

import org.json.JSONObject;

/**
 * Consulta Precios: contenedor Android de preciosColector/index.html.
 *
 * La página va adentro del APK (PaginaLocal) y las fotos se guardan en el
 * equipo (FotosLocales), así que escanear nunca espera a internet. La red solo
 * se usa para traer precios, stock, ofertas, fotos y versiones nuevas.
 */
public class MainActivity extends AppCompatActivity {

    private static final String TAG = "ConsultaPrecios";
    private static final long REVISAR_MS = 60L * 60 * 1000;

    /** Control de que la pantalla responde: una pregunta cada 2 s. */
    private static final long PULSO_MS = 2000;
    /** Pulsos sin respuesta para darla por trabada (12 s). */
    private static final int PULSOS_TRABADA = 6;
    /** Pulsos en que contesta pero la página no terminó de cargar (30 s). */
    private static final int PULSOS_SIN_PAGINA = 15;

    private WebView web;
    private boolean webMuerto;
    private long ultimoBack;

    private final Handler hilo = new Handler(Looper.getMainLooper());
    private PaginaLocal pagina;
    private FotosLocales fotos;
    private EscanerIntegrado escaner;
    private ActualizadorApp actualizador;

    /** Código leído con la cámara: se entrega recién cuando la pantalla volvió. */
    private String leidoConCamara;
    private final ActivityResultLauncher<Intent> camara = registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(), r -> {
                if (r.getResultCode() == RESULT_OK && r.getData() != null) {
                    leidoConCamara = r.getData().getStringExtra(CamaraActivity.EXTRA_CODIGO);
                }
            });

    private final Runnable revisar = new Runnable() {
        @Override
        public void run() {
            actualizador.alVolver();
            pagina.buscarNueva(() -> js("window.__paginaNueva && window.__paginaNueva()"));
            hilo.postDelayed(this, REVISAR_MS);
        }
    };

    private boolean esperandoPulso;
    private int pulsosPerdidos;
    private int pulsosSinPagina;
    private boolean yaSeCorto;

    private final Runnable pulso = new Runnable() {
        @Override
        public void run() {
            if (webMuerto) return;
            hilo.postDelayed(this, PULSO_MS);
            // Se cuentan pulsos y no segundos: si se demoró el equipo entero, no es culpa de la página.
            if (esperandoPulso) {
                if (++pulsosPerdidos >= PULSOS_TRABADA) {
                    pulsosPerdidos = 0;
                    destrabar();
                }
                return;
            }
            esperandoPulso = true;
            web.evaluateJavascript("!!window.__escaneoNativo", r -> {
                esperandoPulso = false;
                pulsosPerdidos = 0;
                yaSeCorto = false;
                if ("true".equals(r)) {
                    pulsosSinPagina = 0;
                } else if (++pulsosSinPagina >= PULSOS_SIN_PAGINA && !webMuerto) {
                    pulsosSinPagina = 0;
                    Log.w(TAG, "La página no cargó: se abre de nuevo");
                    web.loadUrl(PaginaLocal.URL_APP);
                }
            });
        }
    };

    /** Lo mismo que cerrar y volver a abrir la app a mano. La suma y los últimos consultados quedan guardados. */
    private void destrabar() {
        Log.w(TAG, "La pantalla no responde: se reinicia");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && !yaSeCorto) {
            WebViewRenderProcess p = web.getWebViewRenderProcess();
            yaSeCorto = true;
            if (p != null && p.terminate()) return; // sigue en onRenderProcessGone
        }
        startActivity(Intent.makeRestartActivityTask(getComponentName()));
        Process.killProcess(Process.myPid());
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        pagina = new PaginaLocal(this);
        fotos = FotosLocales.de(this);
        escaner = new EscanerIntegrado(this, this::entregarCodigo);
        actualizador = new ActualizadorApp(this);

        web = new WebView(this);
        setContentView(web);
        configurarWebView();
        web.loadUrl(PaginaLocal.URL_APP);

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (webMuerto) return;
                // La página cierra primero lo que tenga abierto (foto, ficha, búsqueda).
                web.evaluateJavascript("!!(window.__atras && window.__atras())", r -> {
                    if (!"true".equals(r)) salir();
                });
            }
        });
    }

    private void salir() {
        long ahora = System.currentTimeMillis();
        if (ahora - ultimoBack < 2000) {
            finish();
        } else {
            ultimoBack = ahora;
            Toast.makeText(this, R.string.salir, Toast.LENGTH_SHORT).show();
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configurarWebView() {
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setTextZoom(100); // el tamaño de letra del sistema no desarma la pantalla
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setMediaPlaybackRequiresUserGesture(false); // el aviso de "no existe" suena sin toque previo

        web.setBackgroundColor(ContextCompat.getColor(this, R.color.pared));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        // El escáner en modo teclado necesita que el WebView tenga el foco.
        web.setFocusable(true);
        web.setFocusableInTouchMode(true);
        web.requestFocus();
        web.addJavascriptInterface(new Puente(), "AppPrecios");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                if (!"GET".equals(req.getMethod())) return null;
                Uri u = req.getUrl();
                WebResourceResponse r = pagina.responder(u);
                return r != null ? r : fotos.responder(u);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                return !PaginaLocal.esLaPagina(req.getUrl()); // no navega a ningún otro lado
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                v.requestFocus();
                fotos.avisarAvance();
            }

            @Override
            public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detalle) {
                // Si el motor web se cae por memoria hay que soltarlo o se cierra la app.
                webMuerto = true;
                if (v.getParent() instanceof ViewGroup) ((ViewGroup) v.getParent()).removeView(v);
                v.destroy();
                recreate();
                return true;
            }
        });
    }

    private void entregarCodigo(String codigo) {
        js("window.__escaneoNativo && window.__escaneoNativo(" + JSONObject.quote(codigo) + ")");
    }

    private void js(String codigo) {
        runOnUiThread(() -> {
            if (!webMuerto && !isDestroyed()) web.evaluateJavascript(codigo, null);
        });
    }

    /** Lo que la página puede pedirle a la app (window.AppPrecios). */
    private class Puente {
        @JavascriptInterface
        public void precargarFotos(String json) {
            fotos.precargar(json);
        }

        @JavascriptInterface
        public void leerConCamara() {
            runOnUiThread(() -> camara.launch(new Intent(MainActivity.this, CamaraActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)));
        }

        @JavascriptInterface
        public void tema(boolean oscuro) {
            runOnUiThread(() -> {
                if (!webMuerto) web.setBackgroundColor(ContextCompat.getColor(MainActivity.this,
                        oscuro ? R.color.pared_oscura : R.color.pared));
            });
        }
    }

    // ---------------------------------------------------------------- ciclo de vida

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (!webMuerto) {
            web.onResume();
            web.requestFocus();
        }
        fotos.alAvanzar(new FotosLocales.AlAvanzar() {
            @Override
            public void avance(int listas, int total) {
                js("window.__fotos && window.__fotos(" + listas + "," + total + ")");
            }

            @Override
            public void fotoLista(String url) {
                js("window.__fotoLista && window.__fotoLista(" + JSONObject.quote(url) + ")");
            }
        });
        if (leidoConCamara != null) {
            entregarCodigo(leidoConCamara);
            leidoConCamara = null;
        }
        escaner.escuchar();
        hilo.removeCallbacks(revisar);
        hilo.post(revisar);
        esperandoPulso = false;
        pulsosPerdidos = pulsosSinPagina = 0;
        hilo.removeCallbacks(pulso);
        hilo.postDelayed(pulso, PULSO_MS);
    }

    @Override
    public void onWindowFocusChanged(boolean conFoco) {
        super.onWindowFocusChanged(conFoco);
        // Recién acá la ventana recibe teclas (en onResume todavía no): se le
        // devuelve el lector a la página después de minimizar o de un cartel.
        if (!conFoco || webMuerto) return;
        web.requestFocus();
        js("window.__volvio && window.__volvio()");
    }

    @Override
    protected void onPause() {
        escaner.dejarDeEscuchar();
        fotos.alAvanzar(null);
        hilo.removeCallbacks(revisar);
        hilo.removeCallbacks(pulso);
        if (!webMuerto) web.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        hilo.removeCallbacksAndMessages(null);
        actualizador.cerrar();
        pagina.cerrar();
        if (!webMuerto) {
            webMuerto = true;
            if (web.getParent() instanceof ViewGroup) ((ViewGroup) web.getParent()).removeView(web);
            web.destroy();
        }
        super.onDestroy();
    }
}
