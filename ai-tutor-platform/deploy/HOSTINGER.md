# Going live: laptop first, then Hostinger

There are three pieces:

- **Server:** the brain. It holds the AI keys, courses, students and saved lessons.
- **App:** the Windows overlay that teachers and students install.
- **Keys and people:** entered once in the app's Admin panel.

Do part 1 on your laptop to try everything today. Do part 2 when you're ready for institutes to use it.

---

## Part 1: run it on your laptop (15 minutes)

You need Docker Desktop running ("Engine running" at the bottom left of its window).

1. Open **PowerShell**: Start menu, type `PowerShell`, press Enter.
2. Go to the project. Use your real path on the D: drive:
   ```powershell
   cd D:\visual-e-learning\ai-tutor-platform
   ```
3. Get the latest code (your copy may be older than these instructions):
   ```powershell
   git pull
   ```
   If that says `git` isn't recognised, download the repo again from GitHub: Code → Download ZIP.
4. Start the server:
   ```powershell
   powershell -ExecutionPolicy Bypass -File deploy\run-local.ps1
   ```
   It asks for three things:
   - **Admin email and password:** choose them now; this is your sign-in.
   - **Gemini key:** paste it. It stays hidden while you paste; press Enter.

   The first run downloads and builds for a few minutes. It finishes with **Ready**.
5. Install the app (see Part 3). On its sign-in screen, use server `http://localhost:8000`.

To stop the server, run `docker compose --profile tunnel down` in the same folder. Your data is kept.

### Let other computers use your laptop's server (free, no Hostinger)

Run the script with `-Tunnel`:

```powershell
powershell -ExecutionPolicy Bypass -File deploy\run-local.ps1 -Tunnel
```

It prints a free public address like `https://quiet-river-1234.trycloudflare.com`, from a Cloudflare tunnel.
Teachers and students anywhere can type it into the app's Server field.

- **Your laptop must stay on and awake** while people use it.
- **The address changes every time the tunnel restarts.** Saved lessons still work, because their audio links
  aren't tied to the address.
- **This is for pilots and demos.** For real institutes, use Part 2.

---

## Part 2: put it on Hostinger (about 30 minutes, once)

### A. Create the account and buy a VPS

1. Go to **hostinger.com**, then **Hosting → VPS Hosting**. A VPS is your own small server in a data centre.
2. Pick **KVM 2** (2 CPU, 8 GB RAM): comfortable for a few institutes. KVM 1 (4 GB) works for a pilot.
3. Choose a billing period. Longer is cheaper per month.
4. Create your Hostinger account (email or Google) and pay.

### B. Set up the server

Hostinger's setup screens ask a few questions:

- **Location:** the one closest to your institutes (India, if it is offered).
- **Operating system:** **Ubuntu 24.04 with Docker** (under Applications). Plain **Ubuntu 24.04** also works:
  the setup script installs Docker itself.
- **Root password:** make a strong one and save it in your password manager.

Wait until the VPS shows **Running**. Note its **IP address** on the VPS overview page, for example `82.25.10.40`.

### C. Open the server's terminal

In hPanel, open **VPS → Manage**, then click **Browser terminal**. A black window opens; that's the server.

Or, from PowerShell on your laptop:
```powershell
ssh root@82.25.10.40
```
Use your IP. Type `yes` the first time, then your root password.

### D. Install AI Tutor on the server

Paste these two lines into the terminal, one at a time:

```bash
git clone https://github.com/Dhruv-patel0506/visual-e-learning.git
```
```bash
bash visual-e-learning/ai-tutor-platform/deploy/setup.sh
```

It asks:

- **Web address:** just press **Enter**. You get a free secure address like `https://api-82-25-10-40.sslip.io`
  that works immediately, with no domain needed.
- **Admin email and password:** your sign-in. The password needs 12+ characters.
- **Gemini key:** paste it (hidden while typing), then press Enter.

The first time takes 5–10 minutes. It ends with:

```
Ready.
  Server address for the app:  https://api-82-25-10-40.sslip.io
```

Write that address down; teachers and students will use it.

If it says **Not reachable yet**: in hPanel open **VPS → Security → Firewall**. If a firewall is on, allow
**TCP 80** and **TCP 443** (keep 22 for SSH), then run the second command again.

### E. Your own domain (optional, any time later)

1. In your domain's DNS, add an **A record**: name `api`, value your VPS IP.
2. Wait about 10 minutes, then run on the server:
   ```bash
   DOMAIN=api.yourschool.in bash visual-e-learning/ai-tutor-platform/deploy/setup.sh
   ```

### F. Updating to a new version

Run these on the server, one at a time:

```bash
cd ~/visual-e-learning
```
```bash
git pull
```
```bash
bash ai-tutor-platform/deploy/setup.sh
```

Your secrets, data and HTTPS certificate are kept.

### G. Backups

Run this once a week, or set it as a cron job:

```bash
cd ~/visual-e-learning/ai-tutor-platform && docker compose -f deploy/compose.prod.yml --env-file deploy/.env exec -T db pg_dump -U tutor tutor | gzip > ~/backup-$(date +%F).sql.gz
```

Hostinger's own VPS snapshots (hPanel → VPS → Snapshots & backups) are a good second layer.

---

## Part 3: get the app and sign in

1. Open the repository on GitHub, then **Actions → Windows installer**. Open the newest run with a green ✓.
2. Under **Artifacts**, download **AI-Tutor-Windows**, unzip it, and run the setup `.exe`.
   - Windows may say **"Windows protected your PC"** because the app isn't code-signed yet. Click
     **More info → Run anyway**.
3. On the sign-in screen, fill in:
   - **Server:** your address from Part 1 or Part 2.
   - **Email and password:** your admin sign-in.

**Make the app point at your server automatically:** on GitHub, open **Settings → Secrets and variables →
Actions → Variables** and add `TUTOR_SERVER_URL` = your server address. Every new installer then opens with it
filled in.

---

## Part 4: first things in the Admin panel (📊 in the bar at the bottom)

1. **Gemini key:**
   - If you gave it to the setup script, it already works.
   - Otherwise, under **AI providers & keys** enter: name `gemini`, kind `gemini`, then paste the key and Save.
2. **Model routing → Live check (tiny cost):** every line should say **live ✓**.
   - If they say ✗ and your key starts with `AQ.`, edit the `gemini` provider. Set the base URL to
     `https://aiplatform.googleapis.com/v1/publishers/google`, Save, and check again.
3. **Institutes:** add your first institute and set its monthly AI budget.
4. **People:** click the institute's name, then add its teachers. Each needs an email, the role **teacher**, and
   a first password. Give them the server address, their email and that password.
5. **Teachers** sign in with their own accounts, open the 🧰 Workbench to build courses from lectures, and
   enrol their students.
