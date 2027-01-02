import { test, expect, firefox } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { button, fits, room, select, join, send, fallback } from './helpers.js';

test('pairing layout, rotation, theme and keyboard navigation', async ({ page }) => {
  await page.goto('/');
  const supported = await page.evaluate(() => typeof RTCPeerConnection === 'function');
  if (!supported) {
    await expect(page.getByText(/does not support WebRTC/)).toBeVisible();
    await expect(button(page, 'Retry')).toBeVisible();
  } else {
    const first = await room(page);
    await button(page, 'Create a new room').click();
    await expect.poll(() => room(page)).not.toBe(first);
  }
  for (const [width, height] of [[320,568],[390,844],[568,320],[740,720],[741,720],[768,1024],[1280,800]]) {
    await page.setViewportSize({width, height});
    await fits(page);
    if (supported && width <= 740) {
      await button(page, 'Join room').click();
      await fits(page);
      await button(page, 'Share room').click();
    }
  }
  await button(page, 'Use light theme').click();
  await page.reload();
  await expect(button(page, 'Use dark theme')).toBeVisible();
  await button(page, 'How it works').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('two tabs, preview, approval, verified download and text', async ({ page, context }) => {
  test.skip(!await page.evaluate(() => typeof RTCPeerConnection === 'function'), 'No WebRTC in this browser build');
  if (process.env.TEST_RELAY_ONLY === '1') {
    await context.addInitScript(() => {
      window.RTCPeerConnection = class extends RTCPeerConnection {
        constructor(config) { super({...config, iceTransportPolicy: 'relay'}); }
      };
    });
  }
  const guest = await context.newPage();
  await fallback(guest);
  await guest.setViewportSize({ width: 320, height: 568 });
  await page.goto('/');
  await room(page);
  const input = page.locator('input[type=file]:not([webkitdirectory])');
  await input.setInputFiles('public/logo.png');
  await button(page, 'Preview logo.png').click();
  await button(page, 'Close').click();
  await join(page, guest);
  await send(page, guest);
  await button(guest, 'Decline').click();
  await expect(page.getByText('Declined by recipient', {exact:true})).toBeVisible();
  const bytes = Buffer.alloc(1024 * 1024 + 27, 65);
  await select(page, 'long-name-'.repeat(9) + '.bin', bytes);
  await send(page, guest);
  await button(guest, 'Accept & Download').click();
  for (const side of [guest, page]) {
    await expect(side.getByText('SHA-256 Verified')).toBeVisible();
    await fits(side);
  }
  const download = guest.waitForEvent('download');
  await guest.getByRole('link', { name: 'Save File' }).click();
  expect((await readFile(await (await download).path())).equals(bytes)).toBe(true);
  await button(guest, 'Text & Links').click();
  await guest.getByLabel('Text or link to send').fill('https://example.test/');
  await button(guest, 'Send text').click();
  await expect(page.getByRole('link', {name:'Open link'})).toHaveAttribute('href', 'https://example.test/');
  await button(guest, 'End').click();
  await room(guest);
  await room(page);
});

test('OS share imports a private draft without placing it in the URL', async ({page,context,browserName}) => {
  test.skip(browserName !== 'chromium', 'Installed Chromium share target');
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.evaluate(() => {
    const form = document.createElement('form');
    form.method = 'post';
    form.enctype = 'multipart/form-data';
    form.action = '/share-target';
    const text = document.createElement('input');
    text.name = 'text';
    text.value = 'Local draft';
    form.append(text);
    document.body.append(form);
    form.submit();
  });
  await page.waitForLoadState('load');
  await room(page);
  const peer = await context.newPage();
  await join(page,peer);
  await expect(page.getByLabel('Text or link to send')).toHaveValue('Local draft');
  await expect(peer.getByText('Local draft')).toHaveCount(0);
  expect(page.url()).not.toContain('draft');
  await expect.poll(() => page.evaluate(async () => (await caches.keys()).filter(k => k.startsWith('encryptdrop-share')))).toEqual([]);
});

test('desktop Chromium to Firefox over an invitation link', async ({page,baseURL}, info) => {
  test.skip(info.project.name !== 'chromium', 'Single cross-engine run');
  const other = await firefox.launch();
  try {
    await page.goto('/');
    const code = await room(page);
    const peer = await other.newPage({baseURL,viewport:{width:390,height:844}});
    await peer.goto('/?session=' + code);
    await expect(peer.getByText('Connected', {exact:true})).toBeVisible();
    await expect(peer).toHaveURL(baseURL + '/');
    await select(page, 'empty.txt', Buffer.alloc(0));
    await send(page,peer);
    await button(peer, 'Accept & Download').click();
    await expect(page.getByText('SHA-256 Verified')).toBeVisible();
    await fits(peer);
  } finally {
    await other.close();
  }
});
