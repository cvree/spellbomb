# Launching SpellBomb for free (website + Discord Activity)

Everything is free to players and free to run. No paid items exist in the game
(see `public/terms.html` §1 and `test/privacy.test.js`).

## What runs where

| Piece | Host | Cost | Notes |
|---|---|---|---|
| Game server (website + Activity backend) | Render free web service, `render.yaml` | $0 | One service on the free plan. 750 free hours/month covers one always-on service. |
| Keeping it awake | `.github/workflows/keep-awake.yml` (+ optional UptimeRobot) | $0 | Pings `/healthz` every 10 min so nobody hits Render's ~1 minute cold start. |
| Player progress | Neon free Postgres via `DATABASE_URL` | $0 | 1 GB storage, 100 CU-hours/month, sleeps after 5 min idle and wakes on the next save. |
| Front door page | GitHub Pages, `.github/workflows/pages.yml` | $0 | Instant page that wakes the server and forwards players. Repo is public, so Pages is free. |
| Discord Activity | Discord Developer Portal | $0 | Same server, loaded in Discord's iframe. |

`/healthz` now reports `"storage": "postgres"` or `"storage": "file"`. If it says
`file` in production, `DATABASE_URL` is missing or wrong and progress will be
wiped on the next deploy.

## If free stops being good enough

- Render **Starter** (about $7/month) is always on with no keep-awake ping
  needed, and you can delete the keep-awake workflow.
- Neon over its free compute: the database pauses until next month; the game
  keeps running from memory but new progress is not saved. Upgrade Neon or
  move to another Postgres by changing `DATABASE_URL`.

## Owner checklist (needs cv's own accounts)

1. **Neon**: sign up at neon.com, create a project, copy the connection string
   (`postgresql://…?sslmode=require`).
2. **Render dashboard → spellbomb → Environment**: set
   - `DATABASE_URL` = the Neon string
   - `SITE_URL` = `https://spell-bob.onrender.com` (or your own domain)
   - `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET` (step 4)
   - `FORCE_HTTPS` = `1`
   Then open `/healthz` and check it says `"storage":"postgres"`.
   Make sure no other free web service lives in the same Render workspace
   (they share the 750 hours).
3. **UptimeRobot (optional backup)**: free HTTP monitor on
   `https://spell-bob.onrender.com/healthz`, 5-minute interval.
4. **Discord Developer Portal → your app**:
   - OAuth2: copy Client ID + Client Secret into Render.
   - Activities → Settings: enable Activities. URL Mappings: `/` → `spell-bob.onrender.com`.
   - Rich Presence → Art Assets: upload a 512×512+ image named `spellbomb`
     (used for the status line image; `public/icons/icon-512.png` works).
   - General Information: Terms of Service URL `https://spell-bob.onrender.com/terms`,
     Privacy Policy URL `https://spell-bob.onrender.com/privacy`.
   - Installation: allow User Install + Guild Install so friends can add it.
5. **Check the contact email** in the privacy/terms pages
   (`privacy@spellbomb.app`). If you don't own that domain, tell Claude which
   address to use; Discord verification and COPPA both expect a reachable one.
6. **Test**: until the app is verified, the Activity only launches in servers
   with fewer than 25 members. Add up to 50 friends as App Testers for testing.
7. **Verify the app** (Developer Portal → App Verification) to lift the
   25-member limit. After verification, the Discovery tab appears: fill it in
   and click Enable Discovery to list SpellBomb in the App Launcher.
