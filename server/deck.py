"""Serveur Stream Deck pour la tablette.

- Sert l'interface web (dossier web/) sur le port 47800
- Diffuse les stats PC en SSE (/api/stats)
- Exécute les actions des touches (/api/run)
- Garde un « adb reverse » actif pour que la tablette branchée en USB atteigne le serveur
- Wi-Fi : accessible sur le réseau local avec un jeton secret (appairage automatique via USB,
  ou code à 6 chiffres), et répond à la découverte UDP sur le port 47802
Lancer avec pythonw.exe pour ne pas avoir de fenêtre.
"""
import ctypes
import hmac
import json
import logging
import secrets
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
WEB = os.path.join(ROOT, "web")
CONFIG = os.path.join(ROOT, "config.json")
# Touches par défaut en français si Windows est en français, en anglais sinon.
try:
    FRENCH = ctypes.windll.kernel32.GetUserDefaultUILanguage() & 0x3FF == 0x0C
except AttributeError:
    FRENCH = False
DEFAULT_CONFIG = os.path.join(HERE, "default_config.json" if FRENCH else "default_config_en.json")
SECRET_FILE = os.path.join(ROOT, "secret.json")
STATE_FILE = os.path.join(ROOT, "state.json")
PORT = 47800
DISCOVERY_PORT = 47802
# adb : dossier « platform-tools » dans le projet ou à côté, sinon celui de scrcpy, sinon le PATH
ADB_CANDIDATES = [os.path.join(d, sub, "adb.exe") for d in (ROOT, os.path.dirname(ROOT))
                  for sub in ("platform-tools", "adb", "scrcpy")]
CREATE_NO_WINDOW = 0x08000000
ALLOWED_HOSTS = {f"127.0.0.1:{PORT}", f"localhost:{PORT}"}
ALLOWED_ORIGINS = {f"http://127.0.0.1:{PORT}", f"http://localhost:{PORT}"}

sys.path.insert(0, HERE)
logging.basicConfig(filename=os.path.join(ROOT, "deck.log"), level=logging.INFO,
                    format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("deck")

import actions  # noqa: E402
import apps as apps_mod  # noqa: E402
from stats import Stats  # noqa: E402

STATS = Stats()
ICONS = apps_mod.IconService()
APPS_CACHE = {"t": 0, "v": None}
CFG_LOCK = threading.Lock()
STATE = {"adb": "inconnu", "devices": []}
TABLETS = []  # tablettes qui affichent le deck en ce moment : "usb" ou "wifi"
PAIR = {"pin": None, "until": 0, "tries": 0}


def _load_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def _save_json(path, data):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f)
    os.replace(tmp, path)


def token():
    sec = _load_json(SECRET_FILE, {})
    if not sec.get("token"):
        sec["token"] = secrets.token_hex(24)
        _save_json(SECRET_FILE, sec)
    return sec["token"]


def regenerate_token():
    _save_json(SECRET_FILE, {"token": secrets.token_hex(24)})


TOGGLES = _load_json(STATE_FILE, {}).get("toggles", {})
TABAUDIO = None  # créé dans main() : son de la tablette dans le casque du PC (tabaudio.py)


def wifi_enabled():
    try:
        return load_config().get("settings", {}).get("wifi", True) is not False
    except Exception:
        return False


_IPS = {"t": 0, "v": []}


def lan_ips():
    if time.time() - _IPS["t"] < 30:
        return _IPS["v"]
    ips = set()
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ips.add(info[4][0])
    except OSError:
        pass
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as u:
            u.connect(("192.168.1.1", 9))
            primary = u.getsockname()[0]
            ips.add(primary)
    except OSError:
        primary = None
    ips = sorted((i for i in ips if not i.startswith(("127.", "169.254."))), key=lambda i: i != primary)
    _IPS.update(t=time.time(), v=ips)
    return ips

MIME = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
        ".json": "application/json", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json"}


def load_config():
    path = CONFIG if os.path.exists(CONFIG) else DEFAULT_CONFIG
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def cfg_stamp():
    try:
        return os.path.getmtime(CONFIG)
    except OSError:
        return 0


