package com.liftbig.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SetRecorderPlugin.class);
        registerPlugin(VideoUploadPlugin.class);
        registerPlugin(VideoStillsPlugin.class);
        registerPlugin(VideoCopiesPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
