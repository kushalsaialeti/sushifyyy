# Stage 9 setup

## Connect a Supabase project

1. Copy `.env.example` to `.env` and enter the project URL and its publishable key. Expo embeds `EXPO_PUBLIC_*` values in the app bundle. Keep the service role key and Google client secret on the server.
2. Link the Supabase CLI to the intended project and run `supabase db push` and `supabase functions deploy creator-access`. The migration creates the access tables, adds pending rows for existing Auth users, and creates a pending row for every new Auth user.
3. Enable the email/password and Google providers in Supabase Auth. Add the Google callback URL shown in Supabase to the Google OAuth client, and add `sushifyyyy://login` to the Supabase Auth redirect allowlist. Test Google sign-in in a development or release build registered for the `sushifyyyy` scheme.
4. Create or invite email/password accounts through Supabase Auth. A Google sign-in creates a pending creator on first use. Add the initial Super Admin's verified Auth UUID to `public.studio_admins` using the Supabase SQL editor.

```sql
insert into public.studio_admins (user_id)
values ('<verified-super-admin-auth-uuid>'::uuid);
```

## Manage creator access

An authenticated admin calls the `creator-access` Edge Function with their Supabase user session and a target creator's Auth UUID.

```ts
const { data, error } = await supabase.functions.invoke('creator-access', {
  body: { creatorId, action: 'grant' }, // use 'revoke' to remove access
});
```

The function verifies the user token. The database verifies the caller's Super Admin role and records every status change in `public.creator_access_audit` in the same transaction. A repeated request that leaves the status unchanged does not add a duplicate audit entry. The creator app reads only its own status.

## Verify on a device

1. Sign in as a pending creator and verify the access card. Grant access, then background and reopen the app. The approved creator should enter the Studio.
2. Create a project, save a take, edit effects, import karaoke, proceed through Video and Export, and change a setting. Restart the app and verify that the project, step rail, import, settings and simulated export entry return.
3. Sign out and sign in as a different approved creator. Verify that each account sees its own local projects.
4. Revoke the first creator while their app is in the background. On resume, verify that the Studio closes and the access-removed screen appears. Grant access again and confirm that existing projects reappear.

The app checks access online at launch. After approval in the current app session, temporary network failures on resume let that creator continue offline until a later check succeeds. Development builds without either Supabase setting retain the demo login and use a separate local database. Audio capture, video capture and export are still simulated. Karaoke files and Studio metadata stay in on-device storage, outside Supabase.

[Supabase native mobile deep linking](https://supabase.com/docs/guides/auth/native-mobile-deep-linking) · [Edge Function authorization](https://supabase.com/docs/guides/functions/auth-headers)
