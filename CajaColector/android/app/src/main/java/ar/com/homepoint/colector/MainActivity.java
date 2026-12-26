package ar.com.homepoint.colector;

import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.hardware.input.InputManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.InputDevice;
import android.view.View;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;

/**
 * Caja Colector: contenedor Android de ingresoColector.html.
 *
 * La página no vive adentro del APK: se carga desde el sitio publicado, así que
 * cada cambio que se sube al repositorio llega a la tablet sin reinstalar.
 * Lo que agrega esta clase:
 *   - pantalla siempre encendida y vertical (es una terminal de mostrador);
 *   - escáner integrado del colector: como teclado lo toma la página sola;
 *     si el equipo lo manda como aviso del sistema, llega por EscanerIntegrado;
 *   - recuperación si el motor web se cae por memoria (equipos de 2-3 GB);
 *   - actualización de la propia app desde GitHub Releases (ActualizadorApp).
 */
public class MainActivity extends AppCompatActivity implements InputManager.InputDeviceListener {

    /** Página que se abre al iniciar. */
    private static final String URL_APP = "https://home-point-admin.com.ar/ingresoColector.html";
    /** Lo de este dominio se abre adentro; el resto va a la app que corresponda. */
    private static final String HOST_APP = "home-point-admin.com.ar";
    /** Cada cuánto se revisa si hay una versión nueva con la app abierta todo el día. */
    private static final long REVISAR_ACTUALIZACION_MS = 60L * 60 * 1000;

    private WebView web;
    private View panelCarga;
    private View panelError;

    private boolean falloLaCarga;
    private boolean webMuerto;
    private long ultimoBack;

    private final Handler hilo = new Handler(Looper.getMainLooper());
    private ActualizadorApp actualizador;
    private ModoKiosco kiosco;
    private EscanerIntegrado escaner;
    private InputManager entradas;
    /** Último estado avisado del lector, para no repetir avisos. */
    private Boolean lectorConectado;
    private String lectorNombre = "";

    /** Pedido de cámara de la página, a la espera del permiso de Android. */
    private PermissionRequest camaraPendiente;
    private final ActivityResultLauncher<String> pedirCamara = registerForActivityResult(
            new ActivityResultContracts.RequestPermission(), this::responderCamara);

