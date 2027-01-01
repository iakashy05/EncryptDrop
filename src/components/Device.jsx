import React, { useState, useRef } from 'react';
import { FiEdit2, FiMonitor, FiSmartphone, FiTablet } from 'react-icons/fi';

export default function Device({ kind, name, onRename }) {
  const Icon = kind === 'phone' ? FiSmartphone : kind === 'tablet' ? FiTablet : FiMonitor;
  const modal = useRef(null);
  const [draft, setDraft] = useState('');
  if (!onRename) return <span className="device-name"><Icon/><bdi>{name}</bdi></span>;
  return <>
    <button className="device-name" title="Rename this device" onClick={() => {
      setDraft(name);
      modal.current.showModal();
      modal.current.querySelector('input').select();
    }}><Icon/><bdi>{name}</bdi><FiEdit2 className="pencil"/></button>
    <dialog className="panel help" ref={modal} aria-label="Rename device">
      <form onSubmit={e => {
        e.preventDefault();
        if (!draft.trim()) return;
        onRename(draft.trim());
        modal.current.close();
      }}>
        <h2>Name this device</h2>
        <p>This name is visible to your connected device.</p>
        <div className="entry"><label htmlFor="alias">Device name</label>
          <input id="alias" maxLength={32} required value={draft} onChange={e => setDraft(e.target.value)}/>
        </div>
        <div className="flex gap-2">
          <button type="button" className="action" onClick={() => modal.current.close()}>Cancel</button>
          <button className="action primary flex-1" disabled={!draft.trim()}>Save</button>
        </div>
      </form>
    </dialog>
  </>;
}
