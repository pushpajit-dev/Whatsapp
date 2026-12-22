# Moss 1.6 · Cloudflare Worker

Deploy the repository root with Wrangler. Run `node test.mjs` with Node 22+ for offline tests. The existing SQLite Durable Object stores call deadlines, phone challenges and session references. The /health flags report configuration only.

## Twilio Verify pilot

Use the trial Verify service from the Twilio console and preverify up to five test recipients. Set the following runtime secrets on the Worker. Keep their values out of Git and Android builds.

- TWILIO_ACCOUNT_SID — account SID starting AC
- TWILIO_AUTH_TOKEN — live account auth token
- TWILIO_VERIFY_SERVICE_SID — Verify service SID starting VA
- TWILIO_TEST_NUMBERS — comma-separated approved E.164 numbers, including country codes and plus signs

The pilot is disabled when configuration is missing. SMS_APP_HASH is public and matches the supplied test APK. Set it to an empty string if the trial template rejects AppHash. Replace it when changing Android signing certificates. Numeric code entry also works manually.

The /phone endpoint accepts start, check and logout operations. SMS requests have a 60-second cooldown and rolling 24-hour limits of five per recipient and ten per project. Failed sends can count. Only an approved verification matching the service, number and verification SID grants a 30-day bearer session. A new session revokes the prior session for that phone. Removing an approved number disables its session. The Worker retains a pseudonymous phone identifier for trial accounting. The app uses Firebase email authentication separately for optional theme sync. Keep the pilot private and apply edge rate limits before broader release.

## Other services

Use runtime secrets named FIREBASE_API_KEY, CLOUDINARY_URL and DAILY_API_KEY. Keep their values out of Git. Use a dedicated restricted signed upload preset for public rollout. This test build uses the existing ml_default preset and requests a random public ID with overwrite disabled. The public /health endpoint reports configuration presence only.

The default five-minute window starts for both participants after room provisioning. It continues while disconnected. Daily hosting, Cloudinary uploads and Workers usage each have their own quotas. Add rate limits and retention policies before opening access beyond a small test group.

## Direct calls

The address action allocates a random persistent call ID per verified identity. Exchange IDs privately once. The Android client checks inbox while linked and active, matches the caller ID against local contacts and ignores strangers. A targeted invitation expires after 45 seconds. The server restricts acceptance to its intended recipient. Cancelling or declining a waiting invitation releases the reservation. Daily trial time starts at room provisioning. An unanswered call uses no Daily room. Existing manual invitations remain supported.

The pilot uses polling. It has no FCM delivery and stores pseudonymous contact and reservation records. Apply retention and abuse controls before broad release.
