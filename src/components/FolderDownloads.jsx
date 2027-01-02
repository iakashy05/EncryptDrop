import React, { useEffect, useState } from 'react';
import { FiDownload } from 'react-icons/fi';
import { sanitizeRelativePath } from '../services/fileSystem';

function entries(files) {
  const used = new Set();
  return files.map(file => {
    const parts = sanitizeRelativePath(file.path);
    const leaf = parts.pop();
    const dot = leaf.lastIndexOf('.');
    const base = dot > 0 ? leaf.slice(0, dot) : leaf;
    const ext = dot > 0 ? leaf.slice(dot) : '';
    let name = [...parts, leaf].join('/');
    for (let n = 1; used.has(name.toLowerCase()); n++) {
      name = [...parts, base + ' (' + n + ')' + ext].join('/');
    }
    used.add(name.toLowerCase());
    return { name, input: file.blob };
  });
}

function Archive({ files, inline }) {
  // This component mounts only once all files in one acceptance are complete.
  const [contents] = useState(() => entries(files));
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  const root = contents[0].name.split('/')[0];
  const folder = contents.every(item => item.name.startsWith(root + '/'));
  const name = (folder ? root : 'EncryptDrop') + '.zip';

  useEffect(() => {
    let disposed = false, objectUrl;
    const controller = new AbortController();
    async function build() {
      const { downloadZip } = await import('client-zip');
      if (disposed) return;
      const response = downloadZip(contents);
      const zip = typeof TransformStream === 'undefined' ? await response.blob()
        : await new Response(response.body.pipeThrough(new TransformStream(), { signal: controller.signal }),
          { headers: { 'Content-Type': 'application/zip' } }).blob();
      if (disposed) return;
      objectUrl = URL.createObjectURL(zip);
      setUrl(objectUrl);
    }
    build().catch(() => { if (!disposed) setFailed(true); });
    return () => {
      disposed = true;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [contents]);

  return <section className={inline ? "mt-3" : "rounded-2xl border border-sky-500/30 bg-sky-500/10 p-3 space-y-2 min-w-0"}>
    {!inline && <p className="text-sm font-semibold break-all">{name} · {files.length} {files.length === 1 ? 'file' : 'files'}</p>}
    {url ? <a className="action primary w-full" href={url} download={name}>
      <FiDownload/>{folder ? 'Save folder as ZIP' : 'Save all as ZIP'}
    </a> : <p role="status" className="text-xs">{failed
      ? 'Could not create the ZIP. Save the files individually below.'
      : 'Preparing ZIP on this device…'}</p>}
  </section>;
}

export default function FolderDownloads({ transfers, inline = false }) {
  const groups = new Map();
  for (const file of transfers) {
    if (!file.archive || file.direction !== 'download') continue;
    if (!groups.has(file.archive)) groups.set(file.archive, []);
    groups.get(file.archive).push(file);
  }
  return Array.from(groups, ([archive, files]) => {
    if (files.length !== archive.count || !files.every(file =>
      file.isCompleted && !file.isCanceled && file.blob && file.sha256Match !== false
    )) return null;
    return <Archive key={archive.id} files={files} inline={inline}/>;
  });
}
