package ar.com.homepoint.precioscolector;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.widget.Button;
import android.widget.Toast;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.client.android.BeepManager;
import com.journeyapps.barcodescanner.DecoratedBarcodeView;
import com.journeyapps.barcodescanner.DefaultDecoderFactory;

import java.util.Arrays;

/**
 * Lee un código de barras con la cámara y lo devuelve a MainActivity.
 *
 * Es el respaldo del escáner: se usa solo si se activa la opción en la pantalla
 * de inicio. No necesita internet y el permiso de cámara se pide la primera vez.
 */
public class CamaraActivity extends AppCompatActivity {

    static final String EXTRA_CODIGO = "codigo";
    /** Si nadie lee nada se cierra sola: la cámara gasta mucha batería. */
    private static final long CIERRE_MS = 60_000;

    private final Handler hilo = new Handler(Looper.getMainLooper());
    private DecoratedBarcodeView visor;
    private Button linterna;
    private boolean linternaPrendida;
    private boolean leido;
    private String anterior;

    private final ActivityResultLauncher<String> permiso = registerForActivityResult(
            new ActivityResultContracts.RequestPermission(), dado -> {
                if (!dado) {
                    Toast.makeText(this, R.string.cam_sin_permiso, Toast.LENGTH_LONG).show();
                    finish();
                }
                // Si lo dio, onResume prende la cámara.
            });

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_camara);
        visor = findViewById(R.id.visor);
        linterna = findViewById(R.id.linterna);

        // Los formatos de los productos; sin QR ni ITF, que da lecturas cortadas.
        visor.getBarcodeView().setDecoderFactory(new DefaultDecoderFactory(Arrays.asList(
                BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E,
                BarcodeFormat.CODE_128, BarcodeFormat.CODE_39)));
        visor.setStatusText(getString(R.string.cam_ayuda));

        findViewById(R.id.cerrar).setOnClickListener(v -> finish());
        linterna.setVisibility(getPackageManager().hasSystemFeature(PackageManager.FEATURE_CAMERA_FLASH)
                ? View.VISIBLE : View.GONE);
        linterna.setOnClickListener(v -> {
            linternaPrendida = !linternaPrendida;
            if (linternaPrendida) visor.setTorchOn(); else visor.setTorchOff();
            linterna.setText(linternaPrendida ? R.string.cam_linterna_no : R.string.cam_linterna);
        });

        visor.decodeContinuous(r -> {
            String codigo = r.getText() == null ? "" : r.getText().trim();
            if (leido || codigo.isEmpty()) return;
            // Dos lecturas iguales seguidas: evita mostrar el precio de otro producto.
            if (!codigo.equals(anterior)) {
                anterior = codigo;
                return;
            }
            leido = true;
            new BeepManager(this).playBeepSoundAndVibrate();
            setResult(RESULT_OK, new Intent().putExtra(EXTRA_CODIGO, codigo));
            finish();
        });

        if (savedInstanceState == null && !hayPermiso()) permiso.launch(Manifest.permission.CAMERA);
    }

    private boolean hayPermiso() {
        return ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
                == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (!hayPermiso()) return;
        visor.resume();
        hilo.postDelayed(this::finish, CIERRE_MS);
    }

    @Override
    protected void onPause() {
        hilo.removeCallbacksAndMessages(null);
        visor.pause();
        // Al soltar la cámara la linterna se apaga: el botón vuelve a su estado inicial.
        linternaPrendida = false;
        linterna.setText(R.string.cam_linterna);
        super.onPause();
    }
}
