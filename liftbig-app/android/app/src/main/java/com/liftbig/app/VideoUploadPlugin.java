package com.liftbig.app;

import android.Manifest;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.util.function.Consumer;

/**
 * Uploads videos of sets for src/app/core/video-uploader.ts. The uploads
 * themselves are VideoUploads and its jobs, which go on without the web side.
 */
@CapacitorPlugin(
    name = "VideoUpload",
    permissions = @Permission(alias = VideoUploadPlugin.NOTIFICATIONS, strings = { Manifest.permission.POST_NOTIFICATIONS })
)
public class VideoUploadPlugin extends Plugin {

    static final String NOTIFICATIONS = "notifications";
    private final Consumer<JSObject> listener = (upload) -> notifyListeners("change", upload);

    @Override
    public void load() {
        VideoUploads.listener = listener;
    }

    @Override
    protected void handleOnDestroy() {
        // A new activity may already have taken over
        if (VideoUploads.listener == listener) VideoUploads.listener = null;
    }

    /** Asks once; an earlier no stands. Android 13 and older show no notification (VideoUploadWorker) */
    @PluginMethod
    public void allowNotifications(PluginCall call) {
        if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
            getPermissionState(NOTIFICATIONS) == PermissionState.PROMPT
        ) {
            requestPermissionForAlias(NOTIFICATIONS, call, "notificationsAnswered");
        } else {
            call.resolve();
        }
    }

    @PermissionCallback
    private void notificationsAnswered(PluginCall call) {
        call.resolve();
    }

    @PluginMethod
    public void start(PluginCall call) {
        String id = call.getString("id");
        String url = call.getString("url");
        String name = call.getString("file");
        if (id == null || url == null || name == null || !name.equals(new File(name).getName())) {
            call.reject("id, url and a file name are required", "FAILED");
            return;
        }
        File clip = new File(SetRecorderPlugin.clipsDir(getContext()), name);
        if (!clip.isFile()) {
            call.reject("No such clip", "FILE_MISSING");
            return;
        }
        String contentType = call.getString("contentType", "video/mp4");
        String title = call.getString("title", "");
        try {
            if (VideoUploads.start(getContext(), id, url, clip, contentType, title)) call.resolve();
            else call.reject("Android didn't take the upload", "NOT_ON_SCREEN");
        } catch (RuntimeException e) {
            call.reject("The upload couldn't be scheduled", "FAILED");
        }
    }

    @PluginMethod
    public void list(PluginCall call) {
        call.resolve(new JSObject().put("uploads", VideoUploads.list(getContext())));
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        String id = call.getString("id");
        if (id != null) VideoUploads.cancel(getContext(), id);
        call.resolve();
    }

    @PluginMethod
    public void forget(PluginCall call) {
        String id = call.getString("id");
        if (id != null) VideoUploads.forget(getContext(), id);
        call.resolve();
    }
}
