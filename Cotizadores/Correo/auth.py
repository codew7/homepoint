"""
Login automatico contra MiCorreo usando credenciales guardadas en .env
(MICORREO_EMAIL / MICORREO_PASSWORD).

El login esta protegido con reCAPTCHA v3 (invisible, basado en un score de
"que tan humano parece" el navegador). Para maximizar ese score:
- se usa un perfil de navegador persistente (browser_profile/), asi las
  cookies de Google se acumulan entre corridas;
- se usa Brave (o Chrome/Edge) real si esta instalado, en vez del Chromium de Playwright;
- se oculta la bandera navigator.webdriver y se tipea con demoras humanas;
- si el recaptcha rechaza, se reintenta varias veces (el rechazo suele ser
  intermitente: el primer intento falla y el segundo pasa).

Si aun asi todos los reintentos fallan y el navegador es visible, se deja la
ventana abierta para que completes el login a mano una vez; el resto del
flujo sigue solo.

Uso:
    from auth import ensure_logged_in
    ensure_logged_in()  # crea/renueva auth_state.json si hace falta

MiCorreo admite una sola sesion por cuenta: con otra abierta, el login responde 409
AnotherSessionActive, y si se insiste el portal entra igual (force) y desplaza a la
otra. Por eso cerrar_sesion() la cierra tambien en el sitio, para dejar la cuenta libre.

cerrar_sesion() deja ademas la marca CERRADA_FILE: mientras exista, ensure_logged_in()
no vuelve a entrar sola (lanza SesionCerrada). La marca se va con el proximo
login_and_save_state() que termine bien.
"""

import json
import os
import random
import re
import time
from pathlib import Path

from dotenv import load_dotenv
from playwright.sync_api import sync_playwright

load_dotenv()

LANDING_URL = "https://micorreo.correoargentino.com.ar/landing"
CLASICO_URL = "https://www.correoargentino.com.ar/MiCorreo/public/envioCla"
API_BASE = "https://api.correoargentino.com.ar/ed/v2"
STATE_FILE = Path("auth_state.json")
PROFILE_DIR = Path("browser_profile")
CERRADA_FILE = Path("sesion_cerrada")  # el usuario cerro la sesion a proposito
SESSION_MAX_AGE_SECONDS = 2 * 60 * 60 - 5 * 60  # ~2 horas observadas, con margen
MAX_INTENTOS_LOGIN = 4
ESPERA_MANUAL_SEGUNDOS = 180


class SesionCerrada(RuntimeError):
    def __init__(self):
        super().__init__("La sesión de MiCorreo está cerrada: tocá «Iniciar sesión» para volver a cotizar con el Correo.")


class CredencialesRechazadas(RuntimeError):
    """El sitio rechazo el email o la contrasena (no fue el recaptcha)."""


class OtraSesionActiva(RuntimeError):
    def __init__(self):
        super().__init__("La cuenta de MiCorreo ya tiene una sesión abierta en otro lugar.")


def _session_is_fresh() -> bool:
    if not STATE_FILE.exists():
        return False
    age = time.time() - STATE_FILE.stat().st_mtime
    return age < SESSION_MAX_AGE_SECONDS


BRAVE_RUTAS = [
    Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "BraveSoftware/Brave-Browser/Application/brave.exe",
    Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / "BraveSoftware/Brave-Browser/Application/brave.exe",
    Path(os.environ.get("LOCALAPPDATA", "")) / "BraveSoftware/Brave-Browser/Application/brave.exe",
]


def opciones_navegador():
    """Kwargs de lanzamiento en orden de preferencia: Brave, Chrome, Edge y por ultimo el Chromium de Playwright."""
    opciones = []
    brave = next((r for r in BRAVE_RUTAS if r.is_file()), None)
    if brave:
        opciones.append({"executable_path": str(brave)})
    opciones += [{"channel": "chrome"}, {"channel": "msedge"}, {}]
    return opciones


def _launch_context(p, headless: bool):
    args = ["--disable-blink-features=AutomationControlled"]
    # Navegadores reales (Brave/Chrome/Edge) dan mejor score de recaptcha que el Chromium bundled.
    for opcion in opciones_navegador():
        try:
            kwargs = dict(headless=headless, args=args, viewport={"width": 1280, "height": 800}, **opcion)
            return p.chromium.launch_persistent_context(str(PROFILE_DIR), **kwargs)
        except Exception:
            continue
    raise RuntimeError("No se pudo lanzar ningun navegador (brave / chrome / msedge / chromium).")


