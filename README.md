<div align="center">
  <img src="public/mark.svg" width="76" alt="EncryptDrop" />
  <h1>EncryptDrop</h1>
  <p>Send files, folders and text between browsers using encrypted WebRTC connections.</p>
  <p>
    <a href="https://encrypt-drop.vercel.app/"><strong>Open EncryptDrop</strong></a> &nbsp;·&nbsp;
    <a href="docs/demo.webm">Watch the demo</a> &nbsp;·&nbsp;
    <a href="docs/deployment.md">Deploy</a> &nbsp;·&nbsp;
    <a href="docs/privacy.md">Privacy and security</a>
  </p>
</div>

## Share in three steps

1. Open [EncryptDrop](https://encrypt-drop.vercel.app/) on both devices.
2. Select **Join room** on the second device and enter the six-character code. On a phone or tablet, you can also scan the QR code.
3. Send your files or text. Keep both tabs open until the transfer finishes.

The first room after inactivity may take about a minute to open. Some Wi-Fi and mobile networks require a [TURN relay](docs/deployment.md).

## Run locally

With Node.js 24 installed, run `npm ci` in the project folder. Start `npm run server` and `npm run dev` in separate terminals, then open [localhost:3000](http://localhost:3000) in two tabs.
