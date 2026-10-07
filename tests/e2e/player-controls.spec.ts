import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures";

async function position(page: Page) {
  return page.locator(".room-world").evaluate((element) => ({ x: Number((element as HTMLElement).dataset.playerX), z: Number((element as HTMLElement).dataset.playerZ), floor: Number((element as HTMLElement).dataset.floor) }));
}
async function hold(page: Page, keys: string[], ms: number) {
  for (const key of keys) await page.keyboard.down(key);
  await page.waitForTimeout(ms);
  for (const key of keys) await page.keyboard.up(key);
}
async function walkTo(page: Page, target: { x: number; z: number }, floor = 1) {
  const forward = { x: -1.12 / Math.hypot(1.12, 1.45), z: -1.45 / Math.hypot(1.12, 1.45) };
  const right = { x: -forward.z, z: forward.x };
  const vectors = [
    { keys: ["ArrowUp"], x: forward.x, z: forward.z },
    { keys: ["ArrowDown"], x: -forward.x, z: -forward.z },
    { keys: ["ArrowRight"], x: right.x, z: right.z },
    { keys: ["ArrowLeft"], x: -right.x, z: -right.z },
    ...[1, -1].flatMap((a) => [1, -1].map((b) => ({ keys: [a === 1 ? "ArrowUp" : "ArrowDown", b === 1 ? "ArrowRight" : "ArrowLeft"], x: (forward.x * a + right.x * b) / Math.SQRT2, z: (forward.z * a + right.z * b) / Math.SQRT2 }))),
  ];
  for (let step = 0; step < 50; step++) {
    const current = await position(page);
    if (current.floor !== floor) return;
    const dx = target.x - current.x, dz = target.z - current.z;
    const distance = Math.hypot(dx, dz);
    if (distance < .18) return;
    const best = vectors.reduce((a, b) => a.x * dx + a.z * dz > b.x * dx + b.z * dz ? a : b);
    await hold(page, best.keys, Math.max(60, Math.min(160, distance / 2.8 * 800)));
  }
  throw new Error(`Could not walk to ${JSON.stringify(target)}: ${JSON.stringify(await position(page))}`);
}

