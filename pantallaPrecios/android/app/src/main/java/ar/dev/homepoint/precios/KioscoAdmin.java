package ar.dev.homepoint.precios;

import android.app.admin.DeviceAdminReceiver;

/**
 * Administrador del dispositivo. Al nombrar la app "propietaria del dispositivo" (device owner)
 * con adb, Android le permite el modo kiosco completo sin confirmaciones:
 *   adb shell dpm set-device-owner ar.dev.homepoint.precios/.KioscoAdmin
 */
public class KioscoAdmin extends DeviceAdminReceiver {
}
