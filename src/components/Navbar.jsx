import React, { useEffect, useRef, useState } from 'react';
import { FiMoon, FiSun, FiPower, FiX, FiHelpCircle } from 'react-icons/fi';

export default function Navbar({ connectionState, isConnected, onEndSession }) {
  const help = useRef(null);
  const [light, setLight] = useState(() => {
    try {
      const saved = localStorage.getItem('appearance');
      if (saved) return saved === 'light';
    } catch {}
    return matchMedia('(prefers-color-scheme: light)').matches;
  });
  useEffect(() => {
    document.documentElement.dataset.theme = light ? 'light' : 'dark';
    document.querySelector('meta[name="theme-color"]').content = light ? '#f4f7ff' : '#090d18';
  }, [light]);

  return <header className="topline">
    <div className="brand">
      <img src="/mark.svg" width="38" height="38" alt=""/>EncryptDrop
    </div>
    <nav>
      <button className="plain" aria-label="How it works" onClick={() => help.current.showModal()}><FiHelpCircle/><span className="hidden sm:inline">How it works</span></button>
      <button className="icon-btn" aria-label={light ? 'Use dark theme' : 'Use light theme'} onClick={() => {
        setLight(!light);
        try { localStorage.setItem('appearance', light ? 'dark' : 'light'); } catch {}
      }}>{light ? <FiMoon/> : <FiSun/>}</button>
      {isConnected && <button className="action end" onClick={onEndSession}><FiPower/> End<span className="hidden sm:inline">session</span></button>}
    </nav>
    <dialog ref={help} className="panel help" aria-label="How it works">
      <button className="icon-btn float-right" onClick={() => help.current.close()} aria-label="Close"><FiX/></button>
      <h2>How it works</h2>
      <ol className="list-decimal pl-5 space-y-4 my-6">
        <li>Open EncryptDrop on both devices. You can rename your device and choose files before pairing.</li>
        <li>Scan the first device’s QR code with your camera, open its link, or enter its code on the second device. Unused invitations expire in ten minutes. Only share with someone you trust.</li>
        <li>Either device can send files, folders or text. Review the files, then select Send Files. Keep both pages open until delivery is confirmed.</li>
      </ol>
      <p>Rooms hold two devices. A server helps them connect. Encrypted transfers may use a relay when a direct connection is unavailable.</p>
      <p className="mt-4">Status · {connectionState}</p>
    </dialog>
  </header>;
}
