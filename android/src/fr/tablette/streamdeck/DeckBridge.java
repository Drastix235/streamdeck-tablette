package fr.tablette.streamdeck;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.webkit.JavascriptInterface;

/** Exposé au JavaScript sous le nom window.AndroidDeck. */
class DeckBridge implements Runnable {
    private final MainActivity act;
    private final SharedPreferences prefs;

    DeckBridge(MainActivity act) {
        this.act = act;
        this.prefs = act.getSharedPreferences("deck", Context.MODE_PRIVATE);
    }

    @JavascriptInterface
    public void vibrate(int ms) {
        Vibrator v = (Vibrator) act.getSystemService(Context.VIBRATOR_SERVICE);
        if (v == null || !v.hasVibrator()) return;
        v.vibrate(VibrationEffect.createOneShot(Math.max(1, Math.min(ms, 200)), VibrationEffect.DEFAULT_AMPLITUDE));
    }

    @JavascriptInterface
    public String version() {
        return "1.1";
    }

    /** Infos Wi-Fi du PC (adresses, port, jeton), données par le PC pendant une connexion USB. */
    @JavascriptInterface
    public void saveWifi(String json) {
        prefs.edit().putString("wifi", json).apply();
    }

    @JavascriptInterface
    public String getWifi() {
        return prefs.getString("wifi", "");
    }

    @JavascriptInterface
    public void forgetWifi() {
        prefs.edit().remove("wifi").apply();
    }

    /** Cherche le PC sur le Wi-Fi ; réponse via window.onDiscover(liste). */
    @JavascriptInterface
    public void discover() {
        new Thread(new DiscoverTask(act)).start();
    }

    /** Appairage par code à 6 chiffres ; réponse via window.onPair(résultat). */
    @JavascriptInterface
    public void pair(String ip, String pin) {
        new Thread(new PairTask(act, ip, pin)).start();
    }

    /** Retour à l'écran de connexion (essaie USB puis Wi-Fi). */
    @JavascriptInterface
    public void reconnect() {
        act.runOnUiThread(this);
    }

    @Override
    public void run() {
        act.web.loadUrl(MainActivity.LOADER);
    }
}
