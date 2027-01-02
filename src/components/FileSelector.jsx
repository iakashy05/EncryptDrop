import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { FiUploadCloud, FiFolderPlus, FiFilePlus, FiSend, FiX, FiFile, FiFolder, FiChevronDown, FiChevronRight } from 'react-icons/fi';

function formatBytes(bytes) {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
}

async function traverseEntry(entry, pathPrefix = '') {
  if (entry.isFile) {
    return new Promise((resolve) => {
      entry.file(
        (file) => {
          if (pathPrefix) {
            Object.defineProperty(file, 'webkitRelativePath', {
              value: `${pathPrefix}${file.name}`,
              configurable: true
            });
          }
          resolve([file]);
        },
        () => resolve([])
      );
    });
  }
  if (entry.isDirectory) {
    const reader = entry.createReader();
    const entries = await new Promise((resolve) => {
      const all = [];
      const readBatch = () => {
        reader.readEntries(
          (batch) => {
            if (!batch.length) {
              resolve(all);
            } else {
              all.push(...batch);
              readBatch();
            }
          },
          () => resolve(all)
        );
      };
      readBatch();
    });
    const nested = await Promise.all(
      entries.map((child) => traverseEntry(child, `${pathPrefix}${entry.name}/`))
    );
    return nested.flat();
  }
  return [];
}

async function extractDroppedFiles(dataTransfer) {
  if (dataTransfer?.items && dataTransfer.items.length > 0) {
    const entries = Array.from(dataTransfer.items)
      .map((item) => item.webkitGetAsEntry?.())
      .filter(Boolean);

    if (entries.length > 0) {
      const nestedFiles = await Promise.all(entries.map((entry) => traverseEntry(entry)));
      const flatFiles = nestedFiles.flat();
      if (flatFiles.length > 0) return flatFiles;
    }
  }
  if (dataTransfer?.files && dataTransfer.files.length > 0) {
    return Array.from(dataTransfer.files);
  }
  return [];
}

