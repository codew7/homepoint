"""
Devoluciones: Paq.ar Clasico desde la sucursal donde despacha el cliente hasta nuestro domicilio.

Aparte de los envios comunes a proposito: usa la sesion HTTP y las zonas de tarifas.py, pero tiene
sus propios archivos (en la carpeta de trabajo) y nunca escribe los de ese modulo:

- devoluciones.json          domicilio que recibe las devoluciones (siempre el mismo).
- tarifas_devoluciones.json  precios a domicilio de cada zona y sucursales que aceptan despachos.

La zona entre dos lugares es la misma a la ida y a la vuelta, asi que alcanza con las zonas de la
tabla de envios. Al bajar los precios se comprueba con una muestra; si alguna no coincide, la tabla
no se usa y las devoluciones se cotizan solo en vivo.
"""

import json
import random
import re
import threading
import time
import traceback
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import tarifas
from sucursales import PROVINCIAS, cargar_sucursales
from tarifas import ESCALONES, KG_ZONA, Sesion, SinSesion, SinTarifa

DOMICILIO_FILE = Path("devoluciones.json")
TABLA_FILE = Path("tarifas_devoluciones.json")
FORMATO = 1
MUESTRA = 6  # sucursales por zona con las que se comprueba la tabla

LETRAS = {nombre: letra for letra, nombre in PROVINCIAS.items()}

# Campo -> (etiqueta, largo minimo, largo maximo). Son los limites del formulario de MiCorreo.
CAMPOS = {
    "nombre": ("Nombre y apellido / Razón social", 3, 30),
    "provincia": ("Provincia", 1, 40),
    "localidad": ("Localidad", 2, 30),
    "direccion": ("Dirección", 3, 30),
    "cp": ("Código postal", 4, 4),
    "email": ("Email", 5, 80),
    "cod_area": ("Código de área", 2, 4),
    "celular": ("Celular", 6, 8),
    "observaciones": ("Observaciones", 0, 30),
}


# ---------------------------------------------------------------------------
# Domicilio que recibe
# ---------------------------------------------------------------------------

def domicilio() -> dict | None:
    try:
        d = json.loads(DOMICILIO_FILE.read_text(encoding="utf-8"))
        return d if d["cp"] and d["provincia"] in LETRAS else None
    except (OSError, ValueError, KeyError, TypeError):
        return None


def guardar_domicilio(datos: dict) -> dict:
    d = {}
    for campo, (etiqueta, minimo, maximo) in CAMPOS.items():
        v = str(datos.get(campo) or "")
        if campo in ("cp", "cod_area", "celular"):
            v = re.sub(r"\D", "", v)
        elif campo in ("nombre", "localidad", "direccion"):
            # El sitio borra cualquier otro caracter mientras se escribe (y podria comerse un dato).
            v = re.sub(r"[^0-9A-Za-z\u00C0-\u017F.\s]", " ", v)
        v = " ".join(v.split())
        if campo == "provincia":
            v = v.upper()
        if campo == "cod_area":
            v = v.lstrip("0")
        if len(v) < minimo:
            raise ValueError(f"Falta completar: {etiqueta}." if not v else f"{etiqueta}: está incompleto.")
        if len(v) > maximo:
            raise ValueError(f"{etiqueta}: MiCorreo admite hasta {maximo} caracteres (tiene {len(v)}).")
        d[campo] = v
    if d["provincia"] not in LETRAS:
        raise ValueError("Provincia desconocida.")
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", d["email"]):
        raise ValueError("El email no es válido.")
    tarifas._escribir(DOMICILIO_FILE, d)
    return d


def _exigir_domicilio() -> dict:
    d = domicilio()
    if d is None:
        raise ValueError("Falta cargar el domicilio que recibe las devoluciones.")
    return d


# ---------------------------------------------------------------------------
# Cotizar
# ---------------------------------------------------------------------------

def cargar_tabla() -> dict | None:
    """La tabla guardada, si es de esta cuenta y de este domicilio."""
    dom = domicilio()
    try:
        t = json.loads(TABLA_FILE.read_text(encoding="utf-8"))
        propia = (t["formato"], t["cuenta"], t["cp"]) == (FORMATO, tarifas._cuenta(), dom and dom["cp"])
        return t if propia and t["precios"] else None
    except (OSError, ValueError, KeyError, TypeError):
        return None


