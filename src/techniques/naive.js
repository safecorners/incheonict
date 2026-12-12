export const NAIVE_DEADLINE_MS = 60_000;
export const NAIVE_BATCH = 2000;

export async function buildWithDeadline({ total, batch = NAIVE_BATCH, deadline_ms = NAIVE_DEADLINE_MS, now, pause, build }) {
  let built = 0;
  while (built < total) {
    const at_ms = now();
    if (at_ms > deadline_ms) return { built, total, cutoff: { at_ms, deadline_ms } };
    const end = Math.min(total, built + batch);
    for (; built < end; built++) build(built);
    await pause();
  }
  return { built, total, cutoff: null };
}
