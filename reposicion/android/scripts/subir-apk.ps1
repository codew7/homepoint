<#
===============================================================================
 subir-apk.ps1 - Arma la APK de Reposicion y la sube a GitHub
===============================================================================

 Uso: doble clic en "SUBIR APK.bat" (en reposicion\android).

 Que hace:
   1. Revisa Java, Gradle, el SDK de Android, la firma y el permiso de GitHub.
   2. Calcula el numero de version siguiente al ultimo publicado.
   3. Compila la APK firmada con la clave de siempre y verifica la firma.
   4. La sube al release FIJO "reposicion-apk" (pre-release: nunca es el
      "latest", que es de la Caja HomePoint de Windows) con dos nombres:
        Reposicion-<n>.apk -> lo lee el actualizador de la app
        Reposicion.apk     -> link fijo del boton "Descargar la app" de la pagina
      y deja una copia en la carpeta
      instaladores.

 Desde ese momento, cada celular con la app la ofrece para instalar.

 OJO: esto es solo para cambios de la app Android (esta carpeta). Los
 cambios de reposicion\index.html llegan solos al publicar la web.
#>

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}

$android = Split-Path -Parent $PSScriptRoot
Set-Location $android

$repo = 'codew7/homepoint'
$tag  = 'reposicion-apk'
# Firma de la app instalada en los telefonos (SHA-256 del certificado).
$firmaEsperada = '67b13bb7a9b81ed835bf7647dbd7e7e39a72b6dede083e64f6bd4d72ad8ed878'
# La ultima publicada por GitHub Actions fue la 2 (Reposicion-2.apk).
$pisoVersion = 2

function Titulo($t) { Write-Host ''; Write-Host "  $t" -ForegroundColor Cyan }
function Ok($t)     { Write-Host "  [OK] $t" -ForegroundColor Green }
function Falla($t)  { Write-Host ''; Write-Host "  [X] $t" -ForegroundColor Red; Write-Host ''; Read-Host '  Enter para cerrar'; exit 1 }

Write-Host ''
Write-Host '  ===============================================================' -ForegroundColor Cyan
Write-Host '    REPOSICION - Armar y subir la app Android' -ForegroundColor Cyan
Write-Host '  ===============================================================' -ForegroundColor Cyan

# ------------------------------------------------------------- 1. revisar ---
Titulo '1. Revisando'

$herr = Join-Path $HOME 'android-tools'
$jdk = Get-ChildItem $herr -Directory -Filter 'jdk-17*' -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $jdk) { Falla "No se encontro Java 17 en $herr." }
$gradle = Join-Path $herr 'gradle-8.7\bin\gradle.bat'
if (-not (Test-Path $gradle)) { Falla "No se encontro Gradle en $gradle." }
$sdk = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
if (-not (Test-Path (Join-Path $sdk 'platforms\android-34'))) { $sdk = Join-Path $herr 'sdk' }
if (-not (Test-Path (Join-Path $sdk 'platforms\android-34'))) { Falla 'No se encontro el SDK de Android (android-34).' }
$env:JAVA_HOME = $jdk.FullName
$env:ANDROID_HOME = $sdk
$env:Path = "$($jdk.FullName)\bin;$env:Path"
if (-not (Test-Path 'local.properties')) {
  "sdk.dir=$($sdk -replace '\\','/')" | Set-Content -Encoding ascii 'local.properties'
}
Ok 'Java, Gradle y SDK de Android'

