r"""
Servidor local del comparador de envios: Correo Argentino (Paq.ar) + Via Cargo + Flecha Carga.

Reutiliza los cotizadores hermanos sin copiarlos (../Correo, ../ViaCargo y
"../Flecha Carga" se agregan al sys.path) y expone una unica API para la interfaz (index.html):

    GET  /api/estado                    -> sesion del Correo, fechas de catalogos, limites de Via Cargo
    GET  /api/destinos                  -> catalogo unificado por CP (destinos.py)
    POST /api/destinos/actualizar       -> {"catalogo": "localidades" | "sucursales" | "agencias" | "puntos_flecha" | "todos"}
    POST /api/flecha/cotizar            -> flechacarga.cotizar(...) con la tarifa del CP (tarifario local, instantaneo)
    POST /api/flecha/tarifario          -> {"nombre", "texto"}: importa un CSV nuevo de Flecha Carga
    GET  /api/sucursales?provincia=     -> sucursales del Correo de una provincia (eleccion manual)
    GET  /api/sucursal?codigo=          -> direccion / horario de una sucursal del Correo
    GET  /api/agencias?cp=&localidad=   -> agencias de Via Cargo en un CP / localidad
    POST /api/correo/cotizar            -> en vivo por HTTP o con la tabla guardada (tarifas.py); si no alcanza,
                                           cotizador.cotizar(...) (Playwright, serializado con lock)
    GET  /api/correo/tarifas            -> fecha de la tabla de tarifas del Correo y si se esta actualizando
    POST /api/correo/tarifas            -> actualiza la tabla de tarifas del Correo; 409 "sin_sesion" si no hay sesion
    POST /api/viacargo/cotizar          -> viacargo.cotizar(...)   (HTTP directo)
    GET  /api/devolucion/estado         -> domicilio que recibe las devoluciones y fecha de sus tarifas
    GET  /api/devolucion/sucursales?provincia= -> sucursales donde se puede despachar
    GET  /api/devolucion/clientes       -> nodo clientes de pedidosv2 (?actualizar=1 lo vuelve a leer)
    GET  /api/devolucion/productos      -> articulos con costo y precio interior (idem)
    POST /api/devolucion/pedidos        -> {"email"}: ultimos pedidos de ese cliente, con sus articulos
    POST /api/devolucion/domicilio      -> guarda ese domicilio
    POST /api/devolucion/cotizar        -> Clasico desde una sucursal hasta ese domicilio (devoluciones.py)
    POST /api/correo/abrir              -> continuar el envio en MiCorreo con el formulario cargado (+ destinatario):
                                           modo "navegador" (Brave del usuario + extension-micorreo) o
                                           "ventana" (navegador aparte de Playwright, cotizador.py --abrir)
    GET  /api/micorreo/pendiente?id=    -> (extension) envio esperando a ser cargado en MiCorreo: el de esa
                                           pestana o, sin id, el ultimo
    POST /api/micorreo/tomar | resultado -> (extension) lo toma / informa como quedo
    GET  /api/micorreo/encargo?id=      -> (interfaz) en que quedo un envio pedido en modo navegador
    POST /api/micorreo/cancelar         -> (interfaz) descarta un envio que nadie tomo
    GET  /api/pedidos                   -> pedidos pendientes de pedidosv2 (pedidos.py, solo lectura)
    GET  /api/pedido?id=                -> un pedido (datos frescos del cliente)
    POST /api/pedidos/login             -> {"email", "password"} de pedidosv2
    POST /api/pedidos/salir             -> borra la sesion de pedidosv2
    POST /api/correo/login              -> inicia sesion en MiCorreo: {"email", "password"} (se guardan en
                                           .env si el sitio los acepta) o {} para usar la cuenta guardada;
                                           409 "otra_sesion" si esta abierta en otro lado ("forzar" la cierra)
    POST /api/correo/salir              -> cierra la sesion de MiCorreo (no vuelve a entrar sola)
    POST /api/latido | /api/adios       -> la ventana sigue abierta / se cerro (la app instalada
                                           se apaga sola cuando no quedan ventanas)

Uso:
    ..\Correo\venv\Scripts\python.exe servidor.py [puerto]     (o Cotizador.bat)

Puerto 8613 para convivir con los cotizadores individuales (8611 y 8612).
"""

import json
import os
import re
import subprocess
import sys
import threading
import time
import uuid
import webbrowser
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

BASE_DIR = Path(__file__).resolve().parent
CORREO_DIR = BASE_DIR.parent / "Correo"
VIACARGO_DIR = BASE_DIR.parent / "ViaCargo"
FLECHA_DIR = BASE_DIR.parent / "Flecha Carga"
for d in (CORREO_DIR, VIACARGO_DIR):
    if str(d) not in sys.path:
        sys.path.insert(0, str(d))
# Al final: "Flecha Carga" tiene su propio servidor.py; de ahi solo interesa flechacarga.py.
if str(FLECHA_DIR) not in sys.path:
    sys.path.append(str(FLECHA_DIR))

