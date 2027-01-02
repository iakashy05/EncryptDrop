import { test, expect } from '@playwright/test';
import { button, fits, room } from './helpers.js';

test('desktop keeps the invitation but hides scanning even at phone width', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium');
  await page.goto('/');
  await room(page);
  await expect(page.locator('.qr svg')).toBeVisible();
  await button(page, 'Enlarge QR code').click();
  await expect(page.getByRole('dialog', {name:'Room QR code'})).toBeVisible();
  await fits(page);
  await button(page, 'Close QR code').click();
  await page.setViewportSize({width: 320, height: 568});
  await button(page, 'Join room').click();
  await expect(button(page, 'Scan QR')).toHaveCount(0);
});

for (const mode of ['camera', 'image', 'distant', 'monitor', 'enlarged']) {
  test('mobile QR pairing via ' + mode, async ({page, context}, info) => {
    test.skip(info.project.name !== 'android');
    await page.goto('/');
    await room(page);
    await page.setViewportSize({width: 1366, height: 768});
    const enlarged = mode === 'monitor' || mode === 'enlarged';
    if (enlarged) await button(page, 'Enlarge QR code').click();
    const target = page.locator(enlarged ? '.qr-large svg' : '.qr svg');
    // The first dark module must start four cells inside the QR image.
    expect(await target.evaluate(svg => {
      const box = svg.querySelector('path:last-of-type').getBBox();
      const size = svg.viewBox.baseVal.width;
      return [box.x, box.y, size - box.x - box.width, size - box.y - box.height];
    })).toEqual([4,4,4,4]);
    const png = await target.screenshot();
    const phone = await context.newPage();
    if (mode === 'enlarged') await phone.route('**/*.wasm', route => route.abort());
    await phone.addInitScript(({mode, data}) => {
      if (mode === 'monitor') {
        window.BarcodeDetector = undefined;
        const play = HTMLVideoElement.prototype.play;
        HTMLVideoElement.prototype.play = function () {
          play.call(this).catch(() => {});
          return new Promise(() => {});
        };
      }
      if (mode === 'distant') {
        // A stalled native detector must not prevent the pixel decoder running.
        window.BarcodeDetector = class { detect() { return new Promise(() => {}); } };
      }
      navigator.mediaDevices.getUserMedia = async () => {
        if (mode === 'image') throw new DOMException('Denied', 'NotAllowedError');
        const img = new Image();
        img.src = 'data:image/png;base64,' + data;
        await img.decode();
        const canvas = document.createElement('canvas');
        const distant = mode === 'distant';
        canvas.width = distant ? 1080 : 640;
        canvas.height = distant ? 1920 : 480;
        const ctx = canvas.getContext('2d');
        window.stream = canvas.captureStream(10);
        ctx.fillStyle = mode === 'camera' ? '#eee' : '#141620';
        ctx.fillRect(0,0,canvas.width,canvas.height);
        if (mode === 'monitor' || mode === 'enlarged') {
          // Start without a code, then point the camera at a tilted, inverted display.
          setTimeout(() => {
            ctx.setTransform(1, 0.12, -0.04, 0.85, 155, 60);
            ctx.filter = mode === 'monitor' ? 'invert(1) blur(1px)' : 'blur(1px)';
            ctx.drawImage(img, 0, 0, 320, 320);
          }, 1500);
        } else if (distant) {
          ctx.translate(535,940);
          ctx.rotate(0.12);
          ctx.filter = 'blur(0.5px) contrast(75%)';
          ctx.drawImage(img,-48,-47,96,94);
        } else ctx.drawImage(img,180,100,280,280);
        return window.stream;
      };
    }, {mode, data:png.toString('base64')});
    await phone.goto('/');
    await room(phone);
    await button(phone, 'Join room').click();
    const wasm = mode === 'monitor' && phone.waitForResponse(r => r.url().endsWith('.wasm'));
    await button(phone, 'Scan QR').click();
    if (wasm) expect((await wasm).ok()).toBe(true);
    if (mode === 'image') {
      await expect(phone.getByText(/in browser settings/)).toBeVisible();
      await fits(phone);
      await phone.locator('dialog input[type=file]').setInputFiles({name:'room.png',mimeType:'image/png',buffer:png});
    }
    for (const peer of [page,phone]) await expect(peer.getByText('Connected',{exact:true})).toBeVisible();
    if (mode !== 'image') expect(await phone.evaluate(() => window.stream.active)).toBe(false);
  });
}

test('slow startup retries relay discovery before opening a room', async ({page}, info) => {
  test.skip(info.project.name !== 'chromium');
  let requests = 0;
  await page.route('**/api/ice-servers', async route => {
    if (++requests > 1) return route.continue();
    await new Promise(resolve => setTimeout(resolve, 4000));
    await route.fulfill({status:503, headers:{'access-control-allow-origin':'*'}});
  });
  await page.goto('/');
  await expect(page.getByText('Waking server…', {exact:true})).toBeVisible();
  await room(page);
  expect(requests).toBeGreaterThan(1);
});