function Preview({ file }) {
  const [url, setUrl] = useState('');
  const modal = useRef(null);
  useEffect(() => {
    setUrl('');
    if (!/^image\/(png|jpeg|webp|gif|avif)$/i.test(file.type) || file.size > 12 * 1024 * 1024) return;
    const src = URL.createObjectURL(file);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);
  if (!url) return <FiFile className="shrink-0"/>;
  return <>
    <button type="button" aria-label={'Preview ' + file.name} className="thumb" onClick={() => modal.current.showModal()}>
      <img src={url} loading="lazy" alt="" onError={() => setUrl('')}/>
    </button>
    <dialog ref={modal} className="panel help preview" aria-label="Image preview">
      <img src={url} alt={file.name}/><p>{file.name}</p>
      <button className="action mt-4 w-full" onClick={() => modal.current.close()}>Close</button>
    </dialog>
  </>;
}

export default function FileSelector({ onSendFiles, isConnected, device, disabled, sharedFiles, onImport, recoveredFiles, onRestore }) {
  const [selectedFiles, setSelectedFiles] = useState([]);
  const [isDragOver, setIsDragOver] = useState(false);
  const [isWindowDragOver, setIsWindowDragOver] = useState(false);
  const [expandedFolders, setExpandedFolders] = useState(() => new Set());

  const fileInputRef = useRef(null);
  const folderInputRef = useRef(null);
  const dragDepthRef = useRef(0);

  const addFiles = useCallback((files) => {
    if (files.length > 0) {
      setSelectedFiles((prev) => [...prev, ...files]);
    }
  }, []);

  useEffect(() => {
    if (sharedFiles?.length) {
      addFiles(sharedFiles);
      onImport();
    }
  }, [sharedFiles, onImport, addFiles]);

  // Full-window drag-and-drop overlay
  useEffect(() => {
    const onDragEnter = (e) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
      dragDepthRef.current++;
      setIsWindowDragOver(true);
    };

    const onDragOver = (e) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
    };

    const onDragLeave = (e) => {
      e.preventDefault();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsWindowDragOver(false);
      }
    };

    const onDrop = async (e) => {
      e.preventDefault();
      dragDepthRef.current = 0;
      setIsWindowDragOver(false);
      setIsDragOver(false);
      const files = await extractDroppedFiles(e.dataTransfer);
      addFiles(files);
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [addFiles]);

  // Paste-to-send (Ctrl+V screenshots or copied files)
  useEffect(() => {
    const onPaste = (e) => {
      const target = e.target;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      const items = e.clipboardData?.files;
      if (items && items.length > 0) {
        addFiles(Array.from(items));
      }
    };

    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [addFiles]);

  const handleFileChange = (e) => {
    if (e.target.files && e.target.files.length > 0) {
      addFiles(Array.from(e.target.files));
    }
    e.target.value = '';
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    setIsDragOver(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    setIsDragOver(false);
  };

  const handleDrop = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsWindowDragOver(false);
    setIsDragOver(false);
    const files = await extractDroppedFiles(e.dataTransfer);
    addFiles(files);
  };

  const removeFileAt = (index) => {
    setSelectedFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const removeFolder = (folderName) => {
    setSelectedFiles((prev) =>
      prev.filter((file) => {
        const rel = file.webkitRelativePath || '';
        return !(rel.includes('/') && rel.split('/')[0] === folderName);
      })
    );
  };

  const toggleFolder = (folderName) => {
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folderName)) next.delete(folderName);
      else next.add(folderName);
      return next;
    });
  };

  const clearAll = () => {
    setSelectedFiles([]);
    setExpandedFolders(new Set());
  };

  const handleSend = async () => {
    if (selectedFiles.length > 0) {
      if (await onSendFiles(selectedFiles) === false) return;
      setSelectedFiles([]);
      setExpandedFolders(new Set());
    }
  };

  const totalSizeFormatted = useMemo(() => {
    const bytes = selectedFiles.reduce((acc, f) => acc + f.size, 0);
    return formatBytes(bytes);
  }, [selectedFiles]);

  // Group files sharing a top-level folder into collapsible rows
  const groupedPreview = useMemo(() => {
    const folders = new Map();
    const standalone = [];

    selectedFiles.forEach((file, index) => {
      const rel = file.webkitRelativePath || '';
      if (rel.includes('/')) {
        const root = rel.split('/')[0];
        if (!folders.has(root)) {
          folders.set(root, { name: root, files: [], totalSize: 0 });
        }
        const group = folders.get(root);
        group.files.push({ file, index });
        group.totalSize += file.size;
      } else {
        standalone.push({ file, index });
      }
    });

    return { folders: Array.from(folders.values()), standalone };
  }, [selectedFiles]);

  return (
    <>
      {/* Full-window drag overlay */}
      {isWindowDragOver && (
        <div className="fixed inset-0 z-50 bg-[#0b0f17]/80 backdrop-blur-sm flex items-center justify-center p-6 pointer-events-none">
          <div className="w-full max-w-md border-2 border-dashed border-sky-400 bg-sky-500/10 rounded-3xl p-10 text-center space-y-2 shadow-2xl">
            <FiFolderPlus className="w-10 h-10 text-sky-400 mx-auto" />
            <p className="text-base font-semibold text-slate-100">Drop files or folders to add</p>
            <p className="text-xs text-slate-400">Release anywhere on this window</p>
          </div>
        </div>
      )}

      <div className={isConnected ? "file-picker w-full max-w-2xl mx-auto bg-[#121824]/95 border border-slate-800/80 rounded-2xl p-4 sm:p-7 shadow-2xl space-y-4" : "queue w-full space-y-3"}>
        {/* Dropzone Container */}
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`drop-area border border-dashed rounded-xl px-4 py-5 sm:p-8 text-center transition-all flex flex-col items-center justify-center ${
            isDragOver
              ? 'border-sky-500 bg-sky-500/5'
              : 'border-slate-800 hover:border-slate-700 bg-[#0b0f17]'
          }`}
        >
          {!isConnected && device}
          {isConnected && <>
          <div className="w-14 h-14 sm:w-20 sm:h-20 mb-2.5 sm:mb-3 flex items-center justify-center">
            <FiUploadCloud className="upload-icon"/>
          </div>

          <h3 className="text-[13px] sm:text-base font-semibold text-slate-200 mb-1">
            <span className="hidden sm:inline">Drag & Drop Files or Folders</span>
            <span className="sm:hidden">Share Files or Folders</span>
          </h3>
          <p className="text-[11px] sm:text-xs text-slate-500 mb-4 sm:mb-5 max-w-xs leading-relaxed">
            <span className="hidden sm:inline">
              Drop anywhere or press <span className="text-slate-400 font-mono">Ctrl+V</span> to paste.
            </span>
            <span className="sm:hidden">
              Choose what to send to the other device.
            </span>
          </p>

          </>}
          {/* Hidden inputs */}
          <input
            type="file"
            ref={fileInputRef}
            onChange={handleFileChange}
            multiple
            className="hidden"
          />
          <input
            type="file"
            ref={folderInputRef}
            onChange={handleFileChange}
            webkitdirectory=""
            directory=""
            multiple
            className="hidden"
          />

          {/* Action Buttons */}
          <div className="picker-actions flex items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex-1 sm:flex-none flex items-center justify-center space-x-1.5 px-3 sm:px-4 py-2.5 sm:py-2 bg-sky-600 hover:bg-sky-500 text-white rounded-xl text-xs sm:text-[13px] font-medium transition-all active:scale-95 shadow-sm shadow-sky-600/20 whitespace-nowrap"
            >
              <FiFilePlus className="w-3.5 h-3.5 shrink-0" />
              <span>{isConnected ? 'Select Files' : 'Add files'}</span>
            </button>

            <button
              type="button"
              onClick={() => folderInputRef.current?.click()}
              className="flex-1 sm:flex-none flex items-center justify-center space-x-1.5 px-3 sm:px-4 py-2.5 sm:py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 rounded-xl text-xs sm:text-[13px] font-medium transition-all active:scale-95 shadow-sm whitespace-nowrap"
            >
              <FiFolderPlus className="w-3.5 h-3.5 shrink-0" />
              <span>{isConnected ? 'Select Folder' : 'Add folder'}</span>
            </button>
          </div>
        </div>

        {!isConnected && !selectedFiles.length && <small>Drop or choose files now, then send after pairing.</small>}
        {recoveredFiles.length > 0 && <button className="action w-full" onClick={() => {
          addFiles(recoveredFiles);
          onRestore();
        }}>Restore unfinished files</button>}
        {/* Selected Files Preview List */}
        {selectedFiles.length > 0 && (
          <div className="selected-items space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-400 flex items-center gap-1.5">
                <FiFile className="w-3.5 h-3.5 text-sky-400" />
                Selected Items ({selectedFiles.length}) • {totalSizeFormatted}
              </span>
              <button
                onClick={clearAll}
                className="text-xs text-slate-500 hover:text-rose-400 transition-colors"
              >
                Clear
              </button>
            </div>

            <div className="selection-list max-h-48 overflow-y-auto space-y-1.5 pr-1 custom-scrollbar">
              {/* Grouped Folders */}
              {groupedPreview.folders.map((folder) => {
                const isExpanded = expandedFolders.has(folder.name);
                return (
                  <div
                    key={`folder_${folder.name}`}
                    className="bg-[#0b0f17] border border-slate-800/80 rounded-xl text-xs overflow-hidden"
                  >
                    <div className="flex items-center justify-between p-2.5">
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        onClick={() => toggleFolder(folder.name)}
                        className="folder-summary flex items-center space-x-2 truncate pr-2 text-left flex-1 hover:text-sky-300 transition-colors"
                      >
                        {isExpanded ? (
                          <FiChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        ) : (
                          <FiChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        )}
                        <FiFolder className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                        <span className="truncate text-slate-200 font-medium">{folder.name}</span>
                        <span className="text-slate-500 text-[10px] shrink-0">
                          ({folder.files.length} files • {formatBytes(folder.totalSize)})
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => removeFolder(folder.name)}
                        aria-label={`Remove folder ${folder.name}`}
                        className="text-slate-500 hover:text-rose-400 p-1"
                      >
                        <FiX className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {isExpanded && (
                      <div className="folder-contents border-t border-slate-800/60 px-3 py-1.5 space-y-1 max-h-32 overflow-y-auto custom-scrollbar">
                        {folder.files.map(({ file, index }) => (
                          <div key={index} className="flex gap-2 items-center justify-between text-[11px] py-0.5">
                            <Preview file={file}/>
                            <span className="flex-1 min-w-0 truncate text-slate-400">
                              {file.webkitRelativePath?.slice(folder.name.length + 1) || file.name}
                            </span>
                            <button
                              type="button"
                              onClick={() => removeFileAt(index)}
                              aria-label={`Remove ${file.name}`}
                              className="text-slate-600 hover:text-rose-400 shrink-0"
                            >
                              <FiX className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Standalone Files */}
              {groupedPreview.standalone.map(({ file, index }) => (
                <div
                  key={index}
                  className="flex items-center justify-between p-2.5 bg-[#0b0f17] border border-slate-800/80 rounded-xl text-xs"
                >
                  <div className="selected-file flex items-center space-x-2 truncate pr-2">
                    <Preview file={file}/>
                    <span className="truncate text-slate-200">{file.name}</span>
                    <span className="text-slate-500 text-[10px] shrink-0">
                      ({formatBytes(file.size)})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeFileAt(index)}
                    aria-label={`Remove ${file.name}`}
                    className="text-slate-500 hover:text-rose-400 p-1"
                  >
                    <FiX className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <button
              onClick={handleSend}
              disabled={!isConnected || disabled}
              className="w-full py-2.5 bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white font-medium rounded-xl text-xs flex items-center justify-center space-x-2 transition-all active:scale-95 shadow-sm shadow-sky-600/20"
            >
              <FiSend className="w-3.5 h-3.5" />
              <span>{isConnected ? 'Send Files' : 'Connect a device to send'}</span>
            </button>
          </div>
        )}
      </div>
    </>
  );
}
