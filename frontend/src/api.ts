import { useEffect, useState } from "react";
import type { components } from "./schema";

export type Schema = components["schemas"];
export type Category = Schema["Category"];
export type Version = Schema["Version"];
export type Recipe = Schema["Recipe"];
export type Draft = Schema["Draft"];

export async function request<T>(
  path: string,
  body?: unknown,
  method = "POST",
): Promise<T> {
  const response = await fetch(
    "/api/v1/" + path,
    body
      ? {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : undefined,
  );
  if (!response.ok) {
    const problem: Schema["Error"] | null = await response
      .json()
      .catch(() => null);
    throw new Error(
      problem?.error?.message ||
        "Request failed (" + response.status + "). Check the local server.",
    );
  }
  return response.json();
}

export async function all<T>(path: string) {
  const items: T[] = [];
  for (let page = 1; ; page++) {
    const result = await request<{ items: T[]; total: number }>(
      path + "?page_size=100&page=" + page,
    );
    items.push(...result.items);
    if (items.length >= result.total || !result.items.length) return items;
  }
}

export function useResource<T>(
  path: string,
  load: (path: string) => Promise<T>,
) {
  const [attempt, retry] = useState(0);
  const [result, set] = useState<{ data?: T; error?: string }>({});
  useEffect(() => {
    let active = true;
    set({});
    load(path).then(
      (data) => {
        if (active) set({ data });
      },
      (e) => {
        if (active) set({ error: e.message });
      },
    );
    return () => {
      active = false;
    };
  }, [path, attempt, load]);
  return { ...result, retry: () => retry(attempt + 1) };
}

export function toDraft({
  id,
  recipe_id,
  created_at,
  version_no,
  ...draft
}: Version): Draft {
  return draft;
}