def save_config(cfg):
    with CFG_LOCK:
        if os.path.exists(CONFIG):
            shutil.copyfile(CONFIG, CONFIG + ".bak")
        tmp = CONFIG + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(cfg, f, ensure_ascii=False, indent=1)
        os.replace(tmp, CONFIG)


# ------------------------------------------------------------------ adb reverse
def find_adb():
    for p in ADB_CANDIDATES:
        if os.path.exists(p):
            return p
    return shutil.which("adb")


def adb_watcher():
    adb = find_adb()
    if not adb:
        STATE["adb"] = "adb introuvable"
        log.warning("adb introuvable : la tablette devra passer par le Wi-Fi")
        return
    while True:
        try:
            out = subprocess.run([adb, "devices"], capture_output=True, text=True, timeout=15,
                                 creationflags=CREATE_NO_WINDOW).stdout
            devs = [l.split()[0] for l in out.splitlines()[1:] if l.strip().endswith("device")]
            STATE["devices"] = devs
            if any(l.strip().endswith("offline") for l in out.splitlines()[1:]):
                # la liaison USB se bloque parfois quand la tablette se déverrouille
                offline_since = STATE.setdefault("offline_since", time.time())
                if time.time() - offline_since > 6:
                    subprocess.run([adb, "reconnect", "offline"], capture_output=True, timeout=15,
                                   creationflags=CREATE_NO_WINDOW)
                    log.info("adb reconnect offline")
                    STATE.pop("offline_since", None)
            else:
                STATE.pop("offline_since", None)
            for d in devs:
                lst = subprocess.run([adb, "-s", d, "reverse", "--list"], capture_output=True, text=True,
                                     timeout=10, creationflags=CREATE_NO_WINDOW).stdout
                if f"tcp:{PORT}" not in lst:
                    subprocess.run([adb, "-s", d, "reverse", f"tcp:{PORT}", f"tcp:{PORT}"], capture_output=True,
                                   timeout=10, creationflags=CREATE_NO_WINDOW)
                    log.info("adb reverse activé pour %s", d)
            STATE["adb"] = "ok" if devs else "aucune tablette"
        except Exception as e:
            STATE["adb"] = f"erreur : {e}"
        time.sleep(3)


