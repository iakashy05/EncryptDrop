<div align="center">
  <img src="public/mark.svg" width="76" alt="EncryptDrop" />
  <h1>EncryptDrop</h1>
  <p>Share files, folders and text between two devices in the browser.</p>
  <p>
    <a href="https://encrypt-drop.vercel.app/"><strong>Open EncryptDrop</strong></a> &nbsp;·&nbsp;
    <a href="docs/demo.webm">Watch the demo</a> &nbsp;·&nbsp;
    <a href="docs/deployment.md">Deploy</a> &nbsp;·&nbsp;
    <a href="docs/privacy.md">Privacy and security</a>
  </p>
  <a href="https://github.com/iakashy05/EncryptDrop/actions/workflows/ci.yml"><img src="https://github.com/iakashy05/EncryptDrop/actions/workflows/ci.yml/badge.svg?branch=main" alt="Continuous integration" /></a>
</div>

![EncryptDrop desktop pairing screen](docs/desktop.png)

EncryptDrop connects two browsers over an encrypted WebRTC data channel. No account or installation is required. Both devices stay online during the transfer, and the recipient chooses which file requests to accept.

| Capability | How it works |
| --- | --- |
| Pairing | Scan a QR code, open a private invitation link or enter a six-character code. |
| File sharing | Queue files and folders before connecting. Preview supported images and monitor progress, speed and time remaining. |
| Delivery | Both peers calculate SHA-256 as data flows. A receipt distinguishes a browser download from a completed disk write. |
| Text and links | Paste a note, copy received text or open a link explicitly. |
| Mobile | Use the responsive interface or install the PWA. Supported devices can pass content from the system share menu. |

## Send a file

1. Open EncryptDrop on both devices. Choose **Add files** or drop a folder on the page.
2. On the other device, select **Join room**. Enter the first device’s code or open its invitation link. Phones and tablets also offer **Scan QR** with a camera or saved image. Unused invitations expire after ten minutes by default.
3. Check the displayed device names. Choose **Send Files** and review the incoming list before accepting.
4. If the receiving browser shows **Save File**, download the file before closing the page. **Received by peer** confirms receipt in memory. **Saved by peer** indicates that the destination stream closed successfully.

<p>
  <img src="docs/phone.png" width="25%" alt="Phone pairing in light mode">
  <img src="docs/connected.png" width="72%" alt="Connected desktop showing a verified transfer">
</p>

## Run locally

Use Node.js 24 and npm. Clone the project and install the locked dependencies.

```sh
git clone https://github.com/iakashy05/EncryptDrop.git
cd EncryptDrop
npm ci
```

Start the two services in separate terminals from the project root.

| Service | Command | Local address |
| --- | --- | --- |
| Signaling API | `npm run server` | [Health check](http://localhost:3001/healthz) |
| React frontend | `npm run dev` | [localhost:3000](http://localhost:3000) |

Open [localhost:3000](http://localhost:3000) in two tabs. The Node service listens on port 3001. A phone cannot use the computer’s localhost URL. For camera, clipboard and install testing, use the [HTTPS deployment guide](docs/deployment.md).

## How it works

```mermaid
flowchart LR
  A[Browser A] <-->|Room and ICE signaling| S[Socket.IO service]
  S <-->|Room and ICE signaling| B[Browser B]
  A <-->|Encrypted WebRTC data channel| B
  A <-.->|When a relay is needed| T[TURN relay]
  T <-.->|Encrypted packets| B
```

The Node process keeps room membership in memory. File contents and messages travel through the WebRTC data channel. Direct connections can fall back to a configured TURN relay. See the [transfer sequence and data boundaries](docs/privacy.md).

## Production configuration

The frontend is a static Vite build. The signaling service runs Express and Socket.IO in a single long-lived Node process.

| Setting | Where to set it | Purpose |
| --- | --- | --- |
| `VITE_SIGNALING_URL` | Frontend build | HTTPS origin of the signaling service |
| `CORS_ORIGIN` | Signaling service | Allowed frontend origins |
| `ROOM_TTL_MS` | Signaling service | Unused invitation lifetime, default 600000 ms |

On free Render instances, the first room after inactivity can take about a minute to open. Leave the page open while the server wakes.

Configure TURN for devices on networks that cannot connect directly. Keep provider API keys on the server. See [environment settings](.env.example) and the [deployment checklist](docs/deployment.md) for relay configuration, release checks and rollback.

## Development and verification

| Command | Result |
| --- | --- |
| `npm test` | Unit and transfer protocol tests |
| `npm run build` | Production frontend in `dist/` |
| `npx playwright install chromium firefox webkit` | Browser engines and recording tools |
| `npm run test:e2e` | Production-like build, local signaling and browser regression suite |
| `npm run benchmark` | Verified transfer timings in [benchmark.json](docs/benchmark.json) |
| `npm run demo` | Refresh screenshots and the silent WebM walkthrough |
| `npm run icons` | Export app icons and favicons from [mark.svg](public/mark.svg) |

The browser tests use ports 3199 and 4173. The application calls the real local signaling service. The download tests select the in-memory fallback to avoid native save dialogs. The CI workflow runs on pushes and pull requests.

## Measured performance

Two local Chromium tabs on one Windows machine transferred random bytes over WebRTC. Timings start at recipient acceptance and end when the sender displays the verification receipt. Each download was also compared byte for byte. The comparison and subsequent download time are excluded.

| File | Samples in MiB/s | Median |
| --- | --- | --- |
| 8 MiB | 2.81, 28.17, 26.67 | 26.67 MiB/s |
| 32 MiB | 28.12, 30.08, 24.60 | 28.12 MiB/s |

One 1 MiB warm-up was excluded. The [raw run](docs/benchmark.json) includes the browser version and all timings. The slower 8 MiB run is included. These measurements cover local browser overhead. Wi-Fi, cellular links, TURN, mobile memory and destination storage can change throughput substantially.

## Compatibility and recovery

Direct folder saves depend on browser directory-picker support. Other browsers offer individual downloads, which consume memory. For large files, prefer a browser with direct disk support. A temporary network interruption can resume on the existing channel. A closed channel requires pairing again and resending unfinished files from the start. Reloading loses in-memory file selections.

---

Maintained by [Akash Yadav](https://github.com/iakashy05).
