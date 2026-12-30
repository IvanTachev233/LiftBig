package com.liftbig.app;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.ExistingWorkPolicy;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.util.concurrent.TimeUnit;

/** Deletes a video's copy and pictures a day after they were last used, also when the app isn't opened again */
public class VideoCopiesExpiry extends Worker {

    public VideoCopiesExpiry(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    /** The day begins again with every use. Android may run it later than asked */
    static void schedule(Context context, String id) {
        enqueue(context, id, VideoCopies.KEPT_MS);
    }

    private static void enqueue(Context context, String name, long delayMs) {
        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(VideoCopiesExpiry.class)
            .setInitialDelay(delayMs, TimeUnit.MILLISECONDS)
            .build();
        WorkManager.getInstance(context).enqueueUniqueWork("video-copy-" + name, ExistingWorkPolicy.REPLACE, request);
    }

    /** Also for files written after the last use, e.g. by an app that was stopped at its work */
    static void run(Context context) {
        long next = VideoCopiesPlugin.copies(context).expire();
        // No video has this id
        if (next > 0) enqueue(context, "_rest", next);
    }

    @NonNull
    @Override
    public Result doWork() {
        run(getApplicationContext());
        return Result.success();
    }
}
