import { test, expect } from '@playwright/test';
import { button, join, select, send } from './helpers.js';

test('mobile toast stays bottom centered after animation and rotation', async ({page,context}, info) => {
  test.skip(info.project.name !== 'android');
  const guest = await context.newPage();
  await page.setViewportSize({ width:320, height:568 });
  await page.goto('/');
  await join(page, guest);
  await select(page, 'toast.txt', Buffer.from('test'));
  await send(page, guest);
  await button(guest, 'Decline').click();
  const toast = page.getByText('File transfer request was declined by the recipient.');
  await expect(toast).toBeVisible();
  await toast.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  for (const [width,height] of [[320,568],[568,320]]) {
    await page.setViewportSize({width,height});
    const box = await toast.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(15);
    expect(Math.abs(box.x + box.width/2 - width/2)).toBeLessThan(1);
    expect(height - box.y - box.height).toBeCloseTo(16,0);
  }
});
