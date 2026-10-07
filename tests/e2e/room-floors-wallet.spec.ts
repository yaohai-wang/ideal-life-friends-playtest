import { test, expect } from "./fixtures";
import { PerspectiveCamera, Vector3 } from "three";

test("用户开启和命名三层，二三层空白独立布置，模块页面不重复楼层导航", async ({
  page,
}) => {
  await page.goto("/#/space");
  await expect(
    page.getByRole("group", { name: "我的楼层" }).getByRole("button"),
  ).toHaveCount(2);
  await expect(page.locator(".room-pin")).toHaveCount(7);
  await page.getByRole("button", { name: "自定义楼层" }).click();
  const furnish = page.getByRole("dialog", { name: "布置房间" });
  await furnish.getByLabel("开启几层").selectOption("3");
  await furnish.getByLabel("2 层的名字").fill("我的画室");
  await furnish.getByLabel("3 层的名字").fill("星空阁楼");
  await furnish.getByRole("button", { name: "保存小屋设置" }).click();
  await expect(page.getByRole("status")).toContainText("小屋规划已保存");
  await furnish.getByRole("button", { name: "关闭布置房间" }).click();
  await page
    .getByRole("button", { name: "2 层 · 我的画室", exact: true })
    .click();
  await expect(page.locator(".room-world")).toHaveAttribute("data-floor", "2");
  await expect(page.locator(".room-world")).toHaveAttribute(
    "data-furnished-count",
    "0",
  );
  await expect(page.locator(".room-pin")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "布置这一层" }),
  ).toBeVisible();
  await page.screenshot({
    path: "artifacts/room-empty-studio.png",
    fullPage: true,
  });
  await page
    .getByRole("navigation")
    .getByRole("button", { name: /愿景板/ })
    .click();
  await expect(page.getByRole("dialog", { name: "愿景板" })).toBeVisible();
  await expect(page.getByRole("group", { name: "我的楼层" })).toHaveCount(0);
  await page.getByRole("button", { name: "关闭愿景板" }).click();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: /家具商店/ })
    .click();
  await page.getByRole("button", { name: "购买好眠小床", exact: true }).click();
  await page.getByRole("button", { name: "关闭家具商店" }).click();
  await page.getByRole("button", { name: "布置这一层" }).click();
  const bedCard = furnish.getByRole("button", {
    name: "拖动摆放好眠小床",
    exact: true,
  });
  const cardBounds = (await bedCard.boundingBox())!;
  const roomBounds = (await page
    .getByRole("img", { name: "可旋转的三维房间" })
    .boundingBox())!;
  const aspect = roomBounds.width / roomBounds.height;
  const camera = new PerspectiveCamera(35, aspect, 0.1, 100);
  const target = new Vector3(0, 1, 0);
  camera.position
    .set(12 * 1.12, 12 * 1.06, 12 * 1.45)
    .sub(target)
    .multiplyScalar(Math.max(1, 1.22 / aspect))
    .add(target);
  camera.lookAt(target);
  camera.updateMatrixWorld();
  const drop = new Vector3(3 + 1 - 6, 0, 3 + 1 - 5).project(camera);
  await page.mouse.move(
    cardBounds.x + cardBounds.width / 2,
    cardBounds.y + cardBounds.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    roomBounds.x + ((drop.x + 1) * roomBounds.width) / 2,
    roomBounds.y + ((1 - drop.y) * roomBounds.height) / 2,
    { steps: 16 },
  );
  await page.mouse.up();
  await expect(page.locator(".room-world")).toHaveAttribute(
    "data-furnished-count",
    "1",
  );
  await furnish.getByRole("button", { name: "关闭布置房间" }).click();
  await page
    .getByRole("button", { name: "3 层 · 星空阁楼", exact: true })
    .click();
  await expect(page.locator(".room-world")).toHaveAttribute(
    "data-furnished-count",
    "0",
  );
  await expect(page.locator(".room-pin")).toHaveCount(0);
  await page.reload();
  await page
    .getByRole("button", { name: "2 层 · 我的画室", exact: true })
    .click();
  await expect(page.locator(".room-world")).toHaveAttribute(
    "data-furnished-count",
    "1",
  );
  await page
    .getByRole("button", { name: "1 层 · 日常小屋", exact: true })
    .click();
  await expect(page.locator(".room-pin")).toHaveCount(7);
  await expect(page.getByRole("navigation").getByRole("button")).toHaveCount(8);
});

