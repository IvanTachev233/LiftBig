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

/**
 * Copies of uploaded videos, and pictures of every video, for
 * src/app/core/video-copies.ts. While it works on one, "progress" events tell
 * how far it is. A playback link is a secret: nothing here logs it
 */
@CapacitorPlugin(name = "VideoCopies")
public class VideoCopiesPlugin extends Plugin {

    private static final String TAG = "VideoCopies";
    private static final String NO_ROOM = "NO_ROOM";

    // One at a time, and one for all instances of the plugin: a rebuilt activity makes a new one
    private static final ExecutorService WORK = Executors.newSingleThreadExecutor();
    // Copying a large clip takes a while, and a download must not hold it up
    private static final ExecutorService KEEPING = Executors.newSingleThreadExecutor();
    private static VideoCopies copies;

    static synchronized VideoCopies copies(Context context) {
        if (copies == null) copies = VideoCopies.of(context.getApplicationContext());
        return copies;
    }

    /** In case the worker came too late, or Android stopped the app before it knew that the user left */
    @Override
    public void load() {
        Context context = getContext().getApplicationContext();
        WORK.execute(() -> VideoCopiesExpiry.run(context));
    }

    private void tell(String id, int percent) {
        notifyListeners("progress", new JSObject().put("id", id).put("percent", percent));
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
        if (copy != null) VideoCopiesExpiry.schedule(getContext(), id);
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
        Context context = getContext();
        VideoCopies copies = copies(context);
        Object request = copies.want(id);
        // Now too: Android may stop the app on the way
        VideoCopiesExpiry.schedule(context, id);
        WORK.execute(() -> {
            try {
                File copy = copies.download(id, url, request, (percent) -> tell(id, percent));
                call.resolve(new JSObject().put("path", copy.getPath()));
            } catch (VideoCopies.NoRoom e) {
                call.reject("Not enough space for the video", NO_ROOM);
            } catch (IOException e) {
                call.reject("The video couldn't be copied");
            } finally {
                // Also for the part that has arrived
                VideoCopiesExpiry.schedule(context, id);
            }
        });
    }

    @PluginMethod
    public void pictures(PluginCall call) {
        String id = id(call);
        if (id == null) return;
        String name = call.getString("file");
        if (name != null && !SetRecorderPlugin.isFileName(name)) {
            call.reject("file must be a file name");
            return;
        }
        Context context = getContext();
        VideoCopies copies = copies(context);
        Object request = copies.want(id);
        VideoCopiesExpiry.schedule(context, id);
        File clip = name == null ? null : new File(SetRecorderPlugin.clipsDir(context), name);
        WORK.execute(() -> {
            try {
                File pictures = copies.pictures(id, clip, request, (percent) -> tell(id, percent));
                call.resolve(new JSObject().put("path", pictures.getPath()));
            } catch (IOException e) {
                Log.w(TAG, "No pictures", e);
                call.reject("The pictures couldn't be made");
            } finally {
                VideoCopiesExpiry.schedule(context, id);
            }
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        String id = id(call);
        if (id == null) return;
        copies(getContext()).stop(id);
        VideoCopiesExpiry.schedule(getContext(), id);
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
                VideoCopiesExpiry.schedule(context, id);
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

    /** The page that asked for them is gone */
    @Override
    protected void handleOnDestroy() {
        copies(getContext()).stopAll();
    }
}
