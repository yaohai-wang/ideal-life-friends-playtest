import "fake-indexeddb/auto";
import { beforeEach, afterEach, describe, expect, it } from "vitest";
import { LifeDB, ensureInitialized, currentContext } from "../src/storage/db";
import {
  grantStarterPoints,
  localDay,
  saveDailyEvaluation,
  saveLifePlan,
} from "../src/domain/life-journal";
import {
  actionPoints,
  furniturePrice,
  type EvaluatedAction,
} from "../src/domain/economy";
import {
  beginAiOperation,
  updateAiOperation,
} from "../src/domain/ai-operations";
import { purchaseItem, verifyLedger } from "../src/domain/actions";
import { catalogById } from "../src/config/catalog";
import {
  validateLifePlan,
  validateDailyActions,
} from "../src/domain/life-schemas";
import {
  exportBackup,
  inspectBackup,
  restoreBackup,
} from "../src/domain/backup";
let database: LifeDB;
beforeEach(async () => {
  database = new LifeDB(`journal-${crypto.randomUUID()}`);
  await ensureInitialized(database);
});
afterEach(async () => {
  await database.delete();
});
async function plan() {
  const id = crypto.randomUUID();
  await beginAiOperation(
    {
      id,
      kind: "life",
      inputSnapshot: {
        goalsText: "转行设计",
        idealLife: "有喜欢的工作和余裕",
        horizonYears: 2,
      },
    },
    database,
  );
  await updateAiOperation(
    id,
    "received",
    {
      result: {
        summary: "你向往能专注设计、也有时间照顾自己的生活。",
        goals: [
          {
            title: "完成设计作品集并转行",
            direction: "事业",
            importance: 5,
            reason: "这是你明确的主要目标。",
          },
        ],
      },
    },
    database,
  );
  await saveLifePlan(id, database);
  return (await database.goals.toArray())[0];
}
async function evaluate(actions: EvaluatedAction[], day = localDay()) {
  const id = crypto.randomUUID();
  await beginAiOperation(
    {
      id,
      kind: "daily",
      inputSnapshot: {
        text: actions.map((action) => action.title).join("，"),
        day,
        goals: await database.goals.toArray(),
      },
    },
    database,
  );
  await updateAiOperation(id, "received", { result: actions }, database);
  return id;
}
const action = (goalId: string, title = "完成作品集首页"): EvaluatedAction => ({
  title,
  goalId,
  category: "goal",
  importance: 5,
  effort: 5,
  reason: "直接推进长期设计目标。",
});
describe("长期愿景与自动积分", () => {
  it("启动资金并发只发一次，不计入成长，足够买基本家具", async () => {
    expect(
      (
        await Promise.all([
          grantStarterPoints(database),
          grantStarterPoints(database),
        ])
      ).sort(),
    ).toEqual([0, 300]);
    for (const id of ["bed", "desk", "chair", "lamp", "cactus"])
      await purchaseItem({
        database,
        catalogId: id,
        operationId: crypto.randomUUID(),
      });
    expect(await verifyLedger(database)).toEqual({
      valid: true,
      growth: 0,
      spendable: 30,
    });
    expect(await database.items.count()).toBe(5);
  });
  it("两年愿景无需预先填写任务，重复保存不会生成更多目标", async () => {
    const goal = await plan();
    const op = (await database.aiOperations.toArray())[0];
    await saveLifePlan(op.id, database);
    expect(await database.goals.count()).toBe(1);
    expect(goal).toMatchObject({
      horizonYears: 2,
      status: "active",
      importance: 5,
    });
    expect(await database.tasks.count()).toBe(0);
    expect((await database.profiles.toArray())[0].idealSummary).toContain(
      "设计",
    );
  });
  it("目标行动奖励更高，吃饭睡眠低奖励且同一天重复不加点", async () => {
    const goal = await plan();
    const actions: EvaluatedAction[] = [
      action(goal.id),
      {
        title: "好好吃三餐",
        goalId: null,
        category: "meal",
        importance: 1,
        effort: 1,
        reason: "基础生活照顾。",
      },
      {
        title: "按时睡觉",
        goalId: null,
        category: "sleep",
        importance: 1,
        effort: 1,
        reason: "照顾作息。",
      },
    ];
    const id = await evaluate(actions);
    expect((await saveDailyEvaluation(id, database)).awarded).toBe(57);
    expect((await saveDailyEvaluation(id, database)).awarded).toBe(0);
    const again = await evaluate([
      action(goal.id),
      { ...actions[1], title: "自己做了晚饭" },
    ]);
    expect((await saveDailyEvaluation(again, database)).awarded).toBe(0);
    expect(await database.completions.count()).toBe(3);
    expect((await database.goals.get(goal.id))?.status).toBe("active");
    expect(await verifyLedger(database)).toEqual({
      valid: true,
      growth: 57,
      spendable: 57,
    });
  });
  it("每日总额最多160，第二天可再次记录", async () => {
    const goal = await plan();
    const id = await evaluate(
      Array.from({ length: 5 }, (_, i) =>
        action(goal.id, `完成第${i + 1}个设计页面`),
      ),
    );
    expect((await saveDailyEvaluation(id, database)).awarded).toBe(160);
    const next = await evaluate([action(goal.id)], "2026-10-08");
    expect((await saveDailyEvaluation(next, database)).awarded).toBe(50);
  });
  it("结果格式和目标关联无效时不写入任务或积分", async () => {
    const goal = await plan();
    const id = await evaluate([{ ...action(goal.id), importance: 100 }]);
    await expect(saveDailyEvaluation(id, database)).rejects.toThrow("重要度");
    expect(await database.completions.count()).toBe(0);
    expect(await database.ledger.count()).toBe(0);
    expect((await currentContext(database)).wallet.spendable).toBe(0);
  });
  it("家具展示价与实际购买价相同，基础床不受目标重要度影响", async () => {
    await plan();
    await grantStarterPoints(database);
    const item = catalogById.get("sofa")!;
    expect(furniturePrice(catalogById.get("bed")!, [5])).toBe(100);
    const bought = await purchaseItem({
      database,
      catalogId: "sofa",
      operationId: crypto.randomUUID(),
    });
    expect(bought.spent).toBe(furniturePrice(item, [5]));
  });
  it("含启动资金的备份可恢复，恢复后不再发启动资金", async () => {
    await grantStarterPoints(database);
    await purchaseItem({
      database,
      catalogId: "bed",
      operationId: crypto.randomUUID(),
    });
    const { blob } = await exportBackup(database);
    const preview = await inspectBackup(blob);
    const meta = (await database.meta.get("singleton"))!;
    await restoreBackup(preview, meta.revision, database);
    expect(await grantStarterPoints(database)).toBe(0);
    expect(await verifyLedger(database)).toEqual({
      valid: true,
      growth: 0,
      spendable: 200,
    });
  });
  it("拒绝模型虚构目标ID和无效生活规划", () => {
    expect(() => validateLifePlan({ summary: "", goals: [] })).toThrow("格式");
    expect(() =>
      validateDailyActions({ actions: [action("not-a-real-goal")] }, []),
    ).toThrow("关联");
    expect(
      actionPoints({
        ...action("id"),
        category: "meal",
        importance: 5,
        effort: 5,
      }),
    ).toBe(3);
  });
});
