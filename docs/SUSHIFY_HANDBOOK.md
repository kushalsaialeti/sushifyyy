# Sushifyyyy handbook

This is the implementation reference for the listener app, creator website and Super Admin console. The [design handoff](../design/SUSHIFYYYY_CODEX_HANDOFF.md) records design intent. Some prototype behaviours, including simulated media, differ from the implementation.

## Current release · Android 1.0.2 and Creator Studio

Android version code 5 keeps the package and signing identity from 1.0.1. The APK uses compressed native libraries with extraction during installation and v2/v3 signing. This changes installed storage use without requesting new permissions or migrating app data. A clean Android 16 emulator installed 1.0.1 but failed to load React Native under ARM translation. With 1.0.2, both an update and a fresh install reached a running listener activity on the same emulator. The fresh install displayed Listen and Google sign-in. That result does not identify the cause of the separate POCO installer message. Follow the [install and launch checks](ANDROID_RELEASE.md#4-install-and-launch-checks) before distributing updates.

This section supersedes older mobile Studio instructions below. The public APK only includes the listener routes in **app/**. The previous screens in **creator-native/** are archived outside Expo Router. **Export important drafts with the older build before installing this update.** The new app has no project browser, and uninstalling or clearing storage can erase local media. There is no automatic transfer to the web.

- **Listeners** open Listen as guests. A fourth song start or 720 seconds of playback requires Google. Pausing does not consume playback time. Personal libraries, profiles, favorites, playlists and offline downloads require a Google account. The song trial does not meter public video links. The app uses Supabase PKCE and accepts only the listener callback `sushifyyyy://listen`. A listener sign-in never requests creator access. There is no recording or camera permission.
- **Creators** open [Creator Studio](https://sushifyyy-creators.vercel.app/). For development, run `npm run creator:dev` from the repository and open [local Studio](http://127.0.0.1:5174/). Vite reads the public Supabase URL and publishable key from the root environment. Sign in with Google or register by email and password, confirm email and sign in. The web client uses its own per-tab session and PKCE. Auth identities can be shared across clients. Permission to publish is a separate server decision. Select **Send request to admin** to call song-catalog with requestStudio.
- **Studio verification** runs in creator-web/src/main.tsx and PublishingVerification.tsx. For approved accounts with a verified authenticator, Studio waits for a six-digit code before opening the workspace unless this tab already has an AAL2 session. Enter the code from your existing authenticator in Studio. Signing into the separate admin console does not verify this tab. Supabase handles the challenge and renews the session. The site checks access again before mounting either media panel. The app does not save codes or modify enrollment. Server MFA checks still apply to admin publishing. No database changes are needed. Video listing now displays the server error if access is denied. Test both a signed-in creator and an admin with and without a verified session using tests/catalog-edge-audit.cjs. Confirm a real code and upload separately.
- **Administrators** open the separate admin console, authenticate with MFA, find the pending account under Creators and approve or revoke access. Studio checks the signed-in user, own creator status and studio_features on entry, focus and every minute. Online verification is required to open Studio. A temporary connection failure during editing leaves the recorder open for local saves. Revocation closes the editor on the next successful check. Save drafts frequently.
- **Record** uses browser microphone permission and MediaRecorder. Pause, resume, stop, append files, seek on the waveform, mark a selection, keep or cut it, undo, mix a backing track and adjust volumes and timing. Save one draft per user in IndexedDB on this browser origin. Local drafts are unencrypted and can be lost when site data is cleared. Export WAV when enabled or choose **Use mix for publishing**, then check **Use Studio mix** in Music & lyrics. Browser capture can use a compressed codec. Rendering a mono 44.1 kHz 16-bit WAV does not restore source fidelity. Tracks are capped at nine minutes. Native monitoring, live splitting, camera capture and the legacy 14-day mobile creator lease are outside this web version.
- **Publishing** uses the same SongCatalog form in both web clients. Choose the original WAV or FLAC for byte-preserving delivery. The server checks authorization, ownership, size and checksum before publication. Raw drafts remain local. Video-enabled creators can upload through signed Cloudinary chunks, publish, hide and delete videos. The Edge Function checks identity, admin MFA or creator approval and video permissions, then checks uploaded metadata with Cloudinary. The actor-taking video RPC and video flag lookup are service-role only. Hiding a listing leaves its public media URLs accessible. Cloudinary credentials belong only in server secrets.
- **Video uploads** use the Videos tab and creator-web/src/upload.ts. The server signs a unique owner-scoped public ID and timestamp for original uploads. The browser sends a single multipart file up to 6 MiB and uses 6 MiB chunks for larger files. Conversion is requested at delivery. The earlier signed parameters remain available to older clients. The 500 MiB application limit does not override Cloudinary plan limits. Check reported service errors before retrying. Registration requires a complete matching ID and server verification of the original. Existing creator checks, admin MFA and database ownership rules still apply. The edge audit simulates uploads. A real authenticated file is needed for end-to-end acceptance.
- **Deployment** uses the separate Vercel project sushifyyy-creators. Git builds must use creator-web as the project root with parent source access enabled, the two EXPO_PUBLIC_SUPABASE variables, and creator-web/vercel.json. Install and build from the repository parent with npm ci and npm run creator:build. Serve creator-web/dist. For a manual static deployment only, package the dist contents with creator-web/deploy/vercel.json. The repository root config belongs to admin. Supabase allows the exact production callback `https://sushifyyy-creators.vercel.app/` and local callback `http://127.0.0.1:5174/`. Keep explicit redirects and review legacy invitation templates before changing the shared default site URL. Local browser drafts stay on their original origin. Export them before switching sites. Verify the production HTML and assets against the build, check sign-in controls, and test authentication and creator approval separately.
- **Verification** runs `npm run test:release`, both web builds, mobile type checking, Expo lint and the Android release checks. Confirm Google consent and cold return on a physical phone. In a real browser test email confirmation, approval, mic capture, reopening a draft, publishing and revocation with separate accounts. Confirm Cloudinary playback and deletion with a test asset. These interactive tests remain outstanding.

## System overview

Sushifyyyy uses **Supabase Auth, Postgres, Edge Functions and private Storage** for the listening catalog, listener libraries, creator access, invitations and audit history. Web drafts stay in browser IndexedDB. Legacy mobile projects used SQLite and local files. Approved creators explicitly select finished audio and lyrics to publish online. Admins manage the same catalog in the web console.

```mermaid
flowchart LR
  Phone["Creator website"] -->|Session| Auth["Supabase Auth"]
  Phone -->|Own account status and effective features| DB["Supabase Postgres"]
  Phone --> Local["Browser drafts in IndexedDB"]
  Listener["Guest or Google listener"] --> Catalog["Song catalog Edge Function"]
  Phone -->|Explicit finished song upload| Catalog
  Catalog --> DB
  Catalog --> Originals["Private original audio storage"]
  Listener -->|Time-limited signed playback URL| Originals
  Originals -->|Explicit verified download| Library["Account-specific audio files on phone"]
  Catalog -->|Lyrics and checksum| Library
  Library -->|Offline playback| Listener
  Admin["Admin web app"] -->|Session| Auth
  Admin -->|Authenticated admin requests| Edge["Supabase Edge Functions"]
  Edge -->|Verify identity and send invitations| Auth
  Edge -->|Authorize admin and apply audited changes| DB
```

| Area | Source | Responsibility |
| --- | --- | --- |
| Mobile routes | [app](../app) | Splash, Listen, videos, listener profiles and libraries |
| Creator website | [creator-web](../creator-web) | Auth, access requests, recording, editing and publishing |
| Legacy mobile state | [creatorStudio.ts](../src/store/creatorStudio.ts) | Zustand projects, effect history, workflow progress, preferences and active export state |
| Device persistence | [studioDatabase.ts](../src/services/studioDatabase.ts), [waveFile.ts](../src/services/waveFile.ts) | One database and owned media directories per approved account |
| Device integrations | [DeviceAudioEngine.ts](../src/services/DeviceAudioEngine.ts), [StudioAudioRoute](../modules/studio-audio-route), [camera route](../app/studio/%5BprojectId%5D/video/camera.tsx) | Microphone, audio output observation and delegated camera capture |
| Web admin | [admin-web](../admin-web) | React and Vite console with Supabase sign-in and administrative actions |
| Online authority | [Supabase migrations](../supabase/migrations), [Edge Functions](../supabase/functions) | Account status, permissions, invitations, and the server-side audit trail |

### Expo and native Android configuration

Android builds use the checked-in Gradle project, manifest and resources. Preserve the custom Studio preview build, signing setup and restricted login callbacks when updating native dependencies. Expo configuration and plugins still support the Expo tooling and iOS generation. Running a clean Android prebuild can overwrite manual changes.

Install native peers directly. In particular, `expo-audio` needs `expo-asset`, which is also listed in the dynamic Expo config. When editing shared settings, update the native files and run `npm run check:android-config`. The Android build script runs this check before Gradle. It verifies identity, version, login hosts, orientation, keyboard mode, backup, microphone permission, storage restrictions and theme values. Review other plugin changes manually. No plugin synchronization is performed by the check.

Only Expo Doctor’s generic `appConfigFieldsNotSyncedCheck` is disabled for this workflow. Run `npx expo-doctor --verbose` and `npx expo install --check` alongside the native check after SDK updates. These checks do not change user data or permissions.

### When the phone is offline

Open **Listen → Studio** on a device previously approved and verified online. The public catalog can show a connection error while the local workspace remains usable. The phone runs the audio engine, keeps drafts in SQLite and stores the media files locally. No desktop server, admin dashboard or creator phone needs to stay on for other people to stream an already published release.

| Operation | What happens without internet |
| --- | --- |
| Record, edit, mix and export | Available with a valid device grant, enabled features, local source files and the necessary phone permissions. Keep a separate copy of important exports. Local-only drafts do not follow the account to another device. |
| First login, approval and renewal | Require internet. Each device has up to 14 days from authentication. Token refresh and scheduled database reads cannot renew it. Expiry locks Studio and preserves drafts. |
| Revocation | Takes effect on the next successful access check or the offline deadline. The active app checks on foreground return and once per minute. |
| Publish a finished song | Reconnect and explicitly upload the selected file and lyrics. Recording and saving do not publish or queue a background upload. |
| Play and manage downloads | **Listen → Downloads** works offline on a phone with a remembered Google listener. It supports local search, playback, lyrics and removal. New downloads, the public catalog, guest playback and online library edits require a connection. |
| Manage creators, content and permissions | The admin console needs a connection, an authorized account and authenticator verification. |

### Scheduled catalog check

The linked project runs `sushify-catalog-health` in [Supabase Cron](https://supabase.com/dashboard/project/wfhermkfnhhqfsphonbo/integrations/cron/jobs) at 01:42, 07:42, 13:42 and 19:42 UTC. The operator installs it with [catalog-health.sql](../supabase/ops/catalog-health.sql) in the hosted SQL editor. Reapplying as the same database owner updates that job. The SQL is separate from application migrations so local development and other projects do not enable Cron automatically.

The job makes one read per run. It returns a constant and tests whether any published catalog row exists. An empty catalog is healthy. It does not fetch audio, read personal data, create plays or change user records. Only the scheduler writes run history. It introduces no client credentials, public endpoints, mobile timers or access grants.

On December 21, 2026 the first scheduled run succeeded at 07:42 UTC, returning one row in about 2 ms. The manual query showed no published release. Local grant checks also confirmed that a missing or blocked grant, clock rollback and the exact 14-day deadline all deny offline access. Open the job's **History** or run this in the SQL editor to verify execution.

```sql
select j.active, j.schedule, r.start_time, r.status, r.return_message
from cron.job j
left join cron.job_run_details r on r.jobid = j.jobid
where j.jobname = 'sushify-catalog-health'
order by r.start_time desc
limit 5;
```

Use the job toggle to pause it or run `select cron.unschedule('sushify-catalog-health');` to remove just this job. [Cron history](https://supabase.com/docs/guides/cron/quickstart) persists after removal. A successful run verifies database access only. [Supabase's free plan policy](https://supabase.com/docs/guides/platform/free-project-pausing) considers user database activity over seven days. Internal jobs have no documented exemption. Monitor the owner's warning emails. A paused database cannot run its own scheduler and must be restored through the dashboard.

### Mobile entry and account checks

1. The root loads the typeface, draws the pictorial splash and restores a session through the Supabase client. Session tokens are stored with Expo SecureStore. The client uses Supabase's built-in refresh coordination. Approved creators see a first-name greeting.
2. Email/password sign-in and Google OAuth produce a Supabase session. The Google flow exchanges a PKCE code returned to `sushifyyyy://listen` for listeners or `sushifyyyy://login` for Studio. The same app entry point accepts Supabase invitation callbacks when no creator session is open.
3. [CreatorAccess](../src/services/CreatorAccess.tsx) reads the signed-in user’s own `creators` row, then calls `studio_features()` for effective capabilities. The provider repeats those checks on app resume and relevant Auth state changes.
4. Pending and revoked accounts stay outside the protected studio routes. Revocation closes the local studio without deleting projects. An approved phone can reopen offline within its 14-day sign-in window. Each phone verifies its own login and caches its own grant.
5. Project metadata is saved in SQLite as the creator works. When reference counts reach zero, the app attempts to remove owned media after the database transaction commits. Sharing is initiated by the creator through the phone’s share sheet.

### Creator screens and feature behaviour

| Feature | Current behaviour | Edge cases and limits |
| --- | --- | --- |
| Splash | The bundled microphone artwork, a small image tile and animated music-signal bars appear at launch. Approved accounts see a first-name greeting. Super Admins can publish the tile image from **Splash branding** in the admin console. | The tile uses a bundled placeholder if the image is unset, unavailable, or fails to load. The published tile is visible before sign-in. Reduce Motion displays static bars and skips entrance animations. Tap to continue. |
| Home and Projects | Start, open, search, filter, rename, duplicate and delete local projects. A duplicate initially references the same original files. | Project deletion preserves existing exports. A duplicate keeps the referenced file alive. |
| Earphones | Android subscribes to audio device additions and removals through AudioManager. iOS reads AVAudioSession’s current route and subscribes to route notifications. Home and Studio show wired, USB, Bluetooth, other or unknown. | Android reports available output devices, which can differ from the active stream route. Wired/USB loss pauses an active take and stops monitoring. Bluetooth is informational. |
| BandLab Creator Studio | Unified multi-track studio (`app/studio/[projectId]/studio.tsx`) combining Track 1 (Vocals: live recording, waveform trim/loop, 1-tap FX presets + fine-tune sheet, undo/redo) and Track 2 (Beat/Karaoke: WAV/MP3/M4A import, M/S, volume, alignment), with a pinned transport bar, 4-beat count-in, BPM metronome, and live headphone monitoring via `StudioAudioRoute`. | Live monitoring, M4A encoding, MP3/M4A decoding, and baked video muxing require a native development or release build (`StudioAudioRoute`). Expo Go falls back gracefully when the native module is absent. |
| Recorder | Expo Audio opens microphone PCM capture. The app writes a mono WAV in the private studio directory, verifies its size, and commits the take to SQLite before it reports it saved. The level meter uses native layout events. | A finalized take can retry a failed project save with **Save draft** while the Recorder remains open. Native route detection and monitoring need a new development or release build. |
| Voice panel | **Save voice take to Files** copies the original WAV. **Delete voice take** removes the current saved take and its vocal edits after confirmation. These actions are available in Studio, Recorder, and Vocal Editor. | Deletion resets the project to Record and keeps attached karaoke, video and earlier exports. A copy made through the phone's file picker is independent of the studio take. A failed SQLite write restores the previous visible state. |
| Vocal Editor | Originals stay local. Undo/redo, trims, 1-tap presets (`Clean Studio`, `Warm Radio`, `Crisp Pop`, `Acoustic Hall`, `Lo-Fi Tape`, `Raw Dry`), and effect settings are kept per project. Enhanced preview renders temporary PCM audio; Original plays the captured file. | Noise and Strong Clean obey account permissions. DSP is lightweight and device-based. |
| Karaoke | Optional WAV, MP3, or M4A import, original file copy, waveform measurement for PCM and natively decoded beats, gains, mute, solo, intro trim and manual alignment. | Native builds decode MP3/M4A backing tracks to PCM during mix export via `StudioAudioRoute`. Hiding Karaoke skips its workflow. |
| Performance camera | The app asks for camera access, persists an Android pending-capture intent in `Paths.cache`, and hands capture to the phone’s system camera UI. On Android, `getPendingResultAsync()` recovers results if the OS kills the activity. | Controls vary by OS and camera app. A canceled capture or failed database write preserves the previous video. On iOS the app also requests microphone access for video sound. |
| Video sync | Native playback with manual trim and audio offset preview. Source metadata can supply a missing duration after capture. Includes **Extract & download audio from video** (native `StudioAudioRoute.decodeToWav` → WAV share/save sheet). | Export bakes the enhanced vocal + karaoke mix with sync trim and offset into MP4 via `StudioAudioRoute` when available, or copies the original video otherwise. |
| Cloudinary Videos & Reels feed | `supabase/migrations/20261222000000_cloudinary_videos.sql` + `supabase/functions/cloudinary-videos` + `src/services/cloudinaryVideos.ts`. Creators upload videos up to **500 MB** in 6 MB direct chunks to Cloudinary, which auto-transcodes to adaptive HLS (`sp_auto`, `.m3u8`), compressed MP4 (`q_auto:eco,vc_auto`), and extracted MP3 (`f_mp3,q_auto:eco`). `app/listen.tsx` provides separate **Voices** and **Videos** buttons; `VideoReelsFeed.tsx` renders an Instagram Reels / YouTube Shorts vertical paging feed with **Like**, **Save**, **Saved Videos** filter, and **Extract MP3**. | Requires `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` set in Supabase Edge Function secrets, plus pushing the migration and deploying `cloudinary-videos`. |
| Export and history | Local WAV (16/24-bit) and M4A (AAC 128/256/320 kbps) rendering with vocal effects and optional karaoke mix. Standard, High and Studio quality. Baked MP4 video export. The app verifies the file and saves its history before displaying completion. | M4A encoding and baked video muxing require a native build (`StudioAudioRoute`). Missing or unreadable exports show a warning. Active jobs protect their project from deletion. |
| Profile and Settings | Account details, sign-out, requested sample rate, noise options, Reduce Motion, haptics, device space and temporary preview cache. | OS storage metrics are device-wide. Clearing the preview cache leaves durable media alone. |

### On-device data

SQLite enables foreign keys and WAL. The schema currently records:

- `projects` for identity, order, workflow step, duration, status and export preferences.
- `takes` for the local WAV path, sample rate, duration and waveform peaks.
- `effects` for current parameters and undo/redo snapshots.
- `karaoke` and `videos` for local paths, mix settings and preview timing.
- `exports` for saved file URI, format, duration, size and historical project reference.
- `preferences` for creator preferences. Older compatibility fields may remain in the schema.

Durable files live under the app’s private document directory, partitioned by creator. To make a visible copy, use **Save to Files** and choose a writable local folder on Android. The app verifies that the copy contains the same number of bytes before showing success. On iOS, the action opens the system share sheet for choosing **Save to Files**. Karaoke uses a separate creator directory and temporary previews live in the app cache. SQLite stores paths and metadata. Removing a take removes its row and drops its effect history. The app prunes the recording only when the current creator’s projects no longer reference it. A device or process failure between file creation and database commit can leave an orphaned file.

## Backend and admin operations

| Backend object | Purpose and access |
| --- | --- |
| Supabase Auth | Issues user sessions for email/password and Google. The invite flow uses Auth email delivery. |
| `public.creators` | A pending, approved or revoked status for accounts that request Studio access or receive a creator invitation. Ordinary Google listener registration leaves this table untouched. RLS permits creators to read only their own row. |
| `public.studio_admins` | Explicit Super Admin UUID allowlist. Bootstrap through trusted SQL. Browser and mobile clients cannot edit or list it directly. |
| `public.feature_flags` | Global policy for each feature, with Everyone, Selected creators, and Hidden states. |
| `public.creator_permissions` | Per-creator override. A global Hidden rule wins over an enabled override. |
| `public.creator_access_audit` and `public.studio_audit` | Timestamped actor, target and details for approval, revocation, invitations, permission edits and publication. |
| `studio_features()` | Returns the approved signed-in creator’s effective flags. It takes no target account input. |
| `splash_branding`, `studio_splash_image()` | Stores one bounded JPEG tile. The read function exposes only that one public branding image. Clients have no direct table access. |
| `studio_admin_splash()` | A service-role-only routine that verifies the actor is a Super Admin. Publishing and removing the image write an audit event in the same transaction. |
| `studio_admin_operation()` | Service-role-only routine. Checks the actor’s admin role before protected reads or writes. Changes and their audit entries are committed in one Postgres transaction. |
| `creator-access` | Existing Edge Function for admin grant/revoke via the same server role boundary. |
| `studio-admin` | Edge Function used by the web console. Validates the bearer token with Auth. Allows dashboard reads, grant, decline, revoke, creator edits, batch publication, invitations and management of the splash image. |

The admin console provides an overview and pending requests, creator search and filtering, per-creator permission editing, email invitations with presets, draft feature changes with explicit publication, splash image publishing and a filtered audit log. The **Splash branding** screen crops the selected JPG or PNG to a 160 × 160 JPEG. Only this thumbnail is sent to Supabase. Publish makes it visible to anyone who opens the mobile app. Restore placeholder removes it. The overview currently includes the most recent 250 audit entries. The backend manages seven feature flags covering Karaoke, Video, Live monitoring, Noise reduction, Strong Clean, WAV export and Studio quality. Live loopback needs a native build, permission and a supported headphone route.

The web and mobile builds use a publishable key. The function runtime alone uses the service-role key, and identity comes from the verified bearer token rather than fields supplied by a browser. Invitation email delivery and the subsequent permission preset update are separate operations. If the update fails after delivery, the creator remains pending and an admin must review the account before approval.

### Running and deployment

- **Mobile:** `npm ci`, configure the root `.env` from the example, then `npx expo start`. Build with `npx expo run:android` or an EAS development build for earphone observation. Use a supported Apple build host for iOS.
- **Admin:** configure the same project’s publishable settings, then run `npm run admin:dev`. `npm run admin:build` builds the site. See [admin setup](../admin-web/README.md).
- **Supabase:** verify the intended target, apply the repository migrations, deploy the Edge Functions and bootstrap a verified Super Admin account. Splash publishing requires `20261127010000_splash_branding.sql` and the updated `studio-admin` Edge Function. Configure Auth providers, accepted redirect URLs and email delivery in the target project. Do not place the service-role key, SMTP secrets or database password in browser or Expo public environment variables.

If a development server reports a missing `expo-camera` plugin after updating the checkout, stop the old server and start a new one from the repository root with `npx expo start --clear`. The current Expo config uses `expo-image-picker` for system camera capture. Check the active plugin list with `npx expo config --type public`.

## Security and reliability audit

### Android release candidate · December 21, 2026

Follow [Android release operations](ANDROID_RELEASE.md) for exact Google credentials placement, redirect URLs, deploy order, signing, device acceptance, publication and rollback. The CLI applied the catalog and request-budget migrations and deployed song-catalog, studio-admin and creator-access to the linked Supabase project. The live public list changed from HTTP 404 to HTTP 200. It initially returned zero songs. The release check initially reported Google disabled and no release credentials. No admin web deployment or public APK distribution was performed.

The private 1.0.1-preview APK uses the development signing key and separate package `com.sushifyyyy.studio.preview`. Signature, package, permission, embedded bundle, ARM64 libraries and 16 KiB ZIP alignment checks passed. The APK build script checks for the bundle and React Native and Hermes libraries for each requested architecture. A Node helper streams the build artifact to generate its SHA-256 file. The x86_64 emulator installed the first ARM64 preview but could not load its native React Native library. Test the rebuilt standalone APK on an ARM64 phone before relying on it. The admin console built locally and served HTTP 200. Authenticated admin enrollment and publishing still require a real administrator.

The hosted check found Google enabled and signups allowed. Both listener and Studio authorization requests returned HTTP 302 to Google with the expected Supabase callback. This does not validate the Google client secret, consent, app redirect allowlist or completed session exchange.

### Android 1.0.1 stable release

The production app uses package `com.sushifyyyy.studio` and version code 4. The release owner approved starting with an empty catalog. The build accepts this case only when `SUSHIFY_ALLOW_EMPTY_CATALOG=1` is explicitly set. New releases appear in Listen when published. The app and preview have separate local storage. Export any important work from a preview before uninstalling it. See [signing and verification](ANDROID_RELEASE.md) for the public certificate fingerprint and key backup procedure. Only the signed APK and checksum belong in the GitHub release.

The admin site is omitted from the public GitHub homepage field. Removing the link does not restrict network access to the sign-in page. Admin data and actions still require a verified administrator session with a second factor. Keep the hosting configuration and distribute the console address directly to administrators.

**Android development startup.** An emulator download lost a byte in an import and ended with an extra carriage return, causing a `_dependencyMap` error. `metro.config.js` serves Android development bundles as a single JavaScript response when the client asks for multipart progress. Other requests use the Expo defaults. Restart Metro after changing this file. The Android request returned the same SHA-256 as a clean download. This affects progress reporting during local development only. It changes no credentials, storage or installed APK assets.

**Emulator walkthrough.** The x86_64 development app reached the [illustrated splash](android-preview/splash.png) and the empty Listen page at [360 dp](android-preview/listen-360.png), [390 dp](android-preview/listen-390.png) and [430 dp](android-preview/listen-430.png). Studio opened [creator sign-in](android-preview/studio-login.png). Back to listening returned to the public catalog. Selecting Favorites launched the browser. Google consent and callback completion are still outstanding. These captures precede a resize fix. On widening the window, a highlight retained its old width. `GlossFill` now recreates its SVG surface when window dimensions or scale change. The component check confirmed different surface keys at all three widths. Recheck the rendered highlight on a resizable device.

**Listen** opens after the illustrated launch even while the creator check is pending. The header leads to Studio and the Google profile. The microphone panel features the newest published release and offers playback. The empty view shows no fabricated releases. Search, favorites and playlist membership are filtered before paging on the server. Playlist order follows the time songs were added. The virtualized list has play, heart and song-menu buttons. The menu opens lyrics on demand or adds the track to a playlist. The pinned player shows position, skips ±15 seconds, pauses, opens lyrics and advances within loaded songs. Leaving the screen pauses playback. The guest gate offers Google or continued browsing. Signed playback requests and quota reports are distinct. Reports do not mint more signed URLs. The public list excludes private IDs, paths, checksums and lyric bodies.

**Google signup and return** use the installed Supabase client with an S256 PKCE challenge and a verifier scoped to the local flow. Expo Crypto supplies native secure randomness and SHA-256 when the runtime lacks those browser primitives. Only HTTPS backends are accepted. The selected flow ID and purpose are saved temporarily in SecureStore so an Android process restart can finish the exchange within ten minutes. Exact return destinations, single codes and the Google identity are checked. Session-token fragments in invite links are rejected. Configure the token-hash invitation template before inviting creators. A signed-in listener with no creator record sees an explicit request action. A pending creator sees the approval check. Admin approval is still required. A cached offline creator grant cannot authorize an online upload.

**Studio** retains the existing local WAV, mix and SQLite formats. In the unified Studio, the dock gives way to a fixed transport. Record becomes Pause and Resume. Stop saves to the project. Back offers Save draft or Keep editing. Discard remains a separate confirmed bin action. The timer shows tenths. The input meter reports peak dBFS and warns near full scale. Paused and saved clips support 1×, 2×, 4× and 8× zoom. The beat obeys mute, gain and alignment while monitoring, and stops on disconnect. Count-in cancels when leaving the foreground. Phone permission, adapter latency, background interruptions and audio quality need physical testing. The volume of live backing playback is capped at unity.

**Admin protection** requires server role checks and an authenticator session (AAL2) on the dashboard, grants, invitations, branding and admin catalog operations. The role-only checkAdmin call discloses only whether verification is complete. Dedicated admins publish through the console. Use a separate approved creator account on a phone. Browser sessions use sessionStorage. Rebuild and deploy the new console for enrollment and verification. The Vercel config declares content, frame, MIME and referrer restrictions. They take effect only once deployed. User authentication, admin enrollment and MFA recovery require testing against the hosted provider.

**Backend controls** in `supabase/functions/_shared/guard.ts` bound JSON reads before parsing, reject non-JSON and apply no-store responses. The optional SUSHIFY_WEB_ORIGINS secret restricts browser origins. `20261221000000_release_limits.sql` introduces a service-only, row-locked per-minute budget with probabilistic cleanup of stale buckets. The database receives only digests of budget identifiers. Signed-in actions are budgeted by account. Public actions share a ceiling with an additional forwarded-IP hint when available. Forwarded headers are not trusted for authorization. Invitations, reservations and upload checks have lower limits. Check volume and rejection rates before increasing traffic. These limits cannot protect provider-level bandwidth, unauthenticated malformed requests or already issued signed URLs. Use infrastructure controls as well. The guest trial remains resettable by a fresh installation.

**Verification** runs with `npm run test:release` for isolated database, Edge handler, player, recorder and Google browser-adapter checks. It does not create production users or deploy sample songs. Deno type checks, Expo lint, TypeScript, the Vite build, Metro startup and the debug Android build passed. The production readiness check confirmed public metadata access and denial of unauthenticated private requests at each of the three functions. A live Google consent round trip, verified admin upload and playback of a real original remain required. No security test proves the absence of all vulnerabilities.

### Public listening and song publication on December 5, 2026

The launch destination is **Listen**, which loads published song metadata without a login. Browsing, search and lyrics remain available after the trial ends. Guests can request three song starts or use 720 seconds of foreground playback, whichever ends first. A paused song resumes under the same play identifier. Replaying a finished song or selecting another song starts a new play. Guest usage is cumulative for the installation. The code does not reset it each day.

**Continue with Google** creates or signs into a listener account. It accepts a Google identity, including Google accounts registered with a non-Gmail address. Favorites, playlists and the listener profile are private to that account. The profile supports display name and bio. Playlists support creating, deleting, adding and removing songs, and advancing through loaded songs in the selected playlist. Catalog pages load 100 songs at a time. Search and library filters run in Postgres before paging. Load more to extend the playback queue.

Creator permissions remain independent. A listener opens **Creator access → Request creator access**, or signs into the creator login flow, which creates the pending request. The admin grants Studio access through the existing audited Edge Function. Existing approved creators keep their Studio access. Listener sign-in does not grant recording or uploading rights. The mobile publication route additionally requires approved Studio access. Online publication rechecks the server role even if an offline Studio grant is cached.

Creators use **Creator Home → Publish audio and lyrics**, or **Listen → Publish a song**. Admins use **Songs and lyrics** in the web console. Both can select a finished WAV, FLAC, MP3, M4A or AAC file, enter its title, artist and plain-text lyrics, and publish directly. The current upload limit is 50 MiB per song. Edit updates metadata and lyrics. Hide removes a song from new public catalog requests. Delete removes its storage object and catalog entry, including library references. Failed deletion remains available to its owner for retry. Ten unfinished upload reservations per owner bound abandoned upload entries. Complete or remove one before reserving more.

Uploads preserve original bytes through a signed, non-overwriting upload to the private `song-originals` bucket. The client computes SHA-256. Before publication, the Edge Function downloads the stored object and independently verifies its size, container signature and checksum. An incomplete or mismatched upload stays unpublished. My uploads and the admin page offer **Verify and publish** to recover an uploaded object if the completion request failed. A failed transfer can be removed and selected again. Standard uploads hold one file in memory and currently do not support resuming byte ranges. Studio files are uploaded only after explicit selection in Publish.

Delivery uses the stored original with no transcoding. WAV and FLAC can provide lossless source audio. Uploading an MP3 preserves its original encoded bytes. The listener's operating system handles decoding and output. A format unsupported by a phone reports a playback error. Native stream requests use expiring signed URLs and renew on resume. Removing or hiding a song prevents new authorized requests. An already buffered original or an issued URL can remain playable until its authorization expires. These trial limits govern the app's normal playback flow and do not provide DRM or prevent someone from clearing installation data or making a new guest token.

#### Listener downloads on Android and iOS

1. Sign in with Google on **Listen**. Open a song’s **… → Download song**. To save a complete playlist, choose **Playlists → playlist name → Download entire playlist**. The transfer uses every song ID in the ordered library snapshot, including songs beyond the current page and outside any active search.
2. Keep Listen open while downloading. The transfer shows the track number and per-file progress. Cancel preserves finished tracks. After interruption use **Downloads → Downloaded playlists → playlist name → Download missing songs**. Unavailable releases can leave gaps. Use **Update playlist download** from the online playlist to refresh membership. A saved playlist is a snapshot, so edits on another device and changes to online lyrics do not automatically change it.
3. In airplane mode open **Listen → Downloads** even if the public catalog shows a connection error. Play, pause, seek, skip or read the lyrics from the song menu. Select a downloaded playlist to play its saved songs in order. Only releases with supplied lyrics show text. The player prefers a local copy even in the online catalog.
4. Use **… → Remove download** to remove one song and its lyrics from this phone across all saved lists. Use the bin in a downloaded playlist to remove that local playlist and its unshared songs. Individual downloads and songs still used by another saved list survive playlist removal. The bin in **All downloads** clears this account’s offline library. Each action requires confirmation. The online playlist, favorites, creator uploads and Studio projects are separate.

**Storage and access.** [The download service](../src/services/listenerDownloads.ts) saves audio in an app-private documents folder and metadata, lyrics, individual saves and ordered playlist IDs in SQLite. The backend project and listener UUID scope both locations. On startup the app reads the existing Supabase session in SecureStore to identify the local library even if the access token cannot refresh. This lookup cannot authorize new downloads. Signing out or switching accounts stops playback and hides the previous account’s files. They remain on the phone until removed or app data is cleared. The 14-day creator grant does not govern listener playback.

**Delivery.** The deployed `song-catalog` action `download` checks the authenticated Google identity, request budget and published state. It returns song metadata, plain lyrics, the verified SHA-256 and a signed original URL valid for ten minutes. URLs and credentials are not saved in the library. The app downloads one file at a time, validates size and checksum, then moves the file into place and commits metadata. On reopening it removes unfinished files and stale entries. No new cloud tables or device media permissions are required.

**Limits.** A copy preserves the uploaded bytes. A lossy source remains lossy. Hashing reads one file into memory, up to 50 MiB. Device decoding support still applies. Interrupted files restart from the beginning. No background completion is promised. Hiding or removing an online song prevents fresh download tickets but cannot remotely erase existing copies. This is offline storage without DRM. Only publish music and lyrics licensed for downloads.

**Verification.** `npm run test:release` covers the Edge Function, filesystem and SQLite adapters, changed bytes, cancellation, restart, account separation, shared files, a 105-song playlist and disconnected player controls. The hosted guest check returned HTTP 403. The catalog was empty at verification. Complete the signed-in phone test in [Android release operations](ANDROID_RELEASE.md) with a cleared release.

#### Backend entry points and trust boundary

- `shared/catalog.ts` defines catalog types, supported file types and the upload limit.
- `supabase/migrations/20261205000000_listener_catalog.sql` adds `catalog_songs`, private `listener_profiles`, favorites, playlists and playlist songs, and hashed guest usage and play records. `catalog_operation` runs role checks, row locks and quota changes in a transaction. Anonymous and authenticated clients have no direct table access or RPC execution permission. Service-role calls pass an actor verified by the Edge Function.
- `supabase/functions/song-catalog/index.ts` exposes public metadata, guest-authorized streams, verified original uploads, publication and private listener-library actions. It validates Google identity for library actions and rechecks creator/admin authority for publication. `verify_jwt = false` permits public browsing at the gateway. The function explicitly verifies bearer sessions for privileged actions. Service secrets stay in the function environment.
- Guest playback identifiers and the private random guest token persist in device SecureStore. The database stores the token's SHA-256 hash. A heartbeat sends cumulative actual foreground playback time every five seconds. Reports are idempotent, cannot reduce recorded usage and must fit elapsed server time. Row locks serialize concurrent starts. A local meter stops playback at the time allowance and persists the latest report for recovery after a restart. A process crash between heartbeats can lose a few seconds of unreported time. Public guest endpoints still need infrastructure rate limiting for an internet-wide release.
- `src/hooks/useCatalogPlayer.ts`, `src/services/songCatalog.ts`, `app/listen.tsx` and `app/publish.tsx` implement the mobile entry points. `admin-web/src/SongCatalog.tsx` implements admin upload and management. Recording projects remain partitioned by creator on the phone.

#### Setup and deployment

1. Apply the migrations in filename order to the intended Supabase project. The new migration creates the private bucket and updates account provisioning. Ordinary listener registration no longer creates a pending Studio request.
2. Deploy **both** `song-catalog` and the updated `studio-admin` function. The updated invitation flow explicitly provisions a pending creator before applying the admin preset. Keep `studio-admin` authenticated. Configure `song-catalog` with the checked-in public gateway setting, while retaining its in-function bearer checks.
3. Enable the Google provider and account signups in Supabase Auth. Add `sushifyyyy://listen` and `sushifyyyy://login` to the allowed redirect URLs. Configure the Google OAuth client using the Supabase Auth callback URL. Invite-only email Studio accounts continue through the existing invitation configuration.
4. Set the mobile `EXPO_PUBLIC_SUPABASE_URL` and publishable key, and the corresponding admin `VITE_SUPABASE_*` values, to the same project. Keep the service-role key on the backend. Storage must allow objects up to 50 MiB under the project's own plan limit.
5. Rebuild the native app after installing `expo-crypto`, which provides original-file checksums and secure guest tokens. Deploy the newly built admin web assets. Previously generated APKs do not include this new catalog implementation.

Local verification applied every SQL migration in an isolated PostgreSQL-compatible engine. Checks covered listener/creator separation, role denial, publication, checksum mismatch, private-library isolation, playlist ownership, three-start quota, idempotent requests, committed 720-second expiry, hidden-song denial and anonymous table/RPC denial. Edge Function checks with storage and Auth adapters covered exact-byte checksums, changed-byte rejection, ownership before reads, invalid tokens, Google library access and hashed guest identifiers. Player adapter checks also verified pause exclusion, resume, seeking and the actual-time trial cutoff. TypeScript, Expo lint, Metro startup, Android JavaScript bundling and the admin production build passed. Both updated functions passed Deno type checking. Hosted migration, Google consent and authenticated playback on a physical device require deployment and device verification.

This is a repository and dependency review. It covers observed code paths and local verification. A deployed configuration, physical devices, provider accounts and production log retention require separate checks.

| Priority | Finding or improvement | Recommended change |
| --- | --- | --- |
| High | The current backend enforces admin MFA and server-side role assignment. | Deploy the updated console, protect first enrollment and exercise recovery. Keep owner access separate and review the allowlist regularly. |
| High | Android app backup is disabled. This audit did not verify equivalent exclusion of durable studio media from iOS system backup. | Apply and test native backup exclusion for media and project databases on iOS. Decide how users can make an intentional local backup. |
| High | An approved device can retain offline access until its 14-day deadline. Online launch, foreground return and periodic active checks apply revocation. | Verify offline expiry and reconnection on production devices. Verify revoke while a take or export is active and while offline. |
| High | Microphone write backlog, abrupt process termination, and camera result recovery need device stress testing. The system camera result may be lost if Android destroys the activity. | Persist an in-flight capture intent bound to the creator and project before recovering Android pending results. Add interrupted-file recovery, storage checks and bounded buffering. |
| Medium | Admin browser sessions use client-side storage. Same-origin script execution could read session tokens. | Deploy the checked-in CSP and frame restrictions, use a dedicated admin origin and short-lived admin sessions. Verify security headers on the deployed site. |
| Medium | Invite redirects use a custom app scheme and can include a token in the callback. PKCE protects the Google exchange, and older token-fragment invitation templates are rejected. | Use a verified HTTPS app link and test a token-hash invite template. Keep callback URLs out of logs, analytics and support screenshots. |
| Medium | Admin endpoints enforce per-minute limits. The origin allowlist still requires an environment setting and invitation idempotency is outstanding. | Set deployment origin allowlists where practical, rate-limit invitation requests, and add an idempotent invite/preset job for recovery. |
| Medium | The admin audit feed shows recent history without pagination or explicit retention controls. | Add cursor pagination, define retention and back up the audit trail. Keep operator identities available for historical entries. |
| Medium | Local metadata and media are protected by device sandbox and OS protection. SQLite is not separately encrypted. | Evaluate OS file protection settings and encrypted storage for the intended threat model. Hide sensitive app previews in the system app switcher if required. |
| Updated | The Expo config and Android manifest exclude broad shared-storage and media-library permissions. Import and export use user-selected documents and folders. | Verify the system camera and Files picker on a phone before release. |
| Medium | Audio/video sharing is an explicit phone action. Any selected destination can move media outside the app. | Keep the transfer user-initiated and add clear destination wording. Add tests for revoked/removed files and share-sheet cancellation. |
| Medium | PCM import reads user-selected files. The parser validates container, chunk bounds, encoding and sample rate, but import/export remain resource-sensitive. | Add file size and duration limits based on available storage. Cover truncation, oversized metadata, and long render cancellation in automated tests. |
| Resolved | The mobile lockfile pins the patched minimatch 11.0.10 for Expo fingerprinting. The December 21 install audit reported zero known vulnerabilities after additional scoped fixes for css-what and minimatch. The Expo ignore-path matcher smoke check passed. | Recheck the override when updating Expo. |
| Low | Mobile UI has no native transcript, accessibility recording summary, or full export format fallback. | Improve screen-reader progress, test larger text and add user-visible recovery for unavailable playback/render operations. |
| Low | Admin feature controls can permit Strong Clean while Noise reduction is off. The mobile client suppresses Strong Clean in that case. | Explain dependencies and show effective capability in admin before publishing. Add permission changes to release acceptance tests. |

### Studio controls, wired monitoring and device login

The project Studio uses its own bottom transport. Back returns to the app navigation. The waveform fills the track width and shows a time ruler, clip divisions, the selected passage and a playhead. Tap or scrub to preview. Scissors split the take, the bin deletes or discards, plus appends a file, and sliders open vocal FX. Hold a clip tool to see its name. Tap the metronome to toggle it or hold it for tempo settings.

Install a native Studio build containing `StudioAudioRoute`. On Android, output discovery uses audio-device callbacks, output enumeration and the analog headset-plug signal. Open Studio, connect headphones, grant microphone permission and tap the headphone control. During recording, the existing mono PCM stream feeds headphone playback. Preview chunks may drop if playback cannot keep up. WAV recording proceeds independently. Unplugging stops monitoring. Wired or USB monitoring requires the creator's effective monitoring permission. Expo Go cannot add this custom native module.

**First phone login:** Enable internet and use Google or an existing email/password account. The APK contacts the Supabase project configured at build time by its public URL and publishable key. An explicit Studio request provisions a pending creator. In the admin web app, open **Overview → Pending requests → Grant**. Set the creator's monitoring permission if desired. On the phone, choose **Check approval**. The admin Edge Function verifies the operator's role before changing the account status. Approval applies to the creator account. Each installation signs in separately.

**Offline use:** After a successful online status and feature check, SecureStore holds the creator identity, session identifier, effective features, last verification time and authentication time. Access ends 14 days after the original authentication event reported by Supabase. Automatic token refresh and approval checks preserve that deadline. On expiry, connect and sign in again. An approved account can renew without a second admin grant. Revocation or pending status clears the cached approval on the next successful check. A disconnected phone cannot receive a new revocation until it reconnects or reaches expiry. This local clock check assumes an ordinarily configured phone. The account's SQLite database and recordings stay on the phone across login renewals.

**Standalone Android preview.** From the Android directory, build with `gradlew.bat :app:assembleStudioPreview "-PreactNativeArchitectures=arm64-v8a"`. The preview installs separately under `com.sushifyyyy.studio.preview` with its own local projects. It bundles the Studio JavaScript and uses development signing for internal testing. The December 2 APK passed Android signature verification. Package inspection confirmed the ARM64 architecture, embedded Hermes bundle, public Supabase configuration, native waveform library and wired PCM monitoring methods. A physical test with the creator's wired or USB adapter remains outstanding.

### Recording and clip editing on December 2, 2026

From Projects or the central plus button, open Studio and choose **Record Vocals**. After microphone permission, Expo Audio writes mono PCM16 WAV directly to the creator's private takes directory. Buffer events drive the meter and waveform. A byte-count check keeps elapsed time moving if meter events stall. Stop finalizes the file on the phone and saves its measured duration even if the display has not updated. Empty files do not qualify as saved takes. Wired monitoring during capture plays a copy of the single native recording stream.

**Pause recording** closes the native writer. Tap or drag on the paused timeline and choose **Preview take** to review it. **Resume at end** appends to the WAV. Recording again on a saved take works on a copy. Discard removes the unsaved work. **Split here** adds a boundary during capture or at the paused cursor. On a saved recording, **Split at playhead** and **Delete clip** edit the selected passage. Deletion creates a replacement WAV before committing. SQLite schema version 2 adds optional split positions to each take and migrates version 1 databases in a transaction.

For an authorized creator, **Append audio file** joins imported audio to the end and adds a clip boundary. Repeat for more clips. Use **Track 2** for simultaneous vocals and backing instead. WAV supports PCM directly. MP3 and M4A use the native decoder. Export the trimmed mix to WAV or supported AAC for a reel. All editing stays on the phone.

In Exports, open an item's details to delete the studio export after saving or sharing. Deletion removes the history row and prunes the private file after the database write. Android offers immediate removal of the new copy after Save to Files. Later, the phone's Files app manages that external copy. Destinations control copies sent through the share sheet.

A disk-backed regression check with a simulated native stream and zero waveform events exercised pause, resume, stop, split, clip removal and WAV append. It verified durations, byte counts and preservation of the original. The SQLite migration check retained a version 1 recording and persisted its first split. TypeScript, Expo lint, Metro startup and Android bundling passed during this change. Physical microphone capture, timing and headset routing still need an approved device session.

### Recording and export repairs on November 30, 2026

- **Studio / Stop / Retry saving vocal take.** A finalized WAV stays in the creator's private takes folder. Studio writes a per-project recovery record before committing to SQLite. Reopening the project offers the take when the recovery record and WAV are intact. If storage also rejects the recovery record, retry remains available while the screen stays open.
- **Karaoke import.** Both screens measure new WAV files directly and decode compressed tracks locally when supported. Without the decoder a compressed import has no measured peaks. Mixing an audible compressed track then explains the native requirement. Existing stored peaks remain as saved.
- **Export.** WAV follows its creator grant. AAC requires a native encoder. Original-video export preserves camera audio and the original container. A native mixed video uses MP4. Android trims at the nearest sync frame and aligns the audio to that frame. iOS applies signed audio offsets and requests the selected AAC bitrate. The renderer checks free space before writing PCM. Native decode, encode and mux jobs observe local cancellation markers. These changes require no backend schema changes or media uploads.
- **Android signing.** Configure the upload keystore via `SUSHIFY_UPLOAD_STORE`, `SUSHIFY_UPLOAD_STORE_PASSWORD`, `SUSHIFY_UPLOAD_ALIAS` and `SUSHIFY_UPLOAD_KEY_PASSWORD` in the release environment. Supply an absolute keystore path. Debug builds retain their development identity.

Studio playback also respects the Loop control when a preview reaches the end. TypeScript, Expo lint, Metro startup, Android JavaScript export and Kotlin module compilation passed during this repair pass. Physical playback, headset routing, iOS compilation and release signing still need device or release-environment verification.

### Verification on November 27, 2026

- TypeScript, Expo lint and the admin production build passed. Metro started successfully and served Android and iOS JavaScript bundles.
- A clean Metro restart resolved the current camera plugin and served a fresh Android bundle. A local Auth smoke test restored an unexpired session through the SecureStore adapter without the lock deprecation warning.
- A local SQLite test verified deletion across a reopen, the export lock, stale confirmation protection, retention of linked media and prior exports, transaction rollback, and cleanup after the last shared take reference was deleted. The test used a filesystem adapter for the platform file API.
- The access and admin migrations ran in a local Postgres-compatible test. It verified creator row isolation, denied anonymous and non-admin actions, exercised grant and revoke, and confirmed that globally hidden features stay disabled after a per-creator enable. It also verified the corresponding audit rows.
- The splash migration passed tests for public image reads, denial of direct table access and non-admin writes, JPEG input bounds, publishing, restoring the placeholder, and audit events. The updated admin site built successfully and the Edge Function passed Deno type checking. Publishing in the hosted environment needs the migration and function deployment.
- A disk-backed WAV test verified recorded PCM bytes, preview decoding, 24-bit export and cleanup when export history fails to persist. The Android emulator opened the app and reached sign-in. Authenticated playback and saving to a folder in Android Files still need an approved device session.
- Both Edge Functions passed Deno type checking. The source scan found no common private key or service-secret token patterns in the reviewed source files. Local environment files and Supabase link metadata are ignored by Git.
- Expo resolved the audio module for Android and Apple. The module compiled through the Android Gradle `:studio-audio-route:compileDebugKotlin` task. An iOS native build and physical-device checks for wired, USB and Bluetooth behaviour, system camera controls and storage pressure remain open.
- The configured Supabase project returned HTTP 200 from Auth health and HTTP 204 for a preflight to each Edge Function. Hosted sign-in, invitation delivery and authenticated admin actions were outside these checks.

Before release, plug and unplug wired and USB earphones before and during a take, reconnect and resume, and check Bluetooth separately. On each phone, verify camera permissions, recording with sound, cancellation, retake, foreground return and playback of the saved file. In the hosted admin console, verify invite delivery, role denial and revocation with separate test accounts. Use the design handoff’s acceptance checklist for the remaining device and accessibility checks.

## Maintaining this handbook

For every feature change, update this handbook in the same patch. Record the user entry point, affected files and schemas, permission and data boundaries, failure and recovery behaviour, and verification performed. Update the audit entry when a risk is fixed, including what remains to test. The repository’s [agent instructions](../AGENTS.md) require this update.

### Launch artwork

Asset: [studio-splash.png](../assets/studio-splash.png). Generated with the built-in ImageGen tool from this prompt:

> Use case: product-mockup. Create a square splash illustration for Sushifyyyy, a private vocal recording studio. A real, beautifully textured graphite studio condenser microphone with a compact circular shock mount, centered and isolated against perfectly flat obsidian #08090B, with restrained signal-crimson rim light and subtle porcelain highlights. Frame the whole microphone with generous dark margins, black edges suitable for blending into an app screen. Sophisticated editorial studio product photography, crisp metal grille, quiet atmosphere. Palette restricted to obsidian, graphite, muted silver, porcelain and crimson. No text, logos, people, graphical UI, blue, purple or green.

### Platform references

- [Expo system camera and video picker](https://docs.expo.dev/versions/v58.0.0/sdk/imagepicker/)
- [Expo local native modules](https://docs.expo.dev/workflow/customizing/)
- [Android AudioManager](https://developer.android.com/reference/android/media/AudioManager)
- [Apple audio route changes](https://developer.apple.com/library/archive/documentation/Audio/Conceptual/AudioSessionProgrammingGuide/HandlingAudioHardwareRouteChanges/HandlingAudioHardwareRouteChanges.html)
