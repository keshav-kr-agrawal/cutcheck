import { z } from "zod";

/** What a form action returns: nothing on success, or a sentence saying what to fix. */
export type FormState = { error?: string; ok?: string } | null;

export const text = (label: string, max = 200) => z.string().trim().min(1, `${label} is missing.`).max(max, `${label} is too long.`);
export const optional = (max = 200) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => v || null);

export function parse<T extends z.ZodType>(shape: T, form: FormData): { data: z.infer<T>; error?: never } | { error: string; data?: never } {
  const raw: Record<string, unknown> = {};
  for (const key of new Set(form.keys())) {
    if (key.startsWith("$ACTION")) continue;
    const all = form.getAll(key);
    raw[key] = key.endsWith("[]") ? all : all[0];
  }
  const result = shape.safeParse(raw);
  return result.success ? { data: result.data } : { error: result.error.issues[0]?.message ?? "Check the form." };
}
