"""Liste des applis du menu Démarrer et extraction d'icônes (IShellItemImageFactory)."""
import ctypes
import ctypes.wintypes as wt
import io
import json
import queue
import subprocess
import threading

CREATE_NO_WINDOW = 0x08000000
ole32 = ctypes.windll.ole32
gdi32 = ctypes.windll.gdi32
shell32 = ctypes.windll.shell32


def list_apps():
    ps = ("[Console]::OutputEncoding=[Text.Encoding]::UTF8;"
          "Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress")
    out = subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True,
                         creationflags=CREATE_NO_WINDOW, timeout=60).stdout.decode("utf-8", "replace")
    data = json.loads(out or "[]")
    if isinstance(data, dict):
        data = [data]
    seen, apps = set(), []
    skip = ("uninstall", "désinstall", "desinstall", "readme", "help", "aide", "documentation", "release notes")
    for a in data:
        name, appid = a.get("Name") or "", a.get("AppID") or ""
        if not name or name.lower() in seen or any(s in name.lower() for s in skip):
            continue
        if appid.lower().startswith(("http://", "https://")):
            continue
        seen.add(name.lower())
        apps.append({"name": name, "target": "shell:AppsFolder\\" + appid})
    apps.sort(key=lambda x: x["name"].lower())
    return apps


class _GUID(ctypes.Structure):
    _fields_ = [("a", ctypes.c_ulong), ("b", ctypes.c_ushort), ("c", ctypes.c_ushort), ("d", ctypes.c_ubyte * 8)]

    def __init__(self, s):
        import uuid
        u = uuid.UUID(s)
        super().__init__(u.time_low, u.time_mid, u.time_hi_version, (ctypes.c_ubyte * 8)(*u.bytes[8:]))


class _SIZE(ctypes.Structure):
    _fields_ = [("cx", ctypes.c_long), ("cy", ctypes.c_long)]


class _BITMAP(ctypes.Structure):
    _fields_ = [("bmType", ctypes.c_long), ("bmWidth", ctypes.c_long), ("bmHeight", ctypes.c_long),
                ("bmWidthBytes", ctypes.c_long), ("bmPlanes", wt.WORD), ("bmBitsPixel", wt.WORD),
                ("bmBits", ctypes.c_void_p)]


class _BIH(ctypes.Structure):
    _fields_ = [("biSize", wt.DWORD), ("biWidth", ctypes.c_long), ("biHeight", ctypes.c_long),
                ("biPlanes", wt.WORD), ("biBitCount", wt.WORD), ("biCompression", wt.DWORD),
                ("biSizeImage", wt.DWORD), ("biXPelsPerMeter", ctypes.c_long), ("biYPelsPerMeter", ctypes.c_long),
                ("biClrUsed", wt.DWORD), ("biClrImportant", wt.DWORD)]


IID_FACTORY = _GUID("BCC18B79-BA16-442F-80C4-8A59C30C463B")
shell32.SHCreateItemFromParsingName.argtypes = [ctypes.c_wchar_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p]


def _icon_png(target, size):
    from PIL import Image  # Pillow est installé sur ce PC
    item = ctypes.c_void_p()
    hr = shell32.SHCreateItemFromParsingName(target, None, ctypes.byref(IID_FACTORY), ctypes.byref(item))
    if hr < 0 or not item:
        raise OSError(f"Élément introuvable : {target}")
    vtbl = ctypes.cast(item, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
    get_image = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, _SIZE, ctypes.c_int, ctypes.c_void_p)(vtbl[3])
    release = ctypes.WINFUNCTYPE(ctypes.c_ulong, ctypes.c_void_p)(vtbl[2])
    hbmp = ctypes.c_void_p()
    try:
        hr = get_image(item, _SIZE(size, size), 0x1 | 0x10, ctypes.byref(hbmp))  # BIGGERSIZEOK | ICONONLY
        if hr < 0:
            hr = get_image(item, _SIZE(size, size), 0x1, ctypes.byref(hbmp))
        if hr < 0:
            raise OSError("GetImage a échoué")
    finally:
        release(item)
    try:
        bm = _BITMAP()
        gdi32.GetObjectW(hbmp, ctypes.sizeof(bm), ctypes.byref(bm))
        w, h = bm.bmWidth, bm.bmHeight
        bih = _BIH(biSize=ctypes.sizeof(_BIH), biWidth=w, biHeight=-h, biPlanes=1, biBitCount=32)
        buf = ctypes.create_string_buffer(w * h * 4)
        hdc = ctypes.windll.user32.GetDC(None)
        gdi32.GetDIBits(hdc, hbmp, 0, h, buf, ctypes.byref(bih), 0)
        ctypes.windll.user32.ReleaseDC(None, hdc)
    finally:
        gdi32.DeleteObject(hbmp)
    raw = buf.raw
    has_alpha = any(raw[i] for i in range(3, len(raw), 4))
    img = Image.frombuffer("RGBA", (w, h), raw, "raw", "BGRA" if has_alpha else "BGRX", 0, 1)
    if has_alpha:
        img = Image.frombuffer("RGBa", (w, h), raw, "raw", "BGRa", 0, 1).convert("RGBA")
    bbox = img.getbbox()
    if bbox:
        img = img.crop(bbox)
    if max(img.size) > size:
        img.thumbnail((size, size), Image.LANCZOS)
    out = io.BytesIO()
    img.save(out, "PNG")
    return out.getvalue()


class IconService:
    """Les appels COM passent par un thread STA unique."""

    def __init__(self):
        self.q = queue.Queue()
        self.cache = {}
        threading.Thread(target=self._worker, daemon=True).start()

    def _worker(self):
        ole32.CoInitializeEx(None, 0x2)
        while True:
            target, size, box, ev = self.q.get()
            try:
                box["v"] = _icon_png(target, size)
            except Exception as e:  # noqa
                box["e"] = e
            ev.set()

    def get(self, target, size=128):
        key = (target, size)
        if key in self.cache:
            return self.cache[key]
        box, ev = {}, threading.Event()
        self.q.put((target, size, box, ev))
        ev.wait(10)
        if "v" not in box:
            raise box.get("e") or TimeoutError()
        self.cache[key] = box["v"]
        return box["v"]


if __name__ == "__main__":
    apps = list_apps()
    print(len(apps), apps[:5])
    s = IconService()
    for a in apps[:3] + [{"target": r"C:\Windows\System32\notepad.exe"}]:
        png = s.get(a["target"])
        print(a["target"], len(png))
