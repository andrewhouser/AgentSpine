/**
 * `npm run voice:timings [days]`: time to the first sound of a spoken reply, per client, over the last 14 days or the
 * number given. Read-only. See src/senses/voice-timings.ts for what the clock covers.
 */
import { summarizeTimings } from "./voice-timings.ts";

const days = Number(process.argv[2] ?? 14) || 14;
const rows = summarizeTimings(days);
if (!rows.length) {
  console.log(`No spoken replies timed in the last ${days} days. Turn Voice on in a thread and ask something.`);
  process.exit(0);
}
const s = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;
console.log(`Time to the first sound, last ${days} days (from when you stopped talking; add ~1 s for the quiet that ended it).\n`);
console.log("  client   how      replies   median    p90     spoken while written");
for (const r of rows) {
  console.log(
    `  ${r.client.padEnd(7)}  ${(r.typed ? "typed" : "spoken").padEnd(7)}  ${String(r.count).padStart(7)}   ${s(r.median).padStart(6)}  ${s(r.p90).padStart(6)}   ${r.streamed}`,
  );
}
