import React, { useEffect, useRef, useState } from 'react';
import { FiX, FiImage } from 'react-icons/fi';
import { invitationCode } from '../services/sharing';

export default function Scanner({ onClose, onJoin, room }) {
  const modal = useRef(null);
  const video = useRef(null);
  const upload = useRef(null);
  const [hint, setHint] = useState('Allow camera access or choose a QR image.');
  const [camera, setCamera] = useState('');
  const [nextCamera, setNextCamera] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [image, setImage] = useState(null);

  useEffect(() => {
    if (!modal.current.open) modal.current.showModal();
    setHint(image ? 'Reading QR image…' : 'Allow camera access or choose a QR image.');
    let stopped = false, stream, timer;
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const player = video.current;
    const stopCamera = () => {
      clearTimeout(timer);
      stream?.getTracks().forEach(track => track.stop());
      if (player && player.srcObject === stream) player.srcObject = null;
    };

    async function start() {
      let detector;
      try {
        if (window.BarcodeDetector) detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      } catch { /* QR detection isn't available on every browser. */ }
      const reader = import('../services/qrReader').catch(() => null);
      const { default: decode } = await import('jsqr');
      if (stopped) return;
      let frameIndex = 0;
      let busy = false;
      let useReader = true;
      function accept(values) {
        if (stopped || !values?.length) return false;
        const code = values.map(value => invitationCode(value, location.origin))
          .find(value => value && value !== room);
        if (!code) {
          setHint('QR detected. Use a different room on this site.');
          return true;
        }
        stopped = true;
        stopCamera();
        onClose();
        onJoin(code);
        return true;
      }
      // Do not make the video loop wait for a native detector or WASM download.
      // At most one asynchronous decode runs at a time alongside the JS fallback.
      async function readAdvanced(frame) {
        if (busy || stopped) return false;
        busy = true;
        try {
          const module = useReader && await reader;
          if (!module) useReader = false;
          if (module && !stopped) {
            try {
              if (accept(await module.readQr(frame))) return true;
            } catch { useReader = false; }
          }
          if (detector && !stopped) {
            try {
              let timeout;
              const found = await Promise.race([
                detector.detect(frame),
                new Promise(resolve => { timeout = setTimeout(() => resolve(null), 500); })
              ]).finally(() => clearTimeout(timeout));
              if (!found) { detector = null; return false; }
              return accept(found.map(item => item.rawValue));
            } catch { detector = null; }
          }
          return false;
        } finally { busy = false; }
      }

      async function scan(source, w, h) {
        if (!w || !h || stopped) return false;
        const pass = frameIndex++ % 3;
        // First inspect the complete view, then the central square and a
        // magnified region. Never rely on the overlay matching sensor dimensions.
        const side = Math.round(Math.min(w, h) * (pass === 2 ? 0.45 : 1));
        const sw = pass ? side : w, sh = pass ? side : h;
        const limit = image ? 2304 : pass ? 800 : 1440;
        const scale = Math.min(pass === 2 ? 3 : 1, limit / Math.max(sw, sh));
        const cw = Math.round(sw * scale), ch = Math.round(sh * scale);
        if (canvas.width !== cw) canvas.width = cw;
        if (canvas.height !== ch) canvas.height = ch;
        context.drawImage(source, (w-sw)/2, (h-sh)/2, sw, sh, 0, 0, cw, ch);
        const frame = context.getImageData(0, 0, cw, ch);
        const fallback = image || pass !== 0 || busy || !useReader;
        const pending = readAdvanced(frame);
        if (fallback) {
          const result = decode(frame.data, cw, ch, { inversionAttempts: 'attemptBoth' });
          if (result && accept([result.data])) return true;
        }
        if (!image) return false;
        return Promise.race([pending, new Promise(resolve => setTimeout(() => resolve(false), 2500))]);
      }
      if (image) {
        const img = new Image();
        const url = URL.createObjectURL(image);
        try {
          img.src = url;
          await img.decode();
          for (let pass = 0; pass < 3 && !stopped; pass++) {
            if (await scan(img, img.naturalWidth, img.naturalHeight)) return;
          }
          if (!stopped) setHint('No QR code found. Choose another image.');
        } finally { URL.revokeObjectURL(url); }
        return;
      }
      const open = video => navigator.mediaDevices.getUserMedia({ video, audio: false });
      try {
        stream = await open({
          ...(camera ? { deviceId: { exact: camera } } : { facingMode: { ideal: 'environment' } }),
          width: { ideal: 1920 }, height: { ideal: 1080 }
        });
      } catch (error) {
        if (stopped || error.name === 'NotAllowedError') throw error;
        stream = await open(true);
      }
      if (stopped) return stopCamera();
      const track = stream.getVideoTracks()[0];
      navigator.mediaDevices.enumerateDevices?.().then(devices => {
        if (stopped) return;
        const inputs = devices.filter(d => d.kind === 'videoinput' && d.deviceId);
        const index = inputs.findIndex(d => d.deviceId === track.getSettings().deviceId);
        setNextCamera(inputs.length > 1 ? inputs[(index + 1) % inputs.length].deviceId : '');
      }).catch(() => {});
      if (track.getCapabilities?.().focusMode?.includes('continuous')) {
        track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
      }
      track.onended = () => {
        if (!stopped) {
          stopCamera();
          setHint('Camera stopped. Retry or choose a QR image.');
        }
      };
      player.muted = true;
      player.srcObject = stream;
      const play = () => player.play().catch(() => {
        if (!stopped && player.paused) setHint('Camera paused. Restart the camera.');
      });
      play();
      if (stopped) return;
      setHint('Center the QR code in the frame and hold steady.');
      const started = performance.now();
      let guided = false;
      const tick = async () => {
        if (stopped) return;
        try {
          if (!guided && performance.now() - started > 4500) {
            guided = true;
            setHint('Keep all four corners visible. If the code is blurry, move back a little.');
          }
          if (player.paused && !document.hidden) play();
          if (player.videoWidth && player.videoHeight) {
            if (!frameIndex) setHint('Scanning… Keep the entire white border in view.');
            await scan(player, player.videoWidth, player.videoHeight);
          } else if (guided) {
            setHint('No camera frames received. Switch cameras or restart.');
          }
        } catch {
          if (!stopped) setHint('Could not read the camera frame. Retry or choose a QR image.');
        }
        if (!stopped) timer = setTimeout(tick, 125);
      };
      tick();
    }
    start().catch(error => {
      stopCamera();
      if (!stopped) setHint(image ? 'Could not read this image.' :
        error.name === 'NotAllowedError' ? 'Allow camera access in browser settings, then retry.' :
        !window.isSecureContext ? 'Open this page over HTTPS to use the camera.' : 'Camera unavailable. Choose an image or enter the code manually.');
    });
    return () => { stopped = true; clearTimeout(timer); stopCamera(); };
  }, [attempt, camera, image, room, onClose, onJoin]);

  return <dialog className="panel help scanner" ref={modal} onCancel={onClose} aria-label="Scan QR code">
    <button className="icon-btn float-right" aria-label="Close scanner" onClick={onClose}><FiX/></button>
    <h2>Scan QR code</h2>
    {!image && <div className="camera-view"><video ref={video} autoPlay muted playsInline/></div>}
    <p role="status">{hint}</p>
    <input hidden type="file" accept="image/*" ref={upload} onChange={e => { setImage(e.target.files[0] || null); e.target.value = ''; }}/>
    <button className="action mt-4 w-full" onClick={() => upload.current.click()}><FiImage/> Choose QR image</button>
    {!image && nextCamera && <button className="plain w-full" onClick={() => setCamera(nextCamera)}>Switch camera</button>}
    <button className="plain w-full" onClick={() => { setCamera(''); setImage(null); setAttempt(n => n + 1); }}>
      {image ? 'Use camera' : 'Restart camera'}
    </button>
  </dialog>;
}
