<#
 guardar.ps1 - Deja en esta carpeta el instalador que se acaba de armar.

 Lo llaman solos los programas que arman cada aplicacion:
   guardar.ps1 -Id control -Archivo app-release.apk -Version 7
   guardar.ps1 -Id caja            (busca el ultimo armado, segun catalogo.json)

 Si falla solo avisa: nunca frena el armado ni la publicacion de la app.
#>
param([Parameter(Mandatory = $true)][string]$Id, [string]$Archivo, [string]$Version)
$ErrorActionPreference = 'Stop'
try {
  if ($Archivo) { $Archivo = (Resolve-Path -LiteralPath $Archivo).ProviderPath }
  . "$PSScriptRoot\comun.ps1"
  $app = LeerCatalogo | Where-Object { $_.id -eq $Id }
  if (-not $app) { throw "la aplicacion '$Id' no esta en instaladores\catalogo.json" }
  if (-not $Archivo) {
    $u = UltimoArmado $app
    if (-not $u) { throw 'no se encontro el instalador armado' }
    $Archivo = $u.ruta; $Version = $u.version
  }
  $nombre = GuardarInstalador $app $Archivo $Version
  Write-Host "  [OK] Guardado en instaladores\$nombre" -ForegroundColor Green
} catch {
  Write-Host "  (No se pudo guardar en la carpeta instaladores: $($_.Exception.Message))" -ForegroundColor Yellow
}
exit 0
