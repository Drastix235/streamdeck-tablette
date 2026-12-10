"""Son de la tablette dans le casque du PC.

scrcpy (dossier « scrcpy » dans le projet ou à côté, ou dans le PATH) capture tout le son de la tablette par le câble USB
et le joue sur la sortie audio par défaut du PC ; pendant ce temps, la tablette se tait.
Activé/désactivé depuis une touche du Stream Deck (action « tabaudio »).
"""
import json
import logging
import os
import shutil
import subprocess
import threading
import time

from stats import spawn

log = logging.getLogger("deck")


class TabAudio:
    def __init__(self, root, find_adb, devices):
        self.root = root
        cands = [os.path.join(d, "scrcpy", "scrcpy.exe") for d in (root, os.path.dirname(root))]
        self.exe = next((c for c in cands if os.path.exists(c)), None) or shutil.which("scrcpy") or cands[0]
        self.state_file = os.path.join(root, "tabaudio.json")
        self.log_file = os.path.join(root, "tabaudio.log")
        self.find_adb = find_adb
        self.devices = devices          # fonction -> liste des tablettes branchées en USB
        self.enabled = self._load()
        self.proc = None
        self.msg = ""
        self.fails = 0
        self.next_try = 0
        self.lock = threading.Lock()
        threading.Thread(target=self._loop, daemon=True).start()

    # ------------------------------------------------------------ état
    def _load(self):
        try:
            with open(self.state_file, encoding="utf-8") as f:
                return bool(json.load(f).get("enabled"))
        except (OSError, ValueError):
            return False

    def _save(self):
        try:
            with open(self.state_file, "w", encoding="utf-8") as f:
                json.dump({"enabled": self.enabled}, f)
        except OSError:
            pass

    def running(self):
        return self.proc is not None and self.proc.poll() is None

    def status(self):
        return {"on": self.enabled, "running": self.running(), "msg": self.msg}

    def set(self, mode="toggle"):
        with self.lock:
            on = (not self.enabled) if mode == "toggle" else mode == "on"
            self.enabled = on
            self.fails = 0
            self.next_try = 0
            self._save()
            if on:
                self._start()
            else:
                self._stop()
                self.msg = ""
            log.info("son de la tablette dans le PC : %s", "activé" if on else "désactivé")

    # ------------------------------------------------------------ scrcpy
    def _start(self):
        if self.running():
            return
        if not os.path.exists(self.exe):
            self.msg = "scrcpy introuvable"
            return
        devs = self.devices()
        if not devs:
            self.msg = "Tablette non branchée en USB"
            return
        env = dict(os.environ)
        adb = self.find_adb()
        if adb:
            env["ADB"] = adb
        out = open(self.log_file, "a", encoding="utf-8", errors="replace")
        out.write(f"\n--- {time.strftime('%Y-%m-%d %H:%M:%S')} démarrage\n")
        out.flush()
        self.proc = spawn([self.exe, "-s", devs[0], "--no-video", "--no-window", "--no-control",
                           "--audio-source=output", "--audio-buffer=50"],
                          cwd=os.path.dirname(self.exe), env=env, stdout=out, stderr=subprocess.STDOUT)
        self.started = time.time()
        self.msg = ""

    def _stop(self):
        p, self.proc = self.proc, None
        if p and p.poll() is None:
            p.terminate()
            try:
                p.wait(5)
            except subprocess.TimeoutExpired:
                p.kill()

    def _loop(self):
        # relance scrcpy s'il s'arrête (câble débranché puis rebranché, tablette redémarrée…)
        while True:
            time.sleep(2)
            with self.lock:
                if not self.enabled:
                    continue
                if self.running():
                    if time.time() - self.started > 30:
                        self.fails = 0
                    continue
                if self.proc is not None:
                    code = self.proc.returncode
                    self.proc = None
                    self.fails += 1
                    self.next_try = time.time() + min(30, 2 * self.fails)
                    log.info("scrcpy s'est arrêté (code %s), nouvel essai", code)
                    self.msg = "Reconnexion du son…"
                if time.time() >= self.next_try:
                    self._start()
