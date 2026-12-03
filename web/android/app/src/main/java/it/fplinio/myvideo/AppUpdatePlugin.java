package it.fplinio.myvideo;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Aggiornamento dell'app con un click (pagina Impostazioni):
 * install({ url }) scarica l'APK della release GitHub nella cache, invia eventi "progress" { pct }
 * e apre la finestra di installazione di Android. L'APK e' firmato sempre con la stessa chiave,
 * quindi si installa sopra la versione attuale mantenendo i dati.
 */
@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {

    private static final String RELEASE_PREFIX = "https://github.com/jstPlink/MyVideo/releases/download/";
    private volatile boolean busy = false;

    @PluginMethod
    public void install(PluginCall call) {
        String url = call.getString("url", "");
        if (url == null || !url.startsWith(RELEASE_PREFIX) || !url.endsWith(".apk")) {
            call.reject("Indirizzo dell'aggiornamento non valido");
            return;
        }
        // Android 8+: serve il permesso "installa app sconosciute" per MyVideo
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getContext().getPackageManager().canRequestPackageInstalls()) {
            Intent s = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
            s.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(s);
            call.reject("Consenti a MyVideo di installare app (si è aperta l'impostazione di Android), poi premi di nuovo Aggiorna.");
            return;
        }
        if (busy) {
            call.reject("Aggiornamento già in corso");
            return;
        }
        busy = true;
        new Thread(() -> {
            try {
                File dir = new File(getContext().getCacheDir(), "updates");
                if (!dir.exists() && !dir.mkdirs()) throw new Exception("Impossibile creare la cartella temporanea");
                File apk = new File(dir, "MyVideo-update.apk");
                download(url, apk);

                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
                Intent i = new Intent(Intent.ACTION_VIEW);
                i.setDataAndType(uri, "application/vnd.android.package-archive");
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i);

                JSObject ret = new JSObject();
                ret.put("started", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Aggiornamento non riuscito: " + e.getMessage());
            } finally {
                busy = false;
            }
        }).start();
    }

    private void download(String url, File dest) throws Exception {
        HttpURLConnection c = null;
        boolean ok = false;
        // GitHub reindirizza al CDN (sempre https): si seguono i redirect a mano, al massimo 5
        for (int hops = 0; hops < 5; hops++) {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            c.setRequestProperty("User-Agent", "MyVideo-Android");
            int code = c.getResponseCode();
            if (code >= 300 && code < 400) {
                String loc = c.getHeaderField("Location");
                c.disconnect();
                if (loc == null) throw new Exception("redirect senza destinazione");
                url = new URL(new URL(url), loc).toString();
                continue;
            }
            if (code != 200) { c.disconnect(); throw new Exception("HTTP " + code); }
            ok = true;
            break;
        }
        if (!ok) throw new Exception("troppi redirect");
        long total = c.getContentLengthLong();
        long got = 0;
        int last = -1;
        try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(dest)) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
                got += n;
                int pct = total > 0 ? (int) Math.min(99, got * 100 / total) : 0;
                if (pct != last) {
                    last = pct;
                    JSObject ev = new JSObject();
                    ev.put("pct", pct);
                    notifyListeners("progress", ev);
                }
            }
        } finally {
            c.disconnect();
        }
        if (total > 0 && got != total) throw new Exception("download incompleto");
        JSObject ev = new JSObject();
        ev.put("pct", 100);
        notifyListeners("progress", ev);
    }
}
