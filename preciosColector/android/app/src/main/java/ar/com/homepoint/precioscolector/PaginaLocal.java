package ar.com.homepoint.precioscolector;

import android.content.Context;
import android.net.Uri;
import android.util.Log;
import android.webkit.WebResourceResponse;

import androidx.core.content.pm.PackageInfoCompat;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * La página, servida desde el equipo.
 *
 * Se muestra con la dirección del sitio publicado (la clave de Google Sheets
 * solo funciona desde ese dominio) pero los archivos salen de acá: la última
 * versión bajada del sitio o, si no hay, la que vino en el APK.
 */
class PaginaLocal {

    private static final String TAG = "PaginaLocal";
    private static final String HOST = "home-point-admin.com.ar";
    /** De donde se bajan las versiones nuevas: el mismo sitio que usan las demás apps. */
    private static final String HOST_DESCARGA = "home-point-admin.com.ar";
    static final String URL_APP = "https://" + HOST + "/preciosColector/";

    /** Está al final de index.html: si falta, la descarga vino cortada o no es la página. */
    private static final String MARCA_PAGINA = "<!-- consulta-precios:completa -->";
    /** Sube cuando la página estrena algo que la app necesita: nunca se vuelve a un nivel menor. */
    private static final Pattern NIVEL = Pattern.compile("<!-- consulta-precios:nivel=(\\d+) -->");
    private static final String MARCA_CONFIG = "GOOGLE_SHEETS_CONFIG";

    /** Ruta en el sitio -> { archivo en assets/pagina, tipo }. */
    private static final Map<String, String[]> ARCHIVOS = new HashMap<>();
    static {
        ARCHIVOS.put("/preciosColector/", new String[]{"index.html", "text/html"});
        ARCHIVOS.put("/preciosColector/index.html", new String[]{"index.html", "text/html"});
        ARCHIVOS.put("/preciosColector/archivo.woff2", new String[]{"archivo.woff2", "font/woff2"});
        ARCHIVOS.put("/config.js", new String[]{"config.js", "application/javascript"});
        ARCHIVOS.put("/logo.png", new String[]{"logo.png", "image/png"});
        ARCHIVOS.put("/logoblanco.png", new String[]{"logoblanco.png", "image/png"});
        ARCHIVOS.put("/favicon.png", new String[]{"favicon.png", "image/png"});
    }

    private final Context ctx;
    private final File carpeta;
    private final ExecutorService fondo = Executors.newSingleThreadExecutor();

    PaginaLocal(Context ctx) {
        this.ctx = ctx.getApplicationContext();
        // Una carpeta por versión del APK: al instalar uno nuevo manda la página
        // que trae adentro y no una bajada antes.
        File raiz = new File(this.ctx.getFilesDir(), "pagina");
        carpeta = new File(raiz, String.valueOf(versionApk()));
        File[] otras = raiz.listFiles();
        if (otras != null) for (File c : otras) if (!c.equals(carpeta)) borrar(c);
        carpeta.mkdirs();
    }

    private long versionApk() {
        try {
            return PackageInfoCompat.getLongVersionCode(
                    ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0));
        } catch (Exception e) {
            return 0;
        }
    }

    private static void borrar(File f) {
        File[] hijos = f.listFiles();
        if (hijos != null) for (File h : hijos) borrar(h);
        f.delete();
    }

    static boolean esLaPagina(Uri u) {
        return HOST.equals(u.getHost()) && u.getPath() != null && u.getPath().startsWith("/preciosColector/");
    }

    /** Respuesta local, o null si el pedido no es de la página. */
    WebResourceResponse responder(Uri u) {
        if (!HOST.equals(u.getHost()) || u.getPath() == null) return null;
        String[] a = ARCHIVOS.get(u.getPath());
        if (a == null) return null;
        try {
            Map<String, String> cab = new HashMap<>();
            cab.put("Cache-Control", "no-cache");
            cab.put("Access-Control-Allow-Origin", "*");
            String cod = a[1].startsWith("text/") || a[1].endsWith("javascript") ? "utf-8" : null;
            return new WebResourceResponse(a[1], cod, 200, "OK", cab, abrir(a[0]));
        } catch (IOException e) {
            return null;
        }
    }

    private InputStream abrir(String nombre) throws IOException {
        File bajado = new File(carpeta, nombre);
        if (bajado.exists()) {
            try {
                return new FileInputStream(bajado);
            } catch (IOException ignorada) { /* queda la del APK */ }
        }
        return ctx.getAssets().open("pagina/" + nombre);
    }

    /** Busca la versión publicada; avisa solo si cambió respecto de la que se usa. */
    void buscarNueva(Runnable hayNueva) {
        if (fondo.isShutdown()) return;
        fondo.execute(() -> {
            // Uno por uno: si la página todavía no está publicada, la del APK sigue valiendo.
            boolean cambio = bajar("/config.js", "config.js", MARCA_CONFIG);
            cambio |= bajar("/preciosColector/index.html", "index.html", MARCA_PAGINA);
            if (cambio) hayNueva.run();
        });
    }

    void cerrar() {
        fondo.shutdownNow();
    }

    private boolean bajar(String ruta, String nombre, String marca) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL("https://" + HOST_DESCARGA + ruta).openConnection();
            c.setConnectTimeout(10000);
            c.setReadTimeout(20000);
            c.setUseCaches(false);
            if (c.getResponseCode() != 200) return false;
            byte[] nuevo;
            try (InputStream in = c.getInputStream()) { nuevo = leer(in); }
            String texto = new String(nuevo, StandardCharsets.UTF_8);
            if (!texto.contains(marca)) return false;
            byte[] actual;
            try (InputStream in = abrir(nombre)) { actual = leer(in); }
            if (Arrays.equals(nuevo, actual)) return false;
            // La web puede estar atrasada respecto del APK: no se cambia por una página más vieja.
            if (nivel(texto) < nivel(new String(actual, StandardCharsets.UTF_8))) return false;

            File tmp = new File(carpeta, nombre + ".tmp");
            try (FileOutputStream out = new FileOutputStream(tmp)) { out.write(nuevo); }
            return tmp.renameTo(new File(carpeta, nombre));
        } catch (Exception e) {
            Log.i(TAG, "Sin versión nueva de " + nombre + ": " + e);
            return false;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    static int nivel(String pagina) {
        Matcher m = NIVEL.matcher(pagina);
        return m.find() ? Integer.parseInt(m.group(1)) : 0;
    }

    static byte[] leer(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[32 * 1024];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        return out.toByteArray();
    }

    static WebResourceResponse vacia(int codigo, String motivo) {
        return new WebResourceResponse("text/plain", "utf-8", codigo, motivo,
                new HashMap<>(), new ByteArrayInputStream(new byte[0]));
    }
}
