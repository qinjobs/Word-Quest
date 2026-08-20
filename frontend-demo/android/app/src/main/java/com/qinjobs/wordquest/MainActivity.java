package com.qinjobs.wordquest;

import com.getcapacitor.BridgeActivity;
import com.qinjobs.wordquest.speech.OfflineWordTtsPlugin;
import com.qinjobs.wordquest.speech.SherpaOnnxPlugin;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(OfflineWordTtsPlugin.class);
        registerPlugin(SherpaOnnxPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
