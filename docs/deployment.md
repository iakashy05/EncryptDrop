# EncryptDrop deployment

Deploy the frontend and signaling process together from the same commit. The Vercel project serves static assets. Run Socket.IO on a long-lived Node service that supports WebSocket upgrades. Existing connections can break during a restart, so schedule releases outside active transfers.

## Configuration

| Location | Variable | Value |
| --- | --- | --- |
| Frontend build | `VITE_SIGNALING_URL` | HTTPS origin of the Node service without a trailing slash, for example `https://signal.example.com` |
| Node service | `NODE_ENV` | `production` |
| Node service | `CORS_ORIGIN` | Exact frontend origins, for example `https://encrypt-drop.vercel.app`. Separate multiple values with commas. No trailing slash. Production defaults to the EncryptDrop Vercel origin. Set this explicitly for other deployments. |
| Node service | `PORT` and `HOST` | Use the platform port, default 3001. Leave HOST unset to use the platform interface. |
| Node service | `ROOM_TTL_MS` | Optional unused-room lifetime in milliseconds. Default 600000. Keep the interface help text in sync if changing it. |
| Node service | `METERED_APP_DOMAIN`, `METERED_API_KEY` | Optional provider domain without a scheme and its server-side API key. |
| Node service | `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL` | Alternative relay configuration. Comma-separated TURN URLs are supported. |

All Vite-prefixed values ship to browsers. Keep the provider key on the server. Browsers receive the ICE configuration, including any static relay credentials. Prefer short-lived credentials and configure usage limits with the relay provider. An origin check is not client authentication. Rate-limit HTTP credential requests and socket handshakes at your reverse proxy.

## Free hosting and relay checks

Render can sleep after 15 idle minutes. The app starts the socket and ICE request together, shows a wake-up message after 3.5 seconds and retries transient failures for up to roughly 90 seconds. This does not prevent sleep.

For [Metered Open Relay](https://www.metered.ca/tools/openrelay/), set the two Metered variables above in Render and redeploy. Use the TURN credentials endpoint API key and the hostname shown in the provider dashboard. Check your monthly quota before transferring large files.

To verify TURN against a configured environment, set `TEST_RELAY_ONLY=1` and run the Playwright “two tabs” test with tracing off. Both peers must use a relay to complete the verified download. The default local Playwright server inherits environment variables from the test process. Clear the flag afterward.

## Release procedure

1. Use Node 24. Run `npm ci`, `npm test`, `npm run build`, `npx playwright install --with-deps chromium firefox webkit` and `npm run test:e2e`. The CI workflow performs the same checks on Linux. Only synthetic data should appear in browser traces.
2. Deploy the signaling server first with `npm ci --omit=dev` and `npm run server`. Use a single always-on instance. Room membership and timers are process-local. Scaling horizontally requires shared membership state and coordinated Socket.IO routing.
3. Enable HTTPS and WebSocket forwarding on `/socket.io/`. Set proxy timeouts above the 25-second ping interval plus the 60-second timeout. Verify `GET /healthz` returns HTTP 200 with `ok` set to `true` and, on Render, the deployed commit prefix. This only checks the process. Test ICE separately.
4. Configure Vercel with build command `npm run build`, output `dist` and the frontend variable above. Rebuild after changing it. Add preview origins explicitly to the Node allowlist. The rules in [vercel.json](../vercel.json) set response headers, permit the camera on the same site and prevent caching the service worker.
5. Verify the actual production origin receives an ICE configuration from `/api/ice-servers`. Confirm TURN is available before advertising cross-network support. Keep credential bodies and invitation query strings out of logs and screenshots.
6. Deploy the matching frontend. Refresh both peers before testing. Older clients may transfer without delivery receipts. To roll back, restore the previous matching frontend and signaling releases and reopen both tabs.

## Before announcing availability

| Check | Expected outcome |
| --- | --- |
| Desktop Chrome to Firefox | New rooms are distinct. A direct link connects. Text and a verified file arrive in both directions. |
| Real iPhone Safari and Android Chrome | Rotate the screen, open the keyboard, deny camera access, then join with a code. Verify QR scanning with permission. Check long names and approval controls. |
| Separate networks | Test broadband to cellular and a network that needs TURN. Confirm the selected route using browser WebRTC diagnostics. |
| Storage | Check a zero-byte file, a folder with duplicate names, a large file, low storage, cancellation and a dismissed save picker. Download the in-memory copy before closing. |
| Interruption | Briefly interrupt connectivity. Confirm the existing channel resumes or unfinished files can be reviewed and resent. A hard refresh loses in-memory files. |
| Installed app | Open the OS share menu with both files and text. Check that files remain queued, text opens as a draft and the handoff cache is removed. |
| Operations | Check process restarts, HTTP errors, WebSocket upgrades, relay usage and memory. Test invitation expiration and end-session cleanup. |

The browser suite provides desktop and emulated phone coverage. It cannot establish camera, native picker, real network or power-management behavior on physical devices. The Windows WebKit runner used during development lacked WebRTC. It exercised the fallback interface. See [privacy and security](privacy.md) for other trust limits.
