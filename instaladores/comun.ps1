<#
 comun.ps1 - Lo que comparten guardar.ps1 y actualizar.ps1.
 La lista de aplicaciones esta en catalogo.json (la usa tambien instaladores.html).
#>
$carpeta = $PSScriptRoot
$raizRepo = Split-Path -Parent $carpeta

function LeerCatalogo {
  (Get-Content (Join-Path $carpeta 'catalogo.json') -Raw -Encoding UTF8 | ConvertFrom-Json).apps
}

# "Control-{v}.apk" -> expresion que saca la version del nombre
function PatronDe($plantilla) {
  $partes = $plantilla -split '\{v\}'
  '^' + (($partes | ForEach-Object { [regex]::Escape($_) }) -join '(\d+(?:\.\d+)*)') + '$'
}

function ANumero($v) {
  $n = @("$v" -split '\.' | ForEach-Object { [int]$_ }) + @(0, 0, 0, 0)
  New-Object Version $n[0], $n[1], $n[2], $n[3]
}

function VersionEn($nombre, $plantilla) {
  if ($nombre -match (PatronDe $plantilla)) { $Matches[1] } else { $null }
}

# El instalador que hay en la carpeta: @{ version; ruta } o $null
function Guardado($app) {
  Get-ChildItem $carpeta -File | ForEach-Object {
    $v = VersionEn $_.Name $app.archivo
    if ($v) { [pscustomobject]@{ version = $v; ruta = $_.FullName } }
  } | Sort-Object { ANumero $_.version } -Descending | Select-Object -First 1
}

# El ultimo armado en la carpeta de cada proyecto: @{ version; ruta } o $null
function UltimoArmado($app) {
  if (-not $app.origen) { return $null }
  $ruta = Join-Path $raizRepo ($app.origen -replace '/', '\')
  $dir = Split-Path $ruta -Parent
  $plantilla = Split-Path $ruta -Leaf
  if (-not (Test-Path -LiteralPath $dir)) { return $null }
  if ($plantilla.Contains('{v}')) {
    return Get-ChildItem -LiteralPath $dir -File | ForEach-Object {
      $v = VersionEn $_.Name $plantilla
      if ($v) { [pscustomobject]@{ version = $v; ruta = $_.FullName } }
    } | Sort-Object { ANumero $_.version } -Descending | Select-Object -First 1
  }
  if (-not (Test-Path -LiteralPath $ruta)) { return $null }
  if ($app.versionJson) {
    $v = (Get-Content (Join-Path $raizRepo $app.versionJson) -Raw -Encoding UTF8 | ConvertFrom-Json).versionName
  } else {
    # Programas sin numero de version: se usa la fecha en que se armaron.
    $v = (Get-Item -LiteralPath $ruta).LastWriteTime.ToString('yyyy.M.d')
  }
  [pscustomobject]@{ version = $v; ruta = $ruta }
}

# Copia el instalador a la carpeta y saca las versiones anteriores de esa app.
function GuardarInstalador($app, $archivo, $version) {
  $nombre = $app.archivo.Replace('{v}', $version)
  $destino = Join-Path $carpeta $nombre
  # Primero con otro nombre: si se corta la copia, el anterior queda sano.
  Copy-Item -LiteralPath $archivo "$destino.parcial" -Force
  Move-Item -LiteralPath "$destino.parcial" $destino -Force
  Get-ChildItem $carpeta -File | Where-Object { $_.Name -ne $nombre -and (VersionEn $_.Name $app.archivo) } |
    ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force }
  $nombre
}
