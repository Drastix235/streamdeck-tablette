"""Mesures système Windows sans dépendance : CPU, RAM, GPU NVIDIA, réseau, volume."""
import ctypes
import ctypes.wintypes as wt
import subprocess
import threading
import time
import winreg

kernel32 = ctypes.windll.kernel32
ntdll = ctypes.windll.ntdll
CREATE_NO_WINDOW = 0x08000000


# ---------------------------------------------------------------- sous-processus liés au serveur
# nvidia-smi et media.ps1 sont rangés dans un « job » Windows : si le serveur s'arrête
# (même brutalement), Windows les ferme aussi, au lieu de les laisser tourner pour rien.
class _IoCounters(ctypes.Structure):
    _fields_ = [(n, ctypes.c_ulonglong) for n in ("r", "w", "o", "rb", "wb", "ob")]


class _BasicLimit(ctypes.Structure):
    _fields_ = [("PerProcessUserTimeLimit", ctypes.c_longlong), ("PerJobUserTimeLimit", ctypes.c_longlong),
                ("LimitFlags", wt.DWORD), ("MinimumWorkingSetSize", ctypes.c_size_t),
                ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", wt.DWORD),
                ("Affinity", ctypes.c_size_t), ("PriorityClass", wt.DWORD), ("SchedulingClass", wt.DWORD)]


class _ExtLimit(ctypes.Structure):
    _fields_ = [("BasicLimitInformation", _BasicLimit), ("IoInfo", _IoCounters),
                ("ProcessMemoryLimit", ctypes.c_size_t), ("JobMemoryLimit", ctypes.c_size_t),
                ("PeakProcessMemoryUsed", ctypes.c_size_t), ("PeakJobMemoryUsed", ctypes.c_size_t)]


kernel32.CreateJobObjectW.restype = wt.HANDLE
kernel32.AssignProcessToJobObject.argtypes = [wt.HANDLE, wt.HANDLE]
_JOB = kernel32.CreateJobObjectW(None, None)
if _JOB:
    _info = _ExtLimit()
    _info.BasicLimitInformation.LimitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    kernel32.SetInformationJobObject(wt.HANDLE(_JOB), 9, ctypes.byref(_info), ctypes.sizeof(_info))


def spawn(args, **kw):
    p = subprocess.Popen(args, creationflags=CREATE_NO_WINDOW, **kw)
    if _JOB:
        kernel32.AssignProcessToJobObject(_JOB, int(p._handle))
    return p


# ---------------------------------------------------------------- CPU
class _PerfInfo(ctypes.Structure):
    _fields_ = [("IdleTime", ctypes.c_longlong), ("KernelTime", ctypes.c_longlong),
                ("UserTime", ctypes.c_longlong), ("DpcTime", ctypes.c_longlong),
                ("InterruptTime", ctypes.c_longlong), ("InterruptCount", ctypes.c_ulong)]


def _cpu_name():
    try:
        k = winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"HARDWARE\DESCRIPTION\System\CentralProcessor\0")
        name, _ = winreg.QueryValueEx(k, "ProcessorNameString")
        return " ".join(name.split())
    except OSError:
        return "Processeur"


class CPU:
    def __init__(self):
        self.n = max(1, __import__("os").cpu_count() or 1)
        self.name = _cpu_name()
        self._prev = self._read()

    def _read(self):
        arr = (_PerfInfo * self.n)()
        ret = ctypes.c_ulong()
        ntdll.NtQuerySystemInformation(8, ctypes.byref(arr), ctypes.sizeof(arr), ctypes.byref(ret))
        return [(a.IdleTime, a.KernelTime + a.UserTime) for a in arr]

    def sample(self):
        cur = self._read()
        cores, ti, tt = [], 0, 0
        for (i0, t0), (i1, t1) in zip(self._prev, cur):
            di, dt = i1 - i0, t1 - t0
            ti += di
            tt += dt
            cores.append(round(100 * (1 - di / dt), 1) if dt > 0 else 0.0)
        self._prev = cur
        total = round(100 * (1 - ti / tt), 1) if tt > 0 else 0.0
        return {"usage": max(0.0, total), "cores": [max(0.0, c) for c in cores], "name": self.name}


# ---------------------------------------------------------------- RAM
class _MemStatus(ctypes.Structure):
    _fields_ = [("dwLength", wt.DWORD), ("dwMemoryLoad", wt.DWORD),
                ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]


def ram():
    m = _MemStatus()
    m.dwLength = ctypes.sizeof(m)
    kernel32.GlobalMemoryStatusEx(ctypes.byref(m))
    total, used = m.ullTotalPhys, m.ullTotalPhys - m.ullAvailPhys
    return {"usage": round(100 * used / total, 1), "used": round(used / 2**30, 1), "total": round(total / 2**30, 1)}


