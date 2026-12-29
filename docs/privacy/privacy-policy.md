# LiftBig privacy policy — text for `/privacy`

Text for LB-32, to replace the body of `liftbig-api/src/public-pages/privacy-page.ts` in G1a. Status: **approved by Ivan Tachev, 2026-10-21**. Neon region added 2026-10-22. The page takes the operator and contact from `PRIVACY_OPERATOR_NAME` / `PRIVACY_CONTACT_EMAIL`; the values are written out here. Checked against `records-of-processing.md` item by item.

Version `2026-10-28` (T1 A3b): adds error and crash reports (Sentry). Status: **approved by Ivan Tachev, 2026-10-28**. A3c puts it on the page and bumps `PRIVACY_VERSION`; until then `/privacy` serves `2026-10-21`, whose text stays in this file's git history (notes repo). Changes: the "What's new" line, "What we store" › Error and crash reports, "On your device", the legal basis table, "Who sees your data", "Data outside the UK", "What we don't do", "How long we keep it", "Deleting your account". A privacy-only change, so existing users get the notice, not a checkbox (`consent-texts.md`); no consent text changes.

Version `2026-11-06` (LB-38 B0): adds bug reports from the app. Status: **approved by Ivan Tachev, 2026-11-06** (GitHub wording re-approved the same day after O9). On the page (`privacy-page.ts`) with `PRIVACY_VERSION` bumped in LB-38 B10, 2026-11-06; the `2026-10-28` text stays in git history. Changes: the "What's new" line, "What we store" (new "Bug reports" paragraph), the legal basis table, "Who sees your data" (GitHub as a separate company that receives the report text, Google Cloud's row extended; GitHub wording revised 2026-11-06 after records O9: on a personal GitHub account no data processing agreement is available), "Data outside the UK", "How long we keep it", "Deleting your account". A privacy-only change, so existing users get the notice, not a checkbox (`consent-texts.md`); no consent text changes.

Version `2026-12-29` (T3 LB-R05, LB-R02): filming a set, uploading the video and analysing it. Status: **approved by Ivan Tachev, 2026-12-29**. On the page (`privacy-page.ts`) with `PRIVACY_VERSION` bumped in the same change; the `2026-11-06` text stays in git history. Changes: the "What's new" line, "What we store" (videos of sets), new "Videos of your sets", "On your device", the legal basis table, "Training data and your health", "Your choices" (`video_training`), "Who sees your data", "Data outside the UK", "How long we keep it", "Deleting your account".

Written ahead of the code, because uploading ships before the app reaches testers (Ivan, 2026-12-29). **It must not go to production before these are true:** uploads (LB-R02), the worker's copy without file details and the deletion of the original (V3c), deletion of videos at Vision with their set, workout and account (V4c, L1c), consent withdrawal passed on (L1c), a coach's access limited to workouts they assigned (L1b), and the `health_data` text naming videos. Set the version and date to the day it goes live. `records-of-processing.md` O5 lists what else has to happen before testers upload.

`PRIVACY_VERSION = '2026-12-29'`

Headings below sit one level under the page's: `##` here is the page `<h1>`, `###` its `<h2>`.

---

## Privacy policy

Version 2026-12-29 · Last updated 29 December 2026

What's new in this version: you can film your sets and, when video upload is turned on for your account, upload the videos to have your lifts analysed (see "Videos of your sets" below).

This policy explains what the LiftBig app stores about you, why, on what legal basis, who handles it for us, how long we keep it, and your rights. LiftBig is for people aged 18 or over.

### Who runs LiftBig

LiftBig is run by Ivan Tachev ("LiftBig", "we", "us"), the controller of your personal data. Questions about your data or this policy: <tachev.ivan1@gmail.com>.

### What we store

Your account:

- **Email address**: to sign in and to send you email codes.
- **Name**: shown in the app and to your coach.
- **Password hash**: a one-way hash of your password; the password itself is never stored.
- **Role**: whether you are a coach or a client.
- **Coach link**: the coach you train with, if any.
- **Settings**: your weight unit (kg or lb) and rest timer length.

Your training:

- **Workouts**: your own workouts, those a coach assigned you and those from a program you follow, with their name, date, start time, notes and status.
- **Sets**: the planned and logged reps and weight of each set, whether you made it, and notes, including notes your coach writes for you.
- **Videos of sets**, if you upload them: the video, details such as when it was filmed, and what we measure from it (see "Videos of your sets").
- **Lift records**: your rep maxes and best lifts.
- **Program enrollments**: the programs you follow, their start date and the maxes you entered.
- If you are a coach: the **exercises** you create, the **programs** you write and the **invites** you send. An invite holds the email address you typed in, so that person can join you.

Keeping your account safe:

- **Email codes**: the one-time codes that confirm your email and reset your password, stored only as a hash. A code stops working after 15 minutes.
- **Sessions**: for each device you're signed in on, a hash of its sign-in token and when it started and was last used.
- **Sign-in security data**: a count of wrong passwords and a temporary lock, and a counter that signs out your other devices when you change your password.

Your agreements and choices:

- **Terms and policy acceptance**: which version of the Terms of Use you accepted and which version of this policy you were shown, when, and from which app version.
- **Consent choices**: each time you give or withdraw a consent (see "Your choices"), which one, the wording version you saw, and when.

Our hosting provider also keeps standard request logs (such as IP address, time and the address requested) to run and protect the service.

### Error and crash reports

When the app crashes or the LiftBig server runs into an error, a report goes to our error tracking provider, Sentry, so we can find and fix the fault. A report holds:

- **What went wrong**: the type of error, its message and where in the code it happened.
- **Version**: the app version, or the server version.
- **From the app**: your phone's make and model, Android version, language and time zone, and its state at the time (such as free memory and storage, battery level, screen orientation, and whether it's rooted or an emulator); the screens you opened and the server requests the app made just before the error (the address and the result, not what was sent); and a random id that the reporting tool creates when the app is installed. That id isn't your account, your phone's hardware id or an advertising id, and a new one is made if you reinstall the app. The tool also counts app sessions and whether they ended in a crash.
- **From the server**: the kind of request that failed (such as "save a set"), its address without any search terms, your device's browser or app type, the result, and your LiftBig account's internal id (a random code, not your email or name) when you were signed in.