def _de_tabla(tabla: dict | None, origen: dict, paquete: dict) -> float | None:
    envios = tarifas.cargar_tabla()
    if not tabla or not envios or not tabla["simetrica"]:
        return None
    precios = tabla["precios"].get(envios["zonas"].get(tarifas._clave(origen["codigo"], origen["cp"])) or "")
    escalon = next((e for e in ESCALONES if tarifas._facturable(paquete) <= e), None)
    return precios[str(escalon)] if precios and escalon else None


def _respuesta(origen, dom, paquete, precio, fuente, fecha) -> dict:
    r = tarifas._respuesta(origen, {"codigo": "", "nombre": "", "cp": dom["cp"], "provincia": dom["provincia"]},
                           paquete, precio, fuente, fecha)
    r["destino"] = {"tipo": "domicilio", "provincia": dom["provincia"], "cp": dom["cp"]}
    return r


def cotizar_tabla(sucursal_origen, peso_kg, largo_cm, ancho_cm, alto_cm, valor) -> dict:
    dom, tabla = _exigir_domicilio(), cargar_tabla()
    origen = tarifas._sucursal(sucursal_origen)
    paquete = tarifas._paquete(peso_kg, largo_cm, ancho_cm, alto_cm, valor)
    precio = _de_tabla(tabla, origen, paquete)
    if precio is None:
        raise SinTarifa("No hay una tarifa guardada para esa devolución.")
    return _respuesta(origen, dom, paquete, precio, "tabla", tabla["fecha"])


def cotizar_directo(sucursal_origen, peso_kg, largo_cm, ancho_cm, alto_cm, valor, presupuesto: float = 6) -> dict:
    dom = _exigir_domicilio()
    origen = tarifas._sucursal(sucursal_origen)
    paquete = tarifas._paquete(peso_kg, largo_cm, ancho_cm, alto_cm, valor)
    s = Sesion(presupuesto)
    sap = s.cliente_sap(origen["cp"], dom["cp"])
    codigo = sap and s.codigo(sap, origen["cp"], origen["codigo"][0], dom["cp"], LETRAS[dom["provincia"]], paquete, "D")
    if not codigo:
        raise SinTarifa("MiCorreo no ofrece Paq.ar Clásico para esa devolución.")
    precio = s.precio(codigo)
    s.guardar()

    tabla = cargar_tabla()
    guardado = _de_tabla(tabla, origen, paquete)
    if tabla is None or tarifas._dias(tabla["fecha"]) > tarifas.DIAS_VIGENCIA or (guardado is not None and abs(guardado - precio) >= 0.01):
        actualizar_en_fondo()
    return _respuesta(origen, dom, paquete, precio, "vivo", time.time())


def sucursales_despacho(provincia: str) -> dict:
    """Sucursales de una provincia donde se puede despachar. filtrada=False si todavia no se sabe."""
    lista = [s for s in ((cargar_sucursales() or {}).get("provincias") or {}).get(provincia, []) if s.get("HABILITADA") != "N"]
    aceptan = set((cargar_tabla() or {}).get("despacho") or [])
    if aceptan:
        lista = [s for s in lista if s["codigo"] in aceptan]
    return {"sucursales": [{"codigo": s["codigo"], "nombre": s["nombre"], "cp": s["cp"]} for s in lista], "filtrada": bool(aceptan)}


# ---------------------------------------------------------------------------
# Descarga de la tabla
# ---------------------------------------------------------------------------

