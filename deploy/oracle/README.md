# Move Glob ERP to an always-on Oracle Cloud server (free)

Nothing here changes while you follow it: your Render backend keeps working until the very last step.

## 1. Create the server (about 20 minutes)
1. Sign up at **cloud.oracle.com** (a card is needed only to verify you). Choose a **home region close to you** (e.g. Mumbai or Hyderabad) — it cannot be changed later.
2. **Compute → Instances → Create instance**
   - Image: **Ubuntu 24.04** (or 22.04)
   - Shape: **Ampere → VM.Standard.A1.Flex**, **2 OCPU, 12 GB RAM** (inside the Always Free allowance). If it says *out of capacity*, try again later or in another availability domain.
   - Networking: keep "Assign a public IPv4 address" ticked.
   - **Download the private SSH key** and keep it safe.
3. Open the web ports: instance → **Subnet → Security List → Add Ingress Rules**: source `0.0.0.0/0`, TCP, destination ports `80` and `443` (add two rules).
4. Optional but recommended: upgrade the account to **Pay As You Go** (stays $0 inside the free limits). As far as I know, this lowers the chance of Oracle reclaiming an idle free server.

## 2. Install (one command)
Connect: `ssh -i <your-key-file> ubuntu@<server-public-ip>` and run:

    curl -fsSL https://raw.githubusercontent.com/armaankhan45-cmd/glob-erp/main/deploy/oracle/setup.sh | bash

(Until PR #5 is merged use `BRANCH=redesign-tests-gst` in front of `bash`.)
When it finishes it prints your API address, like `https://1-2-3-4.sslip.io/api/ping`. Open it — you should see a "pong"/OK reply. The free HTTPS certificate is issued automatically (give it a minute).

## 3. Copy your data from Render
Render dashboard → your PostgreSQL → copy **External Database URL**. On the server:

    cd ~/glob-erp/deploy/oracle
    ./migrate-from-render.sh "PASTE-THE-URL-HERE"

It only *reads* Render. Check the printed counts (customers, invoices, vehicle papers) against what you expect.
**Do this before Render's free database expires (30 days after it was created).**

## 4. Point the website at the new server
1. Vercel → your project → Settings → Environment Variables → set `VITE_API_URL` to `https://<your-address>/api` → **Redeploy**.
2. Open the website, log in, and check invoices and a Vehicle Paper upload.
3. If you use a custom website address, put it in `CORS_ORIGIN` in `~/glob-erp/deploy/oracle/.env` (comma-separated), then `sudo docker compose up -d`.

When everything works you can delete the Render service and the keep-alive workflow.

## Day-to-day
- Update after new code is merged: `cd ~/glob-erp && git pull && cd deploy/oracle && sudo docker compose up -d --build`
- Logs: `sudo docker compose logs -f api`
- Nightly database dump: `~/glob-erp-backups` (14 days). **Copy these to your computer now and then** (`scp -i key ubuntu@IP:glob-erp-backups/* .`). The app's own in-app backups live in the same database, so they do not protect against losing the server.
- Better photo reading: put a free `GEMINI_API_KEY` (aistudio.google.com) in `.env`, then `sudo docker compose up -d`.
- The address uses sslip.io (a free name that points to your IP). If you later buy a domain, change `API_DOMAIN` in `.env`.
