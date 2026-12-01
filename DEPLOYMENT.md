# Railway deployment

SIMS is deployed as one Node.js service. Express serves both the web app and
the API, and SQLite stores its database on a Railway volume.

## 1. Prepare a private GitHub repository

Create a **private** GitHub repository for this project and push the contents
of this folder. Before the first commit, verify that Git ignores local secrets
and data:

```powershell
git check-ignore server/.env server/sims.db
```

Both paths should be printed. Never force-add `.env` files or SQLite database
files. The Railway deployment starts with a new database; local inventory and
transaction history are not uploaded.

## 2. Create the Railway service

1. In Railway, create a project from the private GitHub repository.
2. Deploy from the **repository root**. Do not set the root directory to
   `/server`; the Express app serves the `web/` directory from the project root.
3. Railway uses the root `package.json` workspace and `railway.json` to install
   the server package, start the app, and check `/api/health`.

## 3. Add a persistent SQLite volume

Create a Railway volume and mount it at `/data`. Add these service variables:

| Variable | Value |
| --- | --- |
| `DB_PATH` | `/data/sims.db` |
| `JWT_SECRET` | A new, randomly generated secret with at least 32 random bytes |
| `INITIAL_ADMIN_PASSWORD` | A unique password with at least 12 characters |

Railway supplies `PORT`; do not hardcode it. `INITIAL_ADMIN_PASSWORD` is only
used to seed the first administrator if the database has no users. It is not
stored in the database as plaintext. It can be removed from Railway after
initialization, then the administrator should sign in and change that password.

Product images are stored in a `product-images/` folder beside the SQLite
database. With `DB_PATH=/data/sims.db`, images are saved under
`/data/product-images`, so they persist with the same Railway volume. Include
that folder in any separate volume backup.

On startup, existing SQLite databases are migrated additively to store optional
staff IDs and phone numbers, last successful sign-in times, and account audit
events. Existing accounts and inventory history are retained. The audit trail
starts when this version is deployed; it cannot recreate account changes from
before deployment.

## 4. Deploy and verify

After deployment, open the Railway-provided HTTPS URL:

- `/` should show the SIMS sign-in page.
- `/api/health` should return `{"status":"ok"}`.
- Sign in as `admin@example.com` with the initial password, then immediately
  change the password in Settings.
- Check that the dashboard loads and that the Railway volume remains attached.

## 5. Configure the Expo app

In the mobile app's server address field, enter the Railway HTTPS URL followed
by `/api`, for example `https://your-service.up.railway.app/api`.

## Backups and costs

Enable scheduled Railway volume backups. Also keep a separate, tested database
backup; backups should not be stored only on the same volume.

Railway pricing and included credits can change. Check
https://railway.com/pricing before deploying. Free services can sleep and have
limited usage credits; do not use ephemeral storage for the SQLite database.
