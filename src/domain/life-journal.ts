import {
  db,
  type LifeDB,
  type LifeProfile,
  type GoalRecord,
} from "../storage/db";
import { RuleError } from "./actions";
import {
  STARTER_POINTS,
  DAILY_POINT_CAP,
  WELLBEING_POINT_CAP,
  actionPoints,
  type EvaluatedAction,
} from "./economy";

import {
  validateLifePlan,
  validateDailyActions,
  type LifePlanInput,
} from "./life-schemas";
export type { LifePlan, LifePlanInput } from "./life-schemas";
export function localDay(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export async function grantStarterPoints(database: LifeDB = db) {
  return database.transaction(
    "rw",
    [database.meta, database.wallets, database.ledger],
    async () => {
      const meta = await database.meta.get("singleton");
      if (!meta) throw new RuleError("本地记录尚未初始化。");
      if (
        await database.ledger
          .where("datasetId")
          .equals(meta.activeDatasetId)
          .filter((entry) => entry.type === "starter")
          .count()
      )
        return 0;
      const wallet = await database.wallets.get(meta.activeDatasetId);
      if (!wallet) throw new RuleError("积分记录不完整。");
      const now = new Date().toISOString();
      await database.ledger.add({
        id: crypto.randomUUID(),
        datasetId: meta.activeDatasetId,
        chapterId: meta.currentChapterId,
        operationId: `starter:${meta.activeDatasetId}`,
        type: "starter",
        amount: STARTER_POINTS,
        referenceId: meta.activeDatasetId,
        createdAt: now,
      });
      await database.wallets.put({
        ...wallet,
        spendable: wallet.spendable + STARTER_POINTS,
        revision: wallet.revision + 1,
      });
      await database.meta.put({
        ...meta,
        revision: meta.revision + 1,
        updatedAt: now,
      });
      return STARTER_POINTS;
    },
  );
}

export async function saveLifePlan(operationId: string, database: LifeDB = db) {
  return database.transaction(
    "rw",
    [database.meta, database.aiOperations, database.profiles, database.goals],
    async () => {
      const meta = await database.meta.get("singleton");
      const operation = await database.aiOperations.get(operationId);
      if (
        !meta ||
        !operation ||
        operation.kind !== "life" ||
        operation.chapterId !== meta.currentChapterId ||
        operation.datasetId !== meta.activeDatasetId
      )
        throw new RuleError("生活规划已不属于当前章节。");
      if (operation.status === "saved") return;
      if (operation.status !== "received")
        throw new RuleError("规划尚未完成。");
      const input = operation.inputSnapshot as LifePlanInput;
      const plan = validateLifePlan(operation.result);
      const old = await database.profiles
        .where("chapterId")
        .equals(meta.currentChapterId)
        .first();
      const now = new Date().toISOString();
      const profile: LifeProfile = {
        id: old?.id ?? crypto.randomUUID(),
        datasetId: meta.activeDatasetId,
        chapterId: meta.currentChapterId,
        background: "",
        availableTime: "",
        difficulty: "",
        values: "",
        habits: "",
        socialPreference: "",
        desiredFeeling: "",
        ...old,
        directions: [...new Set(plan.goals.map((goal) => goal.direction))],
        description: input.idealLife,
        horizonYears: input.horizonYears,
        idealSummary: plan.summary,
        goalsText: input.goalsText,
        updatedAt: now,
      };
      await database.profiles.put(profile);
      // Updating a vision preserves all previous actions and their accounting.
      const previous = await database.goals
        .where("chapterId")
        .equals(meta.currentChapterId)
        .toArray();
      for (const goal of previous.filter(
        (goal) => goal.horizonYears && goal.status === "active",
      ))
        await database.goals.update(goal.id, { status: "draft" });
      for (const [index, goal] of plan.goals.entries()) {
        const id = crypto.randomUUID();
        const due = new Date();
        due.setFullYear(due.getFullYear() + input.horizonYears);
        await database.goals.add({
          id,
          sourceId: id,
          datasetId: meta.activeDatasetId,
          chapterId: meta.currentChapterId,
          title: goal.title,
          direction: goal.direction,
          importance: goal.importance,
          urgency: 3,
          difficulty: 3,
          priority: index + 1,
          horizonYears: input.horizonYears,
          dueDate: localDay(due),
          aiReason: goal.reason,
          status: "active",
          createdAt: now,
        });
      }
      await database.aiOperations.update(operationId, {
        status: "saved",
        updatedAt: now,
      });
      await database.meta.put({
        ...meta,
        onboardingDone: true,
        revision: meta.revision + 1,
        updatedAt: now,
      });
    },
  );
}

export async function saveDailyEvaluation(
  operationId: string,
  database: LifeDB = db,
) {
  return database.transaction(
    "rw",
    [
      database.meta,
      database.aiOperations,
      database.goals,
      database.tasks,
      database.completions,
      database.ledger,
      database.wallets,
    ],
    async () => {
      const meta = await database.meta.get("singleton");
      const operation = await database.aiOperations.get(operationId);
      if (
        !meta ||
        !operation ||
        operation.kind !== "daily" ||
        operation.chapterId !== meta.currentChapterId ||
        operation.datasetId !== meta.activeDatasetId
      )
        throw new RuleError("每日记录已不属于当前章节。");
      if (operation.status === "saved") return { awarded: 0, duplicate: true };
      if (operation.status !== "received" || !Array.isArray(operation.result))
        throw new RuleError("记录尚未评估完成。");
      const input = operation.inputSnapshot as {
        day: string;
        goals: GoalRecord[];
      };
      const day = input.day;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day))
        throw new RuleError("记录日期无效。");
      const actions = validateDailyActions(
        { actions: operation.result },
        input.goals,
      );
      const wallet = await database.wallets.get(meta.activeDatasetId);
      if (!wallet) throw new RuleError("积分记录不完整。");
      const existing = await database.completions
        .where("datasetId")
        .equals(meta.activeDatasetId)
        .filter((entry) => entry.localDate === day)
        .toArray();
      const oldTasks = await database.tasks
        .where("datasetId")
        .equals(meta.activeDatasetId)
        .toArray();
      let total = existing.reduce((sum, entry) => sum + entry.reward, 0);
      let wellbeing = existing.reduce(
        (sum, entry) =>
          sum +
          (["meal", "sleep", "wellbeing"].includes(
            oldTasks.find((task) => task.id === entry.taskId)
              ?.evaluationCategory ?? "",
          )
            ? entry.reward
            : 0),
        0,
      );
      const goals = await database.goals
        .where("chapterId")
        .equals(meta.currentChapterId)
        .toArray();
      let dailyGoal = goals.find(
        (goal) => goal.sourceId === `journal:${meta.currentChapterId}`,
      );
      const now = new Date().toISOString();
      let awarded = 0;
      let count = 0;
      for (const [index, action] of actions.entries()) {
        const normalized = action.title
          .normalize("NFKC")
          .toLowerCase()
          .replace(/[\s\p{P}]/gu, "");
        const key = ["meal", "sleep", "wellbeing"].includes(action.category)
          ? action.category
          : normalized;
        const dedupeKey = `${meta.activeDatasetId}:journal:${day}:${key}`;
        if (
          await database.completions
            .where("dedupeKey")
            .equals(dedupeKey)
            .first()
        )
          continue;
        const linked = goals.find(
          (goal) => goal.id === action.goalId && goal.status === "active",
        );
        if (action.category === "goal" && !linked)
          throw new RuleError("关联目标已改变，请重新评估。");
        if (!linked && !dailyGoal) {
          const id = crypto.randomUUID();
          dailyGoal = {
            id,
            datasetId: meta.activeDatasetId,
            chapterId: meta.currentChapterId,
            sourceId: `journal:${meta.currentChapterId}`,
            title: "照顾自己的日常",
            direction: "日常",
            importance: 1,
            urgency: 1,
            difficulty: 1,
            status: "active",
            createdAt: now,
          };
          await database.goals.add(dailyGoal);
        }
        const isWellbeing = ["meal", "sleep", "wellbeing"].includes(
          action.category,
        );
        const reward = Math.max(
          0,
          Math.min(
            actionPoints(action),
            DAILY_POINT_CAP - total,
            isWellbeing ? WELLBEING_POINT_CAP - wellbeing : DAILY_POINT_CAP,
          ),
        );
        const taskId = crypto.randomUUID();
        const completionId = crypto.randomUUID();
        const ledgerOperation = `${operationId}:${index}`;
        await database.tasks.add({
          id: taskId,
          datasetId: meta.activeDatasetId,
          chapterId: meta.currentChapterId,
          goalId: (linked ?? dailyGoal)!.id,
          sourceId: taskId,
          title: action.title,
          kind: "once",
          reward,
          status: "completed",
          importance: action.importance,
          evaluationCategory: action.category,
          aiReason: action.reason,
          reportOperationId: operationId,
          createdAt: now,
        });
        await database.completions.add({
          id: completionId,
          datasetId: meta.activeDatasetId,
          chapterId: meta.currentChapterId,
          taskId,
          sourceId: taskId,
          dedupeKey,
          completedAt: now,
          localDate: day,
          reward,
          operationId: ledgerOperation,
        });
        await database.ledger.add({
          id: crypto.randomUUID(),
          datasetId: meta.activeDatasetId,
          chapterId: meta.currentChapterId,
          operationId: ledgerOperation,
          type: "reward",
          amount: reward,
          referenceId: completionId,
          createdAt: now,
        });
        total += reward;
        awarded += reward;
        if (isWellbeing) wellbeing += reward;
        count++;
      }
      await database.wallets.put({
        ...wallet,
        spendable: wallet.spendable + awarded,
        lifetimeGrowth: wallet.lifetimeGrowth + awarded,
        revision: wallet.revision + 1,
      });
      await database.aiOperations.update(operationId, {
        status: "saved",
        updatedAt: now,
      });
      await database.meta.put({
        ...meta,
        revision: meta.revision + 1,
        updatedAt: now,
      });
      return { awarded, duplicate: count === 0, empty: actions.length === 0 };
    },
  );
}
