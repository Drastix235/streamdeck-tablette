# Stream Deck tablette

Transforme une tablette Android en **Stream Deck** pour un PC Windows : des touches tactiles pour lancer des
applis, des raccourcis clavier, des sites, des commandes média… avec l'utilisation du **processeur, de la carte
graphique, de la RAM et du réseau** du PC en direct. La tablette reste une tablette normale : l'appli s'ouvre et se
ferme comme n'importe quelle autre.

- Liaison **USB** (câble, via `adb reverse`) ou **Wi-Fi** (même réseau, appairage par code à 6 chiffres).
- Touches configurables depuis la tablette **ou** depuis le navigateur du PC (glisser-déposer, pages, couleurs,
  icônes d'applis automatiques, emojis, images).
- Widgets en direct : CPU, GPU, RAM, VRAM, température GPU, horloge, curseur de volume, **lecture en cours**
  (titre, artiste, pochette de ce qui joue sur le PC).
- **Touches à deux états** : son coupé, micro coupé, ou bascule manuelle (l'icône et la couleur changent).
- **Son de la tablette dans le casque du PC** (via [scrcpy](https://github.com/Genymobile/scrcpy), en USB).
- Changement de page en glissant le doigt.
- Serveur 100 % Python standard (aucune dépendance obligatoire), gardien qui le relance s'il s'arrête.

## Ce qu'il faut

| Côté PC (Windows 10/11) | Côté tablette (Android 8+) |
|---|---|
| [Python 3.10+](https://www.python.org/) (avec « Add python.exe to PATH ») | Options pour les développeurs → **Débogage USB** activé (pour l'USB) |
| [adb (platform-tools)](https://developer.android.com/tools/releases/platform-tools) pour l'USB | L'appli `StreamDeck.apk` (voir *Releases*, ou à compiler) |
| Facultatif : `pip install pillow` (icônes d'applis plus nettes) | |
| Facultatif : [scrcpy](https://github.com/Genymobile/scrcpy/releases) pour le son de la tablette sur le PC (Android 11+) | |
| Facultatif : carte NVIDIA (stats GPU via `nvidia-smi`) | |

Place les dossiers `platform-tools` et `scrcpy` **dans ce dossier ou juste à côté** (ou mets-les dans le PATH) :
le serveur les trouve tout seul.

## Installation

1. Télécharge ce dépôt (bouton *Code → Download ZIP*) et décompresse-le où tu veux.
2. Lance une fois :
   ```powershell
   powershell -ExecutionPolicy Bypass -File installer.ps1
   ```
   Le serveur démarre (port `47800`) et redémarrera avec Windows. Une icône **« Stream Deck - configurer »**
   apparaît sur le bureau.
3. Installe `StreamDeck.apk` sur la tablette (ex. `adb install StreamDeck.apk`), branche-la en USB et ouvre
   l'appli « Stream Deck ». La première fois, accepte l'autorisation de débogage USB sur la tablette.

Les touches par défaut sont génériques (navigateur, Discord, Spotify, Steam, Fichiers…) : change-les avec le
crayon ✏️ sur la tablette ou depuis l'icône du bureau. Ta configuration est enregistrée dans `config.json`.

## Wi-Fi

- Le plus simple : branche la tablette **une fois** en USB ; elle reçoit l'adresse du PC et un jeton secret.
  Débranchée, elle passe toute seule en Wi-Fi (même réseau que le PC), et repasse en USB quand on la rebranche.
- Sans câble : sur l'écran de connexion de l'appli, « Connexion Wi-Fi avec un code ». Le code à 6 chiffres
  s'affiche sur le PC dans Réglages ⚙️ → Wi-Fi → « Code d'appairage ». Le PC est trouvé automatiquement (UDP 47802).
- Windows peut demander d'autoriser Python dans le pare-feu : accepte (réseau privé).
- Réglages → Wi-Fi → « Déconnecter les appareils » révoque tous les appareils Wi-Fi.

## Utilisation

- **Changer de page** : glisser vers la gauche/droite, ou les onglets en bas.
- **Modifier** : crayon ✏️ → toucher une case pour la modifier, la faire glisser pour la déplacer
  (ou la lâcher sur un onglet pour l'envoyer sur une autre page). En mode modification, ✕ sur un onglet supprime
  la page, « + » en ajoute une.
- **Réglages** ⚙️ : taille de la grille, couleurs, stats affichées, Wi-Fi, export/import de la configuration.
- **Son de la tablette → PC** (page Raccourcis) : le son de la tablette sort sur la sortie audio par défaut du PC
  et la tablette se tait ; réappuyer pour revenir. Nécessite scrcpy et le câble USB.

## Structure

```
server/   serveur Python : deck.py (HTTP + flux des stats), stats.py, actions.py (clavier, applis, volume…),
          apps.py (applis du menu Démarrer + icônes), media.ps1 (lecture en cours), tabaudio.py (scrcpy),
          watchdog.pyw (gardien), default_config.json (touches par défaut)
web/      interface (HTML/CSS/JS sans framework), servie aux deux : tablette et navigateur du PC
android/  appli Android (WebView plein écran) : sources Java + build.sh (sans Gradle)
```

## Compiler l'appli Android

`android/build.sh` compile sans Gradle avec `aapt2`, `javac`, `d8`, `zipalign` et `apksigner`. Il attend un
dossier `sdk/` à côté de `android/` contenant `build-tools/` (version 34) et `platform/android.jar` (API 33), et un
JDK (keytool/javac). Depuis Git Bash :

```bash
bash android/build.sh            # produit StreamDeck.apk
bash android/build.sh --install  # et l'installe sur la tablette branchée
```

Une clé de signature locale (`android/deck.keystore`) est créée à la première compilation ; elle n'est pas
dans le dépôt.

## Sécurité

- En USB, le serveur n'est joignable que depuis le PC lui-même (`127.0.0.1`).
- En Wi-Fi, chaque requête doit porter le jeton secret (cookie HttpOnly), obtenu en USB ou par code d'appairage
  (5 essais, 5 minutes). Les en-têtes Host/Origin sont vérifiés contre le CSRF et le DNS rebinding.
- Le trafic Wi-Fi est en HTTP simple sur le réseau local : à utiliser sur un réseau de confiance.
- Les touches « Commande » exécutent ce que tu y écris sur le PC : ne colle pas de commandes que tu ne comprends pas.

## Dépannage

- **« Connexion au PC… » en boucle** : câble et débogage USB, ou même Wi-Fi que le PC ; le serveur tourne-t-il ?
  (relance-le avec l'icône du bureau). Journaux : `deck.log`, `watchdog.log`, `deck-crash.log`.
- **Un raccourci ne marche pas** dans une appli lancée en administrateur : Windows bloque les touches simulées
  vers ces fenêtres.
- **Son de la tablette** : voir `tabaudio.log` ; scrcpy doit être présent et la tablette branchée en USB.
