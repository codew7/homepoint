"""
Tarifas del Paq.ar Clasico a sucursal sin abrir un navegador.

El sitio cotiza en tres pasos (ver llamadaVCP en su funCla.js): /tipoProducto dice que
servicios hay entre dos CP, /valNEpreimpo traduce origen + destino + paquete a un codigo de
material y /cotizarNE devuelve el precio de ese codigo. El codigo solo depende de la zona del
destino y del escalon de peso, asi que con pocas consultas se arma una tabla completa.

- cotizar_directo(): los tres pasos por HTTP con las cookies de auth_state.json (~1 s). Precio en vivo.
- cotizar_tabla():   con la tabla guardada, sin sesion ni internet. Precio a la fecha de la tabla.
- actualizar_en_fondo(): baja la tabla (tarifas_correo.json); necesita sesion.

El inicio de sesion sigue en auth.py: aca nunca se abre una ventana. Lo que no se resuelve de
estas dos formas (domicilio, mas de 30 kg sin sesion, otro origen sin sesion) queda para cotizador.py.

Uso:
    python tarifas.py          # estado de la tabla guardada
    python tarifas.py --bajar  # la actualiza (hace falta una sesion vigente)
"""

import hashlib
import http.cookiejar
import json
import os
import re
import sys
import threading
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import auth
from cotizador import ENVIO_CLA_URL, _fmt_entero, _fmt_peso
from sucursales import cargar_sucursales

BASE = ENVIO_CLA_URL.rsplit("/", 1)[0]
TARIFAS_FILE = Path("tarifas_correo.json")
FORMATO = 1
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36"

# Tope de cada escalon en kg facturables: max(peso real, L x A x H / FACTOR_VOL).
ESCALONES = (0.5, 1, 2, 3, 5, 10, 15, 20, 25, 30)
FACTOR_VOL = 6000
KG_ZONA = 2  # con este peso se averigua la zona de cada CP

DIAS_VIGENCIA = 7      # despues se avisa y, si hay sesion, se vuelve a bajar
DIAS_ZONAS = 60        # cada cuanto se vuelve a preguntar la zona de todos los CP
HILOS = 3              # consultas simultaneas como maximo, para no cargar al sitio
LOTE = 150             # CP por tanda: se guarda al final de cada una
PAUSA_REINTENTO = 600  # segundos entre actualizaciones automaticas


class SinSesion(RuntimeError):
    def __init__(self):
        super().__init__("La sesión de MiCorreo no está iniciada o venció.")


class ZonaCambiada(RuntimeError):
    """El Correo renumero las zonas o movio de zona al CP que se usa de referencia."""


class SinTarifa(LookupError):
    """La tabla no alcanza para ese envio (o no hay tabla)."""


# ---------------------------------------------------------------------------
# Sesion HTTP con las cookies que dejo el login
# ---------------------------------------------------------------------------

