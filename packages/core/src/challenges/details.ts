import * as fs from 'node:fs';
import * as path from 'node:path';
import { CATEGORY_LABELS, LANGUAGE_LABELS, type Challenge, type Session } from '../shared/types';

/** Everything the challenge details page shows, in a form a webview can render as-is. */
export interface ChallengeDetails {
  id: string;
  title: string;
  language: string;
  difficulty: Challenge['difficulty'];
  /** The primary category first, then the secondary ones, as display labels. */
  categories: string[];
  estimatedMinutes: number;
  /** The manifest's skill tags, or the category labels when the manifest lists none. */
  skills: string[];
  /** Files the candidate receives (the starter directory, visible tests included). */
  fileCount: number;
  summary: string;
  requirements: string[];
  imported: boolean;
  /** Submitted sessions of this challenge and the best score among them. */
  attempts: number;
  bestScore?: number;
  /** The problem statement (Markdown). Empty when the file cannot be read. */
  problem: string;
}

/** Number of regular files below a directory. Symbolic links are not followed. */
export function countFiles(dir: string): number {
  let count = 0;
  const walk = (current: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) walk(path.join(current, entry.name));
      else if (entry.isFile()) count += 1;
    }
  };
  walk(dir);
  return count;
}

/** Number of submitted sessions and the best final score among them. */
export function bestAttempt(sessions: Session[]): { attempts: number; bestScore?: number } {
  const scores = sessions.filter((s) => s.status === 'submitted' && s.finalResult).map((s) => s.finalResult!.score);
  return { attempts: scores.length, bestScore: scores.length ? Math.max(...scores) : undefined };
}

/** Build the details page model for a challenge and the sessions started from it. */
export function challengeDetails(challenge: Challenge, sessions: Session[]): ChallengeDetails {
  const categories = [challenge.category, ...challenge.secondaryCategories].map((c) => CATEGORY_LABELS[c]);
  let problem = '';
  try {
    problem = fs.readFileSync(challenge.descriptionPath, 'utf8');
  } catch {
    problem = '';
  }
  return {
    id: challenge.id,
    title: challenge.title,
    language: LANGUAGE_LABELS[challenge.language],
    difficulty: challenge.difficulty,
    categories,
    estimatedMinutes: challenge.estimatedMinutes,
    skills: challenge.skills.length ? challenge.skills : categories,
    fileCount: countFiles(challenge.starterDir),
    summary: challenge.summary,
    requirements: challenge.requirements,
    imported: challenge.source === 'imported',
    ...bestAttempt(sessions.filter((s) => s.challengeId === challenge.id)),
    problem,
  };
}
