# ParkShow — Vercel deployment


NCsgzsoMrNN4Nz8mqDKiSI9Nj1lHxxb5L9If2CXxJqi7KhEP4oXtxBbwGvi9SUwmhLFv5eq5O0nsRifc






## Project files
- `index.html` — full ParkShow frontend with server-only OTP flow.
- `server.js` — Express API for sending and verifying OTPs.
- `vercel.json` — routes OTP endpoints to the Express server and serves the static app.

## Required Vercel environment variables
Set these under Project → Settings → Environment Variables (Production, Preview if needed):

- `TRACCAR_URL` — publicly reachable HTTPS URL of your Traccar SMS gateway endpoint.
- `TRACCAR_TOKEN` — Traccar authorization token.
- `SIM_SLOT` — SIM slot number, normally `0` for SIM 1 as in your original server.
- `UPSTASH_REDIS_REST_URL` — Upstash Redis REST URL.
- `UPSTASH_REDIS_REST_TOKEN` — Upstash Redis REST token.

Redeploy after adding or changing environment variables.

## Critical network requirement
Your old gateway address `http://192.168.213.230:8082` is a private hotspot/LAN address. Vercel cannot access it directly. `TRACCAR_URL` must be a public HTTPS tunnel URL that forwards to that gateway, or you must use an SMS gateway reachable from the internet. Do not put the Traccar token in `index.html` or browser localStorage. Rotate the token previously embedded in your old files.

## Why Upstash is required
Vercel serverless instances do not share an in-memory JavaScript `Map`. This version uses Upstash Redis to share OTP records between `/send-otp` and `/verify-otp`. The in-memory fallback is only for local testing.

## Local testing on Windows CMD
Install Node.js 20 or newer, then in this folder run:

```cmd
npm install
set TRACCAR_URL=https://YOUR-PUBLIC-TUNNEL-URL
set TRACCAR_TOKEN=YOUR_ROTATED_TOKEN
set SIM_SLOT=0
set UPSTASH_REDIS_REST_URL=YOUR_UPSTASH_REST_URL
set UPSTASH_REDIS_REST_TOKEN=YOUR_UPSTASH_REST_TOKEN
npm start
```

Open `http://localhost:3000`. For local testing without Redis, omit the Upstash variables; OTP storage then uses local memory.

## Deploy
1. Upload/push the contents of this folder to your Git repository.
2. Import the repository into Vercel.
3. Add the environment variables above.
4. Deploy.
5. Open `https://YOUR-VERCEL-DOMAIN/api/health`; it should report `ok: true` and `otpStorage: upstash`.
6. Test an OTP using a real mobile number.

## Security and scope notes
- OTP is never returned to the browser and no local OTP fallback is shown.
- OTP expires after 5 minutes. A 60-second resend cooldown is enforced.
- Verification is limited to 5 incorrect attempts per OTP.
- This update addresses OTP deployment only. The rest of the original ParkShow app is preserved.