# ------------------------------------------------------------------ HTTP
class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        pass

    def _headers(self, code, ctype, length=None, extra=None):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        if self.path.startswith("/api/ping"):  # seule route ouverte au chargeur de l'appli Android
            self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store")
        if length is not None:
            self.send_header("Content-Length", str(length))
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()

    def _json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self._headers(code, "application/json; charset=utf-8", len(body))
        self.wfile.write(body)

    def _body(self):
        n = int(self.headers.get("Content-Length") or 0)
        return json.loads(self.rfile.read(n) or b"{}") if n else {}

    # ---------------------------------------------------------------- sécurité
    def _local(self):
        return self.client_address[0] in ("127.0.0.1", "::1")

    def _cookie_token(self):
        for part in (self.headers.get("Cookie") or "").split(";"):
            k, _, v = part.strip().partition("=")
            if k == "deck_token":
                return v
        return ""

    def _authed(self, query_token=""):
        """Origine USB / PC : toujours autorisée. Wi-Fi : jeton obligatoire."""
        if self._local():
            return True
        if not wifi_enabled():
            return False
        tok = token()
        return any(t and hmac.compare_digest(t, tok) for t in (self._cookie_token(), query_token))

    def _trusted(self, post=False):
        """Bloque les autres sites web (CSRF / DNS rebinding) : seul ce serveur peut piloter le PC."""
        host = (self.headers.get("Host") or "").lower()
        if self._local():
            ok_hosts = ALLOWED_HOSTS
        else:
            ok_hosts = {f"{ip}:{PORT}" for ip in lan_ips()}
        if host not in ok_hosts:
            return False
        if post:
            origin = (self.headers.get("Origin") or "").lower()
            if origin and origin != f"http://{host}":
                return False
            if "application/json" not in (self.headers.get("Content-Type") or ""):
                return False
        return True

    def do_GET(self):
        u = urlparse(self.path)
        p = u.path
        q = parse_qs(u.query)
        if not self._trusted():
            return self._json({"error": "interdit"}, 403)
        try:
            if p == "/api/ping":
                return self._json({"ok": True, "host": socket.gethostname(),
                                   "auth": self._authed(q.get("t", [""])[0])})
            if not self._authed(q.get("t", [""])[0]):
                return self._json({"error": "non appairé"}, 401)
            if "t" in q and not self._local():
                # premier chargement en Wi-Fi : le jeton passe dans un cookie, puis on nettoie l'adresse
                self._headers(302, "text/plain", 0, {
                    "Location": "/",
                    "Set-Cookie": f"deck_token={token()}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000"})
                return
            if p == "/api/config":
                return self._json(load_config())
            if p == "/api/default-config":
                with open(DEFAULT_CONFIG, encoding="utf-8") as f:
                    return self._json(json.load(f))
            if p == "/api/status":
                return self._json({"host": socket.gethostname(), "wifi": wifi_enabled(), "ips": lan_ips(),
                                   "via": "usb" if self._local() else "wifi",
                                   "tablets": list(TABLETS), **STATE})
            if p == "/api/wifi-info":
                if not self._local():
                    return self._json({"error": "interdit"}, 403)
                return self._json({"enabled": wifi_enabled(), "ips": lan_ips(), "port": PORT,
                                   "token": token(), "host": socket.gethostname()})
            if p == "/api/stats":
                return self._sse()
            if p == "/api/apps":
                if not APPS_CACHE["v"] or time.time() - APPS_CACHE["t"] > 300:
                    APPS_CACHE["v"], APPS_CACHE["t"] = apps_mod.list_apps(), time.time()
                return self._json(APPS_CACHE["v"])
            if p == "/api/icon":
                png = ICONS.get(q["target"][0], int(q.get("size", ["128"])[0]))
                self._headers(200, "image/png", len(png), {"Cache-Control": "max-age=86400"})
                self.wfile.write(png)
                return
            if p == "/api/media/cover":
                cov = STATS.media.cover
                if not cov:
                    return self._json({"error": "pas de pochette"}, 404)
                data = cov[1]
                ctype = "image/png" if data[:4] == b"\x89PNG" else "image/jpeg"
                self._headers(200, ctype, len(data), {"Cache-Control": "max-age=3600"})
                self.wfile.write(data)
                return
            return self._static(p)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass
        except Exception as e:
            log.error("GET %s : %s", p, traceback.format_exc())
            try:
                self._json({"error": str(e)}, 500)
            except Exception:
                pass

    def do_POST(self):
        p = urlparse(self.path).path
        if not self._trusted(post=True):
            return self._json({"error": "interdit"}, 403)
        try:
            data = self._body()
            if p == "/api/pair":
                # appairage Wi-Fi par code à 6 chiffres affiché sur le PC
                if self._local() or not wifi_enabled():
                    return self._json({"error": "interdit"}, 403)
                if not PAIR["pin"] or time.time() > PAIR["until"] or PAIR["tries"] >= 5:
                    return self._json({"error": "Aucun code actif : affiche-en un dans les réglages sur le PC"}, 403)
                PAIR["tries"] += 1
                if not hmac.compare_digest(str(data.get("pin", "")), PAIR["pin"]):
                    return self._json({"error": "Code incorrect"}, 403)
                PAIR.update(pin=None, until=0, tries=0)
                return self._json({"ok": True, "token": token()})
            if not self._authed():
                return self._json({"error": "non appairé"}, 401)
            if p == "/api/run":
                act = data.get("action") or {}
                if act.get("type") == "tabaudio":
                    TABAUDIO.set(act.get("mode", "toggle"))
                    return self._json({"ok": True, "tabaudio": TABAUDIO.status()})
                actions.run(act, STATS.volume, STATS.mic)
                tid = data.get("toggle")
                if tid:
                    TOGGLES[tid] = not TOGGLES.get(tid, False)
                    _save_json(STATE_FILE, {"toggles": TOGGLES})
                return self._json({"ok": True, "toggles": TOGGLES})
            if p == "/api/config":
                if not isinstance(data.get("pages"), list):
                    return self._json({"error": "configuration invalide"}, 400)
                save_config(data)
                return self._json({"ok": True})
            if p == "/api/volume":
                STATS.volume.set(level=data.get("level"), muted=data.get("muted"))
                return self._json({"ok": True, "volume": STATS.volume.get()})
            if p == "/api/pair-code":
                if not self._local():
                    return self._json({"error": "interdit"}, 403)
                PAIR.update(pin=f"{secrets.randbelow(10**6):06d}", until=time.time() + 300, tries=0)
                return self._json({"pin": PAIR["pin"], "ips": lan_ips(), "port": PORT})
            if p == "/api/wifi-reset":
                if not self._local():
                    return self._json({"error": "interdit"}, 403)
                regenerate_token()
                return self._json({"ok": True})
            return self._json({"error": "introuvable"}, 404)
        except Exception as e:
            log.error("POST %s : %s", p, traceback.format_exc())
            return self._json({"error": str(e)}, 500)

    def _sse(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "keep-alive")
        self.end_headers()
        self.close_connection = True
        link = None
        if "Android" in (self.headers.get("User-Agent") or ""):
            link = "usb" if self._local() else "wifi"
            TABLETS.append(link)
        try:
            snap = STATS.latest
            while True:
                out = dict(snap, cfg=cfg_stamp(), adb=STATE["adb"], toggles=TOGGLES,
                           tabaudio=TABAUDIO.status() if TABAUDIO else None)
                self.wfile.write(f"data: {json.dumps(out)}\n\n".encode())
                self.wfile.flush()
                snap = STATS.wait(5)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
            pass
        finally:
            if link:
                TABLETS.remove(link)

    def _static(self, p):
        if p == "/":
            p = "/index.html"
        full = os.path.normpath(os.path.join(WEB, p.lstrip("/")))
        if not full.startswith(WEB) or not os.path.isfile(full):
            return self._json({"error": "introuvable"}, 404)
        with open(full, "rb") as f:
            body = f.read()
        self._headers(200, MIME.get(os.path.splitext(full)[1], "application/octet-stream"), len(body))
        self.wfile.write(body)