Reports never include your workouts, sets, notes or other training data, your email address, name or password, your sign-in tokens, or your IP address: the app and the server leave out what you send in a request and its sign-in and cookie headers, the server also removes IP addresses before a report leaves it, and Sentry is set not to store IP addresses.

### Bug reports

When you report a bug from Profile, we send what you typed ("What happened?" and, if you added it, "Steps to reproduce"), up to three screenshots you choose, and some details about your app and device: app version and build, platform, operating system version, device model, and your role. We store your report, and send a copy of it (without your account id, email, name or sign-in tokens) to the LiftBig team on GitHub, where our team tracks and fixes bugs. GitHub keeps that copy as a separate company under its own privacy statement (see "Who sees your data"), so please don't put anything in a report you wouldn't want kept there. Your screenshots are stored privately on our servers, not inside GitHub, and linked from the GitHub entry for the LiftBig team to view; nobody outside LiftBig can see them. We don't add anything from your device beyond what's listed here.

You can ask us to delete a report and its screenshots at any time (see "Deleting your account" or email us); the GitHub entry can also be deleted on request, though it carries no information that identifies you.

### Videos of your sets

The app can film a set, for up to 60 seconds. The first time you film, your phone asks you to allow the camera and the microphone. The app uses them only on its filming screen; without the microphone, your videos have no sound.

**On your phone.** A new video is kept in the app's own storage and isn't added to your phone's gallery. Unless video upload is turned on for your account, it stays there and isn't sent to us or anyone else.

**When you upload.** If video upload is turned on for your account, the app uploads each video you film once you've logged the set, and then removes it from your phone. We make a smaller copy without location or other hidden file details (the sound is kept), delete the file you uploaded, and analyse the copy to count your reps and measure the bar's path and speed (only for some lifts; the app says which before you film). To do that, the analysis finds the positions of your body and the weight plate in the picture. We don't use it to work out who you are, and we don't use face recognition. With the video we store when it was filmed, its length and size, your phone's model, the results, and any correction or rating you give a result.

**Who can see it.** Uploaded videos are stored privately. You can see yours, and your coach can see the ones of workouts they assigned you. We don't browse users' videos: we open one only to find and fix a fault, when you ask us to, or to improve the analysis if you turned on "Help improve lift analysis".

