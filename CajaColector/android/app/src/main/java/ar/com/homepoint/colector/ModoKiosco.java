package ar.com.homepoint.colector;

import android.app.ActivityManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.os.Build;
import android.provider.Settings;
import android.text.InputType;
import android.view.Gravity;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.appcompat.app.AlertDialog;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

/**
 * Modo kiosco OPCIONAL (viene apagado). Se prende y se apaga desde el menú de
 * la página ("Modo kiosco") o con un toque largo en la pantalla de carga/error,
 * siempre con contraseña.
 *
 * Con el modo prendido:
 *   - Caja Colector se ofrece como "pantalla de inicio" de Android: una vez
 *     elegida, el botón Inicio vuelve siempre a la app y arranca sola al
 *     prender el equipo (no hace falta ningún permiso especial);
 *   - pantalla completa (se ocultan las barras de Android; deslizando desde
 *     el borde aparecen un momento);
 *   - el botón Atrás nunca cierra la app;
 *   - opcional: "Fijar la pantalla" (fijado de Android) bloquea también el
 *     botón de apps recientes. Para abrir WhatsApp se suelta el fijado un
 *     momento y se vuelve a fijar al regresar.
 *
 * Con el modo apagado la app se comporta como cualquier otra.
 */
class ModoKiosco {

    /** Misma contraseña que usa la caja para los cambios de configuración. */
    private static final String CLAVE = "homepoint";

    private static final String PREFS = "kiosco";
    private static final String PREF_ACTIVO = "activo";
    private static final String PREF_FIJAR = "fijar";
    /** El alias del manifest que se anota como pantalla de inicio. */
    private static final String ALIAS_INICIO = ".InicioKiosco";

    private final MainActivity app;
    private final SharedPreferences prefs;
    ModoKiosco(MainActivity app) {
        this.app = app;
        this.prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        // Por si el alias quedó desparejo con la preferencia (reinstalación).
        ponerAlias(activo());
    }

    boolean activo() {
        return prefs.getBoolean(PREF_ACTIVO, false);
    }

    boolean fijar() {
        return prefs.getBoolean(PREF_FIJAR, false);
    }

    // ---------------------------------------------------------------- aplicar

    /** Llamar en onResume y al recuperar el foco. */
    void aplicar() {
        WindowInsetsControllerCompat barras =
                WindowCompat.getInsetsController(app.getWindow(), app.getWindow().getDecorView());
        if (activo()) {
            barras.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            barras.hide(WindowInsetsCompat.Type.systemBars());
            if (fijar()) {
                if (!estaFijada()) {
                    try { app.startLockTask(); } catch (Exception ignorada) { }
                }
            } else {
                soltarFijado();
            }
        } else {
            barras.show(WindowInsetsCompat.Type.systemBars());
            soltarFijado();
        }
    }

    /** Antes de abrir otra app (WhatsApp, navegador): el fijado no la dejaría abrir. */
    void antesDeAbrirOtraApp() {
        if (activo() && fijar()) soltarFijado();
    }

    private void soltarFijado() {
        if (!estaFijada()) return;
        try { app.stopLockTask(); } catch (Exception ignorada) { }
    }

