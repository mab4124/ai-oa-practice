import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { adapterFor, type ExecutionResult, type TestCaseResult } from '@ai-oa-practice/core';
import type { Host } from './host';

/** Find the line that defines a test so failures can be shown in the editor. */
function locate(fileText: string, name: string): vscode.Range | undefined {
  const leaf = name.split(/::| > /).pop() ?? name;
  const lines = fileText.split('\n');
  const needles = [`def ${leaf}(`, `'${leaf}'`, `"${leaf}"`, `RJ_TEST(${leaf})`, `\`${leaf}\``];
  for (let i = 0; i < lines.length; i++) {
    if (needles.some((n) => lines[i]!.includes(n))) return new vscode.Range(i, 0, i, lines[i]!.length);
  }
  return undefined;
}

/**
 * Native Test Explorer integration.
 *
 * Test *files* are discovered from the challenge's visible test directory. Individual test
 * cases appear after the first run, because they are only known once the language's test
 * runner has executed inside the sandbox. Running a single case runs its whole file -
 * the sandboxed runners select tests per file.
 */
export class OaPracticeTesting implements vscode.Disposable {
  readonly controller = vscode.tests.createTestController('oa-practice', 'AI OA Practice');
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly host: Host,
    private readonly runTests: (files: string[] | undefined, token: vscode.CancellationToken) => Promise<ExecutionResult | undefined>,
  ) {
    this.controller.resolveHandler = async () => this.discover();
    this.controller.refreshHandler = async () => this.discover();
    this.controller.createRunProfile('Run in AI OA Practice sandbox', vscode.TestRunProfileKind.Run, (request, token) => this.run(request, token), true);
    this.disposables.push(this.controller, host.onDidChangeSession(() => this.discover()), host.onDidRecordResults(() => this.applyLatest()));
    this.discover();
  }

  private fileItem(relFile: string): vscode.TestItem {
    const session = this.host.currentSession!;
    const existing = this.controller.items.get(relFile);
    if (existing) return existing;
    const item = this.controller.createTestItem(relFile, relFile, vscode.Uri.file(path.join(session.workspacePath, relFile)));
    this.controller.items.add(item);
    return item;
  }

  discover(): void {
    const session = this.host.currentSession;
    const challenge = session ? this.host.core.challengeFor(session) : undefined;
    if (!session || !challenge || !this.host.core.sessions.workspaceExists(session)) {
      this.controller.items.replace([]);
      return;
    }
    const files = adapterFor(challenge.runner.profile).discoverTests(session.workspacePath, challenge.visibleTestsRelDir);
    for (const [id] of this.controller.items) if (!files.includes(id)) this.controller.items.delete(id);
    for (const file of files) this.fileItem(file);
    this.applyLatest();
  }

  /** Populate case-level items from the latest recorded run. */
  private applyLatest(): void {
    const session = this.host.currentSession;
    if (!session) return;
    const latest = this.host.core.latestVisibleResult(session.id);
    for (const test of latest?.suites.find((s) => s.name === 'visible')?.tests ?? []) this.caseItem(test);
  }

  private caseItem(test: TestCaseResult): vscode.TestItem | undefined {
    const session = this.host.currentSession;
    if (!session || !test.file) return undefined;
    const parent = this.fileItem(test.file);
    let item = parent.children.get(test.id);
    if (!item) {
      const uri = vscode.Uri.file(path.join(session.workspacePath, test.file));
      item = this.controller.createTestItem(test.id, test.name, uri);
      try {
        item.range = locate(fs.readFileSync(uri.fsPath, 'utf8'), test.name);
      } catch {
        // The file may have been removed since.
      }
      parent.children.add(item);
    }
    return item;
  }

  private async run(request: vscode.TestRunRequest, token: vscode.CancellationToken): Promise<void> {
    const session = this.host.currentSession;
    if (!session) {
      void vscode.window.showWarningMessage('Open a AI OA Practice session to run its tests.');
      return;
    }
    const files = request.include ? [...new Set(request.include.map((item) => (item.parent ? item.parent.id : item.id)))] : undefined;
    const run = this.controller.createTestRun(request, 'AI OA Practice', true);
    const queued: vscode.TestItem[] = [];
    this.controller.items.forEach((fileItem) => {
      if (files && !files.includes(fileItem.id)) return;
      run.enqueued(fileItem);
      queued.push(fileItem);
      fileItem.children.forEach((child) => run.enqueued(child));
    });
    for (const item of queued) run.started(item);
    try {
      const result = await this.runTests(files, token);
      if (!result) {
        for (const item of queued) run.skipped(item);
        return;
      }
      run.appendOutput(`${result.phases.map((p) => `--- ${p.name} (exit ${p.exitCode}) ---\r\n${p.output.replace(/\n/g, '\r\n')}`).join('\r\n')}\r\n`);
      if (result.status === 'infrastructure-error' || result.status === 'compile-error') {
        const message = new vscode.TestMessage(result.status === 'compile-error' ? `Compilation failed:\n${result.diagnostics}` : (result.infrastructureMessage ?? 'The tests could not run.'));
        for (const item of queued) run.errored(item, message);
        return;
      }
      const seenFiles = new Set<string>();
      for (const test of result.suites.find((s) => s.name === 'visible')?.tests ?? []) {
        const item = this.caseItem(test);
        if (!item) continue;
        seenFiles.add(test.file!);
        if (test.status === 'passed') run.passed(item, test.durationMs);
        else if (test.status === 'skipped' || test.status === 'not-run') run.skipped(item);
        else {
          const message = new vscode.TestMessage(`${test.message ?? test.status}${test.details ? `\n\n${test.details}` : ''}`);
          if (item.uri && item.range) message.location = new vscode.Location(item.uri, item.range);
          run.failed(item, message, test.durationMs);
        }
      }
      for (const item of queued) {
        const cases: vscode.TestItem[] = [];
        item.children.forEach((c) => cases.push(c));
        if (!seenFiles.has(item.id)) run.errored(item, new vscode.TestMessage('This test file reported no results (it may have crashed or failed to import).'));
        else if (cases.length === 0) run.passed(item);
      }
    } finally {
      run.end();
    }
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}