def _pausa(min_ms: int, max_ms: int, page):
    page.wait_for_timeout(random.randint(min_ms, max_ms))


def _tiene_token(page) -> bool:
    return bool(page.evaluate("() => !!localStorage.getItem('auth_access_token')"))


def _cerrar_en_portal(page) -> bool:
    """Cierra en MiCorreo la sesion que tenga el perfil y la borra de ahi. True si no quedo abierta."""
    estado = page.evaluate(
        """async (apiBase) => {
            const token = localStorage.getItem('auth_access_token');
            if (!token) return 0;
            try {
                const resp = await fetch(apiBase + '/auth/logout', {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
                    body: '{}',
                });
                return resp.status;
            } catch (e) { return -1; }
        }""",
        API_BASE,
    )
    # No se toca lo de Google: mejora el score del recaptcha.
    page.context.clear_cookies(domain=re.compile(r"(^|\.)correoargentino\.com\.ar$"))
    page.evaluate(
        """() => {
            for (const k of Object.keys(localStorage)) if (!k.startsWith('_grecaptcha')) localStorage.removeItem(k);
            sessionStorage.clear();
        }"""
    )
    # 0: no habia sesion; 401: ya habia vencido.
    return estado in (0, 401) or 200 <= estado < 300


def _cerrar_en_clasico(page) -> None:
    """Cierra la sesion del sitio clasico (la de las cookies de STATE_FILE) con su propio formulario."""
    page.context.add_cookies(json.loads(STATE_FILE.read_text(encoding="utf-8"))["cookies"])
    page.goto(CLASICO_URL, wait_until="domcontentloaded", timeout=15000)
    if page.locator("#logout-form").count():
        with page.expect_navigation(wait_until="domcontentloaded", timeout=15000):
            page.evaluate("() => document.getElementById('logout-form').submit()")


def _intentar_login(page, email: str, password: str, timeout_ms: int, forzar: bool = False) -> None:
    page.goto(LANDING_URL, wait_until="networkidle")
    if _tiene_token(page):
        # Quedo la sesion anterior (vencida, o abierta si se cambia de cuenta): se entra de cero.
        _cerrar_en_portal(page)
        page.goto(LANDING_URL, wait_until="networkidle")
    _pausa(1500, 3000, page)

    page.mouse.move(random.randint(200, 600), random.randint(200, 500))
    page.click("text=Iniciar sesión")
    page.wait_for_selector("input[name='email']", timeout=timeout_ms)
    _pausa(500, 1200, page)

    ultimo_error = ""
    for intento in range(1, MAX_INTENTOS_LOGIN + 1):
        page.fill("input[name='email']", "")
        page.type("input[name='email']", email, delay=random.randint(40, 110))
        _pausa(300, 800, page)
        page.fill("input[name='password']", "")
        page.type("input[name='password']", password, delay=random.randint(40, 110))
        # reCAPTCHA v3 junta senales de comportamiento: le damos un par de segundos.
        _pausa(1500, 3000, page)

        with page.expect_response(lambda r: "/auth/login" in r.url, timeout=timeout_ms) as resp_info:
            page.click("button:has-text('Ingresar')")
        response = resp_info.value

        if response.status == 200:
            page.wait_for_timeout(1000)
            if _tiene_token(page):
                return
            ultimo_error = "login 200 pero sin token en localStorage"
        else:
            try:
                ultimo_error = response.text()
            except Exception:
                ultimo_error = f"status {response.status}"

        es_recaptcha = "captcha" in ultimo_error.lower()
        print(f"[auth] intento {intento}/{MAX_INTENTOS_LOGIN} fallo: {ultimo_error[:120]}")
        if response.status == 409 and "AnotherSessionActive" in ultimo_error:
            if not forzar or intento == MAX_INTENTOS_LOGIN:
                raise OtraSesionActiva()
            _pausa(1000, 2000, page)
            continue  # el portal manda force=true al reintentar con el mismo email
        if not es_recaptcha and response.status in (400, 401, 404, 422):
            raise CredencialesRechazadas("MiCorreo rechazó el email o la contraseña. Revisalos y volvé a intentar.")
        if not es_recaptcha or intento == MAX_INTENTOS_LOGIN:
            break
        _pausa(2500, 5000, page)

    raise RuntimeError(f"Login automatico fallo tras {MAX_INTENTOS_LOGIN} intentos: {ultimo_error}")


