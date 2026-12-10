package fr.tablette.streamdeck;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONObject;

/** Diffuse « STREAMDECK? » sur le réseau local ; le serveur du PC répond avec son nom. */
class DiscoverTask implements Runnable {
    private final MainActivity act;

    DiscoverTask(MainActivity act) {
        this.act = act;
    }

    @Override
    public void run() {
        JSONArray found = new JSONArray();
        DatagramSocket sock = null;
        try {
            sock = new DatagramSocket();
            sock.setBroadcast(true);
            sock.setSoTimeout(1500);
            byte[] msg = "STREAMDECK?".getBytes(StandardCharsets.US_ASCII);
            sock.send(new DatagramPacket(msg, msg.length, InetAddress.getByName("255.255.255.255"), 47802));
            long end = System.currentTimeMillis() + 1500;
            byte[] buf = new byte[512];
            while (System.currentTimeMillis() < end) {
                DatagramPacket p = new DatagramPacket(buf, buf.length);
                try {
                    sock.receive(p);
                } catch (SocketTimeoutException e) {
                    break;
                }
                JSONObject o = new JSONObject(new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8));
                o.put("ip", p.getAddress().getHostAddress());
                found.put(o);
            }
        } catch (Exception e) {
            // pas de réseau : liste vide
        } finally {
            if (sock != null) sock.close();
        }
        JsCall.post(act, "onDiscover", found.toString());
    }
}
