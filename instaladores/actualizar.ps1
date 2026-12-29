<#
===============================================================================
 actualizar.ps1 - Pone al dia la carpeta instaladores y lo que ofrece el panel
===============================================================================

 Uso: doble clic en "ACTUALIZAR INSTALADORES.bat".

 Que hace:
   1. Trae a esta carpeta lo ultimo de cada aplicacion: lo armado en esta PC o,
      si en GitHub hay una version mas nueva, la publicada.
   2. Las aplicaciones que no tienen su propio SUBIR (SoundBoard, Cotizador,
      Facturador...) las sube al release fijo "instaladores", de donde las baja
      el panel (Administracion > Instaladores). Antes pide confirmar.

 Las demas (Caja, Lector, Pedidos, Control...) se publican con su propio SUBIR:
 aca solo se avisa si falta publicar alguna.
#>
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
. "$PSScriptRoot\comun.ps1"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$repo = 'codew7/homepoint'
$tagPropio = 'instaladores'
$api = "https://api.github.com/repos/$repo"

function Titulo($t) { Write-Host ''; Write-Host "  $t" -ForegroundColor Cyan }
function Ok($t)     { Write-Host "  [OK] $t" -ForegroundColor Green }
function Aviso($t)  { Write-Host "  [!] $t" -ForegroundColor Yellow }
function Falla($t)  { Write-Host ''; Write-Host "  [X] $t" -ForegroundColor Red; Write-Host ''; Read-Host '  Enter para cerrar'; exit 1 }

Write-Host ''
Write-Host '  ===============================================================' -ForegroundColor Cyan
Write-Host '    INSTALADORES - Actualizar la carpeta y el panel' -ForegroundColor Cyan
Write-Host '  ===============================================================' -ForegroundColor Cyan

$token = [Environment]::GetEnvironmentVariable('GH_TOKEN', 'User')
if (-not $token) { $token = $env:GH_TOKEN }
$cabeceras = @{ 'User-Agent' = 'Instaladores-HomePoint'; Accept = 'application/vnd.github+json' }
if ($token) { $cabeceras.Authorization = "token $token" }

# ---------------------------------------------------------------- 1. juntar ---
Titulo '1. Juntando la ultima version de cada aplicacion'
$releases = @()
try {
  for ($p = 1; $p -le 10; $p++) {
    $r = Invoke-RestMethod -Headers $cabeceras -Uri "$api/releases?per_page=100&page=$p"
    $releases += @($r | ForEach-Object { $_ })
    if (@($r | ForEach-Object { $_ }).Count -lt 100) { break }
  }
} catch { Falla "No se pudo leer lo publicado en GitHub: $($_.Exception.Message)" }

function Publicado($app) {
  $releases | Where-Object { ($app.tag -and $_.tag_name -eq $app.tag) -or ($app.tagPatron -and $_.tag_name -match $app.tagPatron) } |
    ForEach-Object { $_.assets } | Where-Object { $_ } | ForEach-Object {
      $v = VersionEn $_.name $app.archivo
      if ($v) { [pscustomobject]@{ version = $v; asset = $_ } }
    } | Sort-Object { ANumero $_.version } -Descending | Select-Object -First 1
}
function Huella($ruta) { 'sha256:' + (Get-FileHash -LiteralPath $ruta -Algorithm SHA256).Hash.ToLower() }

