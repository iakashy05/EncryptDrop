<div align="center">
  <img src="public/mark.svg" width="76" alt="EncryptDrop" />
  <h1>EncryptDrop</h1>
  <p>Share files, folders, text and links between two devices over encrypted WebRTC connections. No sign-up required.</p>
  <p>
    <a href="https://encrypt-drop.vercel.app/"><strong>Open EncryptDrop</strong></a> &nbsp;·&nbsp;
    <a href="docs/demo.webm">Watch the demo</a> &nbsp;·&nbsp;
    <a href="docs/deployment.md">Deploy</a> &nbsp;·&nbsp;
    <a href="docs/privacy.md">Privacy and security</a>
  </p>
</div>

## Share across devices

1. **Pair.** Open EncryptDrop on both devices. Under **Join room**, enter the six-character code or paste the invitation link. On mobile, use **Scan QR** instead. Select the QR code on the other screen to enlarge it.
2. **Send.** Choose files or folders on either device, then select **Send Files**. The recipient reviews and accepts the transfer. For messages, use **Text & Links**.
3. **Track and save.** Both devices show overall folder progress. Expand a folder to see individual files. Save directly to a folder in supported browsers or download one ZIP with subfolders intact.

Keep both tabs open until delivery is confirmed. EncryptDrop verifies file integrity with SHA-256.

After inactivity, pairing can take about a minute. Some networks require a [TURN relay](docs/deployment.md).

## Run locally

With Node.js 24 installed, run `npm ci` in the project folder. Start `npm run server` and `npm run dev` in separate terminals, then open [localhost:3000](http://localhost:3000) in two tabs.