# cotizador/auth/sucursales del Correo usan rutas relativas (.env, auth_state.json,
# browser_profile/, sucursales.json): el proceso trabaja con cwd = ../Correo, o con la
# carpeta de datos del usuario cuando corre como app instalada (COTIZADOR_DATOS, ver ../Instalador).
DATOS_DIR = Path(os.environ.get("COTIZADOR_DATOS") or CORREO_DIR)
os.chdir(DATOS_DIR)

import auth as correo_auth  # noqa: E402
import tarifas as correo_tarifas  # noqa: E402
import devoluciones  # noqa: E402
from cotizador import ENVIO_CLA_URL, _fmt_entero, _fmt_peso, cotizar as cotizar_correo  # noqa: E402
from sucursales import cargar_sucursales, detalle_sucursal  # noqa: E402
from viacargo import (  # noqa: E402
    agencias_en,
    cargar_agencias,
    cargar_localidades,
    cotizar as cotizar_viacargo,
    descargar_agencias,
    limites_valor_declarado,
)
from destinos import PROVINCIAS, actualizar_catalogos, cargar_destinos, normalizar  # noqa: E402
import flechacarga  # noqa: E402
import pedidos  # noqa: E402

HOST = "127.0.0.1"
PORT = 8613
# Sin latidos durante LATIDO_LIMITE segundos la app instalada se cierra. Es largo porque el navegador
# espacia los timers de las ventanas minimizadas a uno por minuto.
LATIDO_LIMITE = 150

# El Correo se cotiza con un navegador que comparte auth_state.json: de a uno.
_lock_correo = threading.Lock()
# Las descargas de catalogos escriben en disco: de a una.
_lock_catalogos = threading.Lock()

# Ultima senal de vida de la interfaz (/api/latido). La app instalada lo vigila para cerrarse.
ultimo_latido = time.time()

# Extension de Brave/Chrome que completa envioCla en el navegador del usuario (con sus cuentas).
# La app instalada la copia a la carpeta de datos (ver ../Instalador/app.py).
EXTENSION_DIR = BASE_DIR / "extension-micorreo"
# Envios pedidos en modo "navegador": la extension los toma desde MiCorreo. Solo en memoria.
ENCARGO_VIGENCIA = 15 * 60
_encargos = {}
_lock_encargos = threading.Lock()
# Ultima vez que la extension pregunto por envios (para mostrar en Configuracion si esta instalada).
extension_contacto = None

ESTATICOS = {
    "/index.html": BASE_DIR / "index.html",
    "/icono.png": BASE_DIR / "icono.png",
    "/logo-correo.png": CORREO_DIR / "logo-correo.png",
    "/logo-viacargo.png": VIACARGO_DIR / "logo-viacargo.png",
    # El logo original de Flecha Carga es blanco (para fondo azul): en general va la version para
    # fondo claro; el original para la tarjeta oscura y el icono cuadrado para la ficha.
    "/logo-flechacarga.png": FLECHA_DIR / "logo-flechacarga-claro.png",
    "/logo-flechacarga-blanco.png": FLECHA_DIR / "logo-flechacarga.png",
    "/logo-flechacarga-icono.png": FLECHA_DIR / "logo-flechacarga-icono.png",
}


