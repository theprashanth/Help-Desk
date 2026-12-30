# Deploying the help desk on your own server

Everything runs on one machine and one address (e.g. `https://help.yourco.com`):

| Piece | What it is | How it runs |
|---|---|---|
| **Dashboard + Messenger** | Static files built from `client/agent-dashboard` | Served by **nginx** |
| **Server** | Node.js API + live chat (Socket.IO), in `server/` | A **systemd** service on `127.0.0.1:3000`, behind nginx |
| **Database** | All workspaces, conversations, settings | **MongoDB** (Atlas, or your own MongoDB) |

```
Customer's website ──<script src="https://help.yourco.com/messenger.js">──┐
Your team (browser) ──────────────────────────────────────────────────────┤ HTTPS
                                                                          ▼
                     nginx ── /            → dashboard + Messenger files (/var/www/help-desk)
                           ── /api, /socket.io, /uploads, /health → Node on 127.0.0.1:3000 ──▶ MongoDB
```

Ready-made config is in [`deploy/`](deploy/): `nginx.conf.example`, `nginx-proxy.conf.example`,
`help-desk.service.example` (systemd) and `update.sh` (pull when it's a git clone, build, publish, restart).

Locally the server keeps data in `server/.data/` JSON files; in production it refuses to start without MongoDB.

---

## 1. Database

**MongoDB Atlas:** create a cluster, add a database user (**Database Access**) that can only use the help desk's
database, and under **Network Access** allow only your server's public IP. Copy the connection string
(**Connect › Drivers**) and add the database name before the `?`:
`mongodb+srv://USER:PASSWORD@cluster0.xxxxx.mongodb.net/help-desk?retryWrites=true&w=majority`

**Your own MongoDB:** use a user with access to that one database, and don't expose port 27017 to the internet.

Use a database just for the help desk (it has its own `users` collection for your support team).

## 2. Server (once)

Needs a Linux server (the commands are for Ubuntu/Debian) with Node.js 20+ at `/usr/bin/node`, nginx, git, rsync,
curl and certbot, and your domain already pointing at it. As root/sudo:

```bash
sudo useradd --system --home /opt/help-desk --shell /usr/sbin/nologin helpdesk
sudo mkdir -p /opt/help-desk /var/lib/help-desk/uploads /var/www/help-desk
sudo chown -R helpdesk: /opt/help-desk /var/lib/help-desk
```

Then put the code in `/opt/help-desk`, one of two ways:

```bash
# A) From GitHub (best: updates are one command). The helpdesk user needs read access to the repository.
sudo -u helpdesk git clone https://github.com/theprashanth/Help-Desk.git /opt/help-desk
```

```bash
# B) From a zip. For an update, run the same commands with the new zip: your settings files are kept.
unzip -q Help-Desk-main.zip -d /tmp/help-desk-new
sudo rsync -a --delete --exclude node_modules --exclude /server/.env --exclude /client/agent-dashboard/.env.production \
  /tmp/help-desk-new/Help-Desk-main/ /opt/help-desk/
sudo chown -R helpdesk: /opt/help-desk && rm -rf /tmp/help-desk-new
```

**Settings:** create `/opt/help-desk/server/.env` (only the `helpdesk` user may read it):

```bash
NODE_ENV=production
HOST=127.0.0.1
PORT=3000
MONGODB_URI=mongodb+srv://...
JWT_SECRET=...
DASHBOARD_URL=https://help.yourco.com
PUBLIC_API_URL=https://help.yourco.com
UPLOAD_DIR=/var/lib/help-desk/uploads
```

- `MONGODB_URI` is the connection string from step 1. `JWT_SECRET` is the output of `openssl rand -hex 32` (never
  reuse your laptop's). `UPLOAD_DIR` keeps attachments outside the code folder.
- Optional, for browser notifications ("Notify me on this device" in Settings): run `npx web-push generate-vapid-keys`
  once and add `VAPID_PUBLIC_KEY=...`, `VAPID_PRIVATE_KEY=...` and `VAPID_SUBJECT=mailto:support@yourco.com`. Keep the
  same keys afterwards: new keys make every device turn the switch on again.
- **Don't write a comment after a value** (`PORT=3000  # like this`): systemd makes it part of the value.
- Leave `ALLOW_SIGNUP` out for now. You add it in step 4, after creating your workspace.

```bash
sudo chown helpdesk: /opt/help-desk/server/.env && sudo chmod 600 /opt/help-desk/server/.env
```

See `server/.env.example` for the optional settings (email, GIFs, your user database).

**Dashboard address:** create `/opt/help-desk/client/agent-dashboard/.env.production` with
`VITE_API_URL=https://help.yourco.com` (it's built into the dashboard's files).

**Firewall:** allow only SSH, 80 and 443 (e.g. `sudo ufw allow OpenSSH && sudo ufw allow 'Nginx Full' && sudo ufw enable`).
Port 3000 stays private because the server listens on `127.0.0.1`.

**HTTPS certificate:** get it before turning on the help desk's nginx config, which can't load without it. This uses
nginx's default site, which must still be enabled:

```bash
sudo mkdir -p /var/www/html
sudo certbot certonly --webroot -w /var/www/html -d help.yourco.com --deploy-hook "systemctl reload nginx"
```

**Service and nginx:**

```bash
sudo cp /opt/help-desk/deploy/help-desk.service.example /etc/systemd/system/help-desk.service
sudo cp /opt/help-desk/deploy/nginx-proxy.conf.example /etc/nginx/help-desk-proxy.conf
sudo cp /opt/help-desk/deploy/nginx.conf.example /etc/nginx/sites-available/help-desk
sudo sed -i 's/help\.yourco\.com/YOUR-DOMAIN/g' /etc/nginx/sites-available/help-desk
sudo ln -s /etc/nginx/sites-available/help-desk /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo systemctl daemon-reload && sudo systemctl enable help-desk
```

Put your own domain in place of `YOUR-DOMAIN`. The server itself starts in step 3, once it's built.

## 3. Deploy (first time and every update)

```bash
cd /opt/help-desk && sudo ./deploy/update.sh
```

It pulls `main` (skipped when the code came from a zip), builds the server and the dashboard, copies the dashboard to `/var/www/help-desk`, restarts the
service and checks `/health`. If a setting is missing, the server stops at start-up and `journalctl -u help-desk`
says exactly which one.

## 4. Create your company's workspace

Open `https://<your-dashboard>/agent/signup`, enter the company name, your name, email and a password.
You get a new, empty workspace with its own **Messenger App ID**, and you're its admin.

- **Invite teammates**: Settings › Teammates. They get a temporary password and change it under
  Settings › Personal › Details › Password.
- **Add the Messenger to your website**: Settings › Messenger Live Chat › Install. The snippet points at your
  dashboard's address and carries your App ID.
- **Email, AI, knowledge base**: Settings › Email (SMTP/IMAP), Settings › AI assistant (API key),
  Knowledge base in the left menu.

Every company that signs up gets its own workspace; they never see each other's conversations, contacts or
settings. To run it for one company only, add this line to `server/.env` **after creating your workspace**, then run
`sudo systemctl restart help-desk`:

```bash
ALLOW_SIGNUP=false
```

## Your signed-in users (your own MongoDB)

When someone signed in to your product opens the Messenger, your page passes their **user id** and a
**user_hash** that proves it came from your server:

```html
<script>
  window.ChaiShotsSettings = { app_id: "YOUR_APP_ID", user_id: "<their id from your database>", user_hash: "<from your server>" };
</script>
```

- `user_hash` = HMAC-SHA256 of the user id with the secret from **Settings › Security**, as 64 hex characters,
  computed on your server (Node: `crypto.createHmac('sha256', SECRET).update(userId).digest('hex')`).
  Never put the secret in the page. In production a user id without a valid hash is ignored (the visitor
  is treated as a guest) unless an admin turns verification off.
- **Phone, name and email from your database:** set the `USER_DIRECTORY_*` settings on the server (see
  `server/.env.example`): a read-only connection string to your product database, the collection, and which
  fields hold the id, phone, name and email. The help desk then looks each verified user up and keeps their
  contact up to date, so your page doesn't need to pass the phone at all. Settings › Security shows whether
  it's connected.
- Without a user directory, pass `name`, `email` and `phone` in `ChaiShotsSettings` too; they're copied onto
  the contact whenever they change.
- **Analytics › Users** (total users, sign-ups per day) counts from the same user database, by the
  `created_at` field (`USER_DIRECTORY_SIGNUP_FIELD` to change it) when that field has an index, and otherwise
  by `_id` (always indexed; an ObjectId holds the moment the user was created). No change is needed in your
  product database. Only if user ids aren't ObjectIds does it need an index on `created_at`.
  Active users need nothing extra: they're counted as signed-in users' apps and website check in, about
  22 KB a day in the help desk database (`active_users`), kept 40 days.
- **Keep the help desk in its own database.** It has its own `users` collection (your support team), which
  would clash with your product's. Use a different database name in `MONGODB_URI` (the same cluster is fine).
- If someone chats as a guest and then signs in, their earlier chats move onto their account automatically.

## Your mobile apps (iOS and Android SDKs)

The SDKs aren't deployed on the server: your app developers add them to your apps and release an app update.

1. Finish steps 1 to 4 first. The apps need the server's address and the **App ID of the new workspace**.
2. **iOS** (16+): in Xcode, File › Add Package Dependencies › Add Local, and choose `sdk/ios`. See `sdk/ios/README.md`.
3. **Android** (7.0+): copy `sdk/android/helpdesk` into your project as a module. See `sdk/android/README.md`.
4. Signed-in users need the same `user_hash` from your server as on the website (`userHash` in the SDKs).
5. For push notifications, upload the APNs key (iOS) and the Firebase service account (Android) in
   Settings › Messenger › Mobile SDKs, then test on real phones.

## Moving existing conversations

A new workspace starts empty. Your local test data (`server/.data/`) is **not** uploaded anywhere.
To bring conversations over from another tool (e.g. Intercom), export them there as CSV and use
**Settings › Imports & exports**. Knowledge-base articles and macros have their own **Import** buttons.

## Before you go live (checklist)

**Settings**
- [ ] `server/.env` on the server has `NODE_ENV=production`, `HOST=127.0.0.1`, `MONGODB_URI`, `JWT_SECRET` (64 random
      hex characters from `openssl rand -hex 32`, never the one from your laptop), `DASHBOARD_URL`, `PUBLIC_API_URL`
      and `UPLOAD_DIR`, and only the `helpdesk` user can read it (`chmod 600`).
- [ ] `client/agent-dashboard/.env.production` has `VITE_API_URL=https://help.yourco.com`.
- [ ] HTTPS works (certbot), port 3000 isn't reachable from outside, and the firewall allows only SSH, 80 and 443.
- [ ] MongoDB only accepts connections from your server.
- [ ] The production database is **not** the one you tested with, or its test data has been cleared. Use a
      database user that can only reach this database, and a password you haven't pasted anywhere.
- [ ] `ALLOW_SIGNUP=false` if only your company uses this help desk (otherwise anyone can create a workspace).
- [ ] `SEED_DEMO_ADMIN` and `ALLOW_TESTING_TOOLS` are **not** set.
- [ ] `admin@localhost` isn't in Settings › Teammates. A live server refuses that login while it has the test password.
      **If it's your only admin, add your own admin account and sign in with it before updating**, or you'll be locked out.

**Security (Settings › Security)**
- [ ] Turn on two-factor authentication for your own account (Profile), then **Require 2FA** for teammates.
- [ ] Add a **security contact** email (alerts need Settings › Channels › Email set up).
- [ ] Optional: IP allowlist (office / VPN addresses), custom session length, Google sign-in (`GOOGLE_CLIENT_ID`).
- [ ] Health check tab shows what's still off. 2FA secrets are encrypted with `JWT_SECRET`: changing that secret
      later means every teammate sets up 2FA again (an admin can reset it per teammate in Settings › Teammates).

**Your website / app**
- [ ] Signed-in users: your server computes `user_hash` (Settings › Security). In production a `user_id` without a
      valid hash is treated as a guest, so without it signed-in users won't see their history. Keep identity
      verification **on**; turning it off lets anyone who knows a user id read that person's chats.
- [ ] Settings › Messenger › Allowed domains lists only your sites.

**After the first deploy**
- [ ] `https://help.yourco.com/health` says `mongoConnected: true`.
- [ ] Sign up your workspace, invite teammates, send a test chat from your website, reply from the dashboard,
      attach a file, and open it from both sides.
- [ ] Back up the database (Atlas backups, or `mongodump` on a schedule) and `/var/lib/help-desk/uploads`.
- [ ] Two-step sign-in (2FA) is on for GitHub and MongoDB Atlas; SSH to the server uses keys, not passwords.

**Built-in protections** (no action needed): sign-in attempts are limited (10 per email / 40 per network every
15 minutes); visitors' messages and uploads are rate-limited; uploads must be images, documents, archives, audio
or video (no web pages or scripts) and are served so they can't run in the browser; the dashboard can't be
embedded in other sites (nginx config); the Testing panel is off; each company only ever sees its own data.

## Good to know

- **Attachments** (and profile pictures) are files in `UPLOAD_DIR`. Deploys never touch them; include the folder
  in your backups.
- **Logs:** `journalctl -u help-desk -f`. Passwords and connection strings are never written to the log.
- **More than one address:** list them all in the server's `CORS_ORIGINS` (comma-separated). If the address
  changes, update `DASHBOARD_URL`, `PUBLIC_API_URL` and `VITE_API_URL`, then run `sudo ./deploy/update.sh`.
- **One server process:** sign-in and visitor limits are kept in memory, per process. Running several copies
  behind a load balancer would need shared limits (and Socket.IO's Redis adapter).
- **Local development is unchanged**: `npm run dev` in `server/` and `client/agent-dashboard/` still uses
  `localhost` and the JSON files, and pre-fills the local test login.
