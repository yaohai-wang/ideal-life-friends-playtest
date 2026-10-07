import type { EvaluatedAction } from "./economy";
export interface LifePlan {
  summary: string;
  goals: {
    title: string;
    direction: string;
    importance: number;
    reason: string;
  }[];
}
export interface LifePlanInput {
  goalsText: string;
  idealLife: string;
  horizonYears: 1 | 2;
}
const text = (value: unknown, max: number) =>
  typeof value === "string" && value.trim().length > 0 && value.length <= max;
const rating = (value: unknown) =>
  Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 5;
export function validateLifePlan(value: unknown): LifePlan {
  const plan = value as LifePlan;
  if (
    !plan ||
    !text(plan.summary, 2000) ||
    !Array.isArray(plan.goals) ||
    !plan.goals.length ||
    plan.goals.length > 8 ||
    plan.goals.some(
      (goal) =>
        !goal ||
        !text(goal.title, 160) ||
        !text(goal.direction, 40) ||
        !text(goal.reason, 500) ||
        !rating(goal.importance),
    )
  )
    throw new Error("生活规划返回格式无效，请重试。");
  return plan;
}
export function validateDailyActions(
  value: unknown,
  goals: { id: string }[],
): EvaluatedAction[] {
  const rows = (value as { actions?: EvaluatedAction[] })?.actions;
  if (!Array.isArray(rows) || rows.length > 12)
    throw new Error("每日评估返回格式无效，请重试。");
  const ids = new Set(goals.map((goal) => goal.id));
  if (
    rows.some(
      (row) =>
        !row ||
        !text(row.title, 160) ||
        !text(row.reason, 500) ||
        !rating(row.importance) ||
        !rating(row.effort) ||
        !["goal", "meal", "sleep", "wellbeing", "other"].includes(
          row.category,
        ) ||
        (row.goalId !== null && !ids.has(row.goalId)) ||
        (row.category === "goal" && !row.goalId),
    )
  )
    throw new Error("每日评估关联或重要度无效，请重试。");
  return rows;
}
