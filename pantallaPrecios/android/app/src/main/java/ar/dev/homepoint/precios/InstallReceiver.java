package ar.dev.homepoint.precios;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.util.Log;

/** Recibe el resultado de la instalación; si Android pide confirmación, abre esa pantalla. */
public class InstallReceiver extends BroadcastReceiver {
    static final String EXTRA_CONFIRMAR = "confirmar";

    @Override
    public void onReceive(Context ctx, Intent intent) {
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirmar = intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirmar != null) {
                // La abre la actividad, que primero suelta el modo kiosco (si no, Android la bloquea)
                ctx.startActivity(new Intent(ctx, MainActivity.class)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                        .putExtra(EXTRA_CONFIRMAR, confirmar));
            }
        } else if (status != PackageInstaller.STATUS_SUCCESS) {
            Log.w("InstallReceiver", "Instalación no completada: " + status + " "
                    + intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
        }
    }
}