test("方向键移动人物、松键停下，输入和窗口开启时不移动", async ({ page }) => {
  await page.goto("/#/space");
  await expect(page.locator(".room-world")).toHaveAttribute("data-player-x", /\d/);
  const before = await position(page);
  await hold(page, ["ArrowRight"], 380);
  const after = await position(page);
  expect(after.x).toBeGreaterThan(before.x + .3);
  expect(after.z).toBeLessThan(before.z);
  await page.waitForTimeout(200);
  expect(await position(page)).toEqual(after);
  await hold(page, ["ArrowLeft"], 300);
  expect((await position(page)).x).toBeLessThan(after.x);
  await hold(page, ["ArrowUp"], 260);
  await hold(page, ["ArrowDown"], 260);
  await page.getByRole("navigation").getByRole("button", { name: /今日手记/ }).click();
  const paused = await position(page);
  await page.getByLabel("今天我做了这些事").fill("今天写了日记");
  await hold(page, ["ArrowRight"], 200);
  expect(await position(page)).toEqual(paused);
  await expect(page.getByLabel("今天我做了这些事")).toHaveValue("今天写了日记");
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test("小人实际走到楼梯上二层，再从下楼口回一层，不会连续跳层", async ({ page }) => {
  test.setTimeout(60000);
  await page.goto("/#/space");
  await page.getByRole("button", { name: "开启二层" }).click();
  const furnish = page.getByRole("dialog", { name: "布置房间" });
  await expect(furnish.getByLabel("开启几层")).toHaveValue("2");
  await furnish.getByRole("button", { name: "保存小屋设置" }).click();
  await expect(page.getByRole("status")).toContainText("小屋规划已保存");
  await furnish.getByRole("button", { name: "关闭布置房间" }).click();
  await walkTo(page, { x: 2.7, z: -2.9 });
  await walkTo(page, { x: 5.14, z: -2.82 });
  await expect(page.locator(".room-world")).toHaveAttribute("data-floor", "2");
  await page.waitForTimeout(1100);
  await expect(page.locator(".room-world")).toHaveAttribute("data-floor", "2");
  expect((await position(page)).z).toBeGreaterThan(-2.3);
  await page.screenshot({ path: "artifacts/player-second-floor.png", fullPage: true });
  await walkTo(page, { x: 3.55, z: -2.82 }, 2);
  await expect(page.locator(".room-world")).toHaveAttribute("data-floor", "1");
  await page.waitForTimeout(1000);
  await expect(page.locator(".room-world")).toHaveAttribute("data-floor", "1");
});

for (const width of [1280, 390, 320]) {
  test(`所有面板和视角按钮图标居中（${width}px）`, async ({ page }) => {
    test.setTimeout(60000);
    await page.setViewportSize({ width, height: width === 390 ? 844 : 850 });
    for (const route of ["life", "goals", "shop", "furnish", "future", "archive", "gallery", "wallet", "settings"]) {
      await page.goto(`/#/${route}`);
      await expect(page.locator(".room-panel__header")).toBeVisible();
      const controls = page.locator(".room-panel__actions .icon-button");
      for (const button of await controls.all()) {
        const box = (await button.boundingBox())!, svg = (await button.locator("svg").boundingBox())!;
        expect(Math.abs(box.x + box.width / 2 - svg.x - svg.width / 2)).toBeLessThan(.6);
        expect(Math.abs(box.y + box.height / 2 - svg.y - svg.height / 2)).toBeLessThan(.6);
        expect(box.width).toBeGreaterThanOrEqual(38);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(await page.locator(".room-panel__body").evaluate((element) => element.scrollWidth <= element.clientWidth + 1), `${route} panel should fit at ${width}px`).toBe(true);
    }
    await page.goto("/#/furnish");
    await page.getByRole("button", { name: "收起布置面板" }).click();
    await expect(page.getByRole("button", { name: "展开布置面板" })).toBeVisible();
    await page.getByRole("button", { name: "展开布置面板" }).click();
    await page.screenshot({ path: `artifacts/window-controls-${width}.png`, fullPage: true });
    await page.getByRole("button", { name: "关闭布置房间" }).click();
    for (const button of await page.locator(".room-view-tools .icon-button, .game-wallet .icon-button").all()) {
      const box = (await button.boundingBox())!, svg = (await button.locator("svg").boundingBox())!;
      expect(Math.abs(box.x + box.width / 2 - svg.x - svg.width / 2)).toBeLessThan(.6);
      expect(Math.abs(box.y + box.height / 2 - svg.y - svg.height / 2)).toBeLessThan(.6);
    }
    if (width === 390) {
      const before = await position(page);
      const down = page.getByRole("button", { name: "向下移动" });
      await down.hover(); await page.mouse.down(); await page.waitForTimeout(300); await page.mouse.up();
      expect((await position(page)).z).toBeGreaterThan(before.z);
    }
  });
}

test("嵌套作品窗口和章节窗口的关闭图标居中，Escape只关闭最上层", async ({ page }) => {
  await page.goto("/#/gallery");
  await page.getByRole("button", { name: "查看让身体慢慢舒展的家" }).click();
  const close = page.getByRole("button", { name: "返回示例列表" });
  await expect(close).toBeVisible();
  const button = (await close.boundingBox())!, icon = (await close.locator("svg").boundingBox())!;
  expect(Math.abs(button.x + button.width / 2 - icon.x - icon.width / 2)).toBeLessThan(.6);
  expect(Math.abs(button.y + button.height / 2 - icon.y - icon.height / 2)).toBeLessThan(.6);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "邻居的家" })).toBeVisible();
  await expect(close).toHaveCount(0);
  await page.goto("/#/archive");
  await page.getByRole("button", { name: "开启新的章节" }).click();
  const wizardClose = page.getByRole("button", { name: "关闭新章节向导" });
  const wizardBox = (await wizardClose.boundingBox())!, wizardIcon = (await wizardClose.locator("svg").boundingBox())!;
  expect(Math.abs(wizardBox.x + wizardBox.width / 2 - wizardIcon.x - wizardIcon.width / 2)).toBeLessThan(.6);
  expect(Math.abs(wizardBox.y + wizardBox.height / 2 - wizardIcon.y - wizardIcon.height / 2)).toBeLessThan(.6);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "生活档案" })).toBeVisible();
  await expect(wizardClose).toHaveCount(0);
});
