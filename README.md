<p align="center">
  <img src=".github/assets/readme-banner.webp" alt="Cells Edition: the cloud logo on a plain black background" width="100%">
</p>

<p align="center">
  <img alt="pnpm 11" src="https://img.shields.io/badge/pnpm-11-000000?logo=pnpm&logoColor=white">
  <img alt="TypeScript 5" src="https://img.shields.io/badge/TypeScript-5-000000?logo=typescript&logoColor=white">
  <img alt="Upstash Redis" src="https://img.shields.io/badge/Upstash-Redis-000000?logo=upstash&logoColor=white">
  <img alt="Next.js 16" src="https://img.shields.io/badge/Next.js-16-D6E5FF?logo=nextdotjs&logoColor=black">
  <img alt="React 19" src="https://img.shields.io/badge/React-19-D6E5FF?logo=react&logoColor=black">
  <img alt="three.js r185" src="https://img.shields.io/badge/three.js-r185-D6E5FF?logo=threedotjs&logoColor=black">
  <img alt="Tailwind CSS 4" src="https://img.shields.io/badge/Tailwind%20CSS-4-D6E5FF?logo=tailwindcss&logoColor=black">
</p>

# Cells Edition

Portfolio site for Celeste Cuestas, a video editor from Honduras. Her reels ride a WebGL helix, condense out of cloud banks at either end and open into a fullscreen player on tap, streamed from Cloudflare R2 as adaptive HLS straight into three.js textures. A private dashboard lets her manage the library, the hero overlay, a watermark and her client projects without redeploying.

> [!TIP]
> Live at https://www.cellsedition.com.

## Features

- **Spiral of reels**: portrait and landscape clips share one helix, every clip shows once before any repeats, and wheel, drag or arrow keys scrub the strip.
- **Cloud banks**: a custom shader morphs leaving cards into puffs of vapour and condenses new ones out of them.
- **Fullscreen lightbox**: a tap grows the card from its exact on-screen rect into a real player with a seekable timeline, title and description.
- **In-browser encoding with a burned-in watermark**: the dashboard encodes each upload to a two-rung HLS ladder with WebCodecs, drawing the logo onto every frame, then sends the files straight to R2 through signed URLs.
- **Admin dashboard**: library, hero overlay (bio, tools, socials, CV), watermark, a Kanban client board with printable invoices laid out for Honduras, and per-section access for a second account.
- **Cookieless analytics**: daily views and unique visitors by country, browser, device and referrer, with no IP or user agent stored.
- **Small surprises**: a custom cell-shaped cursor, and typing "cafe" pours the whole page into espresso.

## How it works

```mermaid
flowchart LR
  Visitor[Visitor] --> Page["app/page.tsx"]
  Page --> Redis[("Upstash Redis")]
  Visitor -- "HLS" --> R2[("Cloudflare R2")]
  Admin[Admin dashboard] --> Proxy["proxy.ts"]
  Proxy --> Redis
  Proxy --> Blob[("Vercel Blob")]
  Admin -- "signed PUT" --> R2
```

- **Video bytes never touch the app**: uploads go from the browser to R2, playback goes from R2 to the browser, and Redis only keeps the library entries.
- **Only visible cards decode**: a card shows its poster until it is on screen, card streams are capped at a low rendition, and a phone decodes one card at a time.
- **No two cards ever cross**: card spacing, curl and climb are tuned together and checked numerically for mixes of aspect ratios.
- **Keys, not URLs**: library entries store an R2 prefix and public URLs are derived from `R2_PUBLIC_URL`, so moving the bucket to another domain is one variable.
- **Stateless sessions**: two fixed accounts, a signed cookie, scrypt hashes in Redis, and `proxy.ts` maps each admin route to a section and an access level.

## Stack

| Layer     | Choice                                              |
| --------- | --------------------------------------------------- |
| Framework | Next.js 16 (App Router), React 19, TypeScript       |
| 3D        | three.js with custom GLSL shaders                   |
| Video     | Cloudflare R2, Mediabunny (WebCodecs), hls.js       |
| Data      | Upstash Redis, Vercel Blob                          |
| UI        | Tailwind CSS 4, shadcn/ui, lucide-react             |
| Hosting   | Vercel                                              |

## Run it locally

Needs Node.js 20.9+, pnpm 11, a Cloudflare R2 bucket and an Upstash Redis database.

```bash
pnpm install
pnpm dev
```

Put `ADMIN_PASSWORD`, `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `BLOB_READ_WRITE_TOKEN` and the R2 settings (`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `R2_PUBLIC_URL`) in a gitignored `.env.local`. The bucket needs a CORS rule allowing `GET`/`HEAD` from the site and `PUT` with `Content-Type` from the dashboard.

## Project structure

```
app/
  components/   WebGL spiral, overlay, cursor, admin sections
  admin/        sign-in page and dashboard
  api/          admin routes and the visit beacon
lib/            Redis, R2, video encoding, auth, analytics, watermark
lib/shaders/    card and grid GLSL shaders
public/         wordmark, tool and social icons
proxy.ts        auth and per-section access for /admin
```
