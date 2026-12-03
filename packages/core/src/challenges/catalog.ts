import * as fs from 'node:fs';
import * as path from 'node:path';
import { OaPracticeError, errorMessage } from '../shared/errors';
import type { Category, Challenge, ChallengeSource, Difficulty, Language } from '../shared/types';
import { MANIFEST_FILE, loadChallenge } from './manifest';

export interface ChallengeRoot {
  dir: string;
  source: ChallengeSource;
}

export interface ChallengeLoadError {
  manifestPath: string;
  message: string;
}

export interface ChallengeFilter {
  language?: Language;
  difficulty?: Difficulty;
  category?: Category;
}

const MAX_DISCOVERY_DEPTH = 3;

/** Find `challenge.yaml` files up to three levels below a root (e.g. python/cachebox/challenge.yaml). */
function findManifests(root: string): string[] {
  const found: string[] = [];
  const walk = (dir: string, depth: number): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    if (entries.some((e) => e.isFile() && e.name === MANIFEST_FILE)) {
      found.push(path.join(dir, MANIFEST_FILE));
      return; // A challenge bundle never contains another bundle.
    }
    if (depth >= MAX_DISCOVERY_DEPTH) return;
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.isSymbolicLink() && !entry.name.startsWith('.') && entry.name !== 'node_modules') {
        walk(path.join(dir, entry.name), depth + 1);
      }
    }
  };
  walk(root, 0);
  return found.sort();
}

/**
 * Discovers challenge bundles from the built-in collection and from the user's data
 * directory. Invalid bundles are reported, never silently used.
 */
export class ChallengeCatalog {
  private challenges = new Map<string, Challenge>();
  private loadErrors: ChallengeLoadError[] = [];
  private loaded = false;

  constructor(private readonly roots: ChallengeRoot[]) {}

  refresh(): void {
    this.challenges.clear();
    this.loadErrors = [];
    for (const root of this.roots) {
      if (!fs.existsSync(root.dir)) continue;
      for (const manifestPath of findManifests(root.dir)) {
        try {
          const challenge = loadChallenge(manifestPath, root.source);
          const existing = this.challenges.get(challenge.id);
          if (existing) {
            this.loadErrors.push({
              manifestPath,
              message: `Duplicate challenge id "${challenge.id}" (already defined by ${existing.manifestPath}).`,
            });
            continue;
          }
          this.challenges.set(challenge.id, challenge);
        } catch (error) {
          this.loadErrors.push({ manifestPath, message: errorMessage(error) });
        }
      }
    }
    this.loaded = true;
  }

  private ensureLoaded(): void {
    if (!this.loaded) this.refresh();
  }

  list(filter: ChallengeFilter = {}): Challenge[] {
    this.ensureLoaded();
    const order: Record<Difficulty, number> = { easy: 0, medium: 1, hard: 2 };
    return [...this.challenges.values()]
      .filter((c) => !filter.language || c.language === filter.language)
      .filter((c) => !filter.difficulty || c.difficulty === filter.difficulty)
      .filter((c) => !filter.category || c.category === filter.category || c.secondaryCategories.includes(filter.category))
      .sort((a, b) => a.language.localeCompare(b.language) || order[a.difficulty] - order[b.difficulty] || a.title.localeCompare(b.title));
  }

  errors(): ChallengeLoadError[] {
    this.ensureLoaded();
    return [...this.loadErrors];
  }

  find(id: string): Challenge | undefined {
    this.ensureLoaded();
    return this.challenges.get(id);
  }

  get(id: string): Challenge {
    const challenge = this.find(id);
    if (!challenge) {
      throw new OaPracticeError('CHALLENGE_NOT_FOUND', `No challenge with id "${id}".`, {
        hint: 'Run "oa-practice challenges list" to see the available challenges.',
      });
    }
    return challenge;
  }

  readDescription(id: string): string {
    return fs.readFileSync(this.get(id).descriptionPath, 'utf8');
  }
}
