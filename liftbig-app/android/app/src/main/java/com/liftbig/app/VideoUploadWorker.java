package com.liftbig.app;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.Data;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkInfo;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.net.HttpURLConnection;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;

/** Uploads a set's video on Android 13 and older, which have no user-initiated jobs (ADR 0031) */
public class VideoUploadWorker extends Worker {

    private static final String ID = "id";
    private volatile ResumableUpload upload;

    public VideoUploadWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    static void schedule(Context context, String id) {
        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(VideoUploadWorker.class)
            .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.LINEAR, 10, TimeUnit.SECONDS)
            .setInputData(new Data.Builder().putString(ID, id).build())
            .build();
        WorkManager.getInstance(context).enqueueUniqueWork(name(id), ExistingWorkPolicy.REPLACE, request);
    }

    /** Asks WorkManager's database, so not for the main thread */
    static boolean isScheduled(Context context, String id) {
        try {
            for (WorkInfo work : WorkManager.getInstance(context).getWorkInfosForUniqueWork(name(id)).get()) {
                if (!work.getState().isFinished()) return true;
            }
        } catch (ExecutionException e) {
            // Unknown counts as gone: the web side announces the video again, which is safe
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        return false;
    }

    static void cancel(Context context, String id) {
        WorkManager.getInstance(context).cancelUniqueWork(name(id));
    }

    private static String name(String id) {
        return "video-upload-" + id;
    }

    @NonNull
    @Override
    public Result doWork() {
        Context context = getApplicationContext();
        String id = getInputData().getString(ID);
        VideoUploads.Pending pending = id == null ? null : VideoUploads.pending(context, id);
        if (pending == null) return Result.success();
        upload = new ResumableUpload(
            pending.url,
            pending.file,
            pending.contentType,
            (url) -> (HttpURLConnection) url.openConnection(),
            VideoUploads.progressOf(context, pending, (percent) -> {})
        );
        // Stopped before there was anything to stop
        if (isStopped()) return Result.retry();
        ResumableUpload.Outcome outcome = upload.send();
        VideoUploads.ended(context, pending, outcome);
        // How it ended is in VideoUploads; WorkManager only needs to know whether to run it again
        return outcome == ResumableUpload.Outcome.AGAIN ? Result.retry() : Result.success();
    }

    @Override
    public void onStopped() {
        ResumableUpload current = upload;
        if (current != null) current.stop();
    }
}