class Sesion:
    def __init__(self, presupuesto: float | None = None):
        """presupuesto: segundos en total para todas las consultas (None = sin tope global)."""
        self.limite = time.monotonic() + presupuesto if presupuesto else None
        self._leer_cookies()
        url, html = self._pedir("/envioCla", ajax=False)
        self.token = _campo(html, "_token", "name")
        self.cliente = _campo(html, "idCliente")
        self.cabecera = _campo(html, "tieneSucursalCabecera")
        self.remitente = _campo(html, "narz") or ""
        if "envioCla" not in url or not self.token or not self.cliente:
            raise SinSesion()

    def _leer_cookies(self):
        if auth.CERRADA_FILE.exists():
            raise SinSesion()
        try:
            self._mtime = auth.STATE_FILE.stat().st_mtime_ns
            self._estado = json.loads(auth.STATE_FILE.read_text(encoding="utf-8"))
        except (OSError, ValueError):  # no existe, o el login lo esta escribiendo
            raise SinSesion()
        self._jar = http.cookiejar.CookieJar()
        for c in self._estado.get("cookies", []):
            if "correoargentino.com.ar" in c["domain"]:
                self._jar.set_cookie(http.cookiejar.Cookie(
                    0, c["name"], c["value"], None, False, c["domain"], True, c["domain"].startswith("."),
                    c["path"], True, c.get("secure", False), None, False, None, None, {}))
        self._abridor = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self._jar))

    def _espera(self) -> float:
        if self.limite is None:
            return 20
        resta = self.limite - time.monotonic()
        if resta <= 0:
            raise TimeoutError("MiCorreo tardó demasiado en responder.")
        return resta

    def _pedir(self, ruta: str, datos: dict | None = None, ajax: bool = True):
        cabeceras = {"User-Agent": UA, "Referer": ENVIO_CLA_URL, "Accept-Language": "es-AR,es;q=0.9"}
        if ajax:
            cabeceras["X-Requested-With"] = "XMLHttpRequest"
        cuerpo = urllib.parse.urlencode(datos).encode() if datos else None
        intentos = 2 if self.limite else 4
        for intento in range(1, intentos + 1):
            espera = self._espera()
            try:
                with self._abridor.open(urllib.request.Request(BASE + ruta, cuerpo, cabeceras), timeout=espera) as r:
                    return r.geturl(), r.read().decode("utf-8", "replace")
            except urllib.error.HTTPError as e:
                if e.code in (401, 419):  # 419: token vencido (Laravel)
                    raise SinSesion()
                if e.code < 500 and e.code != 429 or intento == intentos:
                    raise
            except OSError:  # el sitio corta conexiones cada tanto
                if intento == intentos:
                    raise
            time.sleep(0.3 if self.limite else intento)

    def _json(self, ruta: str, datos: dict | None = None):
        url, texto = self._pedir(ruta, datos)
        try:
            return json.loads(texto)
        except ValueError:
            if "sesion-expirada" in url or "<html" in texto[:500].lower():
                raise SinSesion()
            raise RuntimeError(f"MiCorreo respondió algo inesperado en {ruta.split('/')[1]}.")

    def cliente_sap(self, cp_origen: str, cp_destino: str) -> str | None:
        """Numero de cliente que pide valNEpreimpo, o None si no hay Clasico entre esos CP."""
        r = self._json(f"/tipoProducto/{cp_origen}/{cp_destino}")
        hay = any(p.get("codigoProducto") == "CP" for p in r.get("tproductos") or [])
        return r.get("nroClienteSap") if hay else None

    def codigo(self, sap, cp_origen, prov_origen, cp_destino, prov_destino, paquete, entrega="S") -> str | None:
        r = self._json("/valNEpreimpo", {
            "token": self.token, "idCliente": self.cliente, "codSap": sap, "tipoEntrga": entrega, "rsO": self.remitente,
            "codProvR": prov_origen, "cpD": cp_destino, "cpO": cp_origen, "codProvD": prov_destino, "ttpp": "CP",
            "eLargo": paquete["largo"], "eAncho": paquete["ancho"], "eAlto": paquete["alto"],
            "ePeso": paquete["peso"], "eValor": paquete["valor"],
        })
        envio = ((r.get("entity") or {}).get("listaEnvios") or [{}])[0]
        if str(envio.get("estado") or "").upper() != "OK":
            return None
        return str(envio.get("codigoDeMaterialSAP") or "").lstrip("0") or None

    def precio(self, codigo: str) -> float:
        r = self._json("/cotizarNE", {"token": self.token, "idCliente": self.cliente, "codSapClasico": codigo})
        valor = float(((r.get("entity") or {}).get("listaDeEnviosAPreimponer") or [{}])[0].get("precioTotal") or 0)
        if valor <= 0:
            raise RuntimeError("MiCorreo no devolvió el precio.")
        return valor

    def guardar(self):
        """Deja en auth_state.json las cookies que renovo el sitio, salvo que otro lo haya cambiado."""
        nuevas = {(c.name, c.domain, c.path): c for c in self._jar}
        for c in self._estado["cookies"]:
            n = nuevas.get((c["name"], c["domain"], c["path"]))
            if n is not None:
                c["value"] = n.value
                if n.expires:
                    c["expires"] = n.expires
        try:
            if auth.STATE_FILE.stat().st_mtime_ns == self._mtime:
                _escribir(auth.STATE_FILE, self._estado)
        except OSError:
            pass  # se cerro la sesion mientras tanto: no hay que revivirla