    private final Runnable revisarActualizacion = new Runnable() {
        @Override
        public void run() {
            if (actualizador != null) actualizador.alVolver();
            hilo.postDelayed(this, REVISAR_ACTUALIZACION_MS);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Terminal de mostrador: la pantalla no se apaga mientras la app está al frente.
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setContentView(R.layout.activity_main);

        web = findViewById(R.id.web);
        panelCarga = findViewById(R.id.panelCarga);
        panelError = findViewById(R.id.panelError);
        findViewById(R.id.botonReintentar).setOnClickListener(v -> recargar());
        // Salida de emergencia del modo kiosco si la página no carga: toque
        // largo en la pantalla de carga o de error (pide la contraseña).
        panelCarga.setOnLongClickListener(v -> { abrirKiosco(); return true; });
        panelError.setOnLongClickListener(v -> { abrirKiosco(); return true; });

        actualizador = new ActualizadorApp(this);
        kiosco = new ModoKiosco(this);
        escaner = new EscanerIntegrado(this, this::entregarCodigo);
        entradas = (InputManager) getSystemService(INPUT_SERVICE);

        configurarWebView();

        if (savedInstanceState == null || web.restoreState(savedInstanceState) == null) {
            web.loadUrl(URL_APP);
        }

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                // La página usa el historial para sus capas (paso 2, teclado,
                // menú): "atrás" las cierra antes de salir de la pantalla.
                if (web.canGoBack()) {
                    web.goBack();
                    return;
                }
                // En modo kiosco Atrás nunca cierra la app.
                if (kiosco.activo()) return;
                long ahora = System.currentTimeMillis();
                if (ahora - ultimoBack < 2000) {
                    finish();
                } else {
                    ultimoBack = ahora;
                    Toast.makeText(MainActivity.this, R.string.salir, Toast.LENGTH_SHORT).show();
                }
            }
        });
    }

    private void configurarWebView() {
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        // El "bip" del escaneo suena sin que haya un toque justo antes.
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        // window.open() navega en este WebView y cae en shouldOverrideUrlLoading,
        // que lo manda a WhatsApp o al navegador.
        s.setSupportMultipleWindows(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setTextZoom(100); // el tamaño de letra del sistema no desarma la pantalla
        s.setUserAgentString(s.getUserAgentString() + " CajaColectorHomePoint");

        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);

        web.setBackgroundColor(ContextCompat.getColor(this, R.color.fondo_app));
        web.addJavascriptInterface(new PuenteAndroid(this), PuenteAndroid.NOMBRE);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                return manejarNavegacion(req.getUrl());
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                inyectarPuente(v);
                avisarLector(true);
                if (!falloLaCarga) mostrarWeb();
            }

            @Override
            public void onReceivedError(WebView v, WebResourceRequest req, WebResourceError err) {
                if (req.isForMainFrame()) mostrarError();
            }

            @Override
            public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detalle) {
                // Si el motor web se cae (memoria) hay que soltar el WebView
                // muerto o la app se cierra sola.
                webMuerto = true;
                if (v.getParent() instanceof android.view.ViewGroup) {
                    ((android.view.ViewGroup) v.getParent()).removeView(v);
                }
                v.destroy();
                recreate();
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest pedido) {
                resolverPermisoWeb(pedido);
            }

            @Override
            public void onPermissionRequestCanceled(PermissionRequest pedido) {
                if (pedido == camaraPendiente) camaraPendiente = null;
            }

            @Override
            public void onProgressChanged(WebView v, int progreso) {
                if (progreso >= 100 && !falloLaCarga) mostrarWeb();
            }
        });
    }

    // ---------------------------------------------------------------- cámara

    /** Sólo la cámara, y sólo para la página de la caja. */
    private void resolverPermisoWeb(PermissionRequest pedido) {
        boolean quiereCamara = false;
        for (String r : pedido.getResources()) {
            if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)) quiereCamara = true;
        }
        if (!quiereCamara || !HOST_APP.equalsIgnoreCase(pedido.getOrigin().getHost())) {
            pedido.deny();
            return;
        }
        camaraPendiente = pedido;
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
                == PackageManager.PERMISSION_GRANTED) {
            responderCamara(true);
        } else {
            pedirCamara.launch(Manifest.permission.CAMERA);
        }
    }

    private void responderCamara(boolean concedido) {
        PermissionRequest pedido = camaraPendiente;
        camaraPendiente = null;
        if (pedido == null) return;
        if (concedido) pedido.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
        else pedido.deny();
    }

    // ---------------------------------------------------------------- navegación

    private boolean manejarNavegacion(Uri url) {
        String host = url.getHost();
        String esquema = url.getScheme();
        if (host != null && host.equalsIgnoreCase(HOST_APP)) return false;
        if ("about".equals(esquema) || "javascript".equals(esquema)) return false;
        abrirAfuera(url);
        return true;
    }

    void abrirAfuera(Uri url) {
        if (kiosco != null) kiosco.antesDeAbrirOtraApp();
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, url);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "No hay ninguna app para abrir esto", Toast.LENGTH_SHORT).show();
        }
    }

    private void recargar() {
        falloLaCarga = false;
        panelError.setVisibility(View.GONE);
        panelCarga.setVisibility(View.VISIBLE);
        web.setVisibility(View.INVISIBLE);
        web.loadUrl(URL_APP);
    }

    private void mostrarWeb() {
        panelCarga.setVisibility(View.GONE);
        panelError.setVisibility(View.GONE);
        web.setVisibility(View.VISIBLE);
    }

    private void mostrarError() {
        falloLaCarga = true;
        panelCarga.setVisibility(View.GONE);
        web.setVisibility(View.INVISIBLE);
        panelError.setVisibility(View.VISIBLE);
    }

    // ---------------------------------------------------------------- lector Bluetooth

    /**
     * En el colector el escáner es parte del equipo: siempre está. (Se deja la
     * búsqueda de un teclado externo por si se le conecta un lector Bluetooth.)
     */
    private String buscarLector() {
        String externo = buscarLectorExterno();
        return externo != null ? externo : "Escáner integrado";
    }

    private String buscarLectorExterno() {
        if (entradas == null) return null;
        for (int id : entradas.getInputDeviceIds()) {
            InputDevice d = entradas.getInputDevice(id);
            if (d == null || d.isVirtual()) continue;
            if (!d.isExternal()) continue;
            if ((d.getSources() & InputDevice.SOURCE_KEYBOARD) != InputDevice.SOURCE_KEYBOARD) continue;
            return d.getName();
        }
        return null;
    }

    /** Avisa a la página el estado del lector (forzar = aunque no haya cambiado). */
    private void avisarLector(boolean forzar) {
        String nombre = buscarLector();
        boolean conectado = nombre != null;
        boolean cambio = lectorConectado == null || lectorConectado != conectado;
        if (!cambio && !forzar) return;
        if (cambio && lectorConectado != null) {
            Toast.makeText(this, conectado
                    ? getString(R.string.lector_conectado, nombre)
                    : getString(R.string.lector_desconectado), Toast.LENGTH_SHORT).show();
        }
        lectorConectado = conectado;
        lectorNombre = conectado ? nombre : "";
        if (web == null || webMuerto) return;
        String js = "window.__lectorCambio ? window.__lectorCambio(" + conectado + "," + jsonString(lectorNombre)
                + ") : (window.__lectorPendiente = {conectado:" + conectado + ",nombre:" + jsonString(lectorNombre) + "})";
        web.evaluateJavascript(js, null);
    }

    @Override
    public void onInputDeviceAdded(int deviceId) { avisarLector(false); }

    @Override
    public void onInputDeviceRemoved(int deviceId) { avisarLector(false); }

    @Override
    public void onInputDeviceChanged(int deviceId) { avisarLector(false); }

    boolean lectorConectado() {
        return lectorConectado != null && lectorConectado;
    }

    String nombreLector() {
        return lectorNombre;
    }

    /** Código leído por aviso del sistema: a la página, como si se hubiera tipeado. */
    private void entregarCodigo(String codigo) {
        if (web == null || webMuerto) return;
        web.evaluateJavascript("window.__escaneoNativo && window.__escaneoNativo(" + jsonString(codigo) + ")", null);
    }

    // ---------------------------------------------------------------- modo kiosco

    void abrirKiosco() {
        runOnUiThread(() -> kiosco.mostrarPanel());
    }

    boolean kioscoActivo() {
        return kiosco != null && kiosco.activo();
    }

    /** Refresca el texto del botón del menú de la página. */
    void avisarKiosco() {
        if (web == null || webMuerto) return;
        web.evaluateJavascript("window.__kioscoCambio && window.__kioscoCambio()", null);
    }

    @Override
    public void onWindowFocusChanged(boolean conFoco) {
        super.onWindowFocusChanged(conFoco);
        // Las barras de Android vuelven a esconderse después de un diálogo.
        if (conFoco && kiosco != null && kiosco.activo()) kiosco.aplicar();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        // Botón Inicio con la app como pantalla de inicio: llega acá. No se
        // recarga nada, así no se pierde el pedido que se estaba cargando.
        setIntent(intent);
    }

    // ---------------------------------------------------------------- puente JS

    private void inyectarPuente(WebView v) {
        String js = leerAsset("puente.js");
        if (js != null) v.evaluateJavascript(js, null);
    }

    private String leerAsset(String nombre) {
        try (BufferedReader r = new BufferedReader(
                new InputStreamReader(getAssets().open(nombre), StandardCharsets.UTF_8))) {
            StringBuilder sb = new StringBuilder();
            String linea;
            while ((linea = r.readLine()) != null) sb.append(linea).append('\n');
            return sb.toString();
        } catch (Exception e) {
            return null;
        }
    }

    private String jsonString(String s) {
        if (s == null) return "null";
        return "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"")
                .replace("\n", "\\n").replace("\r", "") + "\"";
    }

    // ---------------------------------------------------------------- ciclo de vida

    @Override
    protected void onSaveInstanceState(@NonNull Bundle out) {
        super.onSaveInstanceState(out);
        if (!webMuerto) web.saveState(out);
    }

    @Override
    protected void onPause() {
        super.onPause();
        web.onPause();
        if (entradas != null) entradas.unregisterInputDeviceListener(this);
        escaner.dejarDeEscuchar();
        hilo.removeCallbacks(revisarActualizacion);
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        if (entradas != null) entradas.registerInputDeviceListener(this, hilo);
        avisarLector(false);
        kiosco.aplicar();
        escaner.escuchar();
        // alVolver() revisa al volver y, como la tablet queda abierta todo el
        // día, se repite cada hora mientras esté al frente.
        hilo.removeCallbacks(revisarActualizacion);
        hilo.post(revisarActualizacion);
    }

    @Override
    protected void onDestroy() {
        hilo.removeCallbacksAndMessages(null);
        actualizador.cerrar();
        super.onDestroy();
    }
}
