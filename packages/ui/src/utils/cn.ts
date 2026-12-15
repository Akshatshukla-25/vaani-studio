export type ClassValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | Record<string, boolean | null | undefined>;

export function cn(...inputs: ClassValue[]): string {
  const tokens: string[] = [];
  for (const input of inputs) {
    if (!input) continue;
    if (typeof input === "string" || typeof input === "number") {
      const value = String(input).trim();
      if (value) tokens.push(value);
      continue;
    }
    if (typeof input === "object") {
      for (const [key, enabled] of Object.entries(input)) {
        if (enabled) tokens.push(key);
      }
    }
  }
  return tokens.join(" ");
}
