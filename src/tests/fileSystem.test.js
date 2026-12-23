import { describe, it, expect, vi } from 'vitest';
import { sanitizeRelativePath, createWritableInDirectory } from '../services/fileSystem.js';

describe('EncryptDrop File System Streaming Helper Tests', () => {
  it('should sanitize relative paths and block directory traversal', () => {
    expect(sanitizeRelativePath('../../etc/passwd')).toEqual(['etc', 'passwd']);
    expect(sanitizeRelativePath('folder\\sub\\file:name?.txt')).toEqual([
      'folder',
      'sub',
      'file_name_.txt'
    ]);
    expect(sanitizeRelativePath('/./myFolder//photo.jpg')).toEqual(['myFolder', 'photo.jpg']);
    expect(sanitizeRelativePath('')).toEqual(['unnamed_file']);
  });

  it('should recreate nested directories and open a writable stream', async () => {
    const mockWritable = { write: vi.fn(), close: vi.fn(), abort: vi.fn() };
    const mockFileHandle = { createWritable: vi.fn().mockResolvedValue(mockWritable) };
    const mockSubDir = {
      getDirectoryHandle: vi.fn(),
      getFileHandle: vi.fn().mockResolvedValue(mockFileHandle)
    };
    const mockRootDir = {
      getDirectoryHandle: vi.fn().mockResolvedValue(mockSubDir),
      getFileHandle: vi.fn()
    };

    const result = await createWritableInDirectory(mockRootDir, 'album/photo.png');

    expect(mockRootDir.getDirectoryHandle).toHaveBeenCalledWith('album', { create: true });
    expect(mockSubDir.getFileHandle).toHaveBeenCalledWith('photo.png', { create: true });
    expect(mockFileHandle.createWritable).toHaveBeenCalledTimes(1);
    expect(result).toBe(mockWritable);
  });
});
