import { test, expect } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { button, fits, room, join, send, fallback } from './helpers.js';

test('save a complete folder as one ZIP with nested and empty files', async ({ page, context }, info) => {
  test.skip(!['chromium', 'android'].includes(info.project.name));
  const guest = await context.newPage();
  if (info.project.name === 'android') await fallback(guest);
  await guest.setViewportSize({ width: 320, height: 568 });
  await page.goto('/');
  await room(page);
  await join(page, guest);
  const files = {
    'Project/notes.txt': 'top level',
    'Project/资料/notes.txt': 'nested',
    'Project/资料/empty.txt': ''
  };
  await mkdir(info.outputPath('Project/资料'), { recursive: true });
  for (const [path, body] of Object.entries(files)) await writeFile(info.outputPath(path), body);
  await page.locator('input[webkitdirectory]').setInputFiles(info.outputPath('Project'));
  await send(page, guest);
  await expect(button(page, 'Expand folder Project')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('progressbar', { name: 'Project' })).toHaveAttribute('aria-valuenow', '0');
  const summary = guest.locator('dialog[open] summary');
  await expect(summary).toContainText('Project');
  await summary.click();
  await expect(guest.getByText('Project/资料/notes.txt')).toBeVisible();
  await summary.click();
  if (info.project.name === 'chromium') await expect(button(guest, 'Save folder')).toBeVisible();
  await button(guest, 'Accept as ZIP').click();
  const link = guest.getByRole('link', {name: 'Save folder as ZIP'});
  await expect(link).toBeVisible();
  for (const peer of [page, guest]) {
    const files = peer.locator('.transfer-line');
    await expect(peer.getByRole('progressbar', { name: 'Project' })).toHaveAttribute('aria-valuenow', '100');
    await expect(files).toHaveCount(0);
    await button(peer, 'Expand folder Project').click();
    await expect(files).toHaveCount(3);
    await expect(peer.getByRole('heading', {name:'Project/资料/notes.txt'})).toBeVisible();
    await fits(peer);
    await button(peer, 'Collapse folder Project').click();
    await expect(files).toHaveCount(0);
  }
  await fits(guest);
  const saving = guest.waitForEvent('download');
  await link.click();
  const download = await saving;
  expect(download.suggestedFilename()).toBe('Project.zip');
  const zip = await JSZip.loadAsync(await readFile(await download.path()), { checkCRC32: true });
  for (const [path, body] of Object.entries(files)) expect(await zip.file(path).async('string')).toBe(body);
  await button(guest, 'Clear completed transfers').click();
  await expect(link).toHaveCount(0);
});
