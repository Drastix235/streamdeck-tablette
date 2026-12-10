"""Exécution des actions : raccourcis clavier (SendInput), lancement d'applis, texte, commandes, médias."""
import ctypes
import ctypes.wintypes as wt
import os
import subprocess
import time
import webbrowser

user32 = ctypes.windll.user32
shell32 = ctypes.windll.shell32
CREATE_NO_WINDOW = 0x08000000

ULONG_PTR = ctypes.c_size_t


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [("wVk", wt.WORD), ("wScan", wt.WORD), ("dwFlags", wt.DWORD), ("time", wt.DWORD),
                ("dwExtraInfo", ULONG_PTR)]


class MOUSEINPUT(ctypes.Structure):
    _fields_ = [("dx", wt.LONG), ("dy", wt.LONG), ("mouseData", wt.DWORD), ("dwFlags", wt.DWORD),
                ("time", wt.DWORD), ("dwExtraInfo", ULONG_PTR)]


class _U(ctypes.Union):
    _fields_ = [("ki", KEYBDINPUT), ("mi", MOUSEINPUT)]


class INPUT(ctypes.Structure):
    _fields_ = [("type", wt.DWORD), ("u", _U)]


KEYUP, UNICODE, EXTENDED = 0x2, 0x4, 0x1

VK = {
    "ctrl": 0x11, "control": 0x11, "shift": 0x10, "alt": 0x12, "win": 0x5B, "cmd": 0x5B, "super": 0x5B,
    "lctrl": 0xA2, "rctrl": 0xA3, "lshift": 0xA0, "rshift": 0xA1, "lalt": 0xA4, "altgr": 0xA5, "rwin": 0x5C,
    "enter": 0x0D, "return": 0x0D, "esc": 0x1B, "escape": 0x1B, "tab": 0x09, "space": 0x20, "backspace": 0x08,
    "delete": 0x2E, "del": 0x2E, "insert": 0x2D, "ins": 0x2D, "home": 0x24, "end": 0x23, "pageup": 0x21,
    "pagedown": 0x22, "up": 0x26, "down": 0x28, "left": 0x25, "right": 0x27, "printscreen": 0x2C,
    "prtsc": 0x2C, "pause": 0x13, "capslock": 0x14, "numlock": 0x90, "scrolllock": 0x91, "menu": 0x5D,
    "playpause": 0xB3, "play": 0xB3, "stop": 0xB2, "next": 0xB0, "prev": 0xB1, "previous": 0xB1,
    "mute": 0xAD, "volup": 0xAF, "voldown": 0xAE, "volumeup": 0xAF, "volumedown": 0xAE,
    "browserback": 0xA6, "browserforward": 0xA7, "browserrefresh": 0xA8, "browserhome": 0xAC,
    "mail": 0xB4, "calculator": 0xB7, "sleep": 0x5F,
    "num0": 0x60, "num1": 0x61, "num2": 0x62, "num3": 0x63, "num4": 0x64, "num5": 0x65, "num6": 0x66,
    ".": 0xBE, ",": 0xBC, "-": 0xBD, ";": 0xBA, "/": 0xBF, "plus": 0xBB, "period": 0xBE, "comma": 0xBC,
    "numplus": 0x6B, "numminus": 0x6D,
    "num7": 0x67, "num8": 0x68, "num9": 0x69, "num*": 0x6A, "num+": 0x6B, "num-": 0x6D, "num.": 0x6E, "num/": 0x6F,
}
for i in range(1, 25):
    VK[f"f{i}"] = 0x6F + i
EXTENDED_KEYS = {0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2D, 0x2E, 0x5B, 0x5C, 0x5D, 0x6F, 0xA3, 0xA5,
                 0x2C, 0x90}

user32.VkKeyScanW.restype = ctypes.c_short


def _vk(name):
    name = name.strip().lower()
    if name in VK:
        return VK[name], 0
    if len(name) == 1:
        if name.isalnum() and name.isascii():
            return ord(name.upper()), 0
        r = user32.VkKeyScanW(ord(name))  # caractère selon la disposition clavier (azerty…)
        if r != -1:
            return r & 0xFF, (r >> 8) & 0xFF
    if name.startswith("vk") and name[2:].isdigit():
        return int(name[2:]), 0
    raise ValueError(f"Touche inconnue : {name}")


def _key(vk, up=False):
    flags = (KEYUP if up else 0) | (EXTENDED if vk in EXTENDED_KEYS else 0)
    scan = user32.MapVirtualKeyW(vk, 0)
    return INPUT(type=1, u=_U(ki=KEYBDINPUT(wVk=vk, wScan=scan, dwFlags=flags)))


def _send(inputs):
    arr = (INPUT * len(inputs))(*inputs)
    user32.SendInput(len(inputs), arr, ctypes.sizeof(INPUT))


