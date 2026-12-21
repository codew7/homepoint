package ar.com.homepoint.precioscolector;

import android.content.Context;
import android.net.Uri;
import android.os.SystemClock;
import android.util.Log;
import android.webkit.WebResourceResponse;

import org.json.JSONArray;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Fotos de los productos guardadas en el equipo.
 *
 * - La página manda la lista completa (con stock primero) y se bajan de a 2,
 *   con respiro y frenando mientras se usa la app, para no cargar el procesador.
 * - Cuando la pantalla necesita una foto se entrega la guardada; si todavía no
 *   está, se contesta enseguida que falta, se baja aparte y se avisa al tenerla.
 *   Nunca se baja mientras el WebView espera: con mal wifi, las fotos demorarían
 *   sus otros pedidos (precios incluidos).
 * - Cada foto se revisa a los 7 días (si no cambió, no se vuelve a bajar).
 * - De las que no existen en el sitio queda una marca, para ir directo al respaldo.
 *
 * Una sola instancia por proceso: si la pantalla se recrea, la descarga sigue.
 */
class FotosLocales {

    interface AlAvanzar {
        void avance(int listas, int total);
        /** Terminó de bajar una foto que la pantalla había pedido. */
        void fotoLista(String url);
    }

    private static final String TAG = "FotosLocales";
    private static final String HOST = "homepoint.uno";
    private static final long VIGENCIA_MS = 7L * 24 * 60 * 60 * 1000;
    private static final int EN_PARALELO = 2;
    /** Descanso después de cada foto bajada y tiempo que se frena tras cada consulta. */
    private static final long RESPIRO_MS = 150;
    private static final long FRENO_MS = 4000;
    /** Con tantos fallos de red seguidos se corta; la página vuelve a pedirlo a los minutos. */
    private static final int FALLOS_MAX = 8;
    private static final int CANDADOS = 64;
    /** Fotos pedidas por la pantalla en espera; las más viejas ya no se están mirando. */
    private static final int COLA_MAX = 40;

    private static FotosLocales unica;

    static synchronized FotosLocales de(Context ctx) {
        if (unica == null) unica = new FotosLocales(ctx.getApplicationContext());
        return unica;
    }

    private enum Estado { LISTA, NO_EXISTE, SIN_RED }

    private final File carpeta;
    private final Object[] candados = new Object[CANDADOS];

    private volatile AlAvanzar oyente;
    private volatile int listas;
    private volatile int total;
    private volatile long ultimaConsulta;

    /** Lo que pide la pantalla: lo último pedido se baja primero. */
    private final Deque<String> cola = new ArrayDeque<>();
    private final ExecutorService paraPantalla = Executors.newFixedThreadPool(3);

    private boolean trabajando;        // protegidos por "this"
    private String pendiente;

    private FotosLocales(Context ctx) {
        carpeta = new File(ctx.getFilesDir(), "fotos");
        carpeta.mkdirs();
        for (int i = 0; i < CANDADOS; i++) candados[i] = new Object();
    }

    void alAvanzar(AlAvanzar o) {
        oyente = o;
        avisarAvance();
    }

    void avisarAvance() {
        AlAvanzar o = oyente;
        if (o != null && total > 0) o.avance(listas, total);
    }

    // ---------------------------------------------------------------- pantalla

    /** Respuesta inmediata para una foto, o null si el pedido no es de una foto de productos. */
    WebResourceResponse responder(Uri u) {
        if (!"https".equals(u.getScheme()) || !HOST.equals(u.getHost())) return null;
        String url = u.toString();
        // Agregado de la página al mostrar una recién bajada (ver __fotoLista en index.html).
        if (url.endsWith("?bajada")) url = url.substring(0, url.length() - "?bajada".length());
        ultimaConsulta = SystemClock.elapsedRealtime();
        File f = archivo(url);
        if (!f.exists()) {
            File no = new File(carpeta, f.getName() + ".no");
            if (no.exists() && vigente(no)) return PaginaLocal.vacia(404, "Not Found");
            pedirYa(url);
            return PaginaLocal.vacia(503, "Bajando");
        }
        try {
            Map<String, String> cab = new HashMap<>();
            cab.put("Cache-Control", "max-age=3600");
            return new WebResourceResponse(tipo(url), null, 200, "OK", cab, new FileInputStream(f));
        } catch (IOException ex) {
            return PaginaLocal.vacia(404, "Not Found");
        }
    }

    private void pedirYa(String url) {
        synchronized (cola) {
            cola.remove(url);
            cola.addFirst(url);
            if (cola.size() > COLA_MAX) cola.removeLast();
        }
        paraPantalla.execute(() -> {
            String u;
            synchronized (cola) { u = cola.pollFirst(); }
            if (u == null || asegurar(u, false) != Estado.LISTA) return;
            AlAvanzar o = oyente;
            if (o != null) o.fotoLista(u);
        });
    }

    private static String tipo(String url) {
        String s = url.toLowerCase();
        return s.contains(".png") ? "image/png" : s.contains(".webp") ? "image/webp" : "image/jpeg";
    }

    // ---------------------------------------------------------------- precarga

    /** json: [[principal, respaldo], ...] en orden de prioridad. */
    synchronized void precargar(String json) {
        pendiente = json;      // si ya hay una pasada en curso, la lista nueva va después
        if (trabajando) return;
        trabajando = true;
        Thread t = new Thread(this::trabajar, "fotos");
        t.setPriority(Thread.MIN_PRIORITY);
        t.start();
    }

    private void trabajar() {
        while (true) {
            String json;
            synchronized (this) {
                json = pendiente;
                pendiente = null;
                if (json == null) {
                    trabajando = false;
                    return;
                }
            }
            try {
                pasada(leerLista(json));
            } catch (Exception e) {
                Log.w(TAG, "Precarga: " + e);
            }
        }
    }

