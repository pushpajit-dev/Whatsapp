# Moss 1.3 · Worker

This folder is the repository root for the Cloudflare Worker. Deploy worker.mjs with wrangler.jsonc. Run `node test.mjs` for simulated calls, signing and route tests. Sign-in uses the project's Firebase Authentication service. The Worker stores call reservations and deadlines in a SQLite Durable Object.

Use runtime secrets named FIREBASE_API_KEY, CLOUDINARY_URL and DAILY_API_KEY. Keep their values out of Git. Use a dedicated restricted signed upload preset for public rollout. This test build uses the existing ml_default preset and requests a random public ID with overwrite disabled. The public /health endpoint reports configuration presence only.

The default five-minute window starts for both participants after room provisioning. It continues while disconnected. Daily hosting, Cloudinary uploads and Workers usage each have their own quotas. Add rate limits and retention policies before opening access beyond a small test group.
