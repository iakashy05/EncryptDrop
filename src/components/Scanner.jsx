import React, { useEffect, useRef, useState } from 'react';
import { FiX, FiImage } from 'react-icons/fi';
import { invitationCode } from '../services/sharing';

export default function Scanner({ onClose, onJoin, room }) {
  const modal = useRef(null);
  const video = useRef(null);
  const upload = useRef(null);
  const [hint, setHint] = useState('Allow camera access or choose a QR image.');
  const [image, setImage] = useState(null);

  useEffect(() => {
    modal.current.showModal();
    let stopped = false, stream, timer;
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const stopCamera = () => stream?.getTracks().forEach(track => track.stop());

    async function start() {
      const { default: decode } = await import('jsqr');
      if (stopped) return;
      function scan(source, w, h) {
        if (!w || !h || stopped) return false;
        const scale = Math.min(1, 960 / Math.max(w, h));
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
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (stopped) return stopCamera();
      const player = video.current;
      player.srcObject = stream;
      await player.play();
      if (stopped) return;
      setHint('Point the camera at the other device’s QR code.');
      const tick = () => {
        if (stopped) return;
        if (player.readyState >= 2) scan(player, player.videoWidth, player.videoHeight);
        timer = setTimeout(tick, 220);
      };
      tick();
    }
    start().catch(() => {
      stopCamera();
      if (!stopped) setHint(image ? 'Could not read this image.' : 'Camera unavailable. Choose an image or enter the code manually.');
    });
    return () => { stopped = true; clearTimeout(timer); stopCamera(); };
  }, [image, room, onClose, onJoin]);

  return <dialog className="panel help scanner" ref={modal} onCancel={onClose} aria-label="Scan QR code">
    <button className="icon-btn float-right" aria-label="Close scanner" onClick={onClose}><FiX/></button>
    <h2>Scan QR code</h2>
    {!image && <video ref={video} muted playsInline/>}
    <p role="status">{hint}</p>
    <input hidden type="file" accept="image/*" ref={upload} onChange={e => { setImage(e.target.files[0] || null); e.target.value = ''; }}/>
    <button className="action mt-4 w-full" onClick={() => upload.current.click()}><FiImage/> Choose QR image</button>
    {image && <button className="plain w-full" onClick={() => setImage(null)}>Use camera</button>}
  </dialog>;
}
