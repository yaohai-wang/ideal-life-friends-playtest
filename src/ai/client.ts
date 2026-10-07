export interface ServerOperation<T> {
  id: string;
  kind: "goal" | "room" | "future" | "life" | "daily";
  status: "running" | "completed" | "failed";
  result?: T;
  error?: string;
}
export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function readOperation<T>(
  response: Response,
): Promise<ServerOperation<T>> {
  const value = (await response.json()) as ServerOperation<T> & {
    error?: string;
  };
  if (response.status === 401) window.dispatchEvent(new Event('playtest:expired'));
  if (!response.ok)
    throw new ApiRequestError(
      value.error || `AI 服务返回 ${response.status}。`,
      response.status,
    );
  return value;
}

export async function submitOperation<T>(
  path: string,
  input: unknown,
): Promise<ServerOperation<T>> {
  return readOperation<T>(
    await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    }),
  );
}

export async function getOperation<T>(id: string): Promise<ServerOperation<T>> {
  return readOperation<T>(
    await fetch(`/api/operations/${encodeURIComponent(id)}`),
  );
}

export async function awaitOperation<T>(
  id: string,
  initial?: ServerOperation<T>,
  timeoutMs = 120_000,
): Promise<ServerOperation<T>> {
  const started = Date.now();
  let current = initial;
  while (Date.now() - started < timeoutMs) {
    if (current?.status === "completed" || current?.status === "failed")
      return current;
    await new Promise((resolve) => setTimeout(resolve, 1200));
    current = await getOperation<T>(id);
  }
  throw new Error(
    "请求仍在进行，结果尚不明确。可用“查询结果”继续检查，不会再次生成。",
  );
}

export async function acknowledgeOperation(id: string) {
  await fetch(`/api/operations/${encodeURIComponent(id)}/ack`, {
    method: "POST",
  }).catch(() => undefined);
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("图片读取失败。"));
    reader.readAsDataURL(blob);
  });
}