test("玄关零钱包记录真实收支与存钱进度，刷新保留且不影响成长积分", async ({
  page,
}) => {
  await page.goto("/#/space");
  await expect(page.locator(".game-wallet strong")).toHaveText("300");
  await page.locator(".room-pin--wallet").click();
  const wallet = page.getByRole("dialog", { name: "零钱包" });
  await expect(
    wallet.getByRole("region", { name: "真实零钱余额" }),
  ).toContainText("0.00");
  await wallet.getByRole("button", { name: "记一笔" }).click();
  await wallet
    .locator(".pocket-wallet__toggle")
    .getByRole("button", { name: "收入", exact: true })
    .click();
  await wallet.getByLabel("记账金额").fill("2500.25");
  await wallet.getByLabel("记账分类").selectOption("兼职");
  await wallet.getByLabel("记账备注").fill("周末摄影收入");
  await wallet.getByRole("button", { name: "记好这一笔" }).click();
  await expect(
    wallet.locator(".pocket-wallet__balance-main strong"),
  ).toHaveText("2,500.25元");
  await wallet.getByRole("button", { name: "记一笔" }).click();
  await wallet
    .locator(".pocket-wallet__toggle")
    .getByRole("button", { name: "支出", exact: true })
    .click();
  await wallet.getByLabel("记账金额").fill("35.80");
  await wallet.getByLabel("记账备注").fill("今天的晚饭");
  await wallet.getByRole("button", { name: "记好这一笔" }).click();
  await expect(
    wallet.locator(".pocket-wallet__balance-main strong"),
  ).toHaveText("2,464.45元");
  await wallet.getByRole("button", { name: "写下愿望" }).click();
  await wallet.getByLabel("我的存钱愿望").fill("周末去海边");
  await wallet.getByLabel("存钱目标金额").fill("1000");
  await wallet.getByLabel("目前已攒金额").fill("250");
  await wallet.getByRole("button", { name: "保存愿望" }).click();
  await expect(
    wallet.getByRole("progressbar", { name: "周末去海边" }),
  ).toHaveAttribute("aria-valuenow", "250");
  await expect(page.locator(".game-wallet strong")).toHaveText("300");
  await page.reload();
  await expect(
    wallet.locator(".pocket-wallet__balance-main strong"),
  ).toHaveText("2,464.45元");
  await expect(wallet.locator(".pocket-wallet__entries li")).toHaveCount(2);
  await wallet
    .locator(".pocket-wallet__filters")
    .getByRole("button", { name: "收入", exact: true })
    .click();
  await expect(wallet.locator(".pocket-wallet__entries li")).toHaveCount(1);
  await wallet
    .locator(".pocket-wallet__filters")
    .getByRole("button", { name: "全部", exact: true })
    .click();
  await page.screenshot({
    path: "artifacts/room-pocket-wallet.png",
    fullPage: true,
  });
  await wallet.getByRole("button", { name: "移除今天的晚饭记录" }).click();
  await wallet.getByRole("button", { name: "移除", exact: true }).click();
  await expect(
    wallet.locator(".pocket-wallet__balance-main strong"),
  ).toHaveText("2,500.25元");
  await expect(page.locator(".game-wallet strong")).toHaveText("300");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(wallet.getByRole("heading", { name: "零钱包" })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "artifacts/room-pocket-wallet-mobile.png",
    fullPage: true,
  });
});