def discovery():
    """Répond aux tablettes qui cherchent le PC sur le Wi-Fi (diffusion UDP)."""
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.bind(("0.0.0.0", DISCOVERY_PORT))
    except OSError as e:
        log.warning("Découverte UDP indisponible : %s", e)
        return
    while True:
        try:
            msg, addr = sock.recvfrom(256)
            if msg.strip() == b"STREAMDECK?" and wifi_enabled():
                reply = json.dumps({"host": socket.gethostname(), "port": PORT}).encode()
                sock.sendto(reply, addr)
        except OSError:
            time.sleep(1)


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False

    def handle_error(self, request, client_address):
        # tablette débranchée ou page fermée en plein échange : rien d'anormal
        if not isinstance(sys.exc_info()[1], ConnectionError):
            super().handle_error(request, client_address)


def main():
    try:
        srv = Server(("0.0.0.0", PORT), Handler)
    except OSError:
        log.info("Le serveur tourne déjà")
        if "--open" in sys.argv:
            import webbrowser
            webbrowser.open(f"http://127.0.0.1:{PORT}/?pc=1")
        return
    if not os.environ.get("DECK_NO_ADB"):  # variable de test : simuler une tablette sans câble
        threading.Thread(target=adb_watcher, daemon=True).start()
    global TABAUDIO
    from tabaudio import TabAudio
    TABAUDIO = TabAudio(ROOT, find_adb, lambda: list(STATE.get("devices") or []))
    threading.Thread(target=discovery, daemon=True).start()
    log.info("Serveur Stream Deck démarré sur le port %d", PORT)
    if "--open" in sys.argv:
        import webbrowser
        webbrowser.open(f"http://127.0.0.1:{PORT}/?pc=1")
    srv.serve_forever()


if __name__ == "__main__":
    main()
