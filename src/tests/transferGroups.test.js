import { expect, it } from 'vitest';
import { groupTransfers, summarize } from '../services/transferGroups';

it('separates repeated sends, loose files, other folders and opposite directions', () => {
  const file = { path: 'Trip/a.jpg', groupId: 'a', direction: 'upload' };
  const rows = groupTransfers([file, { ...file, path:'Trip/day/b.jpg' },
    { ...file, groupId:'b' }, { ...file, direction:'download' },
    { ...file, path:'Work/a.jpg' }, { ...file, path:'a.jpg' }]);
  expect(rows.map(row => row.name || row.file.path)).toEqual(['Trip','Trip','Trip','Work','a.jpg']);
  expect(rows[0].files).toHaveLength(2);
});

it('weights progress by bytes and waits for confirmation before showing 100%', () => {
  const files = [{ size: 10, isCompleted: true }, { size: 90, direction:'upload', sentBytes: 20 }];
  expect(summarize(files)).toMatchObject({percent:30, complete:1, moved:30});
  files[1].sentBytes = 90;
  expect(summarize(files).percent).toBe(99);
  files[1].isCompleted = true;
  expect(summarize(files).percent).toBe(100);
  expect(summarize([{size:100, receivedBytes:60, direction:'download'}]).percent).toBe(60);
  expect(summarize([{size:0, isCompleted:true}]).percent).toBe(100);
  expect(summarize([{size:0, isCanceled:true}])).toMatchObject({percent:0, canceled:1, done:false});
});