def actualizar_tabla() -> dict | None:
    """Baja precios y sucursales de despacho. None si falta el domicilio o la tabla de envios."""
    dom, envios, cuenta = domicilio(), tarifas.cargar_tabla(), tarifas._cuenta()
    if dom is None or envios is None:
        return None
    s = Sesion()
    cp_d, prov_d = dom["cp"], LETRAS[dom["provincia"]]

    def despachan(letra):
        r = s._json("/consultarSO", {"token": s.token, "codProv": letra, "action": "I"})
        return [x["codigoSucursal"] for x in r.get("sucursales") or []]

    def codigo(suc, kg):
        return s.codigo(sap, suc["cp"], suc["codigo"][0], cp_d, prov_d, tarifas._paquete(kg, 10, 10, 10, 100000), "D")

    with ThreadPoolExecutor(tarifas.HILOS) as hilos:
        despacho = sorted({c for lista in hilos.map(despachan, PROVINCIAS) for c in lista})
        aceptan = set(despacho)
        por_zona = {}
        for lista in ((cargar_sucursales() or {}).get("provincias") or {}).values():
            for suc in lista:
                zona = envios["zonas"].get(tarifas._clave(suc["codigo"], suc["cp"])) if suc.get("cp") else None
                if zona and suc["codigo"] in aceptan:
                    por_zona.setdefault(zona, []).append(suc)
        if not por_zona:
            raise RuntimeError("MiCorreo no informó sucursales de despacho.")
        sap = s.cliente_sap(next(iter(por_zona.values()))[0]["cp"], cp_d)
        if not sap:
            raise RuntimeError("MiCorreo no ofrece Paq.ar Clásico hasta ese domicilio.")

        precios, simetrica = {}, True
        for zona, sucs in por_zona.items():
            muestra = random.sample(sucs, min(MUESTRA, len(sucs)))
            codigos = dict(zip(ESCALONES, hilos.map(lambda kg: codigo(muestra[0], kg), ESCALONES)))
            if not all(codigos.values()):
                raise RuntimeError(f"zona {zona}: MiCorreo no dio todas las tarifas a domicilio")
            precios[zona] = dict(zip(map(str, ESCALONES), hilos.map(s.precio, codigos.values())))
            if any(c != codigos[KG_ZONA] for c in hilos.map(lambda suc: codigo(suc, KG_ZONA), muestra[1:])):
                simetrica = False
                print(f"[devoluciones] zona {zona}: la vuelta no coincide con la ida, se cotiza solo en vivo")

    if tarifas._cuenta() != cuenta or tarifas.auth.CERRADA_FILE.exists():
        raise SinSesion()
    tabla = {"formato": FORMATO, "cuenta": cuenta, "cp": cp_d, "fecha": time.time(), "simetrica": simetrica,
             "precios": precios, "despacho": despacho}
    tarifas._escribir(TABLA_FILE, tabla)
    return tabla


_mutex = threading.Lock()
_fondo = {"en_curso": False, "error": "", "ultimo": 0.0}


def _actualizar():
    """Actualiza sin lanzar errores: corre despues de la tabla de envios o por su cuenta."""
    with _mutex:
        if _fondo["en_curso"]:
            return
        _fondo.update(en_curso=True, error="", ultimo=time.time())
    error = ""
    try:
        t = actualizar_tabla()
        if t:
            print(f"[devoluciones] tarifas actualizadas: {len(t['precios'])} zonas, {len(t['despacho'])} sucursales")
    except Exception as e:
        error = str(e) or type(e).__name__
        print(f"[devoluciones] no se pudo actualizar: {error}")
        if not isinstance(e, (RuntimeError, OSError)):
            traceback.print_exc()
    with _mutex:
        _fondo.update(en_curso=False, error=error)


def actualizar_en_fondo(forzar: bool = False) -> bool:
    # Si se esta bajando la tabla de envios, esta sigue sola al terminar (tarifas.al_terminar).
    if domicilio() is None or tarifas._fondo["en_curso"] or _fondo["en_curso"]:
        return False
    if not forzar and time.time() - _fondo["ultimo"] < tarifas.PAUSA_REINTENTO:
        return False
    threading.Thread(target=_actualizar, daemon=True).start()
    return True


def estado() -> dict:
    en_curso, error = _fondo["en_curso"], _fondo["error"]
    t = cargar_tabla()
    return {"domicilio": domicilio(), "fecha": round(t["fecha"] * 1000) if t else None,
            "vieja": bool(t) and tarifas._dias(t["fecha"]) > tarifas.DIAS_VIGENCIA,
            "actualizando": en_curso, "error": error}


tarifas.al_terminar.append(_actualizar)
