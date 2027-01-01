/**
 * EncryptDrop Direct Disk Streaming Helper (File System Access API)
 * Enables zero-zip, low-RAM streaming for multi-GB files and nested folders.
 * Falls back cleanly to RAM Blob downloads when unsupported (Firefox, Safari, mobile, HTTP).
 */

const INVALID_CHARS_REGEX = /[<>:"|?*\u0000-\u001f]/g;

/**
 * Sanitize a peer-supplied relative path into safe directory/file segments.
 * Prevents path traversal (..), absolute paths, empty segments, and reserved characters.
 * @param {string} rawPath
 * @returns {string[]}
 */
export function sanitizeRelativePath(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') return ['unnamed_file'];

  const normalized = rawPath.replace(/\\/g, '/').trim();
  const segments = normalized
    .split('/')
    .map((seg) => seg.trim().replace(INVALID_CHARS_REGEX, '_'))
    .filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..');

  return segments.length > 0 ? segments : ['unnamed_file'];
}

export function supportsSaveFilePicker() {
  return typeof window !== 'undefined' && typeof window.showSaveFilePicker === 'function';
}

export function supportsDirectoryPicker() {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
}

function isNestedOrMultiFile(files) {
  if (!Array.isArray(files) || files.length === 0) return false;
  if (files.length > 1) return true;
  const p = files[0].path || '';
  return p.includes('/') || p.includes('\\');
}

/**
 * Open a WritableStream inside a chosen root directory, recreating nested subfolders.
 * @param {FileSystemDirectoryHandle} rootDirHandle
 * @param {string} relativePath
 * @returns {Promise<FileSystemWritableFileStream>}
 */
export async function createWritableInDirectory(rootDirHandle, relativePath) {
  const segments = sanitizeRelativePath(relativePath);
  const fileName = segments.pop();

  let currentDir = rootDirHandle;
  for (const folderName of segments) {
    currentDir = await currentDir.getDirectoryHandle(folderName, { create: true });
  }

  // Directory selection does not give a per-file overwrite prompt.
  const dot = fileName.lastIndexOf('.');
  const base = dot > 0 ? fileName.slice(0, dot) : fileName;
  const extension = dot > 0 ? fileName.slice(dot) : '';
  for (let index = 0; index < 10000; index++) {
    const candidate = index ? base + ' (' + index + ')' + extension : fileName;
    try {
      await currentDir.getFileHandle(candidate);
    } catch (error) {
      if (error.name === 'TypeMismatchError') continue;
      if (error.name !== 'NotFoundError') throw error;
      const handle = await currentDir.getFileHandle(candidate, { create: true });
      return handle.createWritable();
    }
  }
  throw new Error('Could not find an unused filename');
}

/**
 * Prompt the user (inside a click gesture) to pick a save location or destination folder.
 * Returns:
 *   - { mode: 'disk', writables: Map<fileId, FileSystemWritableFileStream> }
 *   - { mode: 'ram', writables: null } (fallback for unsupported browsers)
 *   - { mode: 'aborted', writables: null } (user dismissed the picker dialog)
 * @param {Array<{ fileId: string, name: string, path?: string }>} files
 */
export async function prepareStreamTargets(files) {
  if (!Array.isArray(files) || files.length === 0) {
    return { mode: 'ram', writables: null };
  }

  const writables = new Map();
  const multiOrFolder = isNestedOrMultiFile(files);

  try {
    if (multiOrFolder && supportsDirectoryPicker()) {
      const rootDir = await window.showDirectoryPicker({ mode: 'readwrite' });
      for (const fileMeta of files) {
        const targetPath = fileMeta.path || fileMeta.name;
        const writable = await createWritableInDirectory(rootDir, targetPath);
        writables.set(fileMeta.fileId, writable);
      }
      return { mode: 'disk', writables };
    }

    if (!multiOrFolder && supportsSaveFilePicker()) {
      const fileMeta = files[0];
      const safeSegments = sanitizeRelativePath(fileMeta.name);
      const suggestedName = safeSegments[safeSegments.length - 1];
      const fileHandle = await window.showSaveFilePicker({ suggestedName });
      const writable = await fileHandle.createWritable();
      writables.set(fileMeta.fileId, writable);
      return { mode: 'disk', writables };
    }
  } catch (err) {
    await Promise.allSettled([...writables.values()].map(stream => stream.abort()));
    if (err?.name === 'AbortError') {
      return { mode: 'aborted', writables: null };
    }
    console.warn('[FileSystem] Falling back to RAM download:', err);
  }

  return { mode: 'ram', writables: null };
}
