package ar.com.homepoint.control;

import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.drawable.Drawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.view.KeyEvent;
import android.view.View;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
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
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * App "Control": solo Buscar articulo y Control de pedido.
 *
 * La pagina (control/control.html) se abre DESDE EL SITIO, asi que cualquier
 * cambio en ella llega solo, sin reinstalar el APK. Lo unico que agrega Android
 * es el lector incorporado de los colectores (LectorColector) y el permiso de
 * camara para los celulares comunes.
 */
public class MainActivity extends AppCompatActivity {

    private static final String URL_APP = "https://home-point-admin.com.ar/control/control.html";
    private static final String HOST_APP = "home-point-admin.com.ar";

    private WebView web;
    private View panelCarga;
    private View panelError;

    private PermissionRequest permisoWebPendiente;
    private boolean falloLaCarga;
    private boolean webMuerto;
    private long ultimoBack;
    private int toquesBack;

    private ActivityResultLauncher<String> pedirCamara;
    private LectorColector lector;

    /** Version nueva del APK: se mira al abrir o volver y cada hora en pantalla. */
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
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        web = findViewById(R.id.web);
        panelCarga = findViewById(R.id.panelCarga);
        panelError = findViewById(R.id.panelError);
        findViewById(R.id.botonReintentar).setOnClickListener(v -> recargar());
        // Mientras carga se ve la pantalla amarilla: barras amarillas.
        int amarillo = ContextCompat.getColor(this, R.color.amarillo);
        aplicarBarras(amarillo, amarillo);

        pedirCamara = registerForActivityResult(new ActivityResultContracts.RequestPermission(), concedido -> {
            if (permisoWebPendiente == null) return;
            if (concedido) {
                permisoWebPendiente.grant(permisoWebPendiente.getResources());
            } else {
                permisoWebPendiente.deny();
                Toast.makeText(this, R.string.permiso_camara, Toast.LENGTH_LONG).show();
            }
            permisoWebPendiente = null;
        });

        lector = new LectorColector(this, this::entregarLectura);
        lector.configurar();
        actualizador = new ActualizadorApp(this);

        configurarWebView();

        if (savedInstanceState == null || web.restoreState(savedInstanceState) == null) {
            web.loadUrl(URL_APP);
        }

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                // Modo kiosco: Atras nunca cierra la app. Tocarlo 7 veces seguidas
                // (en menos de 4 s) abre los Ajustes de Android para mantenimiento
                // (WiFi, cambiar la app de inicio, etc.).
                long ahora = System.currentTimeMillis();
                if (ahora - ultimoBack > 4000) toquesBack = 0;
                if (toquesBack == 0) ultimoBack = ahora;
                if (++toquesBack >= 7) {
                    toquesBack = 0;
                    abrirAjustes();
                    return;
                }
                if (webMuerto) return;
                if (falloLaCarga) { recargar(); return; }
                // Primero la pagina: si tiene una pantalla abierta, vuelve atras ella.
                web.evaluateJavascript("window.__volverControl ? window.__volverControl() : false", null);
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
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setSupportMultipleWindows(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        // Avisa a la pagina, desde el primer script, que corre dentro de la app.
        s.setUserAgentString(s.getUserAgentString() + " ControlHomePointApp");

        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);