def _campo(html: str, nombre: str, atributo: str = "id") -> str | None:
    for m in re.finditer(r"<input\b[^>]*>", html):
        if re.search(rf"""\b{atributo}=["']{re.escape(nombre)}["']""", m.group(0)):
            v = re.search(r"""\bvalue=["']([^"']*)""", m.group(0))
            return v.group(1) if v else None
    return None


def _escribir(ruta: Path, datos: dict):
    temporal = ruta.with_name(ruta.name + ".tmp")
    temporal.write_text(json.dumps(datos, ensure_ascii=False), encoding="utf-8")
    os.replace(temporal, ruta)


# ---------------------------------------------------------------------------
# Tabla guardada
# ---------------------------------------------------------------------------

_mutex = threading.Lock()
_fondo = {"en_curso": False, "error": "", "ultimo": 0.0}
al_terminar = []  # funciones a llamar despues de actualizar la tabla (las tarifas de devoluciones.py)


def _cuenta() -> str:
    # Los precios son de la cuenta: la tabla queda atada a ella sin guardar el email.
    return hashlib.sha256((os.environ.get("MICORREO_EMAIL") or "").strip().lower().encode()).hexdigest()[:16]


def cargar_tabla() -> dict | None:
    try:
        t = json.loads(TARIFAS_FILE.read_text(encoding="utf-8"))
        return t if t["formato"] == FORMATO and t["cuenta"] == _cuenta() and t["grupos"] else None
    except (OSError, ValueError, KeyError, TypeError):
        return None


def _dias(marca: float) -> float:
    return (time.time() - marca) / 86400


def _clave(codigo_sucursal: str, cp: str) -> str:
    # Hay CP de frontera con sucursales en dos provincias.
    return codigo_sucursal[0] + cp


def _sucursal(codigo: str) -> dict:
    codigo = (codigo or "").strip().upper()
    for provincia, lista in ((cargar_sucursales() or {}).get("provincias") or {}).items():
        for s in lista:
            if s["codigo"] == codigo:
                return {"codigo": codigo, "nombre": s["nombre"], "cp": s["cp"], "provincia": provincia}
    raise SinTarifa(f"La sucursal {codigo or '?'} no está en el listado guardado.")


def _paquete(peso_kg, largo_cm, ancho_cm, alto_cm, valor) -> dict:
    return {"largo": _fmt_entero(largo_cm), "ancho": _fmt_entero(ancho_cm), "alto": _fmt_entero(alto_cm),
            "peso": _fmt_peso(peso_kg), "valor": _fmt_entero(valor)}


def _facturable(paquete: dict) -> float:
    volumetrico = int(paquete["largo"]) * int(paquete["ancho"]) * int(paquete["alto"]) / FACTOR_VOL
    return max(float(paquete["peso"].replace(",", ".")), volumetrico)


def _de_tabla(tabla: dict | None, destino: dict, paquete: dict) -> float | None:
    if not tabla:
        return None
    grupo = tabla["grupos"].get(tabla["zonas"].get(_clave(destino["codigo"], destino["cp"])) or "")
    escalon = next((e for e in ESCALONES if _facturable(paquete) <= e), None)
    return grupo["precios"][str(escalon)] if grupo and escalon else None


def _respuesta(origen: dict, destino: dict, paquete: dict, precio: float, fuente: str, fecha: float) -> dict:
    # Mismo formato que cotizador.cotizar(), con el precio escrito como en el sitio.
    entero, decimal = f"{precio:,.2f}".split(".")
    return {
        "origen": {"sucursal": origen["codigo"], "nombre": origen["nombre"], "cp": origen["cp"], "provincia": origen["codigo"][0]},
        "destino": {"tipo": "sucursal", "sucursal": destino["codigo"], "nombre": destino["nombre"], "cp": destino["cp"],
                    "provincia": destino["provincia"]},
        "paquete": paquete,
        "clasico": f"$ {entero.replace(',', '.')},{decimal}",
        "_fuente": fuente,
        "tarifa_fecha": round(fecha * 1000),
        "tarifa_vieja": _dias(fecha) > DIAS_VIGENCIA,
    }


