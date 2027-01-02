# Privacy and security

EncryptDrop pairs two browsers. Share invitations privately and confirm the intended person has joined before sending anything sensitive. A device name is supplied by the other browser. It does not establish identity.

## Transfer sequence

```mermaid
sequenceDiagram
  participant A as Sender
  participant S as Signaling service
  participant B as Recipient
  A->>S: Create room
  B->>S: Join with invitation
  S-->>A: Peer joined
  A->>S: Offer and ICE candidates
  S->>B: Forward negotiation
  B->>S: Answer and ICE candidates
  S->>A: Forward response
  A->>B: Device name and proposed file list
  B->>A: Accept or decline
  opt Accepted
    A->>B: Ordered 60 KiB chunks
    A->>B: File SHA-256
    B->>B: Check size and hash, finish write or prepare download
    B->>A: Saved, received or failed
  end
```

## What each party can see

- **Other device.** The peer receives your chosen name and device type. Selecting files for the local queue does not send them. Choosing Send Files shares names, relative paths, types and sizes for approval. Text and links are delivered immediately when sent. Received links require a separate click to open.
- **Signaling service.** The service handles room codes, membership, connection metadata and WebRTC negotiation, including ICE candidates. It tracks rooms in process memory. Server restarts lose that state. Disconnected rooms have a 60-second grace period. Hosting providers may log URLs, IP addresses and timestamps. Invitation links include a room code in the query until the app removes it.
- **Network services.** STUN helps the browsers discover network addresses. Google and Cloudflare STUN endpoints are configured by default. The peers and network services may learn IP addresses. A configured TURN relay can carry encrypted packets and observe traffic size and timing.
- **Your browser.** The theme and device name persist in local storage. The room and role are stored in session storage for tab recovery. The app considers entries younger than ten minutes. Messages, active files and unsaved object URLs live in the page. Closing a tab can discard unsaved downloads. Saved files and copied clipboard contents remain on the device.
- **Installed app.** OS shares pass through a separate local Cache Storage entry per handoff. The app deletes it after import. Abandoned entries older than ten minutes are pruned on subsequent navigation, service worker activation or share events. Clear site data to remove remaining browser storage. Shared text opens as a draft and shared files enter the queue.
- **QR scanner.** Camera frames and chosen QR images are decoded locally using jsQR. A camera is optional. The scanner accepts a six-character code or an invitation from the current origin.

## Trust limits

WebRTC data channels use DTLS for transport encryption. See [MDN’s data channel guide](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Using_data_channels). The application trusts the served JavaScript, both endpoint devices and the signaling service during pairing. It has no independently authenticated device identities. The SHA-256 comparison checks consistency with bytes sent by the peer. It does not establish file provenance or scan for malware.

Folder downloads can be written directly to a chosen directory where supported. Otherwise the receiver can save a ZIP assembled locally from the completed files. Allow extra space for the archive and save it before clearing transfers or ending the session. Empty directories are omitted because browsers share file paths only.

Only accept expected files. Review paths before choosing a destination folder. End the session when finished. Use the refresh icon to replace an unused invitation. For an incident, privately contact the deployment operator with browser versions, approximate time and redacted reproduction steps. Keep live codes, relay credentials, personal files and raw traces out of public issues.
