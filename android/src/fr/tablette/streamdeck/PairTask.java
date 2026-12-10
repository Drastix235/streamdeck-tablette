package fr.tablette.streamdeck;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONObject;

/** Envoie le code d'appairage au PC ; en cas de succès, enregistre le jeton Wi-Fi. */
class PairTask implements Runnable {
    private final MainActivity act;
    private final String ip;
    private final String pin;

    PairTask(MainActivity act, String ip, String pin) {
        this.act = act;
        this.ip = ip.trim();
        this.pin = pin.trim();
    }

    @Override
    public void run() {
        JSONObject res = new JSONObject();
        try {
            HttpURLConnection c = (HttpURLConnection) new URL("http://" + ip + ":47800/api/pair").openConnection();
            c.setConnectTimeout(3000);
            c.setReadTimeout(5000);
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            byte[] body = new JSONObject().put("pin", pin).toString().getBytes(StandardCharsets.UTF_8);
            OutputStream out = c.getOutputStream();
            out.write(body);
            out.close();
            int code = c.getResponseCode();
            InputStream in = code < 400 ? c.getInputStream() : c.getErrorStream();
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] b = new byte[4096];
            int n;
            while (in != null && (n = in.read(b)) > 0) buf.write(b, 0, n);
            JSONObject r = new JSONObject(buf.toString("UTF-8"));
            if (r.has("token")) {
                JSONObject wifi = new JSONObject();
                wifi.put("ips", new JSONArray().put(ip));
                wifi.put("port", 47800);
                wifi.put("token", r.getString("token"));
                act.getSharedPreferences("deck", 0).edit().putString("wifi", wifi.toString()).apply();
                res.put("ok", true);
            } else {
                res.put("ok", false).put("error", r.optString("error", "Refusé"));
            }
        } catch (Exception e) {
            try {
                res.put("ok", false).put("error", "PC injoignable à " + ip);
            } catch (Exception ignored) {
            }
        }
        JsCall.post(act, "onPair", res.toString());
    }
}
