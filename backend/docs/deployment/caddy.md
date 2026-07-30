# Caddy HTTPS reverse proxy

MovieChat uses Caddy on the Ubuntu host as its public entry point:

```text
Internet
  → Caddy on ports 80 and 443
  → 127.0.0.1:4000
  → MovieChat API container
  → private Compose network
      ├── worker
      ├── PostgreSQL
      └── Redis
```

Caddy obtains and renews trusted certificates automatically. Docker publishes
the API only on the VPS loopback interface. PostgreSQL and Redis have no host
ports.

## Why Caddy runs on the host

The recommended setup installs Caddy from its official Ubuntu package and
runs it with systemd.

- Host Caddy can start before or independently of the application containers.
- The official service manages privileges, startup, restarts, and logs.
- Ports 80 and 443 do not need to be exposed through the application Compose
  project.
- Certificate state survives application rebuilds naturally.

Running Caddy in Compose is also valid and makes all services declarative in
one file, but it requires publishing ports 80 and 443, mounting persistent
Caddy data/config volumes, and coordinating proxy startup with the application
stack. Host-managed Caddy is simpler for this single-VPS deployment.

## Prerequisites

Before starting Caddy:

1. Point the DNS `A` record for
   `api.moviechat.hotbit.tusharsharma.me` to the VPS public IPv4 address.
2. Add an `AAAA` record only if the VPS has working public IPv6.
3. Allow inbound TCP ports `80` and `443` in the VPS firewall and hosting
   provider firewall.
4. Keep port `4000` closed publicly. Compose binds it to `127.0.0.1`.

For UFW:

```bash
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw status
```

## Install Caddy on Ubuntu 24.04

Install the official Caddy package:

```bash
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' |
  sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' |
  sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg
sudo chmod o+r /etc/apt/sources.list.d/caddy-stable.list
sudo apt update
sudo apt install -y caddy
```

## Deploy MovieChat and Caddy

From the cloned repository:

```bash
cd moviechat/backend
cp .env.example .env
nano .env
docker compose up -d --build
```

Confirm that the API is healthy on loopback:

```bash
curl --fail http://127.0.0.1:4000/health/ready
```

Install the repository Caddy configuration:

```bash
sudo install -d -o caddy -g caddy -m 0750 /var/log/caddy
sudo install -o root -g root -m 0644 infrastructure/caddy/Caddyfile /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl enable --now caddy
sudo systemctl reload caddy
```

Use `reload`, rather than `restart`, for configuration changes so active
connections are not interrupted.

## HTTPS and certificates

No certificate files are configured manually. The Caddyfile selects Let's
Encrypt's production ACME directory. When DNS is correct and ports 80 and 443
are reachable, Caddy obtains a public certificate automatically. It redirects
HTTP requests to HTTPS and renews certificates before they expire.

Certificate activity is visible in the service journal:

```bash
sudo journalctl -u caddy --since "30 minutes ago"
```

To inspect the certificate served by the domain:

```bash
openssl s_client \
  -connect api.moviechat.hotbit.tusharsharma.me:443 \
  -servername api.moviechat.hotbit.tusharsharma.me </dev/null 2>/dev/null |
  openssl x509 -noout -subject -issuer -dates
```

## Streaming and protocol behavior

Caddy accepts HTTP/1.1 and HTTP/2 from clients. The upstream API connection
uses HTTP/1.1, which supports WebSocket upgrades and Server-Sent Events.
`flush_interval -1` disables response buffering so streamed tokens are sent
immediately. The configured timeouts allow long generation responses while
limiting slow or abandoned connections.

## Logs

Application containers continue to write only to stdout and stderr:

```bash
docker compose logs -f api worker
```

Caddy writes JSON access logs to:

```text
/var/log/caddy/moviechat-api-access.log
```

Caddy rotates the file at 10 MiB, retains ten files, and removes files older
than 30 days. Caddy service and certificate logs remain in systemd's journal.

Useful commands:

```bash
sudo tail -f /var/log/caddy/moviechat-api-access.log
sudo journalctl -u caddy -f
sudo systemctl status caddy --no-pager
sudo systemctl reload caddy
sudo systemctl restart caddy
```

## Validation checklist

Run these checks after deployment.

### DNS

```bash
nslookup api.moviechat.hotbit.tusharsharma.me
```

The returned address must be the VPS public address.

### Containers and private services

```bash
cd moviechat/backend
docker compose ps
docker compose port api 4000
docker compose port postgres 5432
docker compose port redis 6379
```

The API must report `127.0.0.1:4000`. The last two commands must report that
the ports are not published.

### Backend health

```bash
curl --fail http://127.0.0.1:4000/health/live
curl --fail http://127.0.0.1:4000/health/ready
```

### Caddy service

```bash
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
systemctl is-active caddy
sudo journalctl -u caddy -n 100 --no-pager
```

### HTTP redirect

```bash
curl -I http://api.moviechat.hotbit.tusharsharma.me/health/live
```

Expect a redirect to an `https://` URL.

### HTTPS and reverse proxy

```bash
curl --fail --show-error --verbose \
  https://api.moviechat.hotbit.tusharsharma.me/health/ready
```

Expect a valid public certificate and `{"status":"ready"}`. Do not use
`--insecure`; TLS verification must remain enabled.

### Security and compression headers

```bash
curl --compressed -I https://api.moviechat.hotbit.tusharsharma.me/health/live
```

Verify the security headers are present. Compression is applied only when the
response type and size are suitable, so a very small health response might not
include `Content-Encoding`.

## Troubleshooting

### Certificate issuance fails

- Confirm the DNS address matches the VPS.
- Remove a broken `AAAA` record if IPv6 is not reachable.
- Confirm ports 80 and 443 are allowed by both UFW and the provider firewall.
- Check `sudo journalctl -u caddy -n 200 --no-pager`.
- Ensure no other service owns ports 80 or 443:

```bash
sudo ss -ltnp | grep -E ':(80|443)\s'
```

### Caddy returns 502

Confirm the API container is healthy and the loopback port responds:

```bash
cd moviechat/backend
docker compose ps
docker compose logs --tail=200 api
curl --fail http://127.0.0.1:4000/health/ready
```

### Configuration reload fails

Validate before reloading:

```bash
sudo caddy fmt --overwrite /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
```

### View recent request failures

```bash
sudo tail -n 200 /var/log/caddy/moviechat-api-access.log
sudo journalctl -u caddy --since "15 minutes ago" --no-pager
```
