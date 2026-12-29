package com.liftbig.app;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Network;
import android.os.Build;
import android.os.PersistableBundle;
import androidx.annotation.RequiresApi;
import java.net.HttpURLConnection;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Uploads a set's video as a user-initiated data transfer job (Android 14 and
 * later; ADR 0031). Android shows its notification, doesn't hold it back when
 * the phone is locked and unplugged, and runs it again in a new process when
 * the app was killed. It can only be scheduled while the app is on screen.
 */
// The id range is for apps that share one namespace with WorkManager
@SuppressLint("SpecifyJobSchedulerIdRange")
@RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
public class VideoUploadJob extends JobService {

    private static final String NAMESPACE = "video-uploads";
    private static final String CHANNEL = "video-uploads";
    private static final String ID = "id";

    private static final class Run {

        final ResumableUpload upload;
        final Network network;

        Run(ResumableUpload upload, Network network) {
            this.upload = upload;
            this.network = network;
        }
    }

    /** By job id: one service runs the jobs of several sets */
    private final Map<Integer, Run> runs = new ConcurrentHashMap<>();

    static boolean schedule(Context context, String id, long bytes) {
        PersistableBundle extras = new PersistableBundle();
        // Only the id: Android's own dumps show a job's extras
        extras.putString(ID, id);
        JobInfo job = new JobInfo.Builder(jobId(id), new ComponentName(context, VideoUploadJob.class))
            .setUserInitiated(true)
            // Any network with internet, a VPN too: a NetworkRequest built by hand leaves VPNs out
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setEstimatedNetworkBytes(JobInfo.NETWORK_BYTES_UNKNOWN, bytes)
            .setBackoffCriteria(10_000, JobInfo.BACKOFF_POLICY_LINEAR)
            .setExtras(extras)
            .build();
        return scheduler(context).schedule(job) == JobScheduler.RESULT_SUCCESS;
    }

    static boolean isScheduled(Context context, String id) {
        return scheduler(context).getPendingJob(jobId(id)) != null;
    }

    static void cancel(Context context, String id) {
        scheduler(context).cancel(jobId(id));
    }

    /** Its own namespace keeps these ids apart from WorkManager's */
    private static JobScheduler scheduler(Context context) {
        return context.getSystemService(JobScheduler.class).forNamespace(NAMESPACE);
    }

    private static int jobId(String id) {
        return id.hashCode();
    }

    @Override
    public boolean onStartJob(JobParameters params) {
        VideoUploads.Pending upload = VideoUploads.pending(this, params.getExtras().getString(ID, ""));
        if (upload == null) return false;
        getSystemService(NotificationManager.class)
            .createNotificationChannel(
                new NotificationChannel(CHANNEL, getString(R.string.video_upload_channel), NotificationManager.IMPORTANCE_LOW)
            );
        show(params, upload, -1);

        Network network = params.getNetwork();
        ResumableUpload.Connector connector = (url) ->
            (HttpURLConnection) (network == null ? url.openConnection() : network.openConnection(url));
        Run run = new Run(
            new ResumableUpload(
                upload.url,
                upload.file,
                upload.contentType,
                connector,
                VideoUploads.progressOf(this, upload, (percent) -> show(params, upload, percent))
            ),
            network
        );
        runs.put(params.getJobId(), run);
        new Thread(() -> {
            ResumableUpload.Outcome outcome = run.upload.send();
            VideoUploads.ended(this, upload, outcome);
            // Unless Android stopped this run, or another took its place
            if (runs.remove(params.getJobId(), run)) {
                jobFinished(params, outcome == ResumableUpload.Outcome.AGAIN);
            }
        }).start();
        return true;
    }

    /** Android ends the run, for example when the network is gone, and starts it again later */
    @Override
    public boolean onStopJob(JobParameters params) {
        Run run = runs.remove(params.getJobId());
        if (run != null) run.upload.stop();
        return true;
    }

    /**
     * The phone moved to another network: carry on there from where the server is. Android also
     * calls this when only the network's details changed, which is no reason to start over.
     */
    @Override
    public void onNetworkChanged(JobParameters params) {
        Run run = runs.get(params.getJobId());
        if (run == null || Objects.equals(run.network, params.getNetwork())) return;
        onStopJob(params);
        if (!onStartJob(params)) jobFinished(params, false);
    }

    /** @param percent below 0 while it isn't known */
    private void show(JobParameters params, VideoUploads.Pending upload, int percent) {
        Notification.Builder notification = new Notification.Builder(this, CHANNEL)
            .setContentTitle(upload.title)
            .setContentText(getString(R.string.video_upload_text))
            .setSmallIcon(android.R.drawable.stat_sys_upload)
            .setOnlyAlertOnce(true)
            .setProgress(100, Math.max(percent, 0), percent < 0)
            .setContentIntent(
                PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE)
            );
        setNotification(params, params.getJobId(), notification.build(), JOB_END_NOTIFICATION_POLICY_REMOVE);
    }
}
