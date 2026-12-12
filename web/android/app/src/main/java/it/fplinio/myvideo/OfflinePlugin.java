package it.fplinio.myvideo;

import android.content.Context;
import android.os.PowerManager;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Modalita' offline: scarica i video (e i sottotitoli esterni) nella memoria privata dell'app.
 * download({ key, url, name }) salva in files/offline/<name>, invia eventi "progress" { key, got, total }
 * e riprende da dove era arrivato se il download e' stato interrotto (file .part + Range).
 * cancel({ key }) interrompe, remove({ names }) cancella i file, info() elenca i file e lo spazio libero.
 */
@CapacitorPlugin(name = "Offline")
public class OfflinePlugin extends Plugin {

    private final Map<String, Boolean> cancelled = new ConcurrentHashMap<>();

    private File dir() {
        File d = new File(getContext().getFilesDir(), "offline");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    /** Solo nomi semplici: niente percorsi. */
    private static boolean safe(String n) {
        return n != null && !n.isEmpty() && n.matches("[A-Za-z0-9._-]+") && !n.contains("..");
    }

    @PluginMethod
    public void download(PluginCall call) {
        final String key = call.getString("key", "");
        final String url = call.getString("url", "");
        final String name = call.getString("name", "");
        if (url == null || !(url.startsWith("http://") || url.startsWith("https://")) || !safe(name)) {
            call.reject("Parametri non validi");
            return;
        }
        cancelled.remove(key);
        new Thread(() -> {
            PowerManager.WakeLock wl = null;
            try {
                PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "myvideo:download");
                    wl.acquire(6 * 60 * 60 * 1000L);
                }
                File dest = new File(dir(), name);
                File part = new File(dir(), name + ".part");
                transfer(key, url, part);
                if (dest.exists()) dest.delete();
                if (!part.renameTo(dest)) throw new Exception("impossibile salvare il file");
                JSObject ret = new JSObject();
                ret.put("path", dest.getAbsolutePath());
                ret.put("size", dest.length());
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(cancelled.containsKey(key) ? "cancelled" : "Download non riuscito: " + e.getMessage());
            } finally {
                cancelled.remove(key);
                if (wl != null && wl.isHeld()) wl.release();
            }
        }).start();
    }

    private void transfer(String key, String url, File part) throws Exception {
        long have = part.exists() ? part.length() : 0;
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        if (have > 0) c.setRequestProperty("Range", "bytes=" + have + "-");
        int code = c.getResponseCode();
        boolean resumed = code == 206;
        if (code != 200 && code != 206) { c.disconnect(); throw new Exception("HTTP " + code); }
        if (!resumed) have = 0; // il server ha ignorato il Range: si riparte da zero
        long total = have + c.getContentLengthLong();
        if (c.getContentLengthLong() < 0) total = 0;
        long got = have;
        long lastEvent = 0;
        try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(part, resumed)) {
            byte[] buf = new byte[128 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) {
                if (cancelled.containsKey(key)) throw new Exception("cancelled");
                out.write(buf, 0, n);
                got += n;
                long now = System.currentTimeMillis();
                if (now - lastEvent > 500) {
                    lastEvent = now;
                    emit(key, got, total);
                }
            }
        } finally {
            c.disconnect();
        }
        if (total > 0 && got != total) throw new Exception("download incompleto");
        emit(key, got, total);
    }

    private void emit(String key, long got, long total) {
        JSObject ev = new JSObject();
        ev.put("key", key);
        ev.put("got", got);
        ev.put("total", total);
        notifyListeners("progress", ev);
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        String key = call.getString("key", "");
        cancelled.put(key, true);
        call.resolve();
    }

    @PluginMethod
    public void remove(PluginCall call) {
        JSArray names = call.getArray("names");
        boolean partials = Boolean.TRUE.equals(call.getBoolean("partials", false));
        try {
            if (names != null) {
                for (int i = 0; i < names.length(); i++) {
                    String n = names.getString(i);
                    if (!safe(n)) continue;
                    new File(dir(), n).delete();
                    if (partials) new File(dir(), n + ".part").delete();
                }
            }
        } catch (Exception ignored) { }
        call.resolve();
    }

    @PluginMethod
    public void info(PluginCall call) {
        JSArray files = new JSArray();
        File[] list = dir().listFiles();
        if (list != null) {
            for (File f : list) {
                if (f.getName().endsWith(".part")) continue;
                JSObject o = new JSObject();
                o.put("name", f.getName());
                o.put("size", f.length());
                files.put(o);
            }
        }
        JSObject ret = new JSObject();
        ret.put("files", files);
        ret.put("dir", dir().getAbsolutePath());
        ret.put("free", dir().getUsableSpace());
        call.resolve(ret);
    }
}