    private static List<String[]> leerLista(String json) throws Exception {
        JSONArray a = new JSONArray(json);
        List<String[]> r = new ArrayList<>(a.length());
        for (int i = 0; i < a.length(); i++) {
            JSONArray f = a.getJSONArray(i);
            String[] urls = new String[f.length()];
            for (int j = 0; j < urls.length; j++) urls[j] = f.getString(j);
            r.add(urls);
        }
        return r;
    }

    private void pasada(List<String[]> lista) throws InterruptedException {
        AtomicInteger turno = new AtomicInteger();
        AtomicInteger hechas = new AtomicInteger();
        AtomicInteger fallos = new AtomicInteger();
        total = lista.size();
        Thread[] hilos = new Thread[EN_PARALELO];
        for (int h = 0; h < hilos.length; h++) {
            hilos[h] = new Thread(() -> {
                int i;
                while (fallos.get() < FALLOS_MAX && (i = turno.getAndIncrement()) < lista.size()) {
                    if (asegurarAlguna(lista.get(i))) {
                        fallos.set(0);
                        int n = hechas.incrementAndGet();
                        // Con todo ya guardado se recorre en un instante: no hace falta avisar cada una.
                        if (n > listas) listas = n;
                        if (n % 10 == 0) avisarAvance();
                    } else {
                        fallos.incrementAndGet();
                    }
                }
            }, "fotos-" + h);
            hilos[h].setPriority(Thread.MIN_PRIORITY);
            hilos[h].start();
        }
        for (Thread t : hilos) t.join();
        listas = hechas.get();
        avisarAvance();
    }

    /** true si quedó resuelto (guardada, o confirmado que no hay foto). */
    private boolean asegurarAlguna(String[] urls) {
        for (String u : urls) {
            if (!u.startsWith("https://" + HOST + "/")) continue;
            Estado e = asegurar(u, true);
            if (e == Estado.LISTA) return true;
            if (e == Estado.SIN_RED) return false;
        }
        return true;
    }

    // ---------------------------------------------------------------- disco y red

    private File archivo(String url) {
        return new File(carpeta, clave(url));
    }

    private static String clave(String url) {
        try {
            byte[] h = MessageDigest.getInstance("SHA-1").digest(url.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(40);
            for (byte b : h) sb.append(Character.forDigit((b >> 4) & 15, 16)).append(Character.forDigit(b & 15, 16));
            return sb.toString();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private static boolean vigente(File f) {
        return System.currentTimeMillis() - f.lastModified() < VIGENCIA_MS;
    }

    /**
     * Deja la foto en el equipo. renovar = false (pantalla): con una guardada,
     * aunque sea vieja, alcanza. renovar = true (precarga): revisa las vencidas.
     */
    private Estado asegurar(String url, boolean renovar) {
        File f = archivo(url);
        File no = new File(carpeta, f.getName() + ".no");
        if (f.exists() && (!renovar || vigente(f))) return Estado.LISTA;
        if (!f.exists() && no.exists() && vigente(no)) return Estado.NO_EXISTE;

        if (renovar) cederPaso(); // antes del candado, para no hacer esperar a la pantalla
        // Un candado por foto: si la pantalla pide la que se está bajando, la espera.
        synchronized (candados[(f.getName().hashCode() & 0x7fffffff) % CANDADOS]) {
            if (f.exists() && (!renovar || vigente(f))) return Estado.LISTA;
            if (!f.exists() && no.exists() && vigente(no)) return Estado.NO_EXISTE;
            Estado e = bajar(url, f, no, renovar);
            // Sin red, la guardada sigue sirviendo aunque esté vencida.
            return e == Estado.SIN_RED && f.exists() ? Estado.LISTA : e;
        }
    }

    private void cederPaso() {
        long espera = RESPIRO_MS;
        while (espera > 0) {
            SystemClock.sleep(espera);
            espera = ultimaConsulta == 0 ? 0 : ultimaConsulta + FRENO_MS - SystemClock.elapsedRealtime();
        }
    }

    private Estado bajar(String url, File f, File no, boolean deFondo) {
        HttpURLConnection c = null;
        File tmp = new File(carpeta, f.getName() + ".tmp");
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            // Con alguien mirando la pantalla conviene rendirse antes.
            c.setConnectTimeout(deFondo ? 6000 : 3000);
            c.setReadTimeout(deFondo ? 10000 : 5000);
            if (f.exists()) c.setIfModifiedSince(f.lastModified());
            int codigo = c.getResponseCode();
            if (codigo == HttpURLConnection.HTTP_NOT_MODIFIED) {
                f.setLastModified(System.currentTimeMillis());
                return Estado.LISTA;
            }
            if (codigo == 404 || codigo == 410) {
                f.delete();
                if (!no.createNewFile()) no.setLastModified(System.currentTimeMillis());
                return Estado.NO_EXISTE;
            }
            String tipo = c.getContentType();
            // Un portal de wifi o un error del sitio no se guardan como foto.
            if (codigo != 200 || tipo == null || !tipo.startsWith("image/")) return Estado.SIN_RED;

            long esperado = c.getContentLength();
            long escrito = 0;
            try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(tmp)) {
                byte[] buf = new byte[32 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                    escrito += n;
                }
            }
            if (escrito == 0 || (esperado > 0 && escrito != esperado)) return Estado.SIN_RED;
            // Se renombra recién completa: un corte nunca deja una foto por la mitad.
            if (!tmp.renameTo(f)) return Estado.SIN_RED;
            no.delete();
            return Estado.LISTA;
        } catch (IOException e) {
            return Estado.SIN_RED;
        } finally {
            tmp.delete();
            if (c != null) c.disconnect();
        }
    }
}