$paraSubir = @()
foreach ($app in LeerCatalogo) {
  $g = Guardado $app; $a = UltimoArmado $app; $p = Publicado $app
  try {
    if ($a -and (-not $g -or (ANumero $a.version) -gt (ANumero $g.version) -or
        ($a.version -eq $g.version -and (Huella $a.ruta) -ne (Huella $g.ruta)))) {
      [void](GuardarInstalador $app $a.ruta $a.version); $g = Guardado $app
    }
    if ($p -and (-not $g -or (ANumero $p.version) -gt (ANumero $g.version))) {
      Write-Host "  Bajando $($p.asset.name)..."
      $tmp = Join-Path $env:TEMP ('hp-' + $p.asset.name)
      Invoke-WebRequest -UseBasicParsing -Uri $p.asset.browser_download_url -OutFile $tmp
      if ($p.asset.digest -and (Huella $tmp) -ne $p.asset.digest) { throw 'la descarga llego incompleta' }
      [void](GuardarInstalador $app $tmp $p.version); Remove-Item -LiteralPath $tmp -Force; $g = Guardado $app
    }
  } catch { Aviso "$($app.nombre): $($_.Exception.Message)" }
  if (-not $g) { Aviso "$($app.nombre): no hay ningun instalador"; continue }
  $falta = -not $p -or (ANumero $g.version) -gt (ANumero $p.version) -or
           ($app.tag -eq $tagPropio -and $p.asset.digest -and (Huella $g.ruta) -ne $p.asset.digest)
  if ($app.versionJson) { Ok "$($app.nombre) $($g.version)" }
  elseif (-not $falta) { Ok "$($app.nombre) $($g.version)" }
  elseif ($app.tag -eq $tagPropio) { Ok "$($app.nombre) $($g.version)  (falta subirla)"; $paraSubir += [pscustomobject]@{ app = $app; g = $g } }
  else { Aviso "$($app.nombre) $($g.version): falta publicarla con su propio SUBIR" }
}

# ----------------------------------------------------------------- 2. subir ---
Titulo '2. Subiendo al panel'
if (-not $paraSubir) {
  Ok 'El panel ya tiene todo al dia.'
} else {
  foreach ($x in $paraSubir) { Write-Host "    - $($x.app.nombre) $($x.g.version)" }
  Write-Host ''
  Write-Host '  Quedan en GitHub, donde los puede bajar cualquiera que tenga el enlace.' -ForegroundColor Yellow
  $si = Read-Host '  Subirlas? Escribir S y Enter'
  if ("$si".Trim().ToUpper() -ne 'S') { Falla 'No se subio nada. La carpeta si quedo al dia.' }
  if (-not $token) { Falla 'Falta el permiso de GitHub. Se carga la primera vez que se usa cualquier SUBIR APK.bat.' }

  $release = $releases | Where-Object { $_.tag_name -eq $tagPropio } | Select-Object -First 1
  if (-not $release) {
    # Pre-release: "latest" es de la Caja HomePoint y no se toca.
    $datos = @{ tag_name = $tagPropio; name = 'Instaladores'; prerelease = $true; make_latest = 'false'
                body = 'Aplicaciones de HomePoint que no tienen su propio release. Las ofrece el panel.' } | ConvertTo-Json
    try {
      $release = Invoke-RestMethod -Method Post -Headers $cabeceras -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($datos)) -Uri "$api/releases"
    } catch { Falla "No se pudo crear el release en GitHub: $($_.Exception.Message)" }
  }
  foreach ($x in $paraSubir) {
    $nombre = Split-Path $x.g.ruta -Leaf
    Write-Host "  Subiendo $nombre ($([math]::Ceiling((Get-Item -LiteralPath $x.g.ruta).Length / 1MB)) MB)..."
    $viejos = @($release.assets | Where-Object { $_ -and (VersionEn $_.name $x.app.archivo) })
    try {
      # GitHub no acepta dos archivos con el mismo nombre.
      foreach ($v in $viejos | Where-Object { $_.name -eq $nombre }) {
        Invoke-RestMethod -Method Delete -Headers $cabeceras -Uri "$api/releases/assets/$($v.id)" | Out-Null
      }
      Invoke-RestMethod -Method Post -Headers $cabeceras -ContentType 'application/octet-stream' -InFile $x.g.ruta -TimeoutSec 1800 -Uri "https://uploads.github.com/repos/$repo/releases/$($release.id)/assets?name=$([uri]::EscapeDataString($nombre))" | Out-Null
      foreach ($v in $viejos | Where-Object { $_.name -ne $nombre }) {
        Invoke-RestMethod -Method Delete -Headers $cabeceras -Uri "$api/releases/assets/$($v.id)" | Out-Null
      }
      Ok "$($x.app.nombre) subida"
    } catch { Aviso "No se pudo subir $nombre : $($_.Exception.Message). Volver a correr este programa." }
  }
}

Write-Host ''
Write-Host "  Carpeta: $carpeta"
Write-Host ''
Read-Host '  Enter para cerrar'
