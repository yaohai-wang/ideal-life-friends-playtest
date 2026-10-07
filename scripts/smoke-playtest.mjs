import { chromium, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
await mkdir('.sites-runtime/screenshots', { recursive: true });
const browser = await chromium.launch({ headless: true });
try {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://127.0.0.1:4273/#/space');
    await expect(page.getByLabel('输入朋友发给你的访问码')).toBeVisible();
    await page.getByLabel('输入朋友发给你的访问码').fill('wrong');
    await page.getByRole('button', { name: '进入小屋' }).click();
    await expect(page.getByRole('alert')).toContainText('访问码不正确');
    await page.getByLabel('输入朋友发给你的访问码').fill('local-playtest-code');
    await page.screenshot({ path: `.sites-runtime/screenshots/entry-${viewport.width}.png` });
    await page.getByRole('button', { name: '进入小屋' }).click();
    await expect(page.getByRole('heading', { name: '我的房间' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('img', { name: '可旋转的三维房间' })).toBeVisible();
    await expect(page.locator('.game-wallet strong')).toHaveText('300');
    await page.getByRole('navigation').getByRole('button', { name: /家具商店/ }).click();
    await page.getByRole('button', { name: '购买好眠小床', exact: true }).click();
    await expect(page.locator('.game-wallet strong')).toHaveText('200');
    await page.reload();
    await expect(page.getByRole('heading', { name: '我的房间' })).toBeVisible();
    await expect(page.locator('.game-wallet strong')).toHaveText('200');
    await expect(page.getByLabel('输入朋友发给你的访问码')).toHaveCount(0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
    if (overflow || errors.length) throw new Error(JSON.stringify({ viewport, overflow, errors }));
    await page.screenshot({ path: `.sites-runtime/screenshots/room-${viewport.width}.png` });
    console.log(JSON.stringify({ viewport, login: true, room: true, purchase: true, persistedAfterReload: true, errors: 0 }));
    await context.close();
  }
} finally { await browser.close(); }
