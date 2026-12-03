import * as vscode from 'vscode';
import { DOCKER_DOWNLOAD_URL, doctorProblems, type DoctorFixAction, type DoctorProblem, type DoctorReport } from '@ai-oa-practice/core';

const SHOW_ALL = 'Show All Problems';

/** Perform one doctor fix. "Retry" runs the doctor again, which reports anything still wrong. */
export async function runDoctorFix(action: DoctorFixAction): Promise<void> {
  switch (action) {
    case 'open-docker-download':
      await vscode.env.openExternal(vscode.Uri.parse(DOCKER_DOWNLOAD_URL));
      return;
    case 'retry':
      await vscode.commands.executeCommand('oaPractice.doctor');
      return;
    case 'build-images':
      await vscode.commands.executeCommand('oaPractice.buildImages');
      return;
    case 'open-ollama-guide':
      await vscode.commands.executeCommand('oaPractice.ollamaSetup');
      return;
    case 'select-model':
      await vscode.commands.executeCommand('oaPractice.selectModel');
      return;
  }
}

function sentence(text: string): string {
  const trimmed = text.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/**
 * A notification for the doctor's result. The first problem's fixes are buttons; with
 * more than one problem, "Show All Problems" opens a quick pick of every problem. The
 * returned promise settles when the notification is answered or dismissed.
 */
export async function notifyDoctorProblems(report: DoctorReport): Promise<void> {
  const problems = doctorProblems(report);
  if (problems.length === 0) {
    void vscode.window.showInformationMessage('AI OA Practice: every dependency check passed.');
    return;
  }
  const [first] = problems as [DoctorProblem, ...DoctorProblem[]];
  const summary = `${first.check.label}: ${sentence(first.check.detail)}${first.check.hint ? ` ${sentence(first.check.hint)}` : ''}`;
  const message =
    problems.length === 1 ? `AI OA Practice: ${summary}` : `AI OA Practice found ${problems.length} setup problems. ${summary}`;
  const buttons = first.fixes.map((fix) => fix.label);
  if (problems.length > 1) buttons.push(SHOW_ALL);
  const show = problems.some((p) => p.check.status === 'error') ? vscode.window.showErrorMessage : vscode.window.showWarningMessage;
  const choice = await show(message, ...buttons);
  if (choice === SHOW_ALL) {
    await pickDoctorProblem(problems);
    return;
  }
  const fix = first.fixes.find((f) => f.label === choice);
  if (fix) await runDoctorFix(fix.action);
}

interface FixItem extends vscode.QuickPickItem {
  action?: DoctorFixAction;
}

const FIX_ICONS: Record<DoctorFixAction, string> = {
  'open-docker-download': '$(link-external)',
  retry: '$(refresh)',
  'build-images': '$(package)',
  'open-ollama-guide': '$(book)',
  'select-model': '$(hubot)',
};

/** Quick pick items: one separator per problem, followed by one item per fix. */
export function doctorProblemItems(problems: DoctorProblem[]): FixItem[] {
  const items: FixItem[] = [];
  for (const { check, fixes } of problems) {
    items.push({ label: `${check.status === 'error' ? 'Problem' : 'Warning'}: ${check.label}`, kind: vscode.QuickPickItemKind.Separator });
    for (const fix of fixes) {
      items.push({
        label: `${FIX_ICONS[fix.action]} ${fix.label}`,
        description: check.detail,
        detail: check.hint,
        action: fix.action,
      });
    }
  }
  return items;
}

/** Let the user pick a fix from every problem; runs the chosen fix. */
export async function pickDoctorProblem(problems: DoctorProblem[]): Promise<void> {
  if (problems.length === 0) {
    void vscode.window.showInformationMessage('AI OA Practice: every dependency check passed.');
    return;
  }
  const picked = await vscode.window.showQuickPick(doctorProblemItems(problems), {
    title: `AI OA Practice setup problems (${problems.length})`,
    placeHolder: 'Choose a fix',
    matchOnDescription: true,
    matchOnDetail: true,
  });
  if (picked?.action) await runDoctorFix(picked.action);
}
