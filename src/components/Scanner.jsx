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
      const { default: decode } = await import('jsqr');
      if (stopped) return;
      // Keep the captured pixels for small codes instead of shrinking the whole
      // portrait frame. Alternate with a full view for off-centre invitations.
      function readPixels(source, w, h, crop) {
        const width = crop ? Math.floor(Math.min(w, h) * 0.42) : w;
        const height = crop ? width : h;
        const scale = crop ? Math.min(3, 900 / width) : Math.min(1, (image ? 2048 : 1280) / Math.max(w,h));
        const cw = Math.round(width * scale), ch = Math.round(height * scale);
        if (canvas.width !== cw || canvas.height !== ch) {
          canvas.width = cw;
          canvas.height = ch;
        }
        context.drawImage(source, (w-width)/2, (h-height)/2, width, height, 0, 0, cw, ch);
        const frame = context.getImageData(0, 0, cw, ch);
        return decode(frame.data, cw, ch, { inversionAttempts: 'dontInvert' })?.data;
      }

      let frameIndex = 0;
      async function scan(source, w, h) {
        if (!w || !h || stopped) return false;
        let raw;
        if (detector) {
          try {
            let deadline;
            const codes = await Promise.race([
              detector.detect(source),
              new Promise(resolve => { deadline = setTimeout(() => resolve(null), 700); })
            ]).finally(() => clearTimeout(deadline));
            if (!codes) detector = null;
            raw = codes?.find(item => invitationCode(item.rawValue, location.origin))?.rawValue;
          } catch { detector = null; }
        }
        if (stopped) return false;
        raw ||= readPixels(source, w, h, !image && frameIndex++ % 2 === 0);
        if (!raw && image) raw = readPixels(source, w, h, true);
        if (!raw) return false;
        const code = invitationCode(raw, location.origin);
        if (!code || code === room) {
          setHint('Choose an invitation from another device on this site.');
          return true;
        }
        stopped = true;
        stopCamera();
        onClose();
        onJoin(code);
        return true;
      }
      if (image) {
        const img = new Image();
        const url = URL.createObjectURL(image);
        try {
          img.src = url;
          await img.decode();
          if (!stopped && !await scan(img, img.naturalWidth, img.naturalHeight)) setHint('No QR code found. Choose another image.');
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
      await player.play();
      if (stopped) return;
      setHint('Center the QR code in the frame and hold steady.');
      const started = performance.now();
      let guided = false;
      const tick = async () => {
        if (stopped) return;
        try {
          if (!guided && performance.now() - started > 4500) {
            guided = true;
            setHint('Tap the QR code on the other screen to enlarge it. Move closer until it looks sharp.');
          }
          if (player.paused && !document.hidden) await player.play();
          if (player.readyState >= 2) await scan(player, player.videoWidth, player.videoHeight);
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
