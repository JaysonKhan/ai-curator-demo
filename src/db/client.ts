import postgres, { type Sql } from "postgres";

/**
 * int8 (bigint, count(*)) as a JS number instead of postgres.js's default string: Telegram ids and counts stay far
 * below 2^53, and a string would leak into every caller.
 */
const int8 = {
  to: 20,
  from: [20],
  serialize: (n: number) => String(n),
  parse: (s: string) => Number(s),
};

export function createDb(url: string): Sql {
  return postgres(url, { types: { int8 }, onnotice: () => {} });
}
