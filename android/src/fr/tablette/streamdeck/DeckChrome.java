package fr.tablette.streamdeck;

import android.net.Uri;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;

/** Permet de choisir une image dans la galerie pour l'icône d'une touche. */
class DeckChrome extends WebChromeClient {
    static final int FILE_REQUEST = 42;
    private final MainActivity act;

    DeckChrome(MainActivity act) {
        this.act = act;
    }

    @Override
    public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, WebChromeClient.FileChooserParams params) {
        if (act.fileCallback != null) act.fileCallback.onReceiveValue(null);
        act.fileCallback = cb;
        try {
            act.startActivityForResult(params.createIntent(), FILE_REQUEST);
        } catch (Exception e) {
            act.fileCallback = null;
            return false;
        }
        return true;
    }
}
