# Stream Deck tablet

Turns an Android tablet into a **Stream Deck** for a Windows PC: touch keys to launch apps, keyboard shortcuts,
websites, media controls… along with live **CPU, graphics card, RAM and network** usage from the PC. The tablet
stays a normal tablet: the app opens and closes like any other.

> The interface is in English and French. It follows the language of the tablet or browser (French if it is in French, English otherwise).

- **USB** connection (cable, through `adb reverse`) or **Wi-Fi** (same network, paired with a 6-digit code).
- Keys can be edited from the tablet **or** from the PC's browser (drag and drop, pages, colors, automatic app
  icons, emojis, images).
- Live widgets: CPU, GPU, RAM, VRAM, GPU temperature, clock, volume slider, **now playing**
  (title, artist and cover of whatever is playing on the PC).
- **Two-state keys**: sound muted, mic muted, or manual toggle (the icon and color change).
- **Tablet audio in the PC's headphones** (through [scrcpy](https://github.com/Genymobile/scrcpy), over USB).
- Swipe to change pages.
- **Small PC app in the notification area**: it runs the server, restarts it if it crashes, and quitting it stops everything.
- Server written in 100% standard Python (no required dependencies).

## Requirements

| On the PC (Windows 10/11) | On the tablet (Android 8+) |
|---|---|
| [Python 3.10+](https://www.python.org/) (with "Add python.exe to PATH") | Developer options → **USB debugging** enabled (for USB) |
| [adb (platform-tools)](https://developer.android.com/tools/releases/platform-tools) for USB | The `StreamDeck.apk` app (see *Releases*, or build it yourself) |
| Optional: `pip install pillow` (sharper app icons) | |
| Optional: [scrcpy](https://github.com/Genymobile/scrcpy/releases) for tablet audio on the PC (Android 11+) | |
| Optional: NVIDIA card (GPU stats through `nvidia-smi`) | |

Put the `platform-tools` and `scrcpy` folders **inside this folder or right next to it** (or add them to the PATH):
the server finds them automatically.

## Installation

1. Download `StreamDeck-PC.zip` from [*Releases*](https://github.com/Drastix235/streamdeck-tablette/releases/latest)
   and extract it wherever you want.
2. Open `StreamDeck.exe`. Its icon appears in the notification area, behind the small arrow (^) next to the clock.
   The app is not signed, so Windows SmartScreen may show a warning the first time.
3. Install `StreamDeck.apk` on the tablet (e.g. `adb install StreamDeck.apk`), plug it in over USB and open the
   "Stream Deck" app. The first time, accept the USB debugging prompt on the tablet.

The default keys are generic (browser, Discord, Spotify, Steam, Files…): change them with the pencil ✏️ on the
tablet, or by double-clicking the PC app's icon. Your configuration is saved in `config.json`.

## The PC app

Right-click the icon next to the clock:

- **Configure keys** (or double-click the icon): opens the editor in the browser.
- **Stop / Start the server**: the icon turns gray while the server is stopped.
- **Start with Windows**: off by default.
- **Quit**: closes the app and everything it started. Nothing keeps running in the background.

**Updating from 1.2 or older?** Replace the `server` and `web` folders, add `StreamDeck.exe` to the
same folder and open it: it removes the old watchdog, its scheduled task and its startup shortcut.

## Wi-Fi

- The easiest way: plug the tablet in over USB **once**; it receives the PC's address and a secret token.
  Once unplugged, it switches to Wi-Fi by itself (same network as the PC), and back to USB when you plug it in again.
- Without a cable: on the app's connection screen, choose "Connect over Wi-Fi with a code". The 6-digit code is shown on the PC in Settings ⚙️ → Wi-Fi → "Pairing code".
  The PC is found automatically (UDP 47802).
- Windows may ask you to allow Python through the firewall: accept (private network).
- Settings → Wi-Fi → "Disconnect devices" revokes every Wi-Fi device.

## Usage

- **Change page**: swipe left/right, or use the tabs at the bottom.
- **Edit**: pencil ✏️ → tap a key to edit it, drag it to move it (or drop it on a tab to send it to another page).
  In edit mode, ✕ on a tab deletes the page and "+" adds one.
- **Settings** ⚙️: grid size, colors, displayed stats, Wi-Fi, configuration export/import.
- **Tablet audio → PC** ("Shortcuts" page): the tablet's sound plays on the PC's default audio output
  and the tablet goes silent; tap again to switch back. Requires scrcpy and the USB cable.

## Structure

```
server/   Python server: deck.py (HTTP + stats stream), stats.py, actions.py (keyboard, apps, volume…),
          apps.py (Start menu apps + icons), media.ps1 (now playing), tabaudio.py (scrcpy),
          default_config.json and default_config_en.json (default keys in French and English,
          picked from the Windows language)
pc/       Windows app (C#): StreamDeck.cs + build.ps1
web/      interface (HTML/CSS/JS, no framework), served to both the tablet and the PC's browser
android/  Android app (full-screen WebView): Java sources + build.sh (no Gradle)
```

## Building the PC app

`pc/build.ps1` uses the C# compiler that ships with Windows, so there is nothing to install:

```powershell
powershell -ExecutionPolicy Bypass -File pc\build.ps1
```

## Building the Android app

`android/build.sh` builds without Gradle, using `aapt2`, `javac`, `d8`, `zipalign` and `apksigner`. It expects an
`sdk/` folder next to `android/` containing `build-tools/` (version 34) and `platform/android.jar` (API 33), and a
JDK (keytool/javac). From Git Bash:

```bash
bash android/build.sh            # produces StreamDeck.apk
bash android/build.sh --install  # and installs it on the connected tablet
```

A local signing key (`android/deck.keystore`) is created on the first build; it is not in the repository.

## Security

- Over USB, the server can only be reached from the PC itself (`127.0.0.1`).
- Over Wi-Fi, every request must carry the secret token (HttpOnly cookie), obtained over USB or with a pairing code
  (5 attempts, 5 minutes). Host/Origin headers are checked against CSRF and DNS rebinding.
- Wi-Fi traffic is plain HTTP on the local network: use it on a network you trust.
- "Command" keys run whatever you type in them on the PC: don't paste commands you don't understand.

## Troubleshooting

- **Stuck on "Connecting to PC…"**: check the cable and USB debugging, or that both are on the same
  Wi-Fi; is the server running? (check the icon next to the clock). Logs: `deck.log`, `deck-crash.log`.
- **A shortcut doesn't work** in an app running as administrator: Windows blocks simulated keys sent to those windows.
- **Tablet audio**: see `tabaudio.log`; scrcpy must be present and the tablet connected over USB.
