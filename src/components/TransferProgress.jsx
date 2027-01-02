import React, { useState } from 'react';
import { groupTransfers, summarize } from '../services/transferGroups';
import FolderDownloads from './FolderDownloads';
import {
  FiFolder, FiChevronDown, FiChevronRight,
  FiPause,
  FiPlay,
  FiX,
  FiDownload,
  FiShield,
  FiArrowUpRight,
  FiArrowDownLeft,
  FiCheck,
  FiTrash2
} from 'react-icons/fi';

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(i >= 2 ? 1 : 0))} ${sizes[i]}`;
}

function formatEta(remainingBytes, speedMBps) {
  if (!remainingBytes || remainingBytes <= 0 || !speedMBps || speedMBps <= 0) return null;
  const seconds = Math.ceil(remainingBytes / (speedMBps * 1024 * 1024));
  if (seconds < 60) return `~${seconds}s left`;
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `~${mins}m ${secs}s left`;
}

export default function TransferProgress({
  transfers,
  onPause,
  onRetry,
  onResume,
  onCancel,
  onClearCompleted,
  speedMbps
}) {
  if (!transfers || transfers.length === 0) return null;

  const rows = groupTransfers(transfers);
  const standalone = rows.flatMap(row => row.file ? [row.file] :
    row.files[0].archive?.count === row.files.length ? [] : row.files);
  const { size: totalBytesAll, moved: transferredBytesAll, percent: overallPercent, complete: doneCount, canceled } = summarize(transfers);
  const hasFinished = doneCount + canceled > 0 && !transfers.some(t =>
    (t.archive || t.path?.includes('/')) && !t.isCompleted && !t.isCanceled);
  const overallEta = formatEta(totalBytesAll - transferredBytesAll, speedMbps);

  return (
    <div className="w-full max-w-2xl mx-auto space-y-3">
      {/* Header Row */}
      <div className="flex flex-wrap gap-2 items-center justify-between text-xs font-medium text-slate-400 px-1">
        <span>Transfers ({rows.length})</span>
        <div className="flex items-center space-x-2">
          {speedMbps > 0 && (
            <span className="text-sky-400 font-mono text-[11px] bg-sky-500/10 border border-sky-500/20 px-2.5 py-0.5 rounded-xl">
              {speedMbps.toFixed(1)} MB/s
            </span>
          )}
          {hasFinished && typeof onClearCompleted === 'function' && (
            <button
              type="button"
              onClick={onClearCompleted}
              aria-label="Clear completed transfers"
              className="flex items-center space-x-1 text-[11px] text-slate-400 hover:text-slate-200 bg-slate-800/70 hover:bg-slate-700/80 border border-slate-700/50 px-2 py-0.5 rounded-xl transition-colors"
            >
              <FiTrash2 className="w-3 h-3" />
              <span>Clear</span>
            </button>
          )}
        </div>
      </div>

      {/* Aggregate Batch Progress Bar (3+ transfers) */}
      {rows.length >= 3 && (
        <div className="bg-[#121824]/95 sm:bg-[#121824]/90 sm:backdrop-blur-md border border-slate-800/80 rounded-2xl p-3.5 space-y-2 shadow-lg">
          <div className="flex flex-wrap gap-2 items-center justify-between text-[11px]">
            <span className="text-slate-300 font-medium">
              Batch Progress • {doneCount} / {transfers.length} files done
            </span>
            <span className="text-slate-400 font-mono">
              {overallPercent}%{overallEta ? ` • ${overallEta}` : ''}
            </span>
          </div>
          <div className="w-full bg-[#0b0f17] rounded-full h-2 overflow-hidden border border-slate-800/80">
            <div
              className={`h-full transition-all duration-200 ${
                doneCount === transfers.length ? 'bg-emerald-500' : 'bg-sky-500'
              }`}
              style={{ width: `${overallPercent}%` }}
            />
          </div>
        </div>
      )}

      <FolderDownloads transfers={standalone}/>
      <div className="transfer-list space-y-3 max-h-96 overflow-y-auto pr-1 custom-scrollbar">
        {rows.map(row => {
          const controls = { onPause, onRetry, onResume, onCancel, speedMbps };
          return row.file
            ? <FileCard key={row.file.fileId} item={row.file} {...controls}/>
            : <FolderCard key={row.key} folder={row} controls={controls}/>;
        })}
      </div>
    </div>
  );
}

function FolderCard({ folder: { name, files }, controls }) {
  const [open, setOpen] = useState(false);
  const { size, moved, complete, canceled, done, percent } = summarize(files);
  const upload = files[0].direction === 'upload';
  const active = files.filter(f => !f.isCompleted && !f.isCanceled);
  const status = done ? (upload ? 'Delivered' : files.every(f => f.savedToDisk) ? 'Saved to disk' : 'Received')
    : !active.length ? (files.every(f => f.error === 'Declined by recipient') ? 'Declined' : 'Incomplete')
    : active.every(f => f.isPaused) ? 'Paused'
    : active.every(f => f.stage && f.stage === active[0].stage) ? active[0].stage
    : upload ? 'Sending' : 'Receiving';
  return <section className="folder-transfer">
    <button type="button" aria-expanded={open} aria-label={`${open ? 'Collapse' : 'Expand'} folder ${name}`}
      onClick={() => setOpen(!open)}>
      <FiFolder aria-hidden="true"/>
      <span className="min-w-0">
        <strong className="block break-all text-sm">{name}</strong>
        <span className="block text-xs">{status} · {complete}/{files.length} files{canceled ? ` · ${canceled} failed or canceled` : ''}</span>
      </span>
      <strong className="text-sm tabular-nums">{percent}%</strong>
      {open ? <FiChevronDown/> : <FiChevronRight/>}
    </button>
    <div className="folder-meter" role="progressbar" aria-label={name} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
      <div className={done ? 'bg-emerald-500' : canceled ? 'bg-amber-500' : 'bg-sky-500'} style={{width: percent + '%'}}/>
    </div>
    <div className="flex flex-wrap justify-between gap-1 text-xs">
      <span>{formatBytes(moved)} / {formatBytes(size)}</span>
      {done && files.every(f => f.sha256Match) && <span>SHA-256 Verified</span>}
    </div>
    {files[0].archive?.count === files.length && <FolderDownloads transfers={files} inline/>}
    {open && <div className="space-y-2 mt-3">
      {files.map(item => <FileCard key={item.fileId} item={item} {...controls}/>)}
    </div>}
  </section>;
}

function FileCard({ item, onPause, onRetry, onResume, onCancel, speedMbps }) {
  const isUpload = item.direction === 'upload';
  const isCompleted = !item.isCanceled && Boolean(item.isCompleted);

  const totalBytesNum = item.size || item.totalBytes || 0;
  const movedBytesNum = isUpload ? (item.sentBytes || 0) : (item.receivedBytes || 0);
  const itemEta = !isCompleted && !item.isCanceled && !item.isPaused
    ? formatEta(totalBytesNum - movedBytesNum, speedMbps)
    : null;

  const sizeLabel = isCompleted || movedBytesNum === 0
    ? formatBytes(totalBytesNum)
    : `${formatBytes(movedBytesNum)} / ${formatBytes(totalBytesNum)}`;

  const statusText = item.isCanceled
    ? (item.error || 'Canceled')
    : item.stage ? item.stage
    : item.isPaused
    ? 'Paused'
    : isCompleted
    ? (isUpload ? 'Delivered' : 'Received')
    : (isUpload ? 'Sending' : 'Receiving');

  return (
    <div
      key={item.fileId}
      className="bg-[#121824]/95 sm:bg-[#121824]/90 sm:backdrop-blur-md border border-slate-800/80 rounded-2xl p-4 sm:p-5 space-y-3 shadow-xl"
    >
      {/* File Title & Direction */}
      <div className="transfer-line flex items-center justify-between">
        <div className="flex items-center space-x-2.5 min-w-0 pr-3">
          <div className={`p-1.5 rounded-xl shrink-0 ${
            isCompleted
              ? 'bg-emerald-500/10 text-emerald-400'
              : isUpload
              ? 'bg-purple-500/10 text-purple-400'
              : 'bg-sky-500/10 text-sky-400'
          }`}>
            {isCompleted ? (
              <FiCheck className="w-3.5 h-3.5" />
            ) : isUpload ? (
              <FiArrowUpRight className="w-3.5 h-3.5" />
            ) : (
              <FiArrowDownLeft className="w-3.5 h-3.5" />
            )}
          </div>
          <div className="min-w-0">
            <h4 aria-label={item.path || item.name} className="text-sm font-semibold text-slate-200 truncate">
              {item.path?.slice(item.path.indexOf('/') + 1) || item.name || 'Transferring File...'}
            </h4>
            <p className="text-[11px] text-slate-500 whitespace-normal">
              {sizeLabel} • {statusText}{itemEta ? ` • ${itemEta}` : ''}
            </p>
          </div>
        </div>

        {/* Controls & Download Actions */}
        <div className="transfer-controls flex items-center space-x-2 shrink-0">
          {isUpload && item.isCanceled && item.error !== 'Declined by recipient' && (
            <button className="action" onClick={() => onRetry(item.fileId)}>Retry</button>
          )}
          {!isCompleted && !item.stage && !item.isCanceled && (
            <>
              {item.isPaused ? (
                <button
                  onClick={() => onResume(item.fileId)}
                  aria-label={`Resume ${item.name || 'transfer'}`}
                  className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs transition-all active:scale-95 shadow-sm"
                  title="Resume"
                >
                  <FiPlay className="w-3.5 h-3.5" />
                </button>
              ) : (
                <button
                  onClick={() => onPause(item.fileId)}
                  aria-label={`Pause ${item.name || 'transfer'}`}
                  className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs transition-all active:scale-95 shadow-sm"
                  title="Pause"
                >
                  <FiPause className="w-3.5 h-3.5" />
                </button>
              )}

              <button
                onClick={() => onCancel(item.fileId)}
                aria-label={`Cancel ${item.name || 'transfer'}`}
                className="p-1.5 bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 rounded-xl text-xs transition-all active:scale-95 shadow-sm"
                title="Cancel"
              >
                <FiX className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          {/* Saved straight to disk */}
          {isCompleted && !isUpload && item.savedToDisk && (
            <div className="flex items-center space-x-1 px-2.5 py-1 bg-emerald-500/10 text-emerald-400 rounded-xl text-xs font-medium border border-emerald-500/20 shadow-sm">
              <FiCheck className="w-3.5 h-3.5" />
              <span>Saved to Disk</span>
            </div>
          )}

          {/* Save File button (when a download click is needed by the browser) */}
          {isCompleted && !isUpload && !item.savedToDisk && (
            item.downloadUrl ? (
              <a
                href={item.downloadUrl}
                download={item.name || 'downloaded_file'}
                className="flex items-center space-x-1.5 px-3 py-1.5 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/20 rounded-xl text-xs font-medium transition-all active:scale-95 shadow-sm"
              >
                <FiDownload className="w-3.5 h-3.5" />
                <span>Save File</span>
              </a>
            ) : (
              <span className="px-2.5 py-1 bg-slate-800/80 text-slate-400 rounded-xl text-[11px] font-medium border border-slate-700/50 animate-pulse">
                Finalizing...
              </span>
            )
          )}

          {/* Sender Completed Badge */}
          {isCompleted && isUpload && (
            <div className="flex items-center space-x-1 px-2.5 py-1 bg-emerald-500/10 text-emerald-400 rounded-xl text-xs font-medium border border-emerald-500/20 shadow-sm">
              <FiCheck className="w-3.5 h-3.5" />
              <span>{item.savedToDisk ? 'Saved by peer' : 'Received by peer'}</span>
            </div>
          )}
        </div>
      </div>

      {/* Progress Bar */}
      <div className="space-y-1">
        <div className="w-full bg-[#0b0f17] rounded-full h-2 overflow-hidden border border-slate-800/80">
          <div
            className={`h-full transition-all duration-200 ${
              item.isCanceled
                ? 'bg-rose-500'
                : isCompleted
                ? 'bg-emerald-500'
                : 'bg-sky-500'
            }`}
            style={{ width: `${item.progressPercent || 0}%` }}
          />
        </div>

        <div className="flex flex-wrap gap-2 items-center justify-between text-[10px] text-slate-500">
          <span>
            {item.isCanceled
              ? (item.error || 'Canceled')
              : item.isPaused
              ? 'Paused'
              : isCompleted
              ? 'Completed 100%'
              : `${item.progressPercent || 0}%`}
          </span>

          {/* SHA-256 Checksum Match Indicator */}
          {item.sha256Match === true && (
            <span className="flex items-center space-x-1 text-emerald-400 font-mono">
              <FiShield className="w-3 h-3" />
              <span>SHA-256 Verified</span>
            </span>
          )}
          {item.sha256Match === false && (
            <span className="flex items-center space-x-1 text-rose-400 font-mono">
              <FiShield className="w-3 h-3" />
              <span>SHA-256 Mismatch</span>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