def hotkey(combo):
    """'ctrl+shift+esc', 'win+shift+s', 'ctrl+alt+t, enter' (virgule = séquence)."""
    for chord in [c for c in combo.split(",") if c.strip()]:
        parts = [p for p in chord.replace(" ", "").split("+") if p] if chord.strip() != "+" else ["+"]
        vks = []
        for p in parts:
            vk, mods = _vk(p)
            if mods & 1:
                vks.append(0x10)
            if mods & 2:
                vks.append(0x11)
            if mods & 4:
                vks.append(0x12)
            vks.append(vk)
        seq = [_key(v) for v in vks] + [_key(v, True) for v in reversed(vks)]
        _send(seq)
        time.sleep(0.03)


def type_text(text):
    seq = []
    for ch in text:
        if ch == "\n":
            seq += [_key(0x0D), _key(0x0D, True)]
            continue
        code = ord(ch)
        units = [code] if code < 0x10000 else [0xD800 + ((code - 0x10000) >> 10), 0xDC00 + ((code - 0x10000) & 0x3FF)]
        for u in units:
            seq.append(INPUT(type=1, u=_U(ki=KEYBDINPUT(wVk=0, wScan=u, dwFlags=UNICODE))))
            seq.append(INPUT(type=1, u=_U(ki=KEYBDINPUT(wVk=0, wScan=u, dwFlags=UNICODE | KEYUP))))
    for i in range(0, len(seq), 200):
        _send(seq[i:i + 200])
        time.sleep(0.01)


def launch(target, args="", cwd=None):
    target = os.path.expandvars(target.strip().strip('"'))
    r = shell32.ShellExecuteW(None, "open", target, args or None, cwd or None, 1)
    if r <= 32:
        raise RuntimeError(f"Impossible d'ouvrir « {target} » (code {r})")


def command(cmd, show=False):
    flags = 0 if show else CREATE_NO_WINDOW
    if show:
        subprocess.Popen(["cmd", "/k", cmd], creationflags=subprocess.CREATE_NEW_CONSOLE)
    else:
        subprocess.Popen(cmd, shell=True, creationflags=flags)


SYSTEM = {
    "lock": lambda: user32.LockWorkStation(),
    "sleep": lambda: command("rundll32.exe powrprof.dll,SetSuspendState 0,1,0"),
    "screen_off": lambda: user32.PostMessageW(0xFFFF, 0x0112, 0xF170, 2),
    "taskmgr": lambda: launch("taskmgr.exe"),
    "settings": lambda: launch("ms-settings:"),
    "explorer": lambda: launch("explorer.exe"),
    "calc": lambda: launch("calc.exe"),
    "empty_bin": lambda: shell32.SHEmptyRecycleBinW(None, None, 0x7),
}


def run(action, volume=None, mic=None):
    """Exécute une action. Retourne un éventuel message."""
    t = action.get("type")
    if t == "hotkey":
        hotkey(action.get("keys", ""))
    elif t == "media":
        key = action.get("key", "playpause")
        if volume and key in ("volup", "voldown") and action.get("step"):
            cur = volume.get() or {"level": 50}
            step = float(action["step"]) * (1 if key == "volup" else -1)
            volume.set(level=cur["level"] + step)
        else:
            hotkey(key)
    elif t == "launch":
        launch(action.get("target", ""), action.get("args", ""))
    elif t == "url":
        url = action.get("url", "").strip()
        if url and "://" not in url:
            url = "https://" + url
        webbrowser.open(url)
    elif t == "text":
        type_text(action.get("text", ""))
        if action.get("enter"):
            hotkey("enter")
    elif t == "command":
        command(action.get("cmd", ""), bool(action.get("show")))
    elif t == "system":
        fn = SYSTEM.get(action.get("op"))
        if not fn:
            raise ValueError("Action système inconnue")
        fn()
    elif t == "volume":
        if volume:
            if "mute" in action:
                cur = volume.get() or {}
                volume.set(muted=(not cur.get("muted")) if action["mute"] == "toggle" else bool(action["mute"]))
            if "level" in action:
                volume.set(level=float(action["level"]))
    elif t == "mic":
        if mic:
            cur = mic.get() or {}
            want = action.get("mute", "toggle")
            mic.set(muted=(not cur.get("muted")) if want == "toggle" else bool(want))
    elif t == "multi":
        for step in action.get("steps", []):
            if step.get("type") == "delay":
                time.sleep(min(10, float(step.get("ms", 100)) / 1000))
            else:
                run(step, volume, mic)
                time.sleep(0.05)
    elif t in (None, "", "none", "page", "back"):
        pass
    else:
        raise ValueError(f"Type d'action inconnu : {t}")
