package ar.com.homepoint.precioscolector;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Bundle;

import androidx.core.content.ContextCompat;

import java.nio.charset.StandardCharsets;

/**
 * Escáner integrado del colector.
 *
 * Hay dos formas en que un colector entrega lo que lee:
 *   1. Como teclado ("emulación de teclado" / "keyboard wedge"): escribe el
 *      código y un Enter. No hace falta nada de acá: la página ya lo toma
 *      (ingresoPedidoV2.js detecta las ráfagas de teclas). Es lo recomendado.
 *   2. Como aviso del sistema ("broadcast" / "intent"): el código llega acá y
 *      se pasa a la página con window.__escaneoNativo(codigo).
 *
 * Para la forma 2 se escuchan los avisos de las marcas más comunes y uno
 * propio (ACCION_PROPIA) que se puede configurar en la app del escáner de
 * cualquier marca (Zebra DataWedge, Honeywell, etc.).
 */
class EscanerIntegrado {

    /** Acción propia, para configurar en la app del escáner si la marca no está abajo. */
    static final String ACCION_PROPIA = "ar.com.homepoint.precioscolector.ESCANEO";

    /** Acciones de difusión de las marcas más comunes. */
    private static final String[] ACCIONES = {
            ACCION_PROPIA,
            "android.intent.ACTION_DECODE_DATA",              // Urovo, varios genéricos
            "nlscan.action.SCANNER_RESULT",                   // Newland
            "android.intent.action.SCANRESULT",               // iData, Kaicom
            "com.sunmi.scanner.ACTION_DATA_CODE_RECEIVED",    // Sunmi
            "com.scanner.broadcast",                          // Chainway
            "com.android.server.scannerservice.broadcast",    // Seuic
            "com.honeywell.decode.intent.action.EDIT_DATA",   // Honeywell (configurado)
            "com.symbol.datawedge.api.RESULT_ACTION",         // Zebra (configurado)
            "scan.rcv.message",                               // Mobydata, genéricos chinos
            "com.ehsy.warehouse.action.BARCODE_DATA",
            "android.intent.action.DECODE_DATA"
    };

    /** Nombres del dato con el código, según la marca. */
    private static final String[] CLAVES_TEXTO = {
            "data", "barcode_string", "SCAN_BARCODE1", "value", "scannerdata",
            "barcode", "barcodeData", "barcodedata", "com.symbol.datawedge.data_string",
            "decode_data_string", "scan_data", "code", "result"
    };
    private static final String[] CLAVES_BYTES = { "barocode", "barcode", "decode_data", "data" };

    interface AlLeer {
        void codigo(String codigo);
    }

    private final Context ctx;
    private final AlLeer alLeer;
    private BroadcastReceiver receptor;
    private String ultimo = "";
    private long ultimoMs;

    EscanerIntegrado(Context ctx, AlLeer alLeer) {
        this.ctx = ctx;
        this.alLeer = alLeer;
    }

    void escuchar() {
        if (receptor != null) return;
        receptor = new BroadcastReceiver() {
            @Override
            public void onReceive(Context c, Intent i) {
                String codigo = extraer(i);
                if (codigo == null) return;
                // Algunas marcas mandan el mismo aviso dos veces seguidas.
                long ahora = System.currentTimeMillis();
                if (codigo.equals(ultimo) && ahora - ultimoMs < 250) return;
                ultimo = codigo;
                ultimoMs = ahora;
                alLeer.codigo(codigo);
            }
        };
        IntentFilter filtro = new IntentFilter();
        for (String a : ACCIONES) filtro.addAction(a);
        // Los avisos vienen de la app del escáner (otra app): tiene que ser exportado.
        ContextCompat.registerReceiver(ctx, receptor, filtro, ContextCompat.RECEIVER_EXPORTED);
    }

    void dejarDeEscuchar() {
        if (receptor == null) return;
        try { ctx.unregisterReceiver(receptor); } catch (IllegalArgumentException ignorada) { }
        receptor = null;
    }

    private static String extraer(Intent i) {
        Bundle b = i.getExtras();
        if (b == null) return null;
        for (String k : CLAVES_TEXTO) {
            Object v = b.get(k);
            if (v instanceof String) {
                String s = limpiar((String) v);
                if (!s.isEmpty()) return s;
            }
        }
        for (String k : CLAVES_BYTES) {
            Object v = b.get(k);
            if (v instanceof byte[]) {
                byte[] datos = (byte[]) v;
                int largo = b.getInt("length", datos.length);
                if (largo <= 0 || largo > datos.length) largo = datos.length;
                String s = limpiar(new String(datos, 0, largo, StandardCharsets.UTF_8));
                if (!s.isEmpty()) return s;
            }
        }
        return null;
    }

    private static String limpiar(String s) {
        return s.replaceAll("[\\r\\n\\t\\u0000]", "").trim();
    }
}