        // Transparente: mientras la pagina pinta se ve el fondo de la ventana,
        // que siempre tiene el color de las barras (sin destellos claros).
        web.setBackgroundColor(Color.TRANSPARENT);
        web.addJavascriptInterface(new Puente(), "AppControl");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                return manejarNavegacion(req.getUrl());
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                inyectarPuente(v);
                if (!falloLaCarga) mostrarWeb();
            }

            @Override
            public void onReceivedError(WebView v, WebResourceRequest req, WebResourceError err) {
                if (req.isForMainFrame()) mostrarError();
            }

            @Override
            public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detalle) {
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
            public void onPermissionRequest(PermissionRequest request) {
                runOnUiThread(() -> resolverPermisoWeb(request));
            }

            @Override
            public void onProgressChanged(WebView v, int progreso) {
                if (progreso >= 100 && !falloLaCarga) mostrarWeb();
            }
        });
    }

    // ---------------------------------------------------------------- navegacion

    private boolean manejarNavegacion(Uri url) {
        String host = url.getHost();
        String esquema = url.getScheme();
        if (host != null && host.equalsIgnoreCase(HOST_APP)) return false;
        if ("about".equals(esquema) || "javascript".equals(esquema)) return false;
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, url);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "No hay ninguna app para abrir esto", Toast.LENGTH_SHORT).show();
        }
        return true;
    }

    private void abrirAjustes() {
        try {
            Intent i = new Intent(android.provider.Settings.ACTION_SETTINGS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "No se pudieron abrir los ajustes", Toast.LENGTH_SHORT).show();
        }
    }

    private void recargar() {
        falloLaCarga = false;
        int amarillo = ContextCompat.getColor(this, R.color.amarillo);
        aplicarBarras(amarillo, amarillo);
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
        int fondo = ContextCompat.getColor(this, R.color.fondo_app);
        aplicarBarras(fondo, fondo);
        panelCarga.setVisibility(View.GONE);
        web.setVisibility(View.INVISIBLE);
        panelError.setVisibility(View.VISIBLE);
    }

    // ---------------------------------------------------------------- lector

    private void entregarLectura(String texto, String tipo) {
        if (web == null || webMuerto) return;
        String js = "window.__lecturaColector && window.__lecturaColector("
                + jsonString(texto) + "," + jsonString(tipo) + ")";
        web.evaluateJavascript(js, null);
    }

    /** Lo que la pagina puede pedirle a Android (window.AppControl). */
    private class Puente {
        /** Gatillo por software. False si el equipo no lo permite. */
        @JavascriptInterface
        public boolean dispararLector() {
            if (!lector.puedeDisparar()) return false;
            runOnUiThread(() -> lector.disparar());
            return true;
        }

        /** La pagina avisa el color que tiene arriba y abajo ("#rrggbb"). */
        @JavascriptInterface
        public void colorBarras(String arriba, String abajo) {
            final int a, b;
            try {
                a = Color.parseColor(arriba);
                b = Color.parseColor(abajo);
            } catch (IllegalArgumentException e) {
                return;
            }
            runOnUiThread(() -> { if (!falloLaCarga) aplicarBarras(a, b); });
        }

        /** True en equipos Zebra (DataWedge), donde el gatillo por software anda. */
        @JavascriptInterface
        public boolean tieneLector() {
            return lector.puedeDisparar();
        }

        /** True si en el equipo esta instalada la app de Pedidos (pedidosv2). */
        @JavascriptInterface
        public boolean hayPedidos() {
            return intentPedidos() != null;
        }

        /** Abre la app de Pedidos. Para volver a Control: boton Inicio o Recientes. */
        @JavascriptInterface
        public boolean abrirPedidos() {
            return abrirApp(intentPedidos());
        }

        /** Apps de HomePoint instaladas: [{id, nombre, icono}], icono como data URL. */
        @JavascriptInterface
        public String aplicaciones() {
            return listarApps().toString();
        }

        /** Abre una app de la lista anterior. False si no es de HomePoint o ya no esta. */
        @JavascriptInterface
        public boolean abrirAplicacion(String id) {
            return esDeHomePoint(id) && abrirApp(intentApp(id));
        }
    }

    /** Apps de pedidosv2, en orden de preferencia (colector y tablet T51). */
    private static final String[] APPS_PEDIDOS = {
            "ar.com.homepoint.pedidos",
            "ar.com.homepoint.pedidos.t51",
    };

    private Intent intentPedidos() {
        for (String paquete : APPS_PEDIDOS) {
            Intent i = intentApp(paquete);
            if (i != null) return i;
        }
        return null;
    }

    // ---------------------------------------------------------------- menu de aplicaciones

    /**
     * Comienzo del identificador de las apps propias. Una app nueva aparece sola
     * en el menu si su applicationId empieza con alguno de estos.
     */
    private static final String[] PREFIJOS_HOMEPOINT = {
            "ar.com.homepoint.",
            "ar.dev.homepoint.",
            "ar.dev.signhp.",
    };

    private boolean esDeHomePoint(String paquete) {
        if (paquete == null || paquete.equals(getPackageName())) return false;
        for (String p : PREFIJOS_HOMEPOINT) if (paquete.startsWith(p)) return true;
        return false;
    }

    private Intent intentApp(String paquete) {
        Intent i = getPackageManager().getLaunchIntentForPackage(paquete);
        // Tarea propia: queda en Recientes junto a Control y se alterna con un toque.
        if (i != null) i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
        return i;
    }

    private boolean abrirApp(Intent i) {
        if (i == null) return false;
        runOnUiThread(() -> {
            try {
                startActivity(i);
            } catch (ActivityNotFoundException | SecurityException e) {
                Toast.makeText(this, "No se pudo abrir la aplicaci\u00f3n", Toast.LENGTH_SHORT).show();
            }
        });
        return true;
    }

    private JSONArray listarApps() {
        PackageManager pm = getPackageManager();
        List<ResolveInfo> todas = pm.queryIntentActivities(
                new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0);
        // Orden alfabetico, el mismo que usa Android en sus listas.
        Collections.sort(todas, new ResolveInfo.DisplayNameComparator(pm));
        JSONArray lista = new JSONArray();
        Set<String> vistas = new HashSet<>();
        for (ResolveInfo r : todas) {
            String paquete = r.activityInfo.packageName;
            if (!esDeHomePoint(paquete) || !vistas.add(paquete)) continue;
            try {
                lista.put(new JSONObject()
                        .put("id", paquete)
                        .put("nombre", r.activityInfo.applicationInfo.loadLabel(pm).toString())
                        .put("icono", iconoDataUrl(r.activityInfo.applicationInfo.loadIcon(pm))));
            } catch (JSONException ignorado) {
                // Una app que no se puede describir no frena a las demas.
            }
        }
        return lista;
    }

    private static String iconoDataUrl(Drawable d) {
        int lado = 144;
        Bitmap b = Bitmap.createBitmap(lado, lado, Bitmap.Config.ARGB_8888);
        d.setBounds(0, 0, lado, lado);
        d.draw(new Canvas(b));
        ByteArrayOutputStream salida = new ByteArrayOutputStream();
        b.compress(Bitmap.CompressFormat.PNG, 100, salida);
        b.recycle();
        return "data:image/png;base64," + Base64.encodeToString(salida.toByteArray(), Base64.NO_WRAP);
    }

    // ---------------------------------------------------------------- barras del sistema

    /**
     * Pinta la barra de estado y la de navegacion con los colores de la
     * pantalla actual y elige iconos claros u oscuros segun el fondo. El fondo
     * de la ventana toma el color de abajo: es lo que asoma un instante cuando
     * el teclado aparece o se va (antes asomaba en otro color: el parpadeo).
     */
    private void aplicarBarras(int arriba, int abajo) {
        Window w = getWindow();
        w.setStatusBarColor(arriba);
        w.setNavigationBarColor(abajo);
        w.getDecorView().setBackgroundColor(abajo);
        View raiz = findViewById(R.id.raiz);
        if (raiz != null) raiz.setBackgroundColor(abajo);
        WindowInsetsControllerCompat c = WindowCompat.getInsetsController(w, w.getDecorView());
        c.setAppearanceLightStatusBars(esClaro(arriba));
        c.setAppearanceLightNavigationBars(esClaro(abajo));
    }

    private static boolean esClaro(int color) {
        double l = 0.299 * Color.red(color) + 0.587 * Color.green(color) + 0.114 * Color.blue(color);
        return l > 150;
    }

    // ---------------------------------------------------------------- gatillo del lector

    /**
     * Avisa a la pagina cada vez que se aprieta una tecla del lector (gatillo
     * o botones laterales). La pagina toma dos toques seguidos como "Marcar
     * listo". La tecla sigue su camino normal: el lector escanea igual.
     */
    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        if (e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0
                && esTeclaLector(e) && web != null && !webMuerto) {
            web.evaluateJavascript("window.__teclaLector && window.__teclaLector(" + e.getKeyCode() + ")", null);
        }
        return super.dispatchKeyEvent(e);
    }

    /** Teclas que no son de escritura ni de sistema: en un colector, las del lector. */
    private static boolean esTeclaLector(KeyEvent e) {
        if (e.isPrintingKey()) return false;
        switch (e.getKeyCode()) {
            case KeyEvent.KEYCODE_BACK: case KeyEvent.KEYCODE_HOME: case KeyEvent.KEYCODE_MENU:
            case KeyEvent.KEYCODE_APP_SWITCH: case KeyEvent.KEYCODE_POWER: case KeyEvent.KEYCODE_SLEEP:
            case KeyEvent.KEYCODE_WAKEUP: case KeyEvent.KEYCODE_VOLUME_UP: case KeyEvent.KEYCODE_VOLUME_DOWN:
            case KeyEvent.KEYCODE_VOLUME_MUTE: case KeyEvent.KEYCODE_SEARCH: case KeyEvent.KEYCODE_SETTINGS:
            case KeyEvent.KEYCODE_DPAD_UP: case KeyEvent.KEYCODE_DPAD_DOWN: case KeyEvent.KEYCODE_DPAD_LEFT:
            case KeyEvent.KEYCODE_DPAD_RIGHT: case KeyEvent.KEYCODE_DPAD_CENTER:
            case KeyEvent.KEYCODE_ENTER: case KeyEvent.KEYCODE_NUMPAD_ENTER: case KeyEvent.KEYCODE_TAB:
            case KeyEvent.KEYCODE_SPACE: case KeyEvent.KEYCODE_DEL: case KeyEvent.KEYCODE_FORWARD_DEL:
            case KeyEvent.KEYCODE_ESCAPE: case KeyEvent.KEYCODE_SHIFT_LEFT: case KeyEvent.KEYCODE_SHIFT_RIGHT:
            case KeyEvent.KEYCODE_CTRL_LEFT: case KeyEvent.KEYCODE_CTRL_RIGHT: case KeyEvent.KEYCODE_ALT_LEFT:
            case KeyEvent.KEYCODE_ALT_RIGHT: case KeyEvent.KEYCODE_META_LEFT: case KeyEvent.KEYCODE_META_RIGHT:
            case KeyEvent.KEYCODE_CAPS_LOCK: case KeyEvent.KEYCODE_NUM_LOCK: case KeyEvent.KEYCODE_SYM:
            case KeyEvent.KEYCODE_PAGE_UP: case KeyEvent.KEYCODE_PAGE_DOWN: case KeyEvent.KEYCODE_MOVE_HOME:
            case KeyEvent.KEYCODE_MOVE_END: case KeyEvent.KEYCODE_LANGUAGE_SWITCH:
                return false;
            default:
                return true;
        }
    }

    // ---------------------------------------------------------------- camara

    private void resolverPermisoWeb(PermissionRequest request) {
        boolean quiereCamara = false;
        for (String r : request.getResources()) {
            if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)) quiereCamara = true;
        }
        if (!quiereCamara) {
            request.deny();
            return;
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
            return;
        }
        permisoWebPendiente = request;
        pedirCamara.launch(Manifest.permission.CAMERA);
    }

    // ---------------------------------------------------------------- puente JS

    private void inyectarPuente(WebView v) {
        try (BufferedReader r = new BufferedReader(
                new InputStreamReader(getAssets().open("puente.js"), StandardCharsets.UTF_8))) {
            StringBuilder sb = new StringBuilder();
            String linea;
            while ((linea = r.readLine()) != null) sb.append(linea).append('\n');
            v.evaluateJavascript(sb.toString(), null);
        } catch (Exception ignorado) {
            // Sin puente la pagina sigue andando con la camara.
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
        hilo.removeCallbacks(revisar);
        lector.dejarDeEscuchar();
        if (!webMuerto) web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (!webMuerto) web.onResume();
        lector.escuchar();
        hilo.removeCallbacks(revisar);
        hilo.post(revisar);
    }

    @Override
    protected void onDestroy() {
        hilo.removeCallbacksAndMessages(null);
        actualizador.cerrar();
        super.onDestroy();
    }
}