def _esperar_login_manual(page, segundos: int) -> None:
    print(
        f"\n[auth] El recaptcha rechazo el login automatico. Completa el login a mano en la ventana "
        f"abierta (tenes {segundos} segundos). El resto sigue solo.\n"
    )
    limite = time.time() + segundos
    while time.time() < limite:
        try:
            if _tiene_token(page):
                return
        except Exception:
            pass
        page.wait_for_timeout(1000)
    raise RuntimeError("Se agoto el tiempo de espera para el login manual.")


def _puente_a_envio_cla(page, timeout_ms: int) -> None:
    redirect_to = page.evaluate(
        """async (apiBase) => {
            const token = localStorage.getItem('auth_access_token');
            if (!token) return null;
            const resp = await fetch(apiBase + '/auth/redirect', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': 'Bearer ' + token,
                },
                body: JSON.stringify({ token: token, path: '/envioCla' }),
            });
            if (!resp.ok) return null;
            const data = await resp.json();
            return data?.data?.redirectTo || null;
        }""",
        API_BASE,
    )
    if not redirect_to:
        raise RuntimeError(
            "Login OK pero no se pudo obtener el puente de sesion hacia MiCorreo clasico (/auth/redirect)."
        )
    page.goto(redirect_to, wait_until="networkidle", timeout=timeout_ms)
    if "envioCla" not in page.url:
        raise RuntimeError(f"El puente de sesion no llego a envioCla (termino en {page.url}).")


def login_and_save_state(headless: bool = False, timeout_ms: int = 30000, manual_fallback: bool = True,
                         email: str | None = None, password: str | None = None, forzar: bool | None = None) -> None:
    """Inicia sesion con la cuenta indicada o, si no se pasa ninguna, con la del .env.

    forzar, si la cuenta tiene otra sesion abierta: True la desplaza, False lanza
    OtraSesionActiva y None (login automatico) deja la ventana para decidirlo a mano.
    """
    email = email or os.environ.get("MICORREO_EMAIL")
    password = password or os.environ.get("MICORREO_PASSWORD")
    if not email or not password:
        raise RuntimeError(
            "Falta MICORREO_EMAIL / MICORREO_PASSWORD. Copia .env.example a .env "
            "y completa tus credenciales ahi."
        )

    with sync_playwright() as p:
        context = _launch_context(p, headless)
        page = context.pages[0] if context.pages else context.new_page()
        try:
            try:
                _intentar_login(page, email, password, timeout_ms, bool(forzar))
            except CredencialesRechazadas:
                raise  # esperar un login a mano no ayuda: hay que corregir los datos
            except Exception as e:
                if isinstance(e, OtraSesionActiva) and forzar is not None:
                    raise
                if manual_fallback and not headless:
                    print(f"[auth] {e}")
                    _esperar_login_manual(page, ESPERA_MANUAL_SEGUNDOS)
                else:
                    raise

            _puente_a_envio_cla(page, timeout_ms)
            context.storage_state(path=str(STATE_FILE))
            CERRADA_FILE.unlink(missing_ok=True)
        finally:
            context.close()


def cerrar_sesion() -> bool:
    """Cierra la sesion, aca y en MiCorreo, y evita que se vuelva a iniciar sola.

    No borra las credenciales del .env. Devuelve False si el sitio no confirmo el cierre (sin
    internet, por ejemplo): en esta PC queda cerrada igual.
    """
    CERRADA_FILE.touch()
    cerrada = True
    try:
        if PROFILE_DIR.exists():
            with sync_playwright() as p:
                context = _launch_context(p, headless=True)
                try:
                    page = context.pages[0] if context.pages else context.new_page()
                    if STATE_FILE.exists():
                        try:
                            _cerrar_en_clasico(page)
                        except Exception as e:
                            print(f"[auth] no se pudo cerrar la sesion del sitio clasico: {e}")
                    # Sin el codigo del portal: alcanza con el token guardado, y asi no lo renueva en el medio.
                    page.route("**/*.js", lambda ruta: ruta.abort())
                    page.goto(LANDING_URL, wait_until="domcontentloaded", timeout=15000)
                    cerrada = _cerrar_en_portal(page)
                finally:
                    context.close()
    except Exception as e:
        print(f"[auth] no se pudo cerrar la sesion en MiCorreo: {e}")
        cerrada = False
    finally:
        STATE_FILE.unlink(missing_ok=True)
    return cerrada


def ensure_logged_in(headless: bool = False, force: bool = False) -> None:
    if CERRADA_FILE.exists():
        raise SesionCerrada()
    if not force and _session_is_fresh():
        return
    login_and_save_state(headless=headless)


if __name__ == "__main__":
    login_and_save_state()
    print(f"Sesion guardada en {STATE_FILE.resolve()}")