# La firma es la misma de la app de Pedidos: firma.properties de esta carpeta
# o, si no esta, la de pedidosv2\android (la lee app\build.gradle). Si no hay
# ninguna se arma aca desde la carpeta de la clave, sin mostrar la contrasena.
$firmaPedidos = Join-Path $android '..\..\pedidosv2\android\firma.properties'
if (-not (Test-Path 'firma.properties') -and -not (Test-Path $firmaPedidos)) {
  $carpeta = Join-Path $HOME 'Documents\HomePoint-firma-apk'
  $clave = Join-Path $carpeta 'clave.txt'
  if (-not (Test-Path $clave)) { Falla "Falta la clave de firma en $carpeta." }
  $c = Get-Content $clave
  $p = ($c | Select-String '^Contrasena del keystore:\s*(.*)$').Matches[0].Groups[1].Value.Trim()
  $a = ($c | Select-String '^Alias de la clave:\s*(.*)$').Matches[0].Groups[1].Value.Trim()
  $p12 = (Join-Path $carpeta 'firma.p12') -replace '\\','/'
  "storeFile=$p12`nstorePassword=$p`nkeyAlias=$a`nkeyPassword=$p`nstoreType=PKCS12" | Set-Content -Encoding ascii 'firma.properties'
}
Ok 'Firma'

# El token es el mismo que usan Caja y Lector (variable GH_TOKEN del usuario).
$token = [Environment]::GetEnvironmentVariable('GH_TOKEN', 'User')
if (-not $token) { $token = $env:GH_TOKEN }
if (-not $token) {
  Write-Host ''
  Write-Host '  Falta el permiso para subir versiones a GitHub (se pide una sola vez).' -ForegroundColor Yellow
  Write-Host ''
  Write-Host '    1. Se abre GitHub en el navegador.'
  Write-Host '    2. Note: "Publicar Reposicion". Expiration: "No expiration".'
  Write-Host '    3. Tildar "repo". Boton verde "Generate token" al final.'
  Write-Host '    4. Copiar el codigo que empieza con ghp_ y pegarlo aca.'
  Write-Host ''
  Start-Process 'https://github.com/settings/tokens/new?scopes=repo&description=Publicar%20Reposicion'
  $token = (Read-Host '  Pegar el token y Enter').Trim()
  if (-not $token) { Falla 'No se pego ningun token.' }
  [Environment]::SetEnvironmentVariable('GH_TOKEN', $token, 'User')
}
Ok 'Permiso de GitHub'

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$cabeceras = @{ Authorization = "token $token"; 'User-Agent' = 'Reposicion-HomePoint'; Accept = 'application/vnd.github+json' }
$api = "https://api.github.com/repos/$repo"

$release = $null
try { $release = Invoke-RestMethod -Headers $cabeceras -Uri "$api/releases/tags/$tag" } catch { $release = $null }

# Version siguiente: una mas que la publicada (o que el piso historico).
$actual = $pisoVersion
foreach ($as in @($release.assets)) {
  if ($as -and $as.name -match '-(\d+)\.apk$') { $actual = [Math]::Max($actual, [int]$Matches[1]) }
}
$codigo = $actual + 1
$nombreVersion = "1.0.$codigo"
Ok "Ultima publicada: $actual. Nueva: $nombreVersion"

# ----------------------------------------------------------- 2. confirmar ---
Titulo "2. Version $nombreVersion"
$notas = (Read-Host '  Que cambio (una linea, opcional)').Trim()
Write-Host ''
Write-Host '  Al subirla, todos los celulares con la app la ofrecen para instalar.' -ForegroundColor Yellow
$si = Read-Host '  Armarla y subirla? Escribir S y Enter'
if ($si.Trim().ToUpper() -ne 'S') { Falla 'No se subio nada.' }

# --------------------------------------------------------------- 3. armar ---
Titulo "3. Armando la APK $nombreVersion (tarda 1 o 2 minutos)"
& $gradle assembleRelease --no-daemon -q --console=plain "-PappVersionCode=$codigo" "-PappVersionName=$nombreVersion"
if ($LASTEXITCODE -ne 0) { Falla 'No se pudo armar la APK. Revisar los mensajes de arriba.' }
$apk = 'app\build\outputs\apk\release\app-release.apk'
if (-not (Test-Path $apk)) { Falla 'No aparecio la APK armada.' }

