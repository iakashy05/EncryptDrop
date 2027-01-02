import { test, expect } from '@playwright/test';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { button, room, join, send, fallback } from './helpers.js';

test('responsive layouts keep long names, approvals and transfer controls in bounds', async ({ page, context }, info) => {
  const desktop = info.project.name === 'chromium';
  test.skip(!desktop && info.project.name !== 'android');
  test.setTimeout(120000);
  const guest = await context.newPage();
  if (!desktop) await fallback(guest);
  page.setDefaultTimeout(6000);
  guest.setDefaultTimeout(6000);
  const issues = new Set();
  const sizes = desktop ? [[741,560],[800,600],[925,700],[1024,768],[1280,720],[1366,768],[1440,900],[1536,864],[1920,1080],[2560,1440],[1024,500]] : [[320,568],[360,740],[390,844],[430,932],[568,320],[667,375],[740,360],[741,360],[768,1024],[844,390],[932,430]];
  async function check(peer, stage, views = sizes) {
    for (const [width,height] of views) {
      await peer.setViewportSize({width,height});
      const problems = await peer.evaluate(async () => {
        await document.fonts.ready;
        await new Promise(resolve => requestAnimationFrame(resolve));
        const root = document.documentElement;
        const bad = [];
        if (root.scrollWidth > root.clientWidth + 1) bad.push('page');
        for (const el of document.querySelectorAll('body *:not(svg *)')) {
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') continue;
          if (matchMedia('(min-width:741px) and (pointer:fine)').matches &&
              el.matches('.selection-list .truncate,.transfer-line h4,.transfer-list') &&
              (el.scrollWidth > el.clientWidth + 2 || el.scrollHeight > el.clientHeight + 2)) bad.push('clipped transfer content');
          const name = el.tagName + '.' + (el.classList[0] || '');
          if (r.x < -1 || r.right > root.clientWidth + 1) bad.push(name);
          if (el.matches('.approval-actions button,.approval-body > button,.preview button,.qr-large button,.scanner button') &&
              (r.bottom > el.closest('dialog').getBoundingClientRect().bottom + 1 || r.top < 0)) bad.push('clipped action ' + name);
          if (el.matches('dialog[open],.animate-toast-in') && (r.top < -1 || r.bottom > innerHeight + 1)) bad.push('vertical ' + name);
          if (el.matches('button,dialog,section,main,.custom-scrollbar,.panel,.transfer-line,.transfer-controls,.drop-area,.devices') &&
              el.scrollWidth > el.clientWidth + 2 && !el.classList.contains('truncate')) bad.push('content ' + name);
        }
        return [...new Set(bad)];
      });
      for (const issue of problems) issues.add(stage + ' ' + width + ' ' + issue);
    }
  }
  for (const peer of [page,guest]) await peer.addInitScript(() => localStorage.setItem('encryptdrop_name','W'.repeat(32)));
  // Hold a file read so both sides stay in the active transfer state during rotation.
  await page.addInitScript(() => {
    const read = Blob.prototype.arrayBuffer;
    const gate = new Promise(resolve => { window.resumeRead = resolve; });
    Blob.prototype.arrayBuffer = async function () {
      if (this.size > 1024) await gate;
      return read.call(this);
    };
  });
  await page.goto('/');
  await room(page);
  await check(page,'pair');
  await button(page,'Enlarge QR code').click();
  await check(page,'qr',[sizes[0],sizes[4],sizes[9]]);
  await button(page,'Close QR code').click();
  if (!desktop) {
    await page.setViewportSize({width:320,height:568});
    await button(page,'Join room').click();
    await button(page,'Scan QR').click();
    await check(page,'scanner',[sizes[0],sizes[4],sizes[5],sizes[9]]);
    await button(page,'Close scanner').click();
  }
  await button(page,'How it works').click();
  await check(page,'help', [sizes[0], sizes[4]]);
  await button(page,'Close').click();
  await page.getByTitle('Rename this device').click();
  await check(page,'rename',[sizes[0], sizes[4]]);
  await button(page,'Cancel').click();
  const folder = 'Project' + 'W'.repeat(37);
  const photo = 'P'.repeat(48) + '.png';
  await page.locator('input[type=file]:not([webkitdirectory])').setInputFiles({
    name:photo, mimeType:'image/png', buffer:await readFile('public/logo.png')
  });
  await check(page,'file',[sizes[0],sizes[1],sizes[4]]);
  await button(page,'Preview ' + photo).click();
  await check(page,'preview',[sizes[0], sizes[4]]);
  await button(page,'Close').click();
  await button(page,'Clear').click();
  await mkdir(info.outputPath(folder,'nested'), {recursive:true});
  await writeFile(info.outputPath(folder,'nested',photo), await readFile('public/logo.png'));
  await writeFile(info.outputPath(folder,'notes.txt'), 'test');
  await page.locator('input[webkitdirectory]').setInputFiles(info.outputPath(folder));
  await page.locator('.folder-summary').click();
  await expect(page.getByText('nested/' + photo, {exact:true})).toBeVisible();
  await check(page,'queue');
  await join(page,guest);
  await check(page,'connected');
  await send(page,guest);
  await guest.locator('dialog[open] summary').click();
  await check(guest,'approval');
  if (desktop) await expect(button(guest,'Save folder')).toBeVisible();
  await button(page,'Expand folder ' + folder).click();
  await check(page,'waiting');
  await button(guest,'Accept as ZIP').click();

  await button(guest,'Expand folder ' + folder).click();
  await check(guest,'receiving');
  await check(page,'sending');
  if (desktop) {
    await page.setViewportSize({width:1280,height:720});
    await expect(button(page,'Pause ' + photo)).toBeInViewport({ratio:1});
  }
  await page.evaluate(() => window.resumeRead());
  await expect(guest.getByRole('link',{name:'Save folder as ZIP'})).toBeVisible();
  await button(guest,'Use light theme').click();
  await check(guest,'received');
  await check(page,'sent');
  await button(page,'Text & Links').click();
  await page.getByLabel('Text or link to send').fill('https://example.org/' + 'x'.repeat(256));
  await button(page,'Send text').click();
  await expect(guest.getByRole('link',{name:'Open link'})).toBeVisible();
  await check(guest,'text',[sizes[0],sizes[4],sizes[8]]);
  await guest.locator('input[type=file]:not([webkitdirectory])').setInputFiles({
    name:photo, mimeType:'image/png', buffer:await readFile('public/logo.png')
  });
  await send(guest,page);
  await check(page,'file approval',[sizes[0],sizes[4],sizes[9]]);
  await button(page,'Decline').click();
  await check(guest,'declined',[sizes[0],sizes[4]]);
  expect([...issues]).toEqual([]);
});
