package fr.tablette.streamdeck;

import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/** Si le PC ne répond pas, on retourne sur l'écran de connexion qui réessaie tout seul. */
class DeckClient extends WebViewClient {
    @Override
    public void onReceivedError(WebView v, WebResourceRequest req, WebResourceError err) {
        if (req.isForMainFrame() && !req.getUrl().toString().startsWith("file:")) {
            v.loadUrl(MainActivity.LOADER);
        }
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
        // on reste dans l'appli pour le serveur du PC (USB ou Wi-Fi, port 47800) et l'écran de connexion
        android.net.Uri u = req.getUrl();
        boolean deck = "http".equals(u.getScheme()) && u.getPort() == 47800;
        return !(deck || u.toString().startsWith("file:///android_asset/"));
    }
}
