import React, { useState, useRef, useEffect } from 'react';
import Scanner from './Scanner';
import { deviceKind, invitationCode } from '../services/sharing';
import { QRCodeSVG } from 'qrcode.react';
import {
  FiShare2,
  FiLogIn,
  FiRadio, FiCamera,
  FiCopy,
  FiCheck,
  FiLink,
  FiArrowRight,
  FiAlertCircle,
  FiShield,
  FiRefreshCw
} from 'react-icons/fi';

/**
 * Robust clipboard copy with fallback for all browser contexts (HTTP / HTTPS / mobile).
 */
async function copyTextToClipboard(textToCopy) {
  if (!textToCopy) return false;

  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(textToCopy);
      return true;
    }
  } catch (err) {
    console.warn('[Clipboard] Navigator clipboard failed, using fallback:', err);
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = textToCopy;
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '-9999px';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const successful = document.execCommand('copy');
    document.body.removeChild(textarea);
    return successful;
  } catch (err) {
    console.error('[Clipboard] ExecCommand fallback failed:', err);
    return false;
  }
}

export default function SessionPairing({
  connectionState, expiresAt,
  sessionId,
  pairingUrl,
  isJoining,
  joinError,
  onJoinSession,
  onCancelJoin
}) {
  const enlarged = useRef(null);
  const mobile = deviceKind() !== 'computer';
  const waking = connectionState === 'Waking server…';
  const [scanning, setScanning] = useState(false);
  const stopScanner = React.useCallback(() => setScanning(false), []);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!expiresAt) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [expiresAt]);
  const seconds = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  const [activeTab, setActiveTab] = useState('share'); // 'share' | 'join'
  const [manualCode, setManualCode] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const codeInputRef = useRef(null);
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  useEffect(() => {
    if (activeTab === "join" && codeInputRef.current) {
      codeInputRef.current.focus();
      codeInputRef.current.select();
    }
  }, [activeTab, isJoining]);

  const handleNativeShare = async () => {
    if (!pairingUrl || !canNativeShare) return;
    try {
      await navigator.share({
        title: 'EncryptDrop Room',
        text: `Join my EncryptDrop room with code ${sessionId}`,
        url: pairingUrl
      });
    } catch {
      // User canceled share sheet
    }
  };

  const handleCopyCode = async () => {
    if (!sessionId) return;
    const ok = await copyTextToClipboard(sessionId);
    if (!ok) setCopyError(true);
    if (ok) {
      setCopyError(false);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    }
  };

  const handleCopyLink = async () => {
    if (!pairingUrl) return;
    const ok = await copyTextToClipboard(pairingUrl);
    if (!ok) setCopyError(true);
    if (ok) {
      setCopyError(false);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    }
  };

  const handleInputChange = (e) => {
    const raw = e.target.value;
    // If user pasted a full URL
    if (raw.includes('session=') || raw.includes('://') || raw.trim().length > 6) {
      setManualCode(raw.trim());
      return;
    }
    // Auto-capitalize and keep only alphanumeric characters, max 6
    const cleaned = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    setManualCode(cleaned);
    if (cleaned.length === 6 && cleaned !== sessionId) onJoinSession(cleaned);
  };

  const handleManualSubmit = (e) => {
    e.preventDefault();
    if (valid) {
      onJoinSession(enteredCode);
    }
  };

  const [copyError, setCopyError] = useState(false);
  const enteredCode = invitationCode(manualCode, location.origin);
  const valid = /^[A-Z0-9]{6}$/.test(enteredCode) && enteredCode !== sessionId;
  const ready = connectionState === 'Waiting for device' && (!expiresAt || seconds > 0);
  const reset = (tab) => {
    setCopiedLink(false);
    setCopiedCode(false);
    setActiveTab(tab);
    setManualCode('');
    onCancelJoin();
  };

  if (!isJoining && (joinError?.startsWith('This invitation expired') ||
      (connectionState === 'Waiting for device' && expiresAt && !seconds))) {
    return <section className="panel feedback" role="status">
      <div className="symbol"><FiRefreshCw/></div>
      <h2>Room code expired</h2>
      <p>Your file selection is still here. Create a new invitation or use the other device’s code.</p>
      <button className="action primary" onClick={() => reset('share')}>Create a new room</button>
      <button className="plain" onClick={() => reset('join')}>Enter another code</button>
    </section>;
  }

  if (isJoining || joinError || connectionState === 'Connecting…') {
    return <section className="panel feedback" role="status">
      <div className="symbol">{joinError ? <FiAlertCircle/> : <FiShield/>}</div>
      <h2>{joinError ? 'Unable to connect' : 'Connecting devices…'}</h2>
      <p>{joinError || (waking ? 'Waking the pairing server. This can take about a minute. Keep both pages open.' : 'Keep both pages open while the devices connect.')}</p>
      {joinError && <button className="action primary" onClick={() => isJoining ? onJoinSession(sessionId) : reset('share')}><FiRefreshCw/> Retry</button>}
      <button className="action" onClick={() => reset('join')}>Enter another code</button>
      <button className="plain" onClick={() => reset('share')}>Create a new room</button>
    </section>;
  }

  return <section className="landing">
    <div className="intro">
      <h1>Share across <em>devices.</em></h1>
      <p>Send files, folders and text privately between two devices.</p>
    </div>
    <div className="switcher">
      {['share','join'].map(tab => <button key={tab} aria-pressed={activeTab === tab} onClick={() => setActiveTab(tab)}>{tab === 'share' ? 'Share room' : 'Join room'}</button>)}
    </div>
    <div className="pair-grid">
      <section className={'panel host ' + (activeTab === 'share' ? 'active' : '')}>
        <h2><span className="symbol"><FiRadio/></span>Share a room</h2>
        <p>{waking ? 'Starting the pairing server. This can take about a minute.' : 'Tap the QR code to enlarge it or share the room code.'}</p>
        <div className="invite">
          {ready ? <>
            <button type="button" className="qr" aria-label="Enlarge QR code" onClick={() => enlarged.current.showModal()}>
              <QRCodeSVG value={pairingUrl} size={144} marginSize={4} shapeRendering="crispEdges" level="M"/>
            </button>
            <dialog ref={enlarged} className="panel help qr-large" aria-label="Room QR code">
              <QRCodeSVG value={pairingUrl} size={492} marginSize={4} shapeRendering="crispEdges" level="M"/>
              <button type="button" className="action w-full" onClick={() => enlarged.current.close()}>Close QR code</button>
            </dialog>
          </> : <div className="qr"><FiRefreshCw className="animate-spin text-slate-600"/></div>}
          <div className="identity">
            <label>Room code</label>
            <button disabled={!ready} className="code" aria-label={'Copy room code ' + (ready ? sessionId : '')} onClick={handleCopyCode}>
              {ready ? sessionId : '------'}{copiedCode ? <FiCheck/> : <FiCopy/>}
            </button>
            <span role="status" className="waiting"><i/>{copiedCode ? 'Code copied' : connectionState}</span>
            {ready && expiresAt > 0 && <small className="expiry">Expires in {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2,'0')}</small>}
          </div>
        </div>
        <div className="flex gap-2">
          <button className="action flex-1" disabled={!ready} onClick={handleCopyLink}>{copiedLink ? <><FiCheck/> Link copied</> : <><FiLink/> Copy link</>}</button>
          {canNativeShare && <button className="action" disabled={!ready} onClick={handleNativeShare} aria-label="Share room link"><FiShare2/></button>}
          <button className="action" title="Create a new room" aria-label="Create a new room" onClick={() => reset('share')}><FiRefreshCw/></button>
        </div>
        {copyError && <p role="alert">Copy unavailable. Enter the code manually.</p>}
      </section>
      <form onSubmit={handleManualSubmit} className={'panel join ' + (activeTab === 'join' ? 'active' : '')}>
        <h2><span className="symbol"><FiLogIn/></span>Join a room</h2>
        <p>Use the invitation from the other device.</p>
        <div className="entry">
          <label htmlFor="code">Room code or link</label>
          <input ref={codeInputRef} id="code" placeholder="Enter code or paste link" value={manualCode} onChange={handleInputChange} autoComplete="off" spellCheck="false"/>
          <small>{enteredCode === sessionId ? 'Enter the code from the other device.' : manualCode && !valid && manualCode.length >= 6 ? 'Check the code or use a link from this site.' : 'Codes contain six letters or numbers.'}</small>
        </div>
        <div className="flex gap-2">
          <button className="action primary flex-1" disabled={!valid}>Connect <FiArrowRight/></button>
          {mobile && <button type="button" className="action" onClick={() => setScanning(true)}><FiCamera/> Scan QR</button>}
        </div>
      </form>
    </div>
    {mobile && scanning && <Scanner onClose={stopScanner} onJoin={onJoinSession} room={sessionId}/>}
  </section>;
}
