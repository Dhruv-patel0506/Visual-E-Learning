# Deploying on a Hostinger VPS (Ubuntu 24.04)

Shared/web hosting plans cannot run Python workers. Use a **KVM VPS**: 2 vCPU and 8 GB RAM is enough with the Claude API. If you transcribe audio/video locally on the CPU, prefer 4 vCPU or more.

```bash
# as root on the VPS
apt update && apt install -y python3-venv python3-pip ffmpeg nginx git
adduser --system --group --home /opt/vel vel
git clone https://github.com/Dhruv-patel0506/Visual-E-Learning.git /opt/vel/app
cd /opt/vel/app/backend && python3 -m venv /opt/vel/venv
/opt/vel/venv/bin/pip install -r requirements.txt            # + requirements-asr.txt for audio/video
mkdir -p /var/lib/vel/storage && chown -R vel:vel /var/lib/vel /opt/vel
cp /opt/vel/app/.env.example /opt/vel/app/.env && nano /opt/vel/app/.env
#   VEL_ENV=production, VEL_SESSION_SECRET, VEL_ADMIN_PASSWORD, ANTHROPIC_API_KEY, VEL_STORAGE_DIR=/var/lib/vel/storage
cp /opt/vel/app/deploy/vel-web.service /opt/vel/app/deploy/vel-worker.service /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now vel-web vel-worker
cp /opt/vel/app/deploy/nginx.conf /etc/nginx/sites-available/vel && ln -s /etc/nginx/sites-available/vel /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
apt install -y certbot python3-certbot-nginx && certbot --nginx -d learn.yourdomain.com
```

Point your domain's A record (in hPanel → DNS) at the VPS IP before running certbot.
Scale the throughput by running more workers: `systemctl enable --now vel-worker@2` after copying the unit as a template, or simply start extra `python -m app.worker` processes. Each run is claimed atomically.
