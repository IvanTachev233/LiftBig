package com.liftbig.app;

import android.content.Context;
import android.util.Log;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;

/**
 * Still images of videos for src/app/core/video-stills.ts. A playback link is
 * a secret for as long as it works: nothing here logs it, and an exception
 * that may quote it goes no further.
 */
@CapacitorPlugin(name = "VideoStills")
public class VideoStillsPlugin extends Plugin {

    private static final String TAG = "VideoStills";

    // One at a time, and one for all instances of the plugin: a rebuilt activity makes a new one
    private static final ExecutorService WORK = Executors.newSingleThreadExecutor();

    @Override
    public void load() {
        Context context = getContext().getApplicationContext();
        WORK.execute(() -> VideoStills.clearUnfinished(context));
    }

    /** Rejects the call and gives null unless there is a usable id, so the web side stays in the folder */
    private static String id(PluginCall call) {
        String id = call.getString("id");
        if (VideoStills.isId(id)) return id;
        call.reject("id must be a video's id");
        return null;
    }

    @PluginMethod
    public void make(PluginCall call) {
        String id = id(call);
        if (id == null) return;
        String name = call.getString("file");
        String url = call.getString("url");
        Context context = getContext().getApplicationContext();
        VideoStills.Source source;
        if (SetRecorderPlugin.isFileName(name)) {
            source = (reader) -> reader.setDataSource(new File(SetRecorderPlugin.clipsDir(context), name).getPath());
        } else if (name == null && VideoStills.isHttps(url)) {
            source = VideoStills.link(url, (link) -> (HttpURLConnection) link.openConnection());
        } else {
            call.reject("file must be a file name, or url an https link");
            return;
        }
        WORK.execute(() -> {
            try {
                call.resolve(new JSObject().put("path", VideoStills.make(context, id, source).getPath()));
            } catch (IOException | RuntimeException | OutOfMemoryError e) {
                // Before Android 8.1 the picture is read at its full size, which can be too much.
                // Only its kind, as the message may quote the link
                Log.w(TAG, "No still: " + e.getClass().getSimpleName());
                call.reject("Couldn't make a still image");
            }
        });
    }

    @PluginMethod
    public void path(PluginCall call) {
        String id = id(call);
        if (id == null) return;
        File still = VideoStills.of(getContext(), id);
        JSObject answer = new JSObject();
        if (still.isFile()) answer.put("path", still.getPath());
        call.resolve(answer);
    }

    @PluginMethod
    public void remove(PluginCall call) {
        JSArray list = call.getArray("ids");
        List<String> ids;
        try {
            ids = list == null ? null : list.toList();
        } catch (JSONException e) {
            ids = null;
        }
        if (ids == null) {
            call.reject("ids must be a list of videos' ids");
            return;
        }
        Context context = getContext().getApplicationContext();
        // Before the first deletion: a wrong id must not leave half of them deleted
        for (Object id : ids) {
            if (!(id instanceof String) || !VideoStills.isId((String) id)) {
                call.reject("ids must be a list of videos' ids");
                return;
            }
        }
        List<String> removed = ids;
        delete(context, removed);
        // Whoever knows a video has its still, so its copy goes here too
        for (String id : removed) VideoCopiesPlugin.copies(context).remove(id);
        // Again behind the stills being made, which may be of these videos. The call doesn't wait
        // for that, as a slow link can hold it up
        WORK.execute(() -> delete(context, removed));
        call.resolve();
    }

    private static void delete(Context context, List<String> ids) {
        for (String id : ids) VideoStills.of(context, id).delete();
    }
}
