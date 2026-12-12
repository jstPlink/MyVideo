package it.fplinio.myvideo;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(VlcPlayerPlugin.class);
        registerPlugin(AppUpdatePlugin.class);
        registerPlugin(OfflinePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
