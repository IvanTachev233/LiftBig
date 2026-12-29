package com.liftbig.app;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import androidx.annotation.ChecksSdkIntAtLeast;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.io.File;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Consumer;
import org.json.JSONException;

/**
 * The uploads this phone knows, by set id, in the app's private storage: a job
 * runs from here in a new process, without the web side, and the next start of
 * the app reads its result. The session URL is a secret: it is in no job, event
 * or list, and goes from the storage as soon as the upload is over. Writes are
 * commits, since the process may be gone a moment later.
 */
@SuppressLint("ApplySharedPref")
final class VideoUploads {

    static final String SESSION_GONE = "session_gone";
    static final String FILE_MISSING = "file_missing";
    private static final String STOPPED = "stopped";

    private static final String RUNNING = "running";
    private static final String DONE = "done";
    private static final String FAILED = "failed";

    /** Hears every change while the web side is there */
    static volatile Consumer<JSObject> listener;

    /** Bytes sent of the running uploads; a new process asks the server again */
    private static final Map<String, Long> sent = new ConcurrentHashMap<>();

    /** A stored upload that still has to be sent */
    static final class Pending {

        final String id;
        final String url;
        final File file;
        final String contentType;
        final String title;

        private Pending(Context context, JSObject stored) {
            id = stored.getString("id");
            url = stored.getString("url");
            file = new File(SetRecorderPlugin.clipsDir(context), stored.getString("file", ""));
            contentType = stored.getString("contentType");
            title = stored.getString("title");
        }

        private boolean sends(String otherUrl, File otherFile) {
            return url.equals(otherUrl) && file.equals(otherFile);
        }
    }

    private VideoUploads() {}

    /** False when Android doesn't take the job, which it only does while the app is on screen */
    static boolean start(Context context, String id, String url, File file, String contentType, String title) {
        // Never a second job for a set: the same upload goes on, also after a restart of the app, and
        // one of another clip or session makes room
        if (isScheduled(context, id)) {
            Pending now = pending(context, id);
            if (now != null && now.sends(url, file)) return true;
            cancel(context, id);
        }
        JSObject upload = new JSObject()
            .put("id", id)
            .put("state", RUNNING)
            .put("url", url)
            .put("file", file.getName())
            .put("contentType", contentType)
            .put("title", title)
            .put("total", file.length());
        sent.remove(id);
        save(context, id, upload);
        boolean scheduled = false;
        try {
            if (usesUserJob()) {
                scheduled = VideoUploadJob.schedule(context, id, file.length());
            } else {
                VideoUploadWorker.schedule(context, id);
                scheduled = true;
            }
        } finally {
            if (!scheduled) forget(context, id);
        }
        return scheduled;
    }

    static JSArray list(Context context) {
        JSArray uploads = new JSArray();
        for (String id : prefs(context).getAll().keySet()) {
            // Asked before the state is read: a job stores its result before it ends
            boolean scheduled = isScheduled(context, id);
            JSObject upload = read(context, id);
            if (upload == null) continue;
            if (RUNNING.equals(upload.getString("state")) && !scheduled) {
                // E.g. a force stop, a reboot, or Stop in Android's list of active apps
                upload.put("state", FAILED).put("failure", STOPPED);
            }
            uploads.put(shown(upload));
        }
        return uploads;
    }

    static void cancel(Context context, String id) {
        // First, so that the job finds nothing to report on
        forget(context, id);
        if (usesUserJob()) VideoUploadJob.cancel(context, id);
        else VideoUploadWorker.cancel(context, id);
    }

    static synchronized void forget(Context context, String id) {
        sent.remove(id);
        prefs(context).edit().remove(id).commit();
    }

    /** What a job has to send; null when it was cancelled or is over */
    static Pending pending(Context context, String id) {
        JSObject upload = read(context, id);
        return upload != null && RUNNING.equals(upload.getString("state")) ? new Pending(context, upload) : null;
    }

    static ResumableUpload.Progress progressOf(Context context, Pending upload, Consumer<Integer> onPercent) {
        return new ResumableUpload.Progress() {
            private int shown = -1;

            @Override
            public void sent(long bytes, long total) {
                int percent = (int) ((bytes * 100) / total);
                if (percent == shown) return;
                shown = percent;
                synchronized (VideoUploads.class) {
                    if (!isCurrent(context, upload)) return;
                    sent.put(upload.id, bytes);
                    tell(read(context, upload.id));
                }
                onPercent.accept(percent);
            }
        };
    }

    /** Stores how the upload ended, unless it was cancelled or replaced; AGAIN leaves it running */
    static synchronized void ended(Context context, Pending upload, ResumableUpload.Outcome outcome) {
        if (outcome == ResumableUpload.Outcome.AGAIN || !isCurrent(context, upload)) return;
        JSObject stored = read(context, upload.id);
        stored.remove("url");
        if (outcome == ResumableUpload.Outcome.DONE) {
            stored.put("state", DONE);
        } else {
            boolean missing = outcome == ResumableUpload.Outcome.FILE_MISSING;
            stored.put("state", FAILED).put("failure", missing ? FILE_MISSING : SESSION_GONE);
        }
        save(context, upload.id, stored);
        tell(stored);
    }

    private static boolean isCurrent(Context context, Pending upload) {
        Pending now = pending(context, upload.id);
        return now != null && now.sends(upload.url, upload.file);
    }

    private static void tell(JSObject upload) {
        Consumer<JSObject> hears = listener;
        if (hears != null && upload != null) hears.accept(shown(upload));
    }

    /** What the web side may see */
    private static JSObject shown(JSObject upload) {
        String id = upload.getString("id");
        long total = upload.optLong("total");
        Long bytes = sent.get(id);
        JSObject shown = new JSObject()
            .put("id", id)
            .put("file", upload.getString("file"))
            .put("state", upload.getString("state"))
            .put("sent", DONE.equals(upload.getString("state")) ? total : bytes == null ? 0 : bytes)
            .put("total", total);
        if (upload.has("failure")) shown.put("failure", upload.getString("failure"));
        return shown;
    }

    /** Whether Android has a job for the set, running or waiting for its turn */
    private static boolean isScheduled(Context context, String id) {
        return usesUserJob() ? VideoUploadJob.isScheduled(context, id) : VideoUploadWorker.isScheduled(context, id);
    }

    @ChecksSdkIntAtLeast(api = Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
    private static boolean usesUserJob() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE;
    }

    private static JSObject read(Context context, String id) {
        String stored = prefs(context).getString(id, null);
        if (stored == null) return null;
        try {
            return new JSObject(stored);
        } catch (JSONException e) {
            return null;
        }
    }

    private static synchronized void save(Context context, String id, JSObject upload) {
        prefs(context).edit().putString(id, upload.toString()).commit();
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("video-uploads", Context.MODE_PRIVATE);
    }
}
