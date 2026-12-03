import type { DoctorReport, ExecutionResult, ChallengeVerification } from '@ai-oa-practice/core';

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;

function paint(code: string, text: string): string {
  return useColor ? `\u001b[${code}m${text}\u001b[0m` : text;
}

export const color = {
  green: (t: string) => paint('32', t),
  red: (t: string) => paint('31', t),
  yellow: (t: string) => paint('33', t),
  dim: (t: string) => paint('2', t),
  bold: (t: string) => paint('1', t),
};

export function print(line = ''): void {
  process.stdout.write(`${line}\n`);
}

export function printError(line: string): void {
  process.stderr.write(`${line}\n`);
}

/** Render rows as an aligned plain-text table. */
export function table(headers: string[], rows: string[][]): string {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length)));
  const line = (cells: string[]): string => cells.map((c, i) => c.padEnd(widths[i] ?? 0)).join('  ').trimEnd();
  return [line(headers), line(widths.map((w) => '-'.repeat(w))), ...rows.map(line)].join('\n');
}

export function printDoctor(report: DoctorReport): void {
  for (const check of report.checks) {
    const mark = check.status === 'ok' ? color.green('ok     ') : check.status === 'warning' ? color.yellow('warning') : color.red('error  ');
    print(`${mark}  ${check.label}: ${check.detail}`);
    if (check.affects) print(`         affects: ${check.affects}`);
    if (check.hint) print(`         ${color.dim(check.hint)}`);
  }
  print();
  print(`Core features:   ${report.coreReady ? color.green('ready') : color.red('not ready')}`);
  print(`Test execution:  ${report.executionReady ? color.green('ready') : color.yellow('not ready')}`);
  print(`AI tutor:        ${report.aiReady ? color.green('ready') : color.yellow('not ready (optional)')}`);
}

export function printExecutionResult(result: ExecutionResult, options: { showOutput: boolean }): void {
  if (result.status === 'infrastructure-error') {
    print(color.red('Tests could not be run.'));
    print(result.infrastructureMessage ?? '');
    return;
  }
  for (const phase of result.phases.filter((p) => !p.name.startsWith('test:'))) {
    const ok = phase.exitCode === 0;
    print(`${ok ? color.green('ok  ') : color.red('fail')}  ${phase.name} (${phase.durationMs} ms)`);
    if (!ok && phase.output) print(phase.output);
  }
  for (const suite of result.suites) {
    if (suite.name === 'evaluation') {
      print(`\nAdditional evaluation tests: ${suite.passed}/${suite.total} passed`);
      continue;
    }
    print(`\nVisible tests: ${suite.passed}/${suite.total} passed (${suite.durationMs} ms)`);
    for (const test of suite.tests) {
      const mark = test.status === 'passed' ? color.green('pass') : test.status === 'skipped' ? color.yellow('skip') : color.red(test.status === 'timeout' ? 'time' : 'fail');
      const where = test.file ? color.dim(` ${test.file}`) : '';
      print(`  ${mark}  ${test.name}${where}`);
      if (test.status !== 'passed' && test.status !== 'skipped') {
        if (test.message) print(`        ${test.message}`);
        if (options.showOutput && test.details) print(test.details.split('\n').map((l) => `        ${l}`).join('\n'));
      }
    }
    if (suite.tests.length === 0 && suite.output) print(suite.output);
  }
  const summary = `${result.status.toUpperCase()}: ${result.passed}/${result.total} tests passed in ${(result.durationMs / 1000).toFixed(1)} s`;
  print(`\n${result.status === 'passed' ? color.green(summary) : color.red(summary)}`);
  if (result.diagnostics && result.status !== 'compile-error') print(result.diagnostics);
}

export function printVerification(v: ChallengeVerification): void {
  print(`${v.ok ? color.green('VERIFIED') : color.red('FAILED  ')}  ${v.challengeId} - ${v.title}`);
  for (const check of v.checks) {
    print(`  ${check.ok ? color.green('ok  ') : color.red('fail')}  ${check.name}: ${check.detail.includes('\n') ? `\n${check.detail}` : check.detail}`);
  }
  if (v.starter) print(color.dim(`  starter:  ${v.starter.passed}/${v.starter.total} pass (${v.starter.status})`));
  if (v.solution) print(color.dim(`  solution: ${v.solution.passed}/${v.solution.total} pass (${v.solution.status})`));
}