# ---------------------------------------------------------------- GPU (nvidia-smi en continu)
class GPU:
    FIELDS = "utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,clocks.gr,fan.speed,name"

    def __init__(self):
        self.data = None
        threading.Thread(target=self._loop, daemon=True).start()

    def _loop(self):
        while True:
            try:
                p = spawn(["nvidia-smi", "--query-gpu=" + self.FIELDS, "--format=csv,noheader,nounits",
                           "-lms", "1000"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
                for line in p.stdout:
                    parts = [x.strip() for x in line.split(",")]
                    if len(parts) < 8:
                        continue

                    def num(s):
                        try:
                            return float(s)
                        except ValueError:
                            return None

                    util, mu, mt, temp, power, clk, fan = (num(x) for x in parts[:7])
                    self.data = {"usage": util, "vramUsed": round(mu / 1024, 1) if mu else None,
                                 "vramTotal": round(mt / 1024, 1) if mt else None,
                                 "vram": round(100 * mu / mt, 1) if mu and mt else None,
                                 "temp": temp, "power": power, "clock": clk, "fan": fan,
                                 "name": ",".join(parts[7:]).replace("NVIDIA ", "")}
            except FileNotFoundError:
                self.data = None
                return
            except Exception:
                pass
            self.data = None
            time.sleep(5)


# ---------------------------------------------------------------- Réseau (GetIfTable2)
class _Row2(ctypes.Structure):
    _fields_ = [("Luid", ctypes.c_ulonglong), ("Index", ctypes.c_ulong), ("Guid", ctypes.c_byte * 16),
                ("Alias", ctypes.c_wchar * 257), ("Description", ctypes.c_wchar * 257),
                ("PhysLen", ctypes.c_ulong), ("Phys", ctypes.c_ubyte * 32), ("PermPhys", ctypes.c_ubyte * 32),
                ("Mtu", ctypes.c_ulong), ("Type", ctypes.c_ulong), ("Tunnel", ctypes.c_int), ("Media", ctypes.c_int),
                ("PhysMedium", ctypes.c_int), ("Access", ctypes.c_int), ("Direction", ctypes.c_int),
                ("Flags", ctypes.c_ubyte), ("Oper", ctypes.c_int), ("Admin", ctypes.c_int),
                ("Connect", ctypes.c_int), ("NetGuid", ctypes.c_byte * 16), ("ConnType", ctypes.c_int),
                ("TxSpeed", ctypes.c_ulonglong), ("RxSpeed", ctypes.c_ulonglong),
                ("InOctets", ctypes.c_ulonglong), ("_in", ctypes.c_ulonglong * 8),
                ("OutOctets", ctypes.c_ulonglong), ("_out", ctypes.c_ulonglong * 8)]


class Net:
    def __init__(self):
        self.iphlp = ctypes.windll.iphlpapi
        self._prev = None

    def _read(self):
        ptr = ctypes.c_void_p()
        if self.iphlp.GetIfTable2(ctypes.byref(ptr)) != 0:
            return None
        try:
            n = ctypes.c_ulong.from_address(ptr.value).value
            base = ptr.value + 8  # NumEntries + alignement
            rx = tx = 0
            for i in range(n):
                r = _Row2.from_address(base + i * 1352)
                if r.Flags & 1 and r.Oper == 1:  # interface matérielle et active
                    rx += r.InOctets
                    tx += r.OutOctets
            return time.time(), rx, tx
        finally:
            self.iphlp.FreeMibTable(ptr)

    def sample(self):
        cur = self._read()
        out = {"down": 0, "up": 0}
        if cur and self._prev:
            dt = cur[0] - self._prev[0]
            if dt > 0:
                out = {"down": max(0, (cur[1] - self._prev[1]) / dt), "up": max(0, (cur[2] - self._prev[2]) / dt)}
        self._prev = cur
        return out


# ---------------------------------------------------------------- Volume (IAudioEndpointVolume via COM brut)
class _GUID(ctypes.Structure):
    _fields_ = [("a", ctypes.c_ulong), ("b", ctypes.c_ushort), ("c", ctypes.c_ushort), ("d", ctypes.c_ubyte * 8)]

    def __init__(self, s):
        import uuid
        u = uuid.UUID(s)
        super().__init__(u.time_low, u.time_mid, u.time_hi_version, (ctypes.c_ubyte * 8)(*u.bytes[8:]))


class Volume:
    """Accès au volume principal (flow=0) ou au micro (flow=1). Appels COM dans un thread dédié."""

    def __init__(self, flow=0):
        self.flow = flow
        self._lock = threading.Lock()
        self._ep = None
        self._ole = ctypes.windll.ole32

    def _vcall(self, obj, idx, argtypes, *args):
        vtbl = ctypes.cast(obj, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
        fn = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, *argtypes)(vtbl[idx])
        hr = fn(obj, *args)
        if hr < 0:
            raise OSError(hr)

    def _endpoint(self):
        if self._ep:
            return self._ep
        self._ole.CoInitializeEx(None, 0)
        enum = ctypes.c_void_p()
        hr = self._ole.CoCreateInstance(ctypes.byref(_GUID("BCDE0395-E52F-467C-8E3D-C4579291692E")), None, 1,
                                        ctypes.byref(_GUID("A95664D2-9614-4F35-A746-DE8DB63617E6")), ctypes.byref(enum))
        if hr < 0:
            raise OSError(hr)
        dev = ctypes.c_void_p()
        self._vcall(enum, 4, [ctypes.c_int, ctypes.c_int, ctypes.c_void_p], self.flow, 0, ctypes.byref(dev))  # GetDefaultAudioEndpoint
        ep = ctypes.c_void_p()
        self._vcall(dev, 3, [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_void_p, ctypes.c_void_p],
                    ctypes.byref(_GUID("5CDF2C82-841E-4546-9722-0CF74078229A")), 23, None, ctypes.byref(ep))  # Activate
        self._ep = ep
        return ep

    def _run(self, fn):
        # COM : on garde un thread unique pour l'objet endpoint
        with self._lock:
            if not hasattr(self, "_thr"):
                import queue
                self._q = queue.Queue()

                def worker():
                    while True:
                        f, box, ev = self._q.get()
                        try:
                            box["v"] = f()
                        except Exception as e:  # noqa
                            self._ep = None
                            box["e"] = e
                        ev.set()
                self._thr = threading.Thread(target=worker, daemon=True)
                self._thr.start()
        box, ev = {}, threading.Event()
        self._q.put((fn, box, ev))
        ev.wait(3)
        if "e" in box:
            raise box["e"]
        return box.get("v")

    def get(self):
        def f():
            ep = self._endpoint()
            lvl, mute = ctypes.c_float(), ctypes.c_int()
            self._vcall(ep, 9, [ctypes.c_void_p], ctypes.byref(lvl))   # GetMasterVolumeLevelScalar
            self._vcall(ep, 15, [ctypes.c_void_p], ctypes.byref(mute))  # GetMute
            return {"level": round(lvl.value * 100), "muted": bool(mute.value)}
        try:
            return self._run(f)
        except Exception:
            return None

    def set(self, level=None, muted=None):
        def f():
            ep = self._endpoint()
            if level is not None:
                self._vcall(ep, 7, [ctypes.c_float, ctypes.c_void_p], max(0.0, min(1.0, level / 100)), None)
            if muted is not None:
                self._vcall(ep, 14, [ctypes.c_int, ctypes.c_void_p], int(bool(muted)), None)
        self._run(f)


# ---------------------------------------------------------------- Lecture en cours (media.ps1)
class Media:
    def __init__(self):
        self.data = {"active": False}
        self.cover = None  # (clé, octets)
        threading.Thread(target=self._loop, daemon=True).start()

    def _loop(self):
        import base64
        import json
        import os
        script = os.path.join(os.path.dirname(os.path.abspath(__file__)), "media.ps1")
        while True:
            try:
                p = spawn(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script],
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
                for raw in p.stdout:
                    line = raw.decode("utf-8", "replace").strip()
                    if line.startswith("COVER "):
                        parts = line.split(" ", 2)
                        if len(parts) == 3:
                            self.cover = (parts[1], base64.b64decode(parts[2]))
                    elif line.startswith("{"):
                        d = json.loads(line)
                        if d.get("active"):
                            d["receivedAt"] = time.time() * 1000
                        self.data = d
            except Exception:
                pass
            self.data = {"active": False}
            time.sleep(5)


# ---------------------------------------------------------------- Agrégat
class Stats:
    def __init__(self):
        self.cpu = CPU()
        self.gpu = GPU()
        self.net = Net()
        self.volume = Volume(0)
        self.mic = Volume(1)
        self.media = Media()
        self.latest = {}
        self.cond = threading.Condition()
        threading.Thread(target=self._loop, daemon=True).start()

    def _loop(self):
        while True:
            time.sleep(1)
            try:
                snap = {"t": time.time(), "cpu": self.cpu.sample(), "ram": ram(), "gpu": self.gpu.data,
                        "net": self.net.sample(), "volume": self.volume.get(),
                        "mic": self.mic.get(), "media": self.media.data}
            except Exception as e:  # ne jamais tuer la boucle
                snap = {"t": time.time(), "error": str(e)}
            with self.cond:
                self.latest = snap
                self.cond.notify_all()

    def wait(self, timeout=5):
        with self.cond:
            self.cond.wait(timeout)
            return self.latest


if __name__ == "__main__":
    s = Stats()
    for _ in range(4):
        print(s.wait())
