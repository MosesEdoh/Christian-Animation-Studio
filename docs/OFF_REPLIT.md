# Running Frame & Faith without Replit

The same code still runs on Replit. Keep Replit running until the new site is
checked and your data and files are copied.

## 1. Create the accounts

1. **Database:** a Postgres database (Neon or Supabase).
2. **Storage:** a private Google Cloud Storage bucket, and a service account with
   the *Storage Object Admin* role on that bucket only. Download its JSON key.
3. **Sign-in:** your own Clerk application.
4. **Hosting:** a host that runs a Dockerfile and keeps the server on (Railway,
   Render or Fly.io). Do not use a serverless or sleep-when-idle plan: movies and
   generation jobs run in the background.

## 2. Set up Clerk (both steps are required)

1. **Limit who can get in.** Set `STUDIO_ALLOWED_EMAILS` to your own addresses,
   comma-separated. Without it, any verified account can trust its own device and
   see the shared studio. Turning on Clerk's restricted mode as well stops
   strangers from creating accounts.
2. **Add the session claims.** Under *Sessions → Customize session token* add:

   ```json
   {
     "userId": "{{user.external_id || user.id}}",
     "email_verified": "{{user.email_verified}}"
   }
   ```

   Without `userId`, every studio request is refused. To keep an existing
   person's local account, set their Clerk *external ID* to the `id` in the
   `users` table.

## 3. Allow browser uploads to the bucket

Save this as `cors.json`, using your site's address:

```json
[{ "origin": ["https://your-site.example"], "method": ["PUT", "GET", "HEAD"],
   "responseHeader": ["Content-Type"], "maxAgeSeconds": 3600 }]
```

```bash
gcloud storage buckets update gs://YOUR-BUCKET --cors-file=cors.json
```

## 4. Copy your data (run in the Replit Shell)

Database, into the new empty database:

```bash
pg_dump --no-owner --no-acl "$DATABASE_URL" | psql "NEW_DATABASE_URL"
```

Files: see the instructions at the top of
`artifacts/api-server/scripts/copy-storage.ts`.

## 5. Deploy

Point your host at this GitHub repository; it will use the `Dockerfile`. Enter the
values from `.env.example` in the host's settings. `VITE_CLERK_PUBLISHABLE_KEY`
must also be available while building.

If you start with an empty database instead of a copy, create the tables once:

```bash
pnpm --filter @workspace/db run push
```

## 6. Check before switching

Sign in, trust the device, open a saved character image, upload a new one, build
a storyboard movie, and generate one clip.

## Not covered yet

- The mobile app still expects a Replit domain at build time.
- The `dev` scripts are for Linux or macOS shells.
