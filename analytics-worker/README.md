# Forest Spa Real-Time Analytics Worker (Cloudflare Workers + D1)

100% free-tier first-party analytics backend & private mobile dashboard for **Forest Spa**.

## Features
- **Real-time click & referrer collector (`POST /collect`)**: Captures every pageview, section scroll reach, booking click, phone click, tab/FAQ/map/social/nav click, exact `document.referrer`, UTM parameters, and visitor city (from Cloudflare geo headers).
- **Private mobile-friendly web dashboard (`GET /`)**: Password/token-protected, Pacific Time daily buckets, interactive charts, section reach funnel, button leaderboard, traffic sources with booking conversion rate, and live click stream.
- **Automated Monday weekly Chinese digest**: Runs every Monday morning PT via Cloudflare Cron Trigger, archives in D1, and optionally emails via Resend.

## 5-Minute Deployment Steps

```bash
cd analytics-worker

# 1. Login to Cloudflare (free account)
npx wrangler login

# 2. Create the free D1 database
npx wrangler d1 create forest-spa-analytics
# → Copy the printed `database_id` into `analytics-worker/wrangler.toml`

# 3. Initialize tables & indexes in D1
npx wrangler d1 execute forest-spa-analytics --remote --file=./schema.sql

# 4. Set your private dashboard login password
npx wrangler secret put DASHBOARD_TOKEN

# 5. (Optional) Enable automated Monday email digests via Resend (free tier)
#    Set REPORT_EMAIL_TO in wrangler.toml, then:
npx wrangler secret put RESEND_API_KEY

# 6. Deploy!
npx wrangler deploy
```

After deploying, Cloudflare prints your worker URL, e.g.:
`https://forest-spa-analytics.<your-subdomain>.workers.dev`

1. Open that URL on your phone or browser and log in with your `DASHBOARD_TOKEN` (or bookmark `https://...workers.dev/?token=YOUR_TOKEN` for 1-tap access).
2. Add GitHub Actions Repository Secret **`PUBLIC_ANALYTICS_ENDPOINT`** = `https://forest-spa-analytics.<your-subdomain>.workers.dev/collect` (and to local `.env` if you want `npm run report` to merge it alongside GA4 + Search Console!).
