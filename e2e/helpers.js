import { expect } from '@playwright/test';

export const button = (page, name) => page.getByRole('button', { name, exact: true });

export async function room(page) {
  await expect(page.getByText('Waiting for device', { exact: true })).toBeVisible();
  return (await page.getByRole('button', { name: /^Copy room code/ }).innerText()).trim();
}

export async function fits(page) {
  await expect.poll(() => page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const offscreen = Array.from(document.querySelectorAll('button,input,textarea,a,dialog[open]'))
      .filter(el => {
        const box = el.getBoundingClientRect();
        return box.width && (box.x < -1 || box.right > width + 1);
      }).map(el => el.outerHTML.slice(0, 90));
    if (document.documentElement.scrollWidth > width) offscreen.push('page');
    return offscreen;
  })).toEqual([]);
}

export async function join(host, guest) {
  const code = await room(host);
  await guest.goto('/');
  expect(await room(guest)).not.toBe(code);
  const tab = button(guest, 'Join room');
  if (await tab.isVisible()) await tab.click();
  await guest.getByLabel('Room code or link').fill(code);
  // Allow the same negotiation window as the app, and report a room error immediately.
  await Promise.all([host, guest].map(async page => {
    const connected = page.getByText('Connected', { exact: true });
    const failed = page.getByRole('heading', { name: 'Unable to connect' });
    await expect(connected.or(failed)).toBeVisible({ timeout: 31000 });
    if (await failed.isVisible()) throw new Error(await page.locator('.feedback').innerText());
    await expect(connected).toBeVisible();
  }));
}

export async function select(page, name, buffer) {
  await page.locator('input[type=file]:not([webkitdirectory])').setInputFiles({
    name, mimeType: 'application/octet-stream', buffer
  });
}

export async function send(page, guest) {
  await button(page, 'Send Files').click();
  await expect(guest.getByRole('dialog', { name: 'Incoming File Transfer' })).toBeVisible();
  await fits(guest);
}

export async function fallback(page) {
  // Exercise the download flow even on browsers with native file pickers.
  await page.addInitScript(() => {
    delete window.showSaveFilePicker;
    delete window.showDirectoryPicker;
  });
}
