package fr.tablette.streamdeck;

import org.json.JSONObject;

/** Appelle une fonction JavaScript de la page avec un argument texte, sur le fil d'interface. */
class JsCall implements Runnable {
    private final MainActivity act;
    private final String script;

    JsCall(MainActivity act, String fn, String arg) {
        this.act = act;
        this.script = "window." + fn + " && window." + fn + "(" + JSONObject.quote(arg) + ")";
    }

    static void post(MainActivity act, String fn, String arg) {
        act.runOnUiThread(new JsCall(act, fn, arg));
    }

    @Override
    public void run() {
        act.web.evaluateJavascript(script, null);
    }
}
