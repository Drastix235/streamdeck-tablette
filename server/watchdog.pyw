"""Gardien du serveur Stream Deck : le (re)lance s'il ne répond plus.

Lancé au démarrage de Windows (dossier Démarrage) et toutes les 5 minutes par le
Planificateur de tâches. Une seule instance tourne à la fois (mutex Windows).
"""
import ctypes
import os
import subprocess
import sys
import time
import urllib.request
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DECK = os.path.join(HERE, "deck.py")
LOG = os.path.join(ROOT, "watchdog.log")
CRASH = os.path.join(ROOT, "deck-crash.log")
PING = "http://127.0.0.1:47800/api/ping"
CREATE_NO_WINDOW = 0x08000000


def log(msg):
    try:
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(f"{datetime.now():%Y-%m-%d %H:%M:%S} {msg}\n")
        if os.path.getsize(LOG) > 200_000:  # on garde un petit journal
            with open(LOG, encoding="utf-8") as f:
                tail = f.readlines()[-300:]
            with open(LOG, "w", encoding="utf-8") as f:
                f.writelines(tail)
    except OSError:
        pass


def alive():
    try:
        with urllib.request.urlopen(PING, timeout=4) as r:
            return r.status == 200
    except Exception:
        return False


def start():
    pyw = sys.executable  # pythonw.exe : pas de fenêtre
    err = open(CRASH, "a", encoding="utf-8")
    err.write(f"\n--- démarrage {datetime.now():%Y-%m-%d %H:%M:%S}\n")
    err.flush()
    return subprocess.Popen([pyw, "-X", "faulthandler", DECK], cwd=ROOT, stdout=err, stderr=err,
                            creationflags=CREATE_NO_WINDOW)


def main():
    # une seule instance du gardien
    ctypes.windll.kernel32.CreateMutexW(None, False, "Local\\StreamDeckTabletteWatchdog")
    if ctypes.windll.kernel32.GetLastError() == 183:  # ERROR_ALREADY_EXISTS
        return
    log("gardien démarré")
    proc = None
    fails = 0
    while True:
        if alive():
            fails = 0
        else:
            fails += 1
            dead = proc is None or proc.poll() is not None
            if dead and fails >= 2:
                if proc is not None:
                    log(f"le serveur s'est arrêté (code {proc.returncode}) : redémarrage")
                else:
                    log("serveur absent : démarrage")
                proc = start()
                fails = 0
                time.sleep(8)
            elif not dead and fails >= 6:
                log("le serveur ne répond plus depuis 30 s : redémarrage forcé")
                proc.kill()
                proc.wait(10)
                proc = start()
                fails = 0
                time.sleep(8)
        time.sleep(5)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        log(f"erreur du gardien : {e!r}")
        raise
