# Kilnshard Website (`kilnshard.com`)

Teaser site for **Kilnshard** — an upcoming MMORPG by **Aurablast Software** (under construction, expected release **Spring 2027**).

Pure static HTML/CSS/SVG. Zero build step, zero cookies, zero trackers.

## Cloudflare Pages Setup
1. Cloudflare Dashboard → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**.
2. Select `michaeljosephdillon-blip/kilnshard-website`, production branch `main`.
3. Leave **Build command** empty and **Build output directory** blank (or `/`).
4. After the first deploy, open **Custom domains** → add `kilnshard.com` (and `www.kilnshard.com`).
5. Under **SSL/TLS**, confirm mode is **Full (strict)** with **Always Use HTTPS** enabled.