def _numero(x, nombre: str) -> float:
    try:
        return float(str(x).strip().replace(",", "."))
    except (TypeError, ValueError):
        raise ValueError(f"{nombre} invalido: {x!r}")


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(BASE_DIR), **kwargs)

    def log_message(self, fmt, *args):
        if "/api/" in (args[0] if args else ""):
            super().log_message(fmt, *args)

    # ---------- GET ----------

    def do_GET(self):
        url = urlparse(self.path)
        ruta, query = url.path, parse_qs(url.query)
        if ruta in ("/", ""):
            ruta = "/index.html"
        if ruta in ESTATICOS:
            self._archivo(ESTATICOS[ruta])
            return
        if ruta == "/api/estado":
            self._json(HTTPStatus.OK, self._estado())
            return
        if ruta == "/api/correo/tarifas":  # aparte de /api/estado, que puede esperar a Via Cargo
            self._json(HTTPStatus.OK, correo_tarifas.estado())
            return
        if ruta == "/api/devolucion/estado":
            self._json(HTTPStatus.OK, devoluciones.estado())
            return
        if ruta == "/api/devolucion/sucursales":
            self._json(HTTPStatus.OK, devoluciones.sucursales_despacho(normalizar((query.get("provincia") or [""])[0])))
            return
        if ruta == "/api/devolucion/clientes":
            self._pedidos(lambda: {"clientes": pedidos.listar_clientes("actualizar" in query)}, "los clientes")
            return
        if ruta == "/api/devolucion/productos":
            self._pedidos(lambda: {"productos": pedidos.listar_productos("actualizar" in query)}, "los productos")
            return
        if ruta == "/api/destinos":
            with _lock_catalogos:
                self._json(HTTPStatus.OK, cargar_destinos())
            return
        if ruta == "/api/sucursales":
            prov = normalizar((query.get("provincia") or [""])[0])
            datos = cargar_sucursales() or {}
            lista = [{"codigo": s["codigo"], "nombre": s["nombre"], "cp": s["cp"]}
                     for s in (datos.get("provincias") or {}).get(prov, []) if s.get("HABILITADA") != "N"]
            self._json(HTTPStatus.OK, {"provincia": prov, "sucursales": lista})
            return
        if ruta == "/api/sucursal":
            codigo = (query.get("codigo") or [""])[0].strip()
            if not codigo:
                self._json(HTTPStatus.BAD_REQUEST, {"error": "falta el parametro codigo"})
                return
            try:
                self._json(HTTPStatus.OK, detalle_sucursal(codigo))
            except ValueError as e:
                self._json(HTTPStatus.NOT_FOUND, {"error": str(e)})
            except Exception as e:
                self._json(HTTPStatus.BAD_GATEWAY, {"error": f"No se pudo consultar la sucursal: {e}"})
            return
        if ruta == "/api/agencias":
            cp = (query.get("cp") or [""])[0].strip()
            localidad = (query.get("localidad") or [""])[0].strip()
            try:
                lista = agencias_en(cp, localidad) if (cp or localidad) else cargar_agencias()["agencias"]
            except Exception as e:
                self._json(HTTPStatus.BAD_GATEWAY, {"error": f"No se pudo cargar el listado de agencias: {e}"})
                return
            lista = sorted(lista, key=lambda a: (not a.get("recibe_encomiendas"), a.get("nombre", "")))
            self._json(HTTPStatus.OK, {"agencias": lista})
            return
        if ruta == "/api/limites":
            self._json(HTTPStatus.OK, limites_valor_declarado())
            return
        if ruta == "/api/micorreo/pendiente":
            self._micorreo_pendiente((query.get("version") or [""])[0], (query.get("id") or [""])[0])
            return
        if ruta == "/api/micorreo/encargo":
            with _lock_encargos:
                e = _encargos.get((query.get("id") or [""])[0])
                vista = {k: e[k] for k in ("estado", "visto", "mensaje", "avisos")} if e else None
            if vista is None:
                self._json(HTTPStatus.NOT_FOUND, {"error": "envio desconocido"})
            else:
                self._json(HTTPStatus.OK, vista)
            return
        if ruta == "/api/pedidos":
            self._pedidos(lambda: {"pedidos": pedidos.listar_pendientes(), **pedidos.estado()})
            return
        if ruta == "/api/pedido":
            pid = (query.get("id") or [""])[0].strip()
            self._pedidos(lambda: pedidos.obtener(pid))
            return
        self._json(HTTPStatus.NOT_FOUND, {"error": "no encontrado"})

    def _pedidos(self, fn, que="los pedidos"):
        try:
            self._json(HTTPStatus.OK, fn())
        except pedidos.SinSesion as e:
            self._json(HTTPStatus.UNAUTHORIZED, {"error": str(e), "sin_sesion": True})
        except ValueError as e:
            self._json(HTTPStatus.BAD_REQUEST, {"error": str(e)})
        except LookupError as e:
            self._json(HTTPStatus.NOT_FOUND, {"error": str(e)})
        except Exception as e:
            self._json(HTTPStatus.BAD_GATEWAY, {"error": f"No se pudieron leer {que}: {e}"})

    def _estado(self):
        sesion = correo_auth.STATE_FILE
        edad = time.time() - sesion.stat().st_mtime if sesion.exists() else None
        sucursales = cargar_sucursales() or {}
        try:
            localidades = cargar_localidades()
        except Exception:
            localidades = {}
        try:
            agencias = cargar_agencias()
        except Exception:
            agencias = {}
        try:
            tarifas = flechacarga.cargar_tarifas()
        except Exception:
            tarifas = {}
        try:
            puntos = flechacarga.cargar_sucursales()
        except Exception:
            puntos = {}
        return {
            "flecha": {
                "destinos": len(tarifas.get("destinos") or []),
                "tarifario": tarifas.get("fuente") or "",
                "tarifario_actualizado": tarifas.get("actualizado"),
                "puntos": len(puntos.get("sucursales") or []),
                "puntos_actualizado": puntos.get("actualizado"),
            },
            "correo": {
                "credenciales": bool(os.environ.get("MICORREO_EMAIL") and os.environ.get("MICORREO_PASSWORD")),
                "email": os.environ.get("MICORREO_EMAIL") or "",
                "sesion_guardada": sesion.exists(),
                "sesion_fresca": correo_auth._session_is_fresh(),
                "sesion_cerrada": correo_auth.CERRADA_FILE.exists(),
                "tarifas": correo_tarifas.estado(),
                "sesion_minutos": round(edad / 60) if edad is not None else None,
                "sucursales": sucursales.get("total"),
                "sucursales_actualizado": sucursales.get("actualizado"),
            },
            "viacargo": {
                "localidades": localidades.get("cantidad"),
                "localidades_actualizado": localidades.get("actualizado"),
                "agencias": agencias.get("cantidad"),
                "agencias_actualizado": agencias.get("actualizado"),
                "limites": limites_valor_declarado(),
            },
            "provincias": PROVINCIAS,
            "ocupado_correo": _lock_correo.locked(),
            "pedidos": pedidos.estado(),
            "extension": extension_contacto and {**extension_contacto, "hace_segundos": round(time.time() - extension_contacto["cuando"])},
            "extension_carpeta": str(EXTENSION_DIR),
            "extension_version": _version_extension(),
        }

    # ---------- POST ----------

    def do_POST(self):
        global ultimo_latido
        ruta = urlparse(self.path).path
        if ruta in ("/api/latido", "/api/adios"):
            # Al cerrar la ventana llega "adios": se adelanta el reloj para que la app se apague
            # en unos segundos salvo que vuelva un latido (recarga o segunda ventana).
            ultimo_latido = time.time() - (LATIDO_LIMITE - 8 if ruta == "/api/adios" else 0)
            self._json(HTTPStatus.OK, {"ok": True})
            return
        datos = self._leer_json()
        if datos is None:
            self._json(HTTPStatus.BAD_REQUEST, {"error": "JSON invalido"})
            return
        if ruta == "/api/correo/cotizar":
            self._correo_cotizar(datos)
        elif ruta == "/api/devolucion/pedidos":  # por POST: el email no queda en el registro
            self._pedidos(lambda: {"pedidos": pedidos.pedidos_de_cliente(datos.get("email"))})
        elif ruta == "/api/devolucion/domicilio":
            self._devolucion_domicilio(datos)
        elif ruta == "/api/devolucion/cotizar":
            self._devolucion_cotizar(datos)
        elif ruta == "/api/correo/tarifas":
            self._correo_tarifas()
        elif ruta == "/api/viacargo/cotizar":
            self._viacargo_cotizar(datos)
        elif ruta == "/api/flecha/cotizar":
            self._flecha_cotizar(datos)
        elif ruta == "/api/flecha/tarifario":
            self._flecha_tarifario(datos)
        elif ruta == "/api/correo/abrir":
            self._correo_abrir(datos)
        elif ruta == "/api/destinos/actualizar":
            self._actualizar(datos)
        elif ruta == "/api/pedidos/login":
            self._pedidos(lambda: pedidos.iniciar_sesion(datos.get("email"), datos.get("password")))
        elif ruta == "/api/pedidos/salir":
            pedidos.cerrar_sesion()
            self._json(HTTPStatus.OK, pedidos.estado())
        elif ruta == "/api/correo/login":
            self._correo_login(datos)
        elif ruta == "/api/correo/salir":
            with _lock_correo:
                confirmada = correo_auth.cerrar_sesion()
            self._json(HTTPStatus.OK, {"ok": True, "confirmada": confirmada})
        elif ruta in ("/api/micorreo/tomar", "/api/micorreo/resultado", "/api/micorreo/cancelar"):
            self._micorreo_encargo(ruta.rsplit("/", 1)[1], datos)
        else:
            self._json(HTTPStatus.NOT_FOUND, {"error": "no encontrado"})

    def _params_paquete(self, datos):
        return dict(
            peso_kg=_numero(datos["peso"], "peso"),
            largo_cm=_numero(datos["largo"], "largo"),
            ancho_cm=_numero(datos["ancho"], "ancho"),
            alto_cm=_numero(datos["alto"], "alto"),
            valor=_numero(datos["valor"], "valor"),
        )

    def _correo_cotizar(self, datos):
        try:
            params = dict(
                provincia=normalizar(datos["provincia"]),
                tipo_entrega=datos.get("entrega", "domicilio"),
                cp=(str(datos.get("cp") or "").strip() or None),
                sucursal_destino=(str(datos.get("sucursal_destino") or "").strip() or None),
                sucursal_origen=(str(datos.get("sucursal_origen") or "").strip() or None),
                **self._params_paquete(datos),
            )
            if params["provincia"] not in PROVINCIAS:
                raise ValueError(f"provincia desconocida: {params['provincia']}")
        except (KeyError, TypeError, ValueError) as e:
            self._json(HTTPStatus.BAD_REQUEST, {"error": f"Parametros invalidos: {e}"})
            return
        inicio = time.time()
        # Fuera del lock: un login o una consulta con navegador en curso no demoran estas.
        resultado = self._correo_sin_navegador(params)
        if resultado is not None:
            resultado["_segundos"] = round(time.time() - inicio, 1)
            self._json(HTTPStatus.OK, resultado)
            return
        with _lock_correo:
            espera = time.time() - inicio
            try:
                resultado = cotizar_correo(**params)
            except (RuntimeError, ValueError) as e:
                self._json(HTTPStatus.BAD_GATEWAY, {"error": str(e)})
                return
            except Exception as e:  # Playwright / red
                self._json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": f"{type(e).__name__}: {e}"})
                return
        resultado["_segundos"] = round(time.time() - inicio, 1)
        resultado["_espera"] = round(espera, 1)
        self._json(HTTPStatus.OK, resultado)

    def _correo_sin_navegador(self, params):
        """Precio en vivo por HTTP o, si no se puede, con la tabla guardada. None: hace falta el navegador."""
        if params["tipo_entrega"] != "sucursal" or not params["sucursal_destino"]:
            return None
        envio = {k: v for k, v in params.items() if k not in ("provincia", "tipo_entrega", "cp")}
        try:
            return correo_tarifas.cotizar_directo(**envio)
        except correo_tarifas.SinSesion:
            pass
        except correo_tarifas.SinTarifa as e:  # el sitio contesto que no: la tabla no lo puede saber mejor
            print(f"[tarifas] {e}")
            return None
        except Exception as e:  # sitio caido o lento, o cambio alguna respuesta
            print(f"[tarifas] consulta directa: {type(e).__name__}: {e}")
        try:
            return correo_tarifas.cotizar_tabla(**envio)
        except correo_tarifas.SinTarifa as e:
            print(f"[tarifas] {e}")
            return None

    def _devolucion_domicilio(self, datos):
        try:
            devoluciones.guardar_domicilio(datos)
        except ValueError as e:
            self._json(HTTPStatus.BAD_REQUEST, {"error": str(e)})
            return
        if devoluciones.cargar_tabla() is None:
            devoluciones.actualizar_en_fondo(forzar=True)
        self._json(HTTPStatus.OK, devoluciones.estado())

    def _devolucion_cotizar(self, datos):
        # Mismo orden que los envios: en vivo, tabla guardada y, si no alcanza, el navegador.
        try:
            envio = dict(sucursal_origen=str(datos["sucursal_origen"]).strip().upper(), **self._params_paquete(datos))
            if not envio["sucursal_origen"]:
                raise ValueError("falta la sucursal donde despacha el cliente")
        except (KeyError, TypeError, ValueError) as e:
            self._json(HTTPStatus.BAD_REQUEST, {"error": f"Parametros invalidos: {e}"})
            return
        dom = devoluciones.domicilio()
        if dom is None:
            self._json(HTTPStatus.CONFLICT, {"error": "Falta cargar el domicilio que recibe las devoluciones.", "sin_domicilio": True})
            return
        inicio = time.time()
        resultado = None
        try:
            resultado = devoluciones.cotizar_directo(**envio)
        except correo_tarifas.SinTarifa as e:
            print(f"[devoluciones] {e}")
        except Exception as e:
            if not isinstance(e, correo_tarifas.SinSesion):
                print(f"[devoluciones] consulta directa: {type(e).__name__}: {e}")
            try:
                resultado = devoluciones.cotizar_tabla(**envio)
            except correo_tarifas.SinTarifa as e2:
                print(f"[devoluciones] {e2}")
        if resultado is None:
            with _lock_correo:
                try:
                    resultado = cotizar_correo(provincia=dom["provincia"], cp=dom["cp"], tipo_entrega="domicilio", **envio)
                except (RuntimeError, ValueError) as e:
                    self._json(HTTPStatus.BAD_GATEWAY, {"error": str(e)})
                    return
                except Exception as e:  # Playwright / red
                    self._json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": f"{type(e).__name__}: {e}"})
                    return
        if not resultado.get("clasico"):
            self._json(HTTPStatus.BAD_GATEWAY, {"error": "MiCorreo no ofrece Paq.ar Clásico para esa devolución."})
            return
        resultado["_segundos"] = round(time.time() - inicio, 1)
        self._json(HTTPStatus.OK, resultado)

    def _correo_tarifas(self):
        try:
            correo_tarifas.Sesion(presupuesto=10)
        except correo_tarifas.SinSesion as e:
            self._json(HTTPStatus.CONFLICT, {"error": str(e), "sin_sesion": True})
            return
        except Exception:
            self._json(HTTPStatus.BAD_GATEWAY, {"error": "MiCorreo no responde en este momento. Probá más tarde."})
            return
        correo_tarifas.actualizar_en_fondo(forzar=True)
        self._json(HTTPStatus.OK, {"ok": True, "tarifas": correo_tarifas.estado()})

    def _viacargo_cotizar(self, datos):
        try:
            params = dict(
                cp_origen=str(datos["origen"]).strip(),
                cp_destino=str(datos["destino"]).strip(),
                pago=str(datos.get("pago") or "P"),
                bultos=int(datos.get("bultos") or 1),
                **self._params_paquete(datos),
            )
        except (KeyError, TypeError, ValueError) as e:
            self._json(HTTPStatus.BAD_REQUEST, {"error": f"Parametros invalidos: {e}"})
            return
        inicio = time.time()
        try:
            resultado = cotizar_viacargo(**params)
        except ValueError as e:
            self._json(HTTPStatus.BAD_REQUEST, {"error": str(e)})
            return
        except RuntimeError as e:
            self._json(HTTPStatus.BAD_GATEWAY, {"error": str(e)})
            return
        except Exception as e:
            self._json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": f"{type(e).__name__}: {e}"})
            return
        resultado["_segundos"] = round(time.time() - inicio, 1)
        self._json(HTTPStatus.OK, resultado)

    def _flecha_cotizar(self, datos):
        # La tarifa sale del CP de destino (destinos.json -> flechacarga): Punto Flecha a Punto Flecha.
        cp = str(datos.get("cp") or "").strip()
        with _lock_catalogos:
            destino = next((d for d in cargar_destinos()["destinos"] if d["cp"] == cp), None)
        cob = destino and destino.get("flechacarga")
        if not cob:
            self._json(HTTPStatus.BAD_REQUEST, {"error": f"Flecha Carga no tiene sucursal para retirar en el CP {cp}."})
            return
        try:
            factor = _numero(datos.get("factor_vol") or 0, "factor")
            resultado = flechacarga.cotizar(
                flechacarga.resolver_destino(cob["etiqueta"]),
                peso_kg=_numero(datos["peso"], "peso"),
                largo_cm=_numero(datos.get("largo") or 0, "largo"),
                ancho_cm=_numero(datos.get("ancho") or 0, "ancho"),
                alto_cm=_numero(datos.get("alto") or 0, "alto"),
                seguro=_numero(datos.get("seguro") or 0, "seguro"),
                factor_vol=factor if factor > 0 else None,
            )
        except (KeyError, TypeError, ValueError) as e:
            self._json(HTTPStatus.BAD_REQUEST, {"error": f"Parametros invalidos: {e}"})
            return
        resultado["puntos"] = flechacarga.puntos_por_indice(cob["puntos"])
        resultado["tarifa_general"] = cob["general"]
        try:
            resultado["tarifario"] = flechacarga.cargar_tarifas().get("fuente") or ""
        except Exception:
            pass
        self._json(HTTPStatus.OK, resultado)

    def _flecha_tarifario(self, datos):
        texto = str(datos.get("texto") or "")
        try:
            with _lock_catalogos:
                t = flechacarga.importar_tarifario(texto=texto, nombre_fuente=str(datos.get("nombre") or "tarifario.csv"))
                cargar_destinos(forzar=True)
        except ValueError as e:
            self._json(HTTPStatus.BAD_REQUEST, {"error": str(e)})
            return
        self._json(HTTPStatus.OK, {"ok": True, "destinos": len(t["destinos"]), "fuente": t["fuente"]})

    def _correo_abrir(self, datos):
        if datos.get("devolucion"):
            # El destino lo pone el servidor: es siempre el domicilio guardado.
            dom = devoluciones.domicilio()
            if dom is None or not datos.get("sucursal_origen"):
                self._json(HTTPStatus.BAD_REQUEST, {"error": "Falta el domicilio de devoluciones o la sucursal de origen."})
                return
            datos = {**datos, "entrega": "domicilio", "provincia": dom["provincia"], "cp": dom["cp"],
                     "sucursal_destino": "", "destinatario": dom}
        if datos.get("modo") != "ventana":
            self._correo_abrir_navegador(datos)
            return
        if correo_auth.CERRADA_FILE.exists():  # el proceso aparte no tiene como avisarlo
            self._json(HTTPStatus.CONFLICT, {"error": str(correo_auth.SesionCerrada())})
            return
        # Modo ventana, igual que el cotizador del Correo: proceso aparte para que la ventana
        # visible no bloquee al servidor (queda abierta hasta que el usuario la cierra).
        try:
            p = self._params_paquete(datos)
            args = [
                sys.executable, str(CORREO_DIR / "cotizador.py"), "--abrir",
                "--provincia", normalizar(datos["provincia"]),
                "--entrega", str(datos.get("entrega", "domicilio")),
                "--peso", str(p["peso_kg"]), "--largo", str(p["largo_cm"]), "--ancho", str(p["ancho_cm"]),
                "--alto", str(p["alto_cm"]), "--valor", str(p["valor"]),
            ]
            if datos.get("cp"):
                args += ["--cp", str(datos["cp"]).strip()]
            if datos.get("sucursal_destino"):
                args += ["--sucursal-destino", str(datos["sucursal_destino"]).strip()]
            if datos.get("sucursal_origen"):
                args += ["--sucursal-origen", str(datos["sucursal_origen"]).strip()]
            # Destinatario del pedido asignado (opcional): MiCorreo lo deja completo.
            dest = datos.get("destinatario") or {}
            for clave, flag in (("nombre", "--dest-nombre"), ("email", "--dest-email"), ("cod_area", "--dest-cod-area"),
                                ("celular", "--dest-celular"), ("nro_orden", "--nro-orden"),
                                ("localidad", "--dest-localidad"), ("direccion", "--dest-direccion"),
                                ("observaciones", "--dest-observaciones")):
                valor = str(dest.get(clave) or "").strip()
                if valor:
                    args += [flag, valor]
        except (KeyError, TypeError, ValueError) as e:
            self._json(HTTPStatus.BAD_REQUEST, {"error": f"Parametros invalidos: {e}"})
            return
        flags = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0) | getattr(subprocess, "DETACHED_PROCESS", 0)
        try:
            # cwd = carpeta de trabajo (../Correo o, en la app instalada, la de datos: ahi no existe ../Correo).
            subprocess.Popen(args, cwd=str(DATOS_DIR), creationflags=flags, stdin=subprocess.DEVNULL,
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, close_fds=True)
        except OSError as e:
            self._json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": f"No se pudo iniciar el navegador de MiCorreo: {e}"})
            return
        self._json(HTTPStatus.OK, {"ok": True})

    def _correo_abrir_navegador(self, datos):
        # Modo navegador: se guarda el envio y se abre envioCla en el Brave del usuario, con sus
        # cuentas (Mercado Pago, etc.). extension-micorreo lo toma y completa el formulario con los
        # mismos pasos que cotizador._completar_formulario. Sin extension, el envio vence solo.
        try:
            p = self._params_paquete(datos)
            entrega = str(datos.get("entrega") or "sucursal")
            if entrega not in ("sucursal", "domicilio"):
                raise ValueError(f"entrega desconocida: {entrega}")
            dest = datos.get("destinatario") or {}
            encargo = {
                "provincia": normalizar(datos["provincia"]),
                "entrega": entrega,
                "cp": str(datos.get("cp") or "").strip(),
                "sucursal_destino": str(datos.get("sucursal_destino") or "").strip(),
                "sucursal_origen": str(datos.get("sucursal_origen") or "").strip(),
                "largo": _fmt_entero(p["largo_cm"]), "ancho": _fmt_entero(p["ancho_cm"]), "alto": _fmt_entero(p["alto_cm"]),
                "peso": _fmt_peso(p["peso_kg"]), "valor": _fmt_entero(p["valor"]),
                "destinatario": {k: str(dest.get(k) or "").strip()
                                 for k in ("nombre", "email", "cod_area", "celular", "nro_orden",
                                           "localidad", "direccion", "observaciones") if dest.get(k)},
                "devolucion": bool(datos.get("devolucion")),
            }
        except (KeyError, TypeError, ValueError) as e:
            self._json(HTTPStatus.BAD_REQUEST, {"error": f"Parametros invalidos: {e}"})
            return
        lugar = encargo["sucursal_destino"] or f"CP {encargo['cp']}"
        if encargo["destinatario"].get("nombre"):
            lugar = f"{encargo['destinatario']['nombre']} · {lugar}"
        if encargo["devolucion"]:
            lugar = f"Devolución desde {datos.get('sucursal_nombre') or encargo['sucursal_origen']}"
        resumen = f"{lugar} · {encargo['largo']}×{encargo['ancho']}×{encargo['alto']} cm · {encargo['peso']} kg"
        id_ = uuid.uuid4().hex[:12]
        with _lock_encargos:
            ahora = time.time()
            # Puede haber varios esperando: cada pestana toma el suyo por el id de la URL. Solo se reemplaza
            # uno identico (doble clic o reintento), para no cargar dos veces el mismo envio.
            for e in _encargos.values():
                if e["estado"] == "esperando" and e["datos"] == {"id": e["id"], **encargo}:
                    e["estado"] = "reemplazado"
            for k in [k for k, e in _encargos.items() if ahora - e["creado"] > ENCARGO_VIGENCIA]:
                del _encargos[k]
            _encargos[id_] = {"id": id_, "datos": {"id": id_, **encargo}, "resumen": resumen, "creado": ahora,
                              "estado": "esperando", "visto": False, "mensaje": "", "avisos": []}
        try:
            _abrir_navegador_usuario(f"{ENVIO_CLA_URL}#cotizador={id_}")
        except OSError as e:
            self._json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": f"No se pudo abrir el navegador: {e}"})
            return
        self._json(HTTPStatus.OK, {"ok": True, "id": id_})

    def _micorreo_pendiente(self, version, id_):
        global extension_contacto
        extension_contacto = {"version": version, "cuando": time.time()}
        with _lock_encargos:
            ahora = time.time()
            vivos = [e for e in _encargos.values() if e["estado"] == "esperando" and ahora - e["creado"] < ENCARGO_VIGENCIA
                     and (not id_ or e["id"] == id_)]
            ultimo = max(vivos, key=lambda e: e["creado"], default=None)
            if ultimo:
                ultimo["visto"] = True
                if ultimo["datos"]["devolucion"] and [int(n) for n in re.findall(r"\d+", version)] < [1, 2]:
                    # Las anteriores no saben elegir un origen de otra provincia: dejarian el nuestro.
                    ultimo.update(estado="error", mensaje="Brave todavía usa la versión anterior de la extensión. Cerrá Brave por completo, abrilo y volvé a intentar.")
                    ultimo = None
        self._json(HTTPStatus.OK, {"encargo": {"id": ultimo["id"], "resumen": ultimo["resumen"]} if ultimo else None})

    def _micorreo_encargo(self, accion, datos):
        with _lock_encargos:
            e = _encargos.get(str(datos.get("id") or ""))
            if e is None:
                self._json(HTTPStatus.NOT_FOUND, {"error": "envio desconocido"})
            elif accion == "tomar":
                if e["estado"] != "esperando" or time.time() - e["creado"] > ENCARGO_VIGENCIA:
                    self._json(HTTPStatus.CONFLICT, {"error": "ese envio ya no esta disponible"})
                else:
                    e["estado"] = "tomado"
                    self._json(HTTPStatus.OK, {"encargo": e["datos"]})
            elif accion == "resultado":
                e["estado"] = "listo" if datos.get("ok") else "error"
                e["mensaje"] = str(datos.get("mensaje") or "")
                e["avisos"] = [str(a) for a in (datos.get("avisos") or [])]
                self._json(HTTPStatus.OK, {"ok": True})
            else:  # cancelar
                if e["estado"] == "esperando":
                    e["estado"] = "cancelado"
                self._json(HTTPStatus.OK, {"ok": True})

    def _correo_login(self, datos):
        # Puede tardar: si el recaptcha rechaza el login automatico, queda una ventana abierta para
        # entrar a mano (auth.ESPERA_MANUAL_SEGUNDOS). La cuenta se guarda en el .env de la carpeta de
        # trabajo (el mismo que lee auth.py) recien cuando entro: con datos mal escritos, sigue la anterior.
        guardado = os.environ.get("MICORREO_EMAIL") or ""
        email = str(datos.get("email") or "").strip() or guardado
        password = str(datos.get("password") or "")
        if not password and email == guardado:
            password = os.environ.get("MICORREO_PASSWORD") or ""
        if not email or not password:
            self._json(HTTPStatus.BAD_REQUEST, {"error": "Falta el email o la contraseña."})
            return
        if "\n" in email + password or '"' in email + password:
            self._json(HTTPStatus.BAD_REQUEST, {"error": "El email o la contraseña tienen caracteres no admitidos."})
            return
        with _lock_correo:
            try:
                correo_auth.login_and_save_state(email=email, password=password, forzar=bool(datos.get("forzar")))
            except correo_auth.OtraSesionActiva as e:
                self._json(HTTPStatus.CONFLICT, {"error": str(e), "otra_sesion": True})
                return
            except RuntimeError as e:
                self._json(HTTPStatus.BAD_GATEWAY, {"error": str(e)})
                return
            except Exception as e:  # Playwright: sin internet o ventana cerrada antes de entrar
                print(f"login de MiCorreo: {type(e).__name__}: {e}")
                self._json(HTTPStatus.BAD_GATEWAY, {"error": "No se llegó a iniciar sesión: se cerró la ventana o MiCorreo no respondió."})
                return
            if (email, password) != (guardado, os.environ.get("MICORREO_PASSWORD")):
                Path(".env").write_text(f'MICORREO_EMAIL="{email}"\nMICORREO_PASSWORD="{password}"\n', encoding="utf-8")
                os.environ["MICORREO_EMAIL"], os.environ["MICORREO_PASSWORD"] = email, password
        correo_tarifas.actualizar_en_fondo(forzar=True)
        self._json(HTTPStatus.OK, {"ok": True, "email": email})

    def _actualizar(self, datos):
        cual = str(datos.get("catalogo") or "todos")
        if cual not in ("todos", "localidades", "sucursales", "agencias", "puntos_flecha"):
            self._json(HTTPStatus.BAD_REQUEST, {"error": "catalogo desconocido"})
            return
        try:
            with _lock_catalogos:
                hecho = {}
                if cual in ("todos", "puntos_flecha"):
                    # Tambien deja al dia la copia de pedidosv2 ("Sucursales disponibles"), si esta en esta PC.
                    hecho["puntos_flecha"] = len(flechacarga.descargar_sucursales()["sucursales"])
                if cual == "puntos_flecha":
                    hecho["destinos"] = cargar_destinos(forzar=True)["cantidad"]
                if cual in ("todos", "agencias"):
                    hecho["agencias"] = descargar_agencias()["cantidad"]
                if cual not in ("agencias", "puntos_flecha"):
                    # Las sucursales del Correo se bajan con el navegador (requiere sesion).
                    if cual in ("todos", "sucursales"):
                        with _lock_correo:
                            hecho.update(actualizar_catalogos(cual))
                    else:
                        hecho.update(actualizar_catalogos(cual))
        except Exception as e:
            self._json(HTTPStatus.BAD_GATEWAY, {"error": f"No se pudo actualizar ({cual}): {e}"})
            return
        self._json(HTTPStatus.OK, {"ok": True, "actualizado": hecho})

    # ---------- utilidades ----------

    def _archivo(self, path: Path):
        if not path.exists():
            self._json(HTTPStatus.NOT_FOUND, {"error": f"falta {path.name}"})
            return
        tipo = "text/html; charset=utf-8" if path.suffix == ".html" else "image/png"
        cuerpo = path.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(cuerpo)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(cuerpo)

    def _leer_json(self):
        try:
            largo = int(self.headers.get("Content-Length", 0))
            return json.loads(self.rfile.read(largo) or b"{}")
        except (ValueError, json.JSONDecodeError):
            return None

    def _json(self, status, payload):
        cuerpo = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(cuerpo)))
        self.end_headers()
        self.wfile.write(cuerpo)