    private boolean estaFijada() {
        ActivityManager am = (ActivityManager) app.getSystemService(Context.ACTIVITY_SERVICE);
        if (am == null) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            return am.getLockTaskModeState() != ActivityManager.LOCK_TASK_MODE_NONE;
        }
        return am.isInLockTaskMode();
    }

    // ---------------------------------------------------------------- pantalla de inicio

    private void ponerAlias(boolean prendido) {
        ComponentName alias = new ComponentName(app, app.getPackageName() + ALIAS_INICIO);
        int estado = prendido ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED
                : PackageManager.COMPONENT_ENABLED_STATE_DISABLED;
        try {
            if (app.getPackageManager().getComponentEnabledSetting(alias) != estado) {
                app.getPackageManager().setComponentEnabledSetting(alias, estado, PackageManager.DONT_KILL_APP);
            }
        } catch (Exception ignorada) { }
    }

    boolean esPantallaDeInicio() {
        Intent inicio = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
        ResolveInfo r = app.getPackageManager().resolveActivity(inicio, PackageManager.MATCH_DEFAULT_ONLY);
        return r != null && r.activityInfo != null && app.getPackageName().equals(r.activityInfo.packageName);
    }

    private void abrirElegirInicio() {
        antesDeAbrirOtraApp();
        try {
            app.startActivity(new Intent(Settings.ACTION_HOME_SETTINGS));
        } catch (Exception e) {
            try { app.startActivity(new Intent(Settings.ACTION_SETTINGS)); } catch (Exception ignorada) { }
        }
    }

    // ---------------------------------------------------------------- panel

    /** Lo abre el botón "Modo kiosco" del menú de la página. Pide la contraseña primero. */
    void mostrarPanel() {
        if (app.isFinishing() || app.isDestroyed()) return;
        final EditText clave = new EditText(app);
        clave.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        clave.setHint("Contraseña");
        clave.setSingleLine(true);

        AlertDialog d = new AlertDialog.Builder(app)
                .setTitle("Modo kiosco")
                .setMessage("Ingresá la contraseña para cambiar el modo kiosco.")
                .setView(envolver(clave))
                .setPositiveButton("Continuar", null)
                .setNegativeButton("Cancelar", null)
                .create();
        d.setOnShowListener(x -> d.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            if (!CLAVE.equals(clave.getText().toString().trim())) {
                clave.setError("Contraseña incorrecta");
                return;
            }
            d.dismiss();
            if (activo()) panelActivo(); else panelInactivo();
        }));
        d.show();
    }

    private void panelInactivo() {
        TextView texto = new TextView(app);
        texto.setText("El equipo queda dedicado a la caja:\n\n"
                + "• Caja Colector pasa a ser la pantalla de inicio: el botón Inicio vuelve a la app "
                + "y arranca sola al prender el equipo.\n"
                + "• Pantalla completa, sin las barras de Android.\n"
                + "• El botón Atrás no cierra la app.\n\n"
                + "Se desactiva desde el mismo menú, con la contraseña.");
        texto.setTextSize(15);

        CheckBox fijarCb = new CheckBox(app);
        fijarCb.setText("Fijar la pantalla (bloquea también el botón de apps recientes)");
        fijarCb.setChecked(fijar());

        LinearLayout cont = new LinearLayout(app);
        cont.setOrientation(LinearLayout.VERTICAL);
        cont.addView(texto);
        cont.addView(fijarCb);

        new AlertDialog.Builder(app)
                .setTitle("Activar modo kiosco")
                .setView(envolver(cont))
                .setPositiveButton("Activar", (d, w) -> activar(fijarCb.isChecked()))
                .setNegativeButton("Cancelar", null)
                .show();
    }

    private void panelActivo() {
        boolean inicio = esPantallaDeInicio();
        String estado = "Modo kiosco ACTIVO.\n\n"
                + (inicio ? "✓ Caja Colector es la pantalla de inicio."
                          : "✗ Falta elegir Caja Colector como pantalla de inicio.")
                + "\n" + (fijar() ? "✓ Pantalla fijada." : "Pantalla sin fijar.");
        AlertDialog.Builder b = new AlertDialog.Builder(app)
                .setTitle("Modo kiosco")
                .setMessage(estado)
                .setPositiveButton("Desactivar", (d, w) -> desactivar())
                .setNegativeButton("Cerrar", null);
        if (!inicio) b.setNeutralButton("Elegir inicio", (d, w) -> abrirElegirInicio());
        b.show();
    }

    private void activar(boolean conFijado) {
        prefs.edit().putBoolean(PREF_ACTIVO, true).putBoolean(PREF_FIJAR, conFijado).apply();
        ponerAlias(true);
        aplicar();
        app.avisarKiosco();
        if (!esPantallaDeInicio()) {
            new AlertDialog.Builder(app)
                    .setTitle("Último paso")
                    .setMessage("En la pantalla que se abre, elegí \"Caja Colector\" como app de inicio "
                            + "y volvé con el botón Atrás.")
                    .setPositiveButton("Abrir", (d, w) -> abrirElegirInicio())
                    .setCancelable(false)
                    .show();
        } else {
            Toast.makeText(app, "Modo kiosco activado", Toast.LENGTH_SHORT).show();
        }
    }

    private void desactivar() {
        prefs.edit().putBoolean(PREF_ACTIVO, false).apply();
        // Con el alias apagado Android deja de ofrecer Caja Colector como inicio
        // y vuelve solo a la pantalla de inicio de Samsung.
        ponerAlias(false);
        aplicar();
        app.avisarKiosco();
        Toast.makeText(app, "Modo kiosco desactivado", Toast.LENGTH_SHORT).show();
    }

    private LinearLayout envolver(android.view.View v) {
        LinearLayout marco = new LinearLayout(app);
        int pad = (int) (20 * app.getResources().getDisplayMetrics().density);
        marco.setPadding(pad, pad / 2, pad, 0);
        marco.setGravity(Gravity.CENTER_VERTICAL);
        marco.addView(v, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        return marco;
    }
}
