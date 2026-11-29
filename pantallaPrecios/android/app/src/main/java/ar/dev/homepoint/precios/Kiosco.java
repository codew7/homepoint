package ar.dev.homepoint.precios;

import android.app.Activity;
import android.app.ActivityManager;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.BatteryManager;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;

/**
 * Modo kiosco (lock task).
 *
 * - Si la app es "propietaria del dispositivo" (device owner): bloqueo total y sin confirmaciones.
 *   Sin botones Inicio/Recientes, sin notificaciones ni barra de estado, sin pantalla de bloqueo,
 *   pantalla encendida mientras esté enchufada, y la app queda fija como pantalla de inicio.
 *   Las actualizaciones se instalan solas.
 * - Si no: usa la "fijación de pantalla" de Android (pide confirmación al abrirse) y conviene
 *   elegirla como app de inicio.
 *
 * Salida para el personal: 7 toques seguidos sobre el logo (la página llama a Kiosco.salir()).
 * Libera el bloqueo y abre Ajustes; al volver a la app (botón Inicio) se bloquea de nuevo.
 */
class Kiosco {

    private static final String TAG = "Kiosco";
    private final Activity act;
    private final DevicePolicyManager dpm;
    private final ComponentName admin;
    /** El personal lo liberó: no volver a bloquear hasta que la app vuelva a primer plano */
    private boolean liberado = false;
    /** Sin ser propietaria, Android pide confirmar la fijación: se pide una sola vez por arranque
     *  (si la rechazan, no insistir en cada onResume). */
    private boolean pidioFijar = false;

    Kiosco(Activity act) {
        this.act = act;
        this.dpm = (DevicePolicyManager) act.getSystemService(Context.DEVICE_POLICY_SERVICE);
        this.admin = new ComponentName(act, KioscoAdmin.class);
    }

    boolean esPropietaria() {
        return dpm != null && dpm.isDeviceOwnerApp(act.getPackageName());
    }

    /** Se llama al crear la actividad: deja configurado el dispositivo si la app es propietaria. */
    void configurar() {
        if (!esPropietaria()) return;
        try {
            dpm.setLockTaskPackages(admin, new String[]{act.getPackageName()});
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                dpm.setLockTaskFeatures(admin, DevicePolicyManager.LOCK_TASK_FEATURE_NONE);
            }
            fijarComoInicio();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                dpm.setKeyguardDisabled(admin, true);
                dpm.setStatusBarDisabled(admin, true);
            }
            dpm.setGlobalSetting(admin, Settings.Global.STAY_ON_WHILE_PLUGGED_IN,
                    String.valueOf(BatteryManager.BATTERY_PLUGGED_AC
                            | BatteryManager.BATTERY_PLUGGED_USB
                            | BatteryManager.BATTERY_PLUGGED_WIRELESS));
        } catch (Exception e) {
            Log.w(TAG, "No se pudo configurar el kiosco: " + e);
        }
    }

    private void fijarComoInicio() {
        IntentFilter home = new IntentFilter(Intent.ACTION_MAIN);
        home.addCategory(Intent.CATEGORY_HOME);
        home.addCategory(Intent.CATEGORY_DEFAULT);
        dpm.addPersistentPreferredActivity(admin, home, new ComponentName(act, MainActivity.class));
    }

    /** Se llama en onResume: entra en modo kiosco si no lo está. */
    void entrar() {
        if (liberado || enKiosco()) return;
        if (!esPropietaria()) {
            if (pidioFijar) return;
            pidioFijar = true;
        }
        try {
            act.startLockTask(); // propietaria: inmediato; si no, Android pide confirmar la fijación
        } catch (Exception e) {
            Log.w(TAG, "No se pudo entrar en modo kiosco: " + e);
        }
    }

    /** Salida para el personal: libera el bloqueo y abre los Ajustes. */
    void salir() {
        liberado = true;
        soltar();
        try {
            act.startActivity(new Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (Exception e) {
            Log.w(TAG, "No se pudieron abrir los Ajustes: " + e);
        }
    }

    /** Libera el bloqueo sin abrir nada (p. ej. para mostrar una pantalla de Android). */
    void soltar() {
        try {
            if (enKiosco()) act.stopLockTask();
            if (esPropietaria() && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                dpm.setStatusBarDisabled(admin, false);
            }
        } catch (Exception e) {
            Log.w(TAG, "No se pudo salir del modo kiosco: " + e);
        }
    }

    /** La app volvió a primer plano después de una salida: se vuelve a bloquear. */
    void alVolver() {
        if (liberado) {
            liberado = false;
            configurar();
        }
        entrar();
    }

    boolean enKiosco() {
        ActivityManager am = (ActivityManager) act.getSystemService(Context.ACTIVITY_SERVICE);
        if (am == null) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            return am.getLockTaskModeState() != ActivityManager.LOCK_TASK_MODE_NONE;
        }
        //noinspection deprecation
        return am.isInLockTaskMode();
    }
}