def cotizar_tabla(sucursal_destino, peso_kg, largo_cm, ancho_cm, alto_cm, valor, sucursal_origen=None) -> dict:
    tabla = cargar_tabla()
    if tabla is None:
        raise SinTarifa("Todavía no se bajaron las tarifas del Correo.")
    if sucursal_origen and sucursal_origen.strip().upper() != tabla["origen"]["codigo"]:
        raise SinTarifa("Las tarifas guardadas son de otra sucursal de origen.")
    destino, paquete = _sucursal(sucursal_destino), _paquete(peso_kg, largo_cm, ancho_cm, alto_cm, valor)
    precio = _de_tabla(tabla, destino, paquete)
    if precio is None:
        raise SinTarifa("Las tarifas guardadas no incluyen ese envío.")
    return _respuesta(tabla["origen"], destino, paquete, precio, "tabla", tabla["fecha"])


def cotizar_directo(sucursal_destino, peso_kg, largo_cm, ancho_cm, alto_cm, valor, sucursal_origen=None,
                    presupuesto: float = 6) -> dict:
    destino, paquete = _sucursal(sucursal_destino), _paquete(peso_kg, largo_cm, ancho_cm, alto_cm, valor)
    s = Sesion(presupuesto)
    origen = _sucursal(sucursal_origen or s.cabecera)
    sap = s.cliente_sap(origen["cp"], destino["cp"])
    codigo = sap and s.codigo(sap, origen["cp"], origen["codigo"][0], destino["cp"], destino["codigo"][0], paquete)
    if not codigo:
        raise SinTarifa("MiCorreo no ofrece Paq.ar Clásico para ese envío.")
    precio = s.precio(codigo)
    s.guardar()

    # Aprovechar que hay sesion: si la tabla falta, esta vieja o no coincide, se baja de nuevo.
    tabla = cargar_tabla()
    if origen["codigo"] == (s.cabecera or "").upper():
        guardado = _de_tabla(tabla, destino, paquete)
        distinto = guardado is not None and abs(guardado - precio) >= 0.01
        if distinto:
            print(f"[tarifas] el precio cambio ({guardado} -> {precio}): se actualiza la tabla")
        if tabla is None or distinto or not tabla["completa"] or _dias(tabla["fecha"]) > DIAS_VIGENCIA:
            # Puede haber cambiado el precio o la zona de este CP: se vuelven a pedir los dos.
            actualizar_en_fondo(repreguntar=_clave(destino["codigo"], destino["cp"]) if distinto else None)
    return _respuesta(origen, destino, paquete, precio, "vivo", time.time())


# ---------------------------------------------------------------------------
# Descarga de la tabla
# ---------------------------------------------------------------------------

def _destinos() -> dict:
    """{clave: (cp, letra de provincia)} de todos los CP con sucursal habilitada."""
    return {_clave(s["codigo"], s["cp"]): (s["cp"], s["codigo"][0])
            for lista in ((cargar_sucursales() or {}).get("provincias") or {}).values()
            for s in lista if s.get("HABILITADA") != "N" and s.get("cp")}