def _version_extension() -> str:
    # La que trae este cotizador: si la que respondio desde Brave es otra, falta reiniciar Brave.
    try:
        return json.loads((EXTENSION_DIR / "manifest.json").read_text(encoding="utf-8"))["version"]
    except (OSError, ValueError, KeyError):
        return ""


def _abrir_navegador_usuario(url):
    # Brave si esta instalado (el navegador de trabajo, con las cuentas abiertas); si no, el predeterminado.
    # Con Brave abierto, el proceso nuevo solo le pasa la URL y termina: se abre como pestana.
    brave = next((r for r in correo_auth.BRAVE_RUTAS if r.is_file()), None)
    if brave is None:
        webbrowser.open(url)
        return
    flags = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0) | getattr(subprocess, "DETACHED_PROCESS", 0)
    subprocess.Popen([str(brave), url], creationflags=flags, stdin=subprocess.DEVNULL,
                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, close_fds=True)


def main():
    numeros = [a for a in sys.argv[1:] if a.isdigit()]
    puerto = int(numeros[0]) if numeros else PORT
    server = ThreadingHTTPServer((HOST, puerto), Handler)
    url = f"http://{HOST}:{puerto}/"
    print(f"Comparador de envios disponible en {url}  (Ctrl+C para detener)")
    if "--sin-navegador" not in sys.argv:
        threading.Timer(0.5, webbrowser.open, args=(url,)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
