import { test, expect, devices } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { button, room, select, join, send, fallback } from './helpers.js';

test('@manual @benchmark verified browser throughput', async ({ browser, page, context }) => {
  test.setTimeout(180000);
  const guest = await context.newPage();
  await fallback(guest);
  await page.goto('/');
  await join(page, guest);
  const rows = [];
  for (const mib of [1, 8, 8, 8, 32, 32, 32]) {
    const buffer = randomBytes(mib * 1024 * 1024);
    await select(page, 'sample.bin', buffer);
    await send(page, guest);
    // Both endpoints run on this machine. Stop at the sender's verified receipt.
    const end = page.evaluate(() => new Promise(resolve => {
      const observer = new MutationObserver(() => {
        if (document.body.innerText.includes('SHA-256 Verified')) {
          observer.disconnect();
          resolve(Date.now());
        }
      });
      observer.observe(document.body, { subtree: true, childList: true });
    }));
    await button(guest, 'Accept & Download').evaluate(el => {
      el.addEventListener('click', () => { window.acceptedAt = Date.now(); }, { once: true, capture: true });
    });
    await button(guest, 'Accept & Download').click();
    await expect(page.getByText('SHA-256 Verified')).toBeVisible({timeout:30000});
    const ms = await end - await guest.evaluate(() => window.acceptedAt);
    const download = guest.waitForEvent('download');
    await guest.getByRole('link', { name: 'Save File' }).click();
    expect((await readFile(await (await download).path())).equals(buffer)).toBe(true);
    rows.push({ mib, ms, mibPerSecond: +(mib * 1000 / ms).toFixed(2) });
    for (const side of [page, guest]) await button(side, 'Clear completed transfers').click();
  }
  console.table(rows);
  await mkdir('docs', { recursive:true });
  await writeFile('docs/benchmark.json', JSON.stringify({
    platform: process.platform, browser: browser.version(), firstRunIsWarmup: true, rows
  }, null, 2) + '\n');
});

test('@manual @demo record a local transfer', async ({ browser, baseURL }, info) => {
  await mkdir('docs', { recursive: true });
  const size = { width: 1360, height: 900 };
  const phone = await browser.newContext({...devices['Pixel 7'], deviceScaleFactor:1, baseURL, viewport:{width:390,height:844},isMobile:true,hasTouch:true,colorScheme:'light'});
  const guest = await phone.newPage();
  await guest.addInitScript(() => localStorage.setItem('encryptdrop_name','My phone'));
  await fallback(guest);
  await guest.goto('/');
  await room(guest);
  await guest.screenshot({path:'docs/phone.png', fullPage:true});
  const desktop = await browser.newContext({
    baseURL, viewport:size, colorScheme:'dark', recordVideo:{dir:info.outputPath('video'),size}
  });
  const page = await desktop.newPage();
  await fallback(page);
  await page.goto('/');
  await room(page);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({path:'docs/desktop.png',fullPage:true});
  // Pauses here set the pace of the recording, not correctness assertions.
  const hold = ms => page.waitForTimeout(ms);
  await hold(1700);
  await select(page, 'Design archive.bin', randomBytes(12 * 1024 * 1024));
  await hold(1600);
  await join(page, guest);
  await hold(1500);
  await send(page,guest);
  await hold(1400);
  await button(guest,'Accept & Download').click();
  await expect(page.getByText('SHA-256 Verified')).toBeVisible();
  await hold(1800);
  await button(page,'Text & Links').click();
  await page.getByLabel('Text or link to send').pressSequentially('Here are the project files.',{delay:50});
  await button(page,'Send text').click();
  await expect(guest.getByText('Here are the project files.')).toBeVisible();
  await hold(1900);
  await page.screenshot({path:'docs/connected.png',fullPage:true});
  await desktop.close();
  await page.video().saveAs('docs/demo.webm');
  await phone.close();
});
