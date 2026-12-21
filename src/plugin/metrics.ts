import type { RunResult, Workspace } from './ports.ts';

// No request labels. Never retain handles, workspace references or provider text.
export function createMetrics() {
  const counts = {
    requests: 0, latencyMs: 0, clientErrors: 0, serverErrors: 0,
    firstComparisons: 0, firstComparisonMs: 0, repeatComparisons: 0,
    runs: 0, sources: 0, withEvidence: 0,
    outcomes: {} as Partial<Record<RunResult['sources'][number]['status'], number>>,
  };
  return {
    response(status: number, elapsed: number) {
      counts.requests++;
      counts.latencyMs += Math.max(0, Math.round(elapsed));
      if (status >= 500) counts.serverErrors++;
      else if (status >= 400) counts.clientErrors++;
    },
    run(result: RunResult) {
      counts.runs++;
      for (const { status, evidence } of result.sources) {
        counts.sources++;
        if (evidence.length) counts.withEvidence++;
        counts.outcomes[status] = (counts.outcomes[status] ?? 0) + 1;
      }
    },
    comparison(workspace: Workspace, at: number) {
      if (workspace.comparisons.length) counts.repeatComparisons++;
      else {
        counts.firstComparisons++;
        // Fixed workspace lifetime starts with the first approved execution.
        counts.firstComparisonMs += Math.max(0, at - (workspace.expiresAt - 1_800_000));
      }
    },
    snapshot: () => structuredClone(counts),
  };
}
