// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Bounded-concurrency asynchronous worker pool for parallelising
 * independent network and file I/O tasks without flooding browser limits.
 */

export interface PoolSettledResult<R> {
  index: number;
  status: 'fulfilled' | 'rejected';
  value?: R;
  reason?: unknown;
}

/**
 * Executes an async worker over every item in `items` with at most `concurrency`
 * tasks running simultaneously, invoking `onProgress` as each item finishes.
 */
export async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
  onProgress?: (completed: number, total: number, result: PoolSettledResult<R>) => void
): Promise<PoolSettledResult<R>[]> {
  const total = items.length;
  if (total === 0) return [];

  const limit = Math.max(1, Math.min(Math.floor(concurrency) || 1, total));
  const results = new Array<PoolSettledResult<R>>(total);
  let nextIndex = 0;
  let completed = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < total) {
      const current = nextIndex++;
      let outcome: PoolSettledResult<R>;
      try {
        const value = await worker(items[current], current);
        outcome = { index: current, status: 'fulfilled', value };
      } catch (reason) {
        outcome = { index: current, status: 'rejected', reason };
      }
      results[current] = outcome;
      completed++;
      if (onProgress) {
        onProgress(completed, total, outcome);
      }
    }
  }

  const workers: Promise<void>[] = [];
  for (let i = 0; i < limit; i++) {
    workers.push(runWorker());
  }
  await Promise.all(workers);
  return results;
}