# Una APK con otra firma no se instala encima: se verifica antes de subir.
$bt = Get-ChildItem (Join-Path $sdk 'build-tools') -Directory | Sort-Object Name -Descending | Select-Object -First 1
$certs = & (Join-Path $bt.FullName 'apksigner.bat') verify --print-certs $apk | Out-String
if ($certs -notmatch $firmaEsperada) { Falla 'La APK no tiene la firma de siempre. No se subio nada.' }
Ok 'APK armada y firmada con la clave de siempre'

$nombreApk = "Reposicion-$codigo.apk"
# Queda tambien en la carpeta "instaladores" del repositorio.
& (Join-Path $android '..\..\instaladores\guardar.ps1') -Id reposicion -Archivo $apk -Version $codigo

# --------------------------------------------------------------- 4. subir ---
Titulo '4. Subiendo a GitHub'
$cuerpo = "Reposicion $nombreVersion" + $(if ($notas) { " - $notas" } else { '' }) + "`n`nAPK: $nombreApk"
if (-not $release) {
  $datos = @{ tag_name = $tag; name = 'Reposición (app Android)'; body = $cuerpo; prerelease = $true; make_latest = 'false' } | ConvertTo-Json
  try {
    $release = Invoke-RestMethod -Method Post -Headers $cabeceras -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($datos)) -Uri "$api/releases"
  } catch { Falla "No se pudo crear el release $tag en GitHub: $($_.Exception.Message)" }
  Ok "Release $tag creado"
} else {
  $datos = @{ body = $cuerpo; prerelease = $true; make_latest = 'false' } | ConvertTo-Json
  try { Invoke-RestMethod -Method Patch -Headers $cabeceras -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($datos)) -Uri $release.url | Out-Null } catch {}
}

# Primero se sube la nueva y despues se borra la anterior: nunca queda vacio.
Write-Host "  Subiendo $nombreApk..."
$url = "https://uploads.github.com/repos/$repo/releases/$($release.id)/assets?name=$nombreApk"
try {
  Invoke-RestMethod -Method Post -Headers $cabeceras -ContentType 'application/vnd.android.package-archive' -InFile $apk -Uri $url | Out-Null
} catch { Falla "No se pudo subir la APK: $($_.Exception.Message). Volver a correr SUBIR APK.bat." }
# Copia con nombre fijo para el boton "Descargar la app" de la pagina.
$fija = 'Reposicion.apk'
foreach ($as in @($release.assets)) {
  if ($as -and $as.name -eq $fija) { try { Invoke-RestMethod -Method Delete -Headers $cabeceras -Uri "$api/releases/assets/$($as.id)" | Out-Null } catch {} }
}
try {
  Invoke-RestMethod -Method Post -Headers $cabeceras -ContentType 'application/vnd.android.package-archive' -InFile $apk -Uri "https://uploads.github.com/repos/$repo/releases/$($release.id)/assets?name=$fija" | Out-Null
} catch { Write-Host "  (No se pudo subir ${fija}: $($_.Exception.Message). Volver a correr SUBIR APK.bat.)" -ForegroundColor Yellow }
foreach ($as in @($release.assets)) {
  if (-not $as -or $as.name -eq $nombreApk -or $as.name -eq $fija) { continue }
  try { Invoke-RestMethod -Method Delete -Headers $cabeceras -Uri "$api/releases/assets/$($as.id)" | Out-Null } catch {
    Write-Host "  (No se pudo borrar $($as.name); no molesta.)" -ForegroundColor Yellow
  }
}
Ok 'APK subida'

Write-Host ''
Write-Host '  ===============================================================' -ForegroundColor Green
Write-Host "    LISTO. Version $nombreVersion publicada." -ForegroundColor Green
Write-Host '  ===============================================================' -ForegroundColor Green
Write-Host ''
Write-Host '  Los celulares con la app la ofrecen la proxima vez que se abre (o en menos de 15 minutos).'
Write-Host "  Copia en la carpeta instaladores: $nombreApk"
Write-Host "  https://github.com/$repo/releases/tag/$tag"
Write-Host ''
Read-Host '  Enter para cerrar'
