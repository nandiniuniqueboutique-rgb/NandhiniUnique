# Production Deployment Guide

## Production URLs

- Storefront & Admin: https://nandhiniunique.com (and https://www.nandhiniunique.com)
- Staging Workers URL: https://nandini-unique-web.nandhiniunique.workers.dev
- Backend API: https://nandini-unique-api.onrender.com
- Backend API Health: https://nandini-unique-api.onrender.com/api/health

The production site does not depend on VS Code or the local computer. Cloudflare Workers Static Assets hosts the frontend and Render hosts the API.

## Architecture

### Frontend: Cloudflare Workers (Static Assets)

- Hosting: Cloudflare Worker `nandini-unique-web` (Workers Static Assets, no runtime JS Worker required)
- Configuration: `wrangler.jsonc` (`assets.directory = "./frontend"`) and `frontend/_headers`
- Publish directory: `frontend`
- URL handling: `auto-trailing-slash` (`/` serves `index.html`; `*.html` redirects cleanly)
- Custom Domains: `nandhiniunique.com` and `www.nandhiniunique.com` attached directly to `nandini-unique-web` in Cloudflare zone `nandhiniunique.com`
- Cache/security behavior:
  - `/*` sets `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin-when-cross-origin`
  - HTML pages, `/admin/*`, and `/js/*` set `Cache-Control: no-cache`
  - `/js/config.js` detaches `Cache-Control` and sets `Cache-Control: no-store`
  - Staging `*.workers.dev` URLs send `X-Robots-Tag: noindex`

### Backend: Render

- Configuration: `render.yaml`
- Service name: `nandini-unique-api`
- Root directory: `backend`
- Runtime: Node + Express + MongoDB
- Build command: `npm install`
- Start command: `npm start`
- Health endpoint: `/api/health`

Note: `render.yaml` also contains a commented unused static service definition (`nandini-unique-web`). Only one frontend host should be active; the live frontend is served from Cloudflare Workers.

### API Base URL Selection

`frontend/js/config.js` switches between local and production APIs automatically:

- On `localhost` or `127.0.0.1`: `http://localhost:5000`
- On production domains (`nandhiniunique.com`, `*.workers.dev`): `https://nandini-unique-api.onrender.com`

Never deploy temporary tunnel URLs (such as `loca.lt`) in `frontend/js/config.js`.

## DNS Configuration (Cloudflare)

DNS for `nandhiniunique.com` is managed in Cloudflare (GoDaddy nameservers point to `june.ns.cloudflare.com` and `will.ns.cloudflare.com`).

- `nandhiniunique.com` and `www.nandhiniunique.com` use Cloudflare Worker Custom Domains bound to `nandini-unique-web` (managed `AAAA 100::` proxied records with automatic Universal SSL).
- Other records (such as `store.nandhiniunique.com` or `_dmarc`) remain in Cloudflare DNS.

## Deploying Changes Safely

1. Test locally against `http://localhost:5000` and `http://localhost:5500`.
2. Confirm `git status` shows only intended files and no `.env` or secret files.
3. Verify `frontend/js/config.js` keeps `https://nandini-unique-api.onrender.com` for non-local hosts.
4. Push `main` to GitHub:
   ```bash
   git push origin main
   ```
5. Deploy frontend changes to Cloudflare Workers (either via connected Cloudflare Workers Builds on push to `main` or `npx wrangler deploy`). Render deploys the backend automatically from `main`.
6. Verify live endpoints:
   ```bash
   curl -I https://nandhiniunique.com/
   curl -I https://nandhiniunique.com/js/config.js
   curl https://nandini-unique-api.onrender.com/api/health
   ```

## Required Render Environment Variables

Configure these in the Render dashboard (`Environment` tab of `nandini-unique-api`) without committing values:

- `MONGO_URI`
- `JWT_SECRET`
- `FRONTEND_URL=https://nandhiniunique.com`
- `ADMIN_EMAIL`
- `ADMIN_PASSWORD`
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` (for persistent product image uploads & cleanup)
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `FROM_EMAIL` (for order/status emails)
- `STORE_WHATSAPP` (optional)

## Troubleshooting

- Website is 404 or unreachable: check `wrangler.jsonc`, Cloudflare Workers deployments for `nandini-unique-web`, Custom Domain bindings, and Cloudflare DNS propagation.
- Website loads but products/login fail: check `https://nandini-unique-api.onrender.com/api/health`, Render logs, `MONGO_URI`, and `FRONTEND_URL` CORS configuration.
- Frontend shows stale files: confirm the latest deploy succeeded on Cloudflare Workers and `frontend/_headers` sets `no-store` on `/js/config.js` and `no-cache` on HTML/`/js/*`.