def actualizar_tabla(repreguntar: str | None = None, rehacer_zonas: bool = False) -> dict:
    """Baja los precios de cada zona y la zona de los CP que falten. Guarda por tandas."""
    s = Sesion()
    origen, destinos, cuenta = _sucursal(s.cabecera), _destinos(), _cuenta()
    cp_o, prov_o = origen["cp"], origen["codigo"][0]
    sap = s.cliente_sap(cp_o, cp_o)
    if not sap:
        raise RuntimeError("MiCorreo no informó los servicios de la cuenta.")
    previa = cargar_tabla()
    if previa and (previa["origen"]["codigo"] != origen["codigo"]):
        previa = None
    rehacer_zonas = rehacer_zonas or not previa or _dias(previa["fecha_zonas"]) > DIAS_ZONAS
    zonas = {} if rehacer_zonas else {k: z for k, z in previa["zonas"].items() if k in destinos and k != repreguntar}
    tabla = {"formato": FORMATO, "cuenta": cuenta, "origen": origen, "fecha": time.time(),
             "fecha_zonas": time.time() if rehacer_zonas else previa["fecha_zonas"],
             "completa": False, "grupos": {}, "zonas": zonas}

    def paquete(kg):
        return _paquete(kg, 10, 10, 10, 100000)

    def zona(clave):
        cp, prov = destinos[clave]
        try:
            # "" = consultado y sin Clasico a sucursal.
            return clave, (s.codigo(sap, cp_o, prov_o, cp, prov, paquete(KG_ZONA)) or "") if s.cliente_sap(cp_o, cp) else ""
        except SinSesion:
            raise
        except Exception:
            return clave, None  # queda para la proxima actualizacion

    def precios(grupo, clave):
        cp, prov = destinos[clave]

        def uno(kg):
            codigo = s.codigo(sap, cp_o, prov_o, cp, prov, paquete(kg))
            if kg == KG_ZONA and codigo != grupo:
                raise ZonaCambiada(f"cambio la zona del CP {cp}")
            if not codigo:
                raise RuntimeError(f"zona {grupo}: sin tarifa para {kg} kg")
            return str(kg), s.precio(codigo)
        return dict(hilos.map(uno, ESCALONES))

    def guardar():
        # Con otra cuenta o la sesion cerrada en el medio, esto ya no corresponde.
        if _cuenta() != cuenta or auth.CERRADA_FILE.exists():
            raise SinSesion()
        _escribir(TARIFAS_FILE, tabla)

    with ThreadPoolExecutor(HILOS) as hilos:
        # 1. Precios de las zonas conocidas: todos o ninguno, para no mezclar fechas.
        for grupo in sorted({z for z in zonas.values() if z}):
            tabla["grupos"][grupo] = {"precios": precios(grupo, next(k for k, z in zonas.items() if z == grupo))}
        if tabla["grupos"]:
            guardar()
        # 2. Zonas que faltan, por tandas. Rehaciendo todo, la tabla anterior sigue hasta el final.
        faltan = [k for k in sorted(destinos) if k not in zonas]
        fallidos = 0
        for i in range(0, len(faltan), LOTE):
            for clave, z in hilos.map(zona, faltan[i:i + LOTE]):
                if z is None:
                    fallidos += 1
                    continue
                zonas[clave] = z
                if z and z not in tabla["grupos"]:
                    tabla["grupos"][z] = {"precios": precios(z, clave)}
            if fallidos > len(faltan) * 0.1 + 5:
                raise RuntimeError("MiCorreo está fallando demasiado: se deja para más tarde.")
            if tabla["grupos"] and previa is None:
                guardar()
    if not tabla["grupos"]:
        raise RuntimeError("No se obtuvo ninguna tarifa.")
    tabla["completa"] = not fallidos
    guardar()
    s.guardar()
    return tabla


def actualizar_en_fondo(forzar: bool = False, repreguntar: str | None = None) -> bool:
    """Lanza la descarga en segundo plano. False si ya hay una o se intento hace poco."""
    with _mutex:
        if _fondo["en_curso"] or (not forzar and time.time() - _fondo["ultimo"] < PAUSA_REINTENTO):
            return False
        _fondo.update(en_curso=True, error="", ultimo=time.time())

    def tarea():
        error = ""
        try:
            try:
                t = actualizar_tabla(repreguntar)
            except ZonaCambiada as e:
                print(f"[tarifas] {e}: se piden todas las zonas de nuevo")
                t = actualizar_tabla(rehacer_zonas=True)
            print(f"[tarifas] tabla actualizada: {len(t['grupos'])} zonas, {len(t['zonas'])} CP")
        except Exception as e:
            error = str(e) or type(e).__name__
            print(f"[tarifas] no se pudo actualizar: {error}")
            if not isinstance(e, (RuntimeError, OSError)):
                traceback.print_exc()
        with _mutex:
            _fondo.update(en_curso=False, error=error)
        if not error:
            for f in al_terminar:
                f()

    threading.Thread(target=tarea, daemon=True).start()
    return True


def estado() -> dict:
    en_curso, error = _fondo["en_curso"], _fondo["error"]  # antes de leer la tabla: si termino, ya es la nueva
    t = cargar_tabla()
    return {
        "fecha": round(t["fecha"] * 1000) if t else None,
        "vieja": bool(t) and _dias(t["fecha"]) > DIAS_VIGENCIA,
        "destinos": sum(1 for z in t["zonas"].values() if z) if t else 0,
        "actualizando": en_curso,
        "error": error,
    }


if __name__ == "__main__":
    if "--bajar" in sys.argv:
        actualizar_tabla()
    print(json.dumps(estado(), ensure_ascii=False, indent=2))