**Deleting.** An uploaded video and its results are kept until you delete the video, its set, its workout or your account. We then delete them from our storage; they can still be recovered for up to 7 days, and after that they're gone for good. A video that is only on your phone is deleted when you delete it, its set, its workout or your account in the app on that phone, when you film the set again, or when you uninstall the app. If the set, workout or account is deleted any other way (for example on another phone, on our website, or when you abandon a program), a video that is only on your phone can stay there until you uninstall the app. Signing out doesn't delete your videos.

**Other people.** Film only yourself, or people who have agreed to be filmed and to the video being uploaded (see section 6 of the Terms of Use). If you're in someone else's video and want it removed, email us.

### On your device

The app keeps your sign-in token (in the phone's secure storage), your theme choice, a copy of the workouts and exercises you last opened so you can use them offline, workout changes waiting to be sent, and any videos of your sets that are on your phone (see "Videos of your sets"). Waiting changes are removed once they're sent, or after 30 days; the offline copy after 30 days. The error reporting tool keeps its random id and any reports waiting to be sent. Uninstalling the app removes all of it. LiftBig uses no cookies, advertising IDs or trackers.

### Why we use it, and our legal basis

| What we do | Data | Legal basis |
| --- | --- | --- |
| Create and run your account, sign you in, send email codes | Account, email codes, sessions | Contract: needed to provide the app you signed up for |
| Store and show your training, work out personal bests, run programs | Training data | Contract, and your explicit consent because training data can say something about your health (see below) |
| Store and analyse the videos you upload, and show the results to you and your coach | Uploaded videos, their details and what's measured from them | Contract, and your explicit consent because they can say something about your health (see below) |
| Let you and your coach work together | Name, email, coach link, invites, the workouts your coach assigns you | Contract, and your explicit consent for training data |
| Keep accounts secure: wrong-password locks, signing out other devices, request logs | Sign-in security data, sessions, request logs | Legitimate interests: protecting your account and the service |
| Find and fix crashes and errors | Error and crash reports | Legitimate interests: keeping LiftBig working for you. Reports leave out your training data, email, name and IP address |
| Fix a bug you report | Your bug report, screenshots and device details | Contract: fixing a fault in the service you signed up for, and legitimate interests in finding it |
| Keep a record of what you agreed to and chose | Acceptance and consent records | Legitimate interests: being able to show what you agreed to and chose, which the law expects of us for consent |
| Use your videos to train and improve lift analysis | Videos you upload and what's measured from them | Your consent (`video_training`), off unless you turn it on |
| Email you LiftBig news and offers | Email address, name | Your consent (`product_emails`), off unless you turn it on |

Giving us your email, name and password is needed to have an account. Everything else is up to you.

### Training data and your health

Your workouts, lifts, notes and the videos you upload can say something about your health, for example your strength over time, how you move, or an injury you mention in a note. Under data protection law this may be health data, so we ask for your **explicit consent** to store and use it when you sign up. We use it only to run the app for you and to show it to a coach you link to. Filming and uploading videos is up to you, but LiftBig can't log your training without this consent, so to withdraw this consent you delete your account (see below) or email us and we delete it for you.

Please don't put medical details in notes that you don't want stored or seen by your coach.

### Your choices

These are optional, off unless you turn them on, and never a condition of using LiftBig:

- **Help improve lift analysis** (`video_training`): when you upload videos, LiftBig may use them, and what's measured from them, to train and improve its lift analysis.
- **News and offers by email** (`product_emails`): occasional emails about LiftBig. Each email also has an unsubscribe link.

Change either at any time in **Profile → Privacy**; withdrawing is as easy as giving. Withdrawing doesn't affect what we did before (including models already trained), but from then on we stop and won't include your videos in future training sets.

### Who sees your data

- **Your coach**: while you are linked to a coach, they see your name, your email and the workouts they assign you, including how you logged them and your notes on them (and the videos you uploaded of those workouts). They don't see your own workouts, lift records or program maxes.
- **Service providers** that handle data for us, under data processing agreements that only let them use it to provide their service to us:
  - **Google Cloud** (Cloud Run, Belgium) hosts the LiftBig server and its request logs, stores the videos you upload and runs our analysis of them (also Belgium), and (London, UK) stores bug report screenshots privately.
  - **Neon** hosts the database where your data is stored (AWS London, UK).
  - **Resend** sends our emails: it receives your email address and the email we send you, and stores its records in the United States.
  - **Sentry** receives and stores the error and crash reports (EU data region, Frankfurt, Germany).
- **Exercise videos**: some exercises show a video from **YouTube** or **Vimeo**. When you open such an exercise, the player loads from that service, which receives your IP address and device information and may store cookies under its own privacy policy. LiftBig doesn't send them anything about you.
- **GitHub**: when you report a bug, a copy of what you typed and the app and device details is stored in a private GitHub repository that only the LiftBig team can see, as an entry the team works on. It never includes your account id, email, name, sign-in tokens or your screenshots. GitHub, Inc. handles it as a separate company under its own privacy statement, not as our service provider. We share it with GitHub because we have a legitimate interest in tracking and fixing the bugs you report.
- **Others**: only if the law requires it, for example a court order.

### Data outside the UK

Your data is stored in the UK (the Neon database is in London), except the videos you upload and the files our analysis makes from them, which are stored in the EU (Belgium). Some of our providers process data outside the UK: Google Cloud runs the LiftBig server and stores and analyses your videos in the EU, and Sentry stores error and crash reports in the EU (Germany), which the UK recognises as giving adequate protection. Resend stores its records in the United States, and Neon, Google and Sentry (a US company) may process data elsewhere to run their services; those transfers are covered by the safeguards in each provider's data processing agreement. Bug report screenshots are stored in the UK (London); the GitHub entry for your report is stored by GitHub in the United States and other countries where it operates; GitHub is certified under the UK Extension to the EU–US Data Privacy Framework, which the UK recognises as giving adequate protection. Ask us for details.

### What we don't do

- No ads.
- No analytics or tracking. Error and crash reports are used only to find and fix faults.
- We don't sell your data or share it with anyone other than the people and providers above.
- No automated decisions that have legal or similarly significant effects on you.

### How long we keep it

| Data | Kept |
| --- | --- |
| Account, training, settings, acceptance and consent records | Until you delete your account |
| Email codes | Stop working after 15 minutes; removed at your next code request after an hour, or with your account |
| Sessions | Until you sign out or the session ends (30 days unused, 90 days at most); removed at your next sign-in, or with your account |
| Invites | Until accepted, or until the coach or the invited person deletes their account |
| Request logs | 30 days |
| Error and crash reports | Deleted automatically within 90 days |
| Videos you upload, and their results | Until you delete the video, its set, its workout or your account; gone for good 7 days after that |
| The file you uploaded, before we made the smaller copy | Deleted once the copy is made, or after 7 days at most; gone for good 7 days after that |
| Videos that are only on your phone | Until you delete the video, its set, its workout or your account in the app on that phone, or uninstall the app |
| Database backups | Overwritten within 7 days |
| Bug reports and screenshots | Screenshots deleted automatically within 90 days; your report until you delete your account, or 12 months, whichever is first |

### Deleting your account

In the app, open **Profile → Delete account**. Without the app, use the [account deletion page](delete-account).

- **Client**: your account and everything in it are deleted: workouts, sets, uploaded videos and their results, lift records, program enrollments, settings, email codes, sessions, acceptance and consent records, pending invites to your email, and your bug reports and their screenshots.
- **Coach**: your account is anonymised: your email, name and password are removed and it can no longer sign in. Your own workouts, your uploaded videos and their results, your invites, your acceptance and consent records, and your bug reports and their screenshots are deleted and your clients are unlinked from you. The exercises you created, the programs you wrote and the workouts you assigned stay in your clients' history, without your name or email.

Videos that are only on your phone are deleted when you delete your account in the app on that phone; if you use the account deletion page or another phone, uninstall the app to delete them.

Request logs, error and crash reports and backups aren't deleted with your account; they're deleted on the schedule in "How long we keep it". A GitHub entry made from a bug report also isn't deleted with your account, because it carries no information that identifies you; you can ask us to delete one.

### Your rights

You can ask us to:

- give you a copy of your data (access), including in a machine-readable form (portability);
- correct it (you can change your name and settings in the app);
- delete it (you can delete your account in the app);
- restrict or object to how we use it, where we rely on legitimate interests;
- stop using it for anything you consented to, by withdrawing that consent.

Email <tachev.ivan1@gmail.com>. We answer within one month. If you're unhappy with how we handle your data, you can complain to the Information Commissioner's Office (ICO): ico.org.uk/make-a-complaint, 0303 123 1113. We'd appreciate the chance to sort it out first.

### Changes to this policy

When this policy changes, the version and date above change. If a change matters to you, the app tells you the next time you open it. We ask for your consent again only for new optional uses.

### Contact

Ivan Tachev, <tachev.ivan1@gmail.com>
