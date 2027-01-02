// Keep repeated sends of the same folder and opposite directions independent.
export function groupTransfers(files) {
  const rows = [];
  const folders = new Map();
  for (const file of files) {
    const slash = file.path?.indexOf('/') ?? -1;
    if (slash < 1) {
      rows.push({ file });
      continue;
    }
    const name = file.path.slice(0, slash);
    const key = JSON.stringify([file.direction, file.groupId, name]);
    if (!folders.has(key)) {
      const folder = { name, files: [], key };
      rows.push(folder);
      folders.set(key, folder);
    }
    folders.get(key).files.push(file);
  }
  return rows;
}

export function summarize(files) {
  let size = 0, moved = 0, complete = 0, canceled = 0;
  for (const file of files) {
    const bytes = file.size ?? file.totalBytes ?? 0;
    size += bytes;
    const progress = file.direction === 'upload' ? file.sentBytes : file.receivedBytes;
    moved += file.isCompleted ? bytes : Math.min(bytes, progress || 0);
    if (file.isCanceled) canceled++;
    else if (file.isCompleted) complete++;
  }
  const done = complete === files.length;
  const fraction = size ? moved / size : complete / files.length;
  const percent = done ? 100 : Math.min(99, Math.floor(fraction * 100));
  return { size, moved, complete, canceled, done, percent };
}
