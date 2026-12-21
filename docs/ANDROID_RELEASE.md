# Sushifyyyy Android release

Use this checklist with the [handbook](SUSHIFY_HANDBOOK.md). Public music lives in the hosted catalog. The APK fetches published tracks on launch, on returning to Listen and on refresh. A creator can publish another release without rebuilding the APK. Private recording projects never fill the catalog automatically.

## 1. Configure Google and admin access

1. In [Google Cloud clients](https://console.cloud.google.com/auth/clients), use a **Web application** OAuth client for the Supabase browser flow. Set the branding, contact email, support and privacy links. Configure the audience for your listeners. While testing, add the test accounts. Before launch, complete the Google publishing or verification steps shown for your app. Use the basic openid, email and profile scopes.
2. Add the exact authorized redirect URI `https://wfhermkfnhhqfsphonbo.supabase.co/auth/v1/callback` to Google. In [Supabase Auth providers](https://supabase.com/dashboard/project/wfhermkfnhhqfsphonbo/auth/providers), enable Google, save the web client ID and secret and allow signups. Keep secrets out of Expo, Vite, Git and chat. If changing projects, use the callback shown by that project. See [Google login with Supabase](https://supabase.com/docs/guides/auth/social-sign-in/auth-google).
3. In [URL configuration](https://supabase.com/dashboard/project/wfhermkfnhhqfsphonbo/auth/url-configuration) allow the exact app return URLs `sushifyyyy://listen` and `sushifyyyy://login`. Use a branded HTTPS site URL that you control. For invitations use the link `sushifyyyy://login?type=invite&token_hash={{ .TokenHash }}` in the invite email template. Confirm your mail client opens it. Older invitation links containing raw session tokens are rejected. For public scale, migrate to a verified HTTPS Android App Link on your own domain.
4. Enable Supabase authenticator app enrollment and verification. Verify a Super Admin Auth user and allowlist its UUID per [admin setup](../admin-web/README.md). Use a separate admin account, enroll its authenticator from a trusted device and set up operator recovery with a second trusted administrator. No personal account or key is bundled.
5. Use the native app on a dedicated phone or emulator. Test a new Google listener, returning listener, account picker cancellation, browser return, sign-out and account switch. Check that one account cannot see the previous library. Only install one Sushifyyyy variant on the test device during OAuth testing because the custom scheme is shared. [Expo’s OAuth guide](https://docs.expo.dev/guides/authentication/) explains why Expo Go cannot validate this redirect.

## 2. Backend and admin deployment

The linked production project received both catalog migrations and the three Edge Functions on December 21, 2026. For a new target or subsequent update, verify the link and review the migration list before applying changes. Back up database and original media separately. Run from the repository root in PowerShell.

```powershell
npm ci
npx supabase@3.7.0 migration list --remote
npx supabase@3.7.0 db push --remote --dry-run
npx supabase@3.7.0 db push --remote
npx supabase@3.7.0 functions deploy song-catalog studio-admin creator-access --use-api
npm run admin:build
npm run admin:dev
```

- Use the same Supabase URL and publishable key in the root `.env` and optional `admin-web/.env.local`. The checked-in examples show the names. Keep the service-role secret in Supabase. The Edge runtime checks identity and database roles. See [Supabase authorization headers](https://supabase.com/docs/guides/functions/auth-headers).
- Deploy the rebuilt admin site to the correct HTTPS admin project. The root Vercel configuration runs the build and serves `admin-web/dist`. Set the Vite URL and publishable key in the deployment environment. The old admin page cannot satisfy the new authenticator requirement. Check CSP, clickjacking protection, sign-in and an audited change on the actual hostname.
- Set the Edge Function secret `SUSHIFY_WEB_ORIGINS` to the exact comma-separated web origins, including protocol and any required local dev origin. Omit trailing slashes. When unset, browser origins are unrestricted. Origin filtering supplements bearer and role checks. Use an upstream rate limiter for the public API, monitor Storage egress and function errors, set billing alerts, review guest and audit retention, and test restore procedures.
- In **Songs and lyrics**, publish a cleared original audio file with title, artist and approved lyrics, or grant Studio access and have an approved creator publish from **Listen → Publish a song**. Check the 50 MiB bucket limit. Check the public list, lyrics and playback on another phone. Compare a downloaded original with the source checksum on a trusted machine. Hide and republish a test track, verify hidden songs cannot receive new tickets. Delete only disposable test uploads.
- Keep Supabase signup protections enabled. Verify your SMTP invitation delivery and limits. Use real consent, moderation, takedown, privacy, support, account removal and data-deletion processes before accepting public uploads. Existing releases reference their owner. Resolve the releases before removing a creator account. Document local files that survive sign-out.

## 3. Build and sign

Use JDK 17, the Android SDK and NDK matching this checkout, and Node with support for `--env-file-if-exists`. On Windows set `ANDROID_HOME` and add platform-tools to PATH. For long Windows paths choose a short, dedicated CMake directory. Use a fresh directory on a new machine. Local native output is ignored.

```powershell
$env:SUSHIFY_CMAKE_DIR = 'D:\c'
npm run test:release
npm run android:preview
npm run release:check -- --backend-only
```

The ARM64 preview uses a development key and package `com.sushifyyyy.studio.preview`. Keep it internal. It has separate data from the release and will not upgrade into it. Public release uses `com.sushifyyyy.studio`. Preserve the original signing identity for updates. If this is the first release, create a private signing key in Android Studio or use the command below in an **existing private directory outside this repository**. Do not regenerate an existing key. Store backups and passwords separately. Decide how direct APK signing and Play App Signing will share an identity before distribution. See [Android app signing](https://developer.android.com/studio/publish/app-signing).

```powershell
keytool -genkeypair -v -keystore "$HOME\SushifyRelease\studio.p12" -storetype PKCS12 -alias studio -keyalg RSA -keysize 4096 -validity 10000
```

The first stable APK uses version 1.0.1 and version code 4. Its signing certificate SHA-256 fingerprint is `C614E3FC95395D6CF48E30552EBDE97FAC4FEA9683EE97432060465CB954BF7C`. Preserve that key for updates. On the original Windows account, the password file next to the keystore is protected by Windows DPAPI. Back up the keystore and store the password separately in a secure password manager before changing machines. Copying the DPAPI file alone does not provide a portable backup.

The following example assumes one PKCS12 password. For CI inject the four signing variables through its secret store. Choose a version code higher than the last published code and update the version name in Gradle and Expo. Set `SUSHIFY_ALLOW_EMPTY_CATALOG=1` only for an explicitly approved launch without songs. The metadata endpoint, Google configuration, private access and signing checks remain required.

```powershell
$env:SUSHIFY_UPLOAD_STORE = "$HOME\SushifyRelease\studio.p12"
$env:SUSHIFY_UPLOAD_ALIAS = 'studio'
$env:SUSHIFY_VERSION_CODE = '5'
$password = Get-Content "$HOME\SushifyRelease\studio.password.dpapi" | ConvertTo-SecureString
try {
  $env:SUSHIFY_UPLOAD_STORE_PASSWORD = [Net.NetworkCredential]::new('', $password).Password
  $env:SUSHIFY_UPLOAD_KEY_PASSWORD = $env:SUSHIFY_UPLOAD_STORE_PASSWORD
  npm run android:release
  # For Google Play use npm run android:bundle
} finally {
  Remove-Item Env:SUSHIFY_UPLOAD_STORE_PASSWORD, Env:SUSHIFY_UPLOAD_KEY_PASSWORD -ErrorAction SilentlyContinue
  $password.Dispose()
}
```

The scripts run checks, build and inspect signatures. The APK script also checks package name, debug flags, unwanted permissions, the embedded JavaScript bundle, React Native and Hermes libraries for each target architecture, and 16 KiB alignment. It writes a SHA-256 file. Compare the printed certificate fingerprint with your trusted record. A green automated check cannot prove OAuth consent, playback, rights or device behavior.

For a private smoke test, select a dedicated Android phone with USB debugging enabled. Confirm the serial using `adb devices` and replace `SERIAL` below. The first command should report `arm64-v8a`. An x86_64 emulator that advertises ARM translation may install this APK and still fail to load React Native. Use an emulator-native build for layout testing.

```powershell
adb -s SERIAL shell getprop ro.product.cpu.abi
adb -s SERIAL install -r android/app/build/outputs/apk/studioPreview/app-studioPreview.apk
adb -s SERIAL shell am start -W -n com.sushifyyyy.studio.preview/com.sushifyyyy.studio.MainActivity
```

Confirm that Listen opens without a development server and still opens after closing the app. Keep the test APK and its local drafts separate from the release.

| Artifact | Output under android/app/build/outputs | Audience |
| --- | --- | --- |
| Internal APK | apk/studioPreview/app-studioPreview.apk | ARM64 testing only |
| Public APK | apk/release/app-release.apk | Direct installation on supported ARM phones |
| App bundle | bundle/release/app-release.aab | Play Console upload |

## 4. Go live only after device acceptance

- Sign in with Google and download a published FLAC or WAV with lyrics. Save two overlapping playlists, interrupt and retry one, and confirm the saved track count and order. In airplane mode force-close and reopen, then use **Listen → Downloads**. Test playback, seek, auto-advance, lyrics, individual removal during playback, playlist removal and clearing all downloads. Check that online playlists survive reconnect and a different account sees none of the saved files. Check low storage and a file near the 50 MiB limit on a low-memory device.

- Check 360, 390 and 430 dp layouts, Android Back, text scaling, TalkBack, reduced motion, keyboard and safe areas. Verify launch and updates on physical phones, including a low-memory phone.
- Browse without logging in. Complete three plays and try a fourth. Independently test the 12-minute cutoff. Confirm paused time does not count. Test seek, reconnect, full-song playback and playlist order. Sign in to continue. Test favoriting, lyrics and account separation.
- Request creator access, approve it with MFA and check local Studio. Record, pause, scrub, split, resume, save, reopen, trim, undo, append, import, mix, export, save to Files and share. Reopen the exported file. Test wired and USB monitoring, unplug, interruptions, permissions, low storage, offline access, expiry and reconnect after revocation. Confirm private drafts stay local.
- Check the new admin console with a non-admin and an enrolled admin. Validate invitations, removal, grant/revoke, upload verification, hiding, audit history and failed upload recovery. Confirm sign-out closes the admin session.
- For direct downloads publish only the approved release APK and its checksum on an HTTPS page you control. Provide version, size, Android requirements, update instructions, privacy and support links. Verify an independent download and an upgrade over the previous signed build. Never distribute the keystore, preview or debug package. Check [Android developer verification](https://developer.android.com/developer-verification) for the distribution regions and stores involved.
- For Play use internal testing first, then a staged rollout after reviewing required testing, store listing, data safety, privacy, account deletion and content declarations. Monitor crashes, missing tracks, failed OAuth returns and API errors. Pause rollout on regressions. Keep the last working backend and web builds available. Ship fixes using a higher Android version code with the same signing certificate. Avoid rolling back by deleting catalog tables or originals.
