import React, { useEffect, useRef, useState } from 'react';
import { FiX, FiImage } from 'react-icons/fi';
import { invitationCode } from '../services/sharing';

export default function Scanner({ onClose, onJoin, room }) {
  const modal = useRef(null);
  const video = useRef(null);
  const upload = useRef(null);
  const [hint, setHint] = useState('Allow camera access or choose a QR image.');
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
      const { default: decode } = await import('jsqr');
      if (stopped) return;
      function scan(source, w, h) {
        if (!w || !h || stopped) return false;
        const scale = Math.min(1, (image ? 2048 : 1280) / Math.max(w, h));
        canvas.width = Math.round(w * scale);
        canvas.height = Math.round(h * scale);
        context.drawImage(source, 0, 0, canvas.width, canvas.height);
        const frame = context.getImageData(0, 0, canvas.width, canvas.height);
        const result = decode(frame.data, frame.width, frame.height);
        if (!result) return false;
        const code = invitationCode(result.data, location.origin);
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
          if (!stopped && !scan(img, img.naturalWidth, img.naturalHeight)) setHint('No QR code found. Choose another image.');
        } finally { URL.revokeObjectURL(url); }
        return;
      }
      const open = video => navigator.mediaDevices.getUserMedia({ video, audio: false });
      try {
        stream = await open({
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 }, height: { ideal: 720 }
        });
      } catch (error) {
        if (stopped || error.name === 'NotAllowedError') throw error;
        stream = await open(true);
      }
      if (stopped) return stopCamera();
      stream.getVideoTracks()[0].onended = () => {
        if (!stopped) {
          stopCamera();
          setHint('Camera stopped. Retry or choose a QR image.');
        }
      };
      player.muted = true;
      player.srcObject = stream;
      await player.play();
      if (stopped) return;
      setHint('Point the camera at the other device’s QR code.');
      const tick = () => {
        if (stopped) return;
        try {
          if (player.readyState >= 2) scan(player, player.videoWidth, player.videoHeight);
        } catch {
          setHint('Could not read the camera frame. Retry or choose a QR image.');
        }
        if (!stopped) timer = setTimeout(tick, 220);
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
  }, [attempt, image, room, onClose, onJoin]);

  return <dialog className="panel help scanner" ref={modal} onCancel={onClose} aria-label="Scan QR code">
    <button className="icon-btn float-right" aria-label="Close scanner" onClick={onClose}><FiX/></button>
    <h2>Scan QR code</h2>
    {!image && <video ref={video} autoPlay muted playsInline/>}
    <p role="status">{hint}</p>
    <input hidden type="file" accept="image/*" ref={upload} onChange={e => { setImage(e.target.files[0] || null); e.target.value = ''; }}/>
    <button className="action mt-4 w-full" onClick={() => upload.current.click()}><FiImage/> Choose QR image</button>
    <button className="plain w-full" onClick={() => { setImage(null); setAttempt(n => n + 1); }}>
      {image ? 'Use camera' : 'Restart camera'}
    </button>
  </dialog>;
}
