import * as vscode from 'vscode';
import { CATEGORY_LABELS, LANGUAGE_LABELS, type Category, type Challenge, type ChallengeFilter, type Difficulty, type Language } from '@ai-oa-practice/core';
import type { Host } from '../host';

type Node = { type: 'language'; language: Language; count: number } | { type: 'challenge'; challenge: Challenge } | { type: 'error'; message: string; path: string };

const FILTER_KEY = 'oaPractice.challengeFilter';
const DIFFICULTY_ICON: Record<Difficulty, string> = { easy: 'circle-large-outline', medium: 'circle-large-filled', hard: 'flame' };

/** Native tree of challenges, grouped by language, with persistent filters. */
export class ChallengeTreeProvider implements vscode.TreeDataProvider<Node> {
  private readonly emitter = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;

  constructor(private readonly host: Host) {
    void this.updateFilterContext();
  }

  get filter(): ChallengeFilter {
    return this.host.context.globalState.get<ChallengeFilter>(FILTER_KEY) ?? {};
  }

  async setFilter(filter: ChallengeFilter): Promise<void> {
    await this.host.context.globalState.update(FILTER_KEY, filter);
    await this.updateFilterContext();
    this.refresh();
  }

  private async updateFilterContext(): Promise<void> {
    const f = this.filter;
    await vscode.commands.executeCommand('setContext', 'oaPractice.filtersActive', Boolean(f.language || f.difficulty || f.category));
  }

  refresh(reload = false): void {
    if (reload) this.host.core.catalog.refresh();
    this.emitter.fire(undefined);
  }

  getChildren(node?: Node): Node[] {
    const catalog = this.host.core.catalog;
    if (!node) {
      const challenges = catalog.list(this.filter);
      const languages = [...new Set(challenges.map((c) => c.language))];
      const groups: Node[] = languages.map((language) => ({ type: 'language', language, count: challenges.filter((c) => c.language === language).length }));
      for (const error of catalog.errors()) groups.push({ type: 'error', message: error.message, path: error.manifestPath });
      return groups;
    }
    if (node.type === 'language') {
      return catalog.list({ ...this.filter, language: node.language }).map((challenge) => ({ type: 'challenge', challenge }));
    }
    return [];
  }

  getTreeItem(node: Node): vscode.TreeItem {
    if (node.type === 'language') {
      const item = new vscode.TreeItem(LANGUAGE_LABELS[node.language], vscode.TreeItemCollapsibleState.Expanded);
      item.description = `${node.count}`;
      item.iconPath = new vscode.ThemeIcon('symbol-namespace');
      return item;
    }
    if (node.type === 'error') {
      const item = new vscode.TreeItem('Invalid challenge bundle', vscode.TreeItemCollapsibleState.None);
      item.description = node.path;
      item.tooltip = node.message;
      item.iconPath = new vscode.ThemeIcon('warning');
      return item;
    }
    const c = node.challenge;
    const item = new vscode.TreeItem(c.title, vscode.TreeItemCollapsibleState.None);
    item.id = `challenge:${c.id}`;
    item.contextValue = 'challenge';
    item.description = `${c.difficulty} · ${CATEGORY_LABELS[c.category]} · ~${c.estimatedMinutes} min${c.source === 'imported' ? ' · imported' : ''}`;
    const tooltip = new vscode.MarkdownString(undefined, true);
    tooltip.appendMarkdown(`**${c.title}**\n\n`);
    tooltip.appendMarkdown(`${LANGUAGE_LABELS[c.language]} · ${c.difficulty} · ${[c.category, ...c.secondaryCategories].map((x) => CATEGORY_LABELS[x]).join(', ')} · about ${c.estimatedMinutes} minutes\n\n`);
    tooltip.appendText(c.summary);
    item.tooltip = tooltip;
    item.iconPath = new vscode.ThemeIcon(DIFFICULTY_ICON[c.difficulty]);
    item.command = { command: 'oaPractice.showChallengeDetails', title: 'Show Challenge Details', arguments: [node] };
    return item;
  }
}

/** Accept either a tree node, a challenge id, or nothing (then ask). */
export async function pickChallenge(host: Host, arg: unknown): Promise<Challenge | undefined> {
  if (arg && typeof arg === 'object' && 'challenge' in arg) return (arg as { challenge: Challenge }).challenge;
  if (typeof arg === 'string') return host.core.catalog.get(arg);
  const picked = await vscode.window.showQuickPick(
    host.core.catalog.list().map((c) => ({ label: c.title, description: `${LANGUAGE_LABELS[c.language]} · ${c.difficulty}`, detail: c.summary, challenge: c })),
    { placeHolder: 'Choose a challenge', matchOnDetail: true },
  );
  return picked?.challenge;
}

export async function promptFilter(provider: ChallengeTreeProvider): Promise<void> {
  const current = provider.filter;
  const kind = await vscode.window.showQuickPick(
    [
      { label: 'Language', description: current.language ? LANGUAGE_LABELS[current.language] : 'any', key: 'language' as const },
      { label: 'Difficulty', description: current.difficulty ?? 'any', key: 'difficulty' as const },
      { label: 'Category', description: current.category ? CATEGORY_LABELS[current.category] : 'any', key: 'category' as const },
    ],
    { placeHolder: 'Filter challenges by...' },
  );
  if (!kind) return;
  let value: string | undefined;
  if (kind.key === 'language') {
    value = (await vscode.window.showQuickPick([{ label: 'Any', value: '' }, ...Object.entries(LANGUAGE_LABELS).map(([v, label]) => ({ label, value: v }))]))?.value;
  } else if (kind.key === 'difficulty') {
    value = (await vscode.window.showQuickPick([{ label: 'Any', value: '' }, ...['easy', 'medium', 'hard'].map((v) => ({ label: v, value: v }))]))?.value;
  } else {
    value = (await vscode.window.showQuickPick([{ label: 'Any', value: '' }, ...Object.entries(CATEGORY_LABELS).map(([v, label]) => ({ label, value: v }))]))?.value;
  }
  if (value === undefined) return;
  const next: ChallengeFilter = { ...current };
  if (kind.key === 'language') next.language = (value || undefined) as Language | undefined;
  if (kind.key === 'difficulty') next.difficulty = (value || undefined) as Difficulty | undefined;
  if (kind.key === 'category') next.category = (value || undefined) as Category | undefined;
  await provider.setFilter(next);
}
