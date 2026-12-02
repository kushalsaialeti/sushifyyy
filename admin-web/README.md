# Sushifyyyy Studio Admin

This web app uses the same Supabase project as the creator app. It manages Studio access and feature availability. Creator recordings, projects and exports remain on the creator’s device.

## Run locally

1. From the repository root, install dependencies with `npm ci`.
2. Configure the project URL and publishable key in the root `.env` using the root example. The web app reads those public values by default. Use `admin-web/.env.local` to provide web-specific values when needed.
3. Apply the repository migrations using `supabase db push` against the intended project. Deploy the admin Edge Function with `supabase functions deploy studio-admin`.
4. Create an email/password account for the Super Admin in Supabase Auth. Add that account’s verified Auth UUID to `public.studio_admins` from the Supabase SQL editor.
5. In Supabase Auth, allow `sushifyyyy://login` as an invitation redirect. Set the optional server secret `CREATOR_INVITE_REDIRECT_URL` if your project uses a different invitation entry point. Configure your email sender to deliver invitations.
6. Run `npm run admin:dev` from the repository root. Use the local URL printed by Vite. Build static hosting assets with `npm run admin:build`.

```sql
insert into public.studio_admins (user_id)
values ('<verified-super-admin-auth-uuid>'::uuid);
```

The dashboard checks the signed-in user’s admin role through the Edge Function. The database repeats that check for every read and transaction. The browser requires only the publishable key. Keep the service role key and email provider credentials on the server.

## Creator workflow

- Use **Overview** to grant or decline requests and review recent activity.
- Use **Creators** to find accounts, approve or revoke access, and save individual feature settings.
- Use **Invite creator** to send an Auth invitation with a starting feature preset. The recipient remains pending until approved.
- Use **Features** to edit global availability, choose eligible creators and publish a batch of changes. The mobile app applies the effective permissions on launch and resume.
- Use **Splash branding** to preview and publish a public startup image or restore the default placeholder. Apply the splash-branding migration and deploy the updated `studio-admin` function before using this screen.
- Use **Audit log** to review recent access, invitation and feature changes.

Run the creator app in an Android or iOS build with the microphone and camera permissions from the Expo configuration. WAV export renders the trimmed vocal effects and an optional PCM WAV backing track locally. Video export saves the captured camera file. Live monitoring, AAC/M4A encoding, automatic sync and rendering timing adjustments into the exported video require further native media work.
