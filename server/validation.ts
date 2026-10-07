import type { GoalInput } from "./ai";
import type { LifePlanInput } from "../src/domain/life-journal";
import type { DailyInput } from "./life-ai";
const isId = (value: unknown) =>
  typeof value === "string" && /^[0-9a-f-]{16,64}$/i.test(value);
const isShort = (value: unknown, max = 300) =>
  typeof value === "string" && value.trim().length > 0 && value.length <= max;
const isDataUrl = (value: unknown) =>
  typeof value === "string" &&
  /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(value) &&
  value.length < 11_000_000;
const bad = (message: string) =>
  Object.assign(new Error(message), { status: 400 });

export function validateGoalRequest(body: unknown): {
  operationId: string;
  profile: unknown;
  goals: GoalInput[];
} {
  if (!body || typeof body !== "object") throw bad("目标分析请求无效。");
  const input = body as Record<string, unknown>;
  if (
    !isId(input.operationId) ||
    !Array.isArray(input.goals) ||
    !input.goals.length ||
    input.goals.length > 10
  )
    throw bad("请选择 1 到 10 个目标进行分析。");
  const goals = input.goals as GoalInput[];
  if (
    new Set(goals.map((goal) => goal.id)).size !== goals.length ||
    goals.some(
      (goal) =>
        !isId(goal.id) ||
        !isShort(goal.title, 160) ||
        typeof goal.direction !== "string" ||
        [goal.importance, goal.urgency, goal.difficulty].some(
          (number) => !Number.isInteger(number) || number < 1 || number > 5,
        ),
    )
  )
    throw bad("目标信息无效。");
  return {
    operationId: input.operationId as string,
    profile: input.profile ?? null,
    goals,
  };
}

export function validateRoomRequest(body: unknown): {
  operationId: string;
  imageDataUrl: string;
  snapshot: unknown;
  goals: unknown;
} {
  if (!body || typeof body !== "object") throw bad("房间分析请求无效。");
  const input = body as Record<string, unknown>;
  if (
    !isId(input.operationId) ||
    !isDataUrl(input.imageDataUrl) ||
    !input.snapshot ||
    typeof input.snapshot !== "object" ||
    !Array.isArray(input.goals)
  )
    throw bad("房间分析资料不完整。");
  return {
    operationId: input.operationId as string,
    imageDataUrl: input.imageDataUrl as string,
    snapshot: input.snapshot,
    goals: input.goals,
  };
}

export function validateFutureRequest(
  body: unknown,
): ReturnType<typeof validateRoomRequest> & {
  style: string;
  futureDegree: string;
  roomAnalysis?: { summary: string; lifestyleSignals: string[] };
} {
  const input = validateRoomRequest(body);
  const extra = body as Record<string, unknown>;
  if (!isShort(extra.style, 80) || !isShort(extra.futureDegree, 80))
    throw bad("请选择审美风格和未来感程度。");
  const analysis = extra.roomAnalysis;
  if (
    analysis !== undefined &&
    (!analysis ||
      typeof analysis !== "object" ||
      typeof (analysis as Record<string, unknown>).summary !== "string" ||
      !Array.isArray((analysis as Record<string, unknown>).lifestyleSignals))
  )
    throw bad("房间分析资料无效。");
  return {
    ...input,
    style: extra.style as string,
    futureDegree: extra.futureDegree as string,
    roomAnalysis: analysis as
      { summary: string; lifestyleSignals: string[] } | undefined,
  };
}

export function validateLifeRequest(
  body: unknown,
): LifePlanInput & { operationId: string } {
  const value = body as LifePlanInput & { operationId: string };
  if (
    !value ||
    !isId(value.operationId) ||
    !isShort(value.goalsText, 4000) ||
    !isShort(value.idealLife, 4000) ||
    ![1, 2].includes(value.horizonYears)
  )
    throw bad("请填写长期目标、理想生活和 1 或 2 年的期限。");
  return {
    operationId: value.operationId,
    goalsText: value.goalsText.trim(),
    idealLife: value.idealLife.trim(),
    horizonYears: value.horizonYears,
  };
}
export function validateDailyRequest(
  body: unknown,
): DailyInput & { operationId: string } {
  const value = body as DailyInput & { operationId: string };
  if (
    !value ||
    !isId(value.operationId) ||
    !isShort(value.text, 6000) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value.day) ||
    !Array.isArray(value.goals) ||
    !value.goals.length ||
    value.goals.length > 30 ||
    !Array.isArray(value.previousActions) ||
    value.previousActions.length > 200 ||
    value.previousActions.some(
      (entry) => typeof entry !== "string" || entry.length > 160,
    )
  )
    throw bad("请先设定目标，再写下今天已经完成的事情。");
  for (const goal of value.goals)
    if (
      !goal ||
      !isId(goal.id) ||
      !isShort(goal.title, 160) ||
      !Number.isInteger(goal.importance) ||
      goal.importance < 1 ||
      goal.importance > 5
    )
      throw bad("长期目标资料无效。");
  return {
    operationId: value.operationId,
    text: value.text.trim(),
    day: value.day,
    profile: value.profile ?? null,
    goals: value.goals,
    previousActions: value.previousActions,
  };
}

