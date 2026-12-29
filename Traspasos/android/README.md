# App Android "Traspasos"

Muestra `https://home-point-admin.com.ar/Traspasos/index.html`. Los cambios de esa página llegan
solos al publicar la web; esta carpeta solo se toca para cambios de Android.

## Publicar una versión nueva

Doble clic en **`SUBIR APK.bat`**: calcula el número de versión, compila, verifica la firma, sube el
APK al release fijo `traspasos-android` de GitHub y deja una copia en la carpeta `instaladores`.

Cada celular revisa al abrir la app y una vez por hora. Si hay versión nueva ofrece **Actualizar**;
"Más tarde" la vuelve a ofrecer a las 24 horas. La primera vez, Android pide permitir que
Traspasos instale aplicaciones.

## Firma

- Es la **misma clave de la app de Pedidos** (`pedidosv2/android/firma.properties`, fuera del repositorio).
- La versión 1 (1.0) usaba otra clave, que se perdió: esos celulares tienen que **desinstalarla e
  instalar la nueva a mano, una sola vez**.
