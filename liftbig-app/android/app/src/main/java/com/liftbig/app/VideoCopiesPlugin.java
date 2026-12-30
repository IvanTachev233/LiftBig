package com.liftbig.app;

import android.content.Context;
import android.util.Log;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Copies of uploaded videos for src/app/core/video-copies.ts. A playback link is a secret: nothing here logs it */
@CapacitorPlugin(name = "VideoCopies")
public class VideoCopiesPlugin extends Plugin {

    private static final String TAG = "VideoCopies";

    // One at a time, and one for all instances of the plugin: a rebuilt activity makes a new one
    private static final ExecutorService WORK = Executors.newSingleThreadExecutor();
    // Copying a large clip takes a while, and a download must not hold it up
    private static final ExecutorService KEEPING = Executors.newSingleThreadExecutor();
    private static VideoCopies copies;

    static synchronized VideoCopies copies(Context context) {
        if (copies == null) copies = VideoCopies.of(context.getApplicationContext());
        return copies;
    }

    /** Rejects the call and gives null unless there is a usable id, so the web side stays in the folder */
    private static String id(PluginCall call) {
        String id = call.getString("id");
        if (VideoStills.isId(id)) return id;
        call.reject("id must be a video's id");
        return null;
    }

    @PluginMethod
    public void path(PluginCall call) {
        String id = id(call);
        if (id == null) return;
        File copy = copies(getContext()).get(id);
        JSObject answer = new JSObject();
        if (copy != null) answer.put("path", copy.getPath());
        call.resolve(answer);
    }

    @PluginMethod
    public void download(PluginCall call) {
        String id = id(call);
        if (id == null) return;
        String url = call.getString("url");
        if (!VideoStills.isHttps(url)) {
            call.reject("url must be an https link");
            return;
        }
        VideoCopies copies = copies(getContext());
        Object request = copies.want(id);
        WORK.execute(() -> {
            try {
                call.resolve(new JSObject().put("path", copies.download(id, url, request).getPath()));
            } catch (IOException e) {
                call.reject("The video couldn't be copied");
            }
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        String id = id(call);
        if (id == null) return;
        copies(getContext()).stop(id);
        call.resolve();
    }

    @PluginMethod
    public void keep(PluginCall call) {
        String id = id(call);
        if (id == null) return;
        String name = call.getString("file");
        if (!SetRecorderPlugin.isFileName(name)) {
            call.reject("file must be a file name");
            return;
        }
        Context context = getContext();
        KEEPING.execute(() -> {
            try {
                copies(context).keep(id, new File(SetRecorderPlugin.clipsDir(context), name));
                call.resolve();
            } catch (IOException e) {
                Log.w(TAG, "Clip not kept", e);
                call.reject("The clip couldn't be kept");
            }
        });
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String id = id(call);
        if (id == null) return;
        copies(getContext()).remove(id);
        call.resolve();
    }

    /** The page that asked for a download is gone */
    @Override
    protected void handleOnDestroy() {
        copies(getContext()).stopAll();
    }
}
