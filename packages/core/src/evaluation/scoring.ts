import type { ExecutionResult, QualityCheck, SuiteResult } from '../execution/results';
import type { ScoringWeights } from '../shared/types';
import type { IntegrityReport } from './staging';

export type CategoryId = 'functional' | 'edge-cases' | 'code-quality';

export interface CategoryScore {
  id: CategoryId;
  label: string;
  /** Configured weight (0-100). */
  weight: number;
  /** False when nothing in this category actually ran; it is then excluded from the score. */
  ran: boolean;
  passed: number;
  total: number;
  /** passed / total, 0-1. Undefined when the category did not run. */
  ratio?: number;
  /** Contribution to the final score after re-normalising the weights of categories that ran. */
  points?: number;
  note?: string;
}

export interface ScoreBreakdown {
  /** 0-100, rounded to one decimal. */
  score: number;
  categories: CategoryScore[];
  /** All tests passed, the code compiled, and every quality check that ran passed. */
  passed: boolean;
}

function suiteCounts(suite: SuiteResult | undefined): { passed: number; total: number; completed: boolean } {
  if (!suite) return { passed: 0, total: 0, completed: false };
  // Skipped tests count neither for nor against the candidate.
  const total = suite.tests.filter((t) => t.status !== 'skipped').length;
  return { passed: suite.passed, total, completed: suite.status === 'passed' || suite.status === 'failed' };
}

/**
 * Deterministic scoring. Functional correctness comes from the visible tests, edge cases
 * and regressions from the evaluation tests, and code quality from objective checks
 * (compilation, syntax, lint, warnings, repository integrity). No language model is
 * involved, and checks that did not run never earn or lose points.
 */
export function scoreSubmission(result: ExecutionResult, integrity: IntegrityReport, weights: ScoringWeights): ScoreBreakdown {
  const compileFailed = result.compilation === 'failed' || result.compilation === 'timeout';
  const visible = suiteCounts(result.suites.find((s) => s.name === 'visible'));
  const evaluation = suiteCounts(result.suites.find((s) => s.name === 'evaluation'));

  const testCategory = (id: CategoryId, label: string, weight: number, counts: { passed: number; total: number; completed: boolean }): CategoryScore => {
    if (compileFailed) {
      // The tests exist but could not run because the code does not build: that is a
      // real result (zero), not a missing check.
      return { id, label, weight, ran: true, passed: 0, total: counts.total, ratio: 0, note: 'The code did not compile, so no tests could run.' };
    }
    if (counts.total === 0) {
      return counts.completed
        ? { id, label, weight, ran: false, passed: 0, total: 0, note: 'No tests in this category.' }
        : { id, label, weight, ran: true, passed: 0, total: 0, ratio: 0, note: 'The test run crashed or timed out before reporting results.' };
    }
    return {
      id,
      label,
      weight,
      ran: true,
      passed: counts.passed,
      total: counts.total,
      ratio: counts.passed / counts.total,
      note: counts.completed ? undefined : 'The test run did not finish; tests that never reported are not counted.',
    };
  };

  const integrityCheck: QualityCheck = {
    id: 'integrity',
    label: 'Protected files (tests, build configuration) left unchanged',
    status: integrity.modified.length + integrity.missing.length === 0 ? 'passed' : 'failed',
    detail:
      integrity.modified.length + integrity.missing.length === 0
        ? undefined
        : `Restored for evaluation: ${[...integrity.modified, ...integrity.missing].join(', ')}`,
  };
  const checks = [...result.qualityChecks, integrityCheck].filter((c) => c.status !== 'not-run');
  const quality: CategoryScore = {
    id: 'code-quality',
    label: 'Code quality',
    weight: weights.codeQuality,
    ran: checks.length > 0,
    passed: checks.filter((c) => c.status === 'passed').length,
    total: checks.length,
    ratio: checks.length > 0 ? checks.filter((c) => c.status === 'passed').length / checks.length : undefined,
  };

  const categories: CategoryScore[] = [
    testCategory('functional', 'Functional correctness', weights.functional, visible),
    testCategory('edge-cases', 'Edge cases and regression', weights.edgeCases, evaluation),
    quality,
  ];

  const ranWeight = categories.filter((c) => c.ran).reduce((sum, c) => sum + c.weight, 0);
  let score = 0;
  for (const category of categories) {
    if (!category.ran || ranWeight === 0) continue;
    category.points = Math.round(((category.weight / ranWeight) * (category.ratio ?? 0) * 100) * 10) / 10;
    score += (category.weight / ranWeight) * (category.ratio ?? 0) * 100;
  }

  const allTestsPassed = !compileFailed && visible.total > 0 && visible.passed === visible.total && evaluation.passed === evaluation.total && result.status === 'passed';
  return {
    score: Math.round(score * 10) / 10,
    categories,
    passed: allTestsPassed && checks.every((c) => c.status === 'passed'),
  };
}
