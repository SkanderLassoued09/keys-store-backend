# Keys Store: run as a service (starts on boot, updates itself after `git pull`)

One service, `ops/keys-store.js`, runs the whole app:

- **Backend** on port **3000**: restarted automatically if it crashes.
- **Frontend** on port **4200**: production build served by the service itself (no `ng serve`).
- **Auto-update**: every 30 s it checks both repos. After a `git pull` it runs `npm ci`
  (only if `package-lock.json` changed), builds, and switches to the new version.
  If the build fails, the current version **stays online** and the error goes to the log.
- **MongoDB** (Docker, port 27018) has `restart: unless-stopped` and comes back with Docker.

## Folder layout (the 2 repos side by side)

```
keys-store/
├── keys-store-backend/    ← this repo
└── keys-store-frontend/
```

## Install: ONCE per PC

Requirements: Node 22, Git, and Docker (for MongoDB), or a local MongoDB.

**Windows**: PowerShell **as Administrator**:
```powershell
cd keys-store-backend
powershell -ExecutionPolicy Bypass -File ops\install-windows.ps1
```

**Linux**:
```bash
cd keys-store-backend
bash ops/install-linux.sh
```

The script:
1. creates `.env.production` if it doesn't exist (random JWT secret + admin password, shown once),
2. starts MongoDB in Docker,
3. installs the service (starts on boot, restarts if it stops),
4. opens ports 3000/4200 in the Windows firewall.

The first build takes a few minutes. Then open `http://<PC-IP>:4200`.

## Every day after that

```bash
git pull        # in keys-store-backend and/or keys-store-frontend
```
That's it: within ~1 minute the new version is online. Refresh the browser.

## Check / troubleshoot

| | Windows | Linux |
|---|---|---|
| Status | `sc query KeysStore` | `systemctl --user status keys-store` |
| Restart | `C:\nssm\nssm.exe restart KeysStore` | `systemctl --user restart keys-store` |
| Logs | `ops\logs\keys-store.log`, `ops\logs\backend.log` | same files |

Don't start the backend by hand (`npm run start:prod`) while the service is running:
both would fight for port 3000. Stop the service first.
