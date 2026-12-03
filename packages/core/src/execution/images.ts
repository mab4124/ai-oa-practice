import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { listFilesRecursive } from '../shared/paths';
import type { RunnerProfile } from '../shared/types';
import { adapterFor } from './adapters';

/** Length of the hexadecimal content hash used as the image tag. */
export const IMAGE_TAG_LENGTH = 12;

/**
 * A hash of everything in a Docker build context (the Dockerfile and the runner scripts):
 * each file's relative path, size and bytes, in sorted order. Any change to a file, or a
 * file added or removed, gives a different hash, and so a different image tag.
 */
export function contextHash(contextDir: string): string {
  const hash = createHash('sha256');
  for (const rel of listFilesRecursive(contextDir)) {
    const data = fs.readFileSync(path.join(contextDir, ...rel.split('/')));
    hash.update(`${rel}\0${data.length}\0`);
    hash.update(data);
  }
  return hash.digest('hex').slice(0, IMAGE_TAG_LENGTH);
}

/** Resolves the image a runner profile uses. TestRunner depends only on this. */
export interface ImageResolver {
  image(profile: RunnerProfile): string;
}

/**
 * The execution images for a `docker/` assets folder. Each image is tagged with the hash
 * of its build context (`oa-practice/runner-python:3f2a9c0b1d4e`), so an image built from
 * older Dockerfiles or runner scripts is never reused: it no longer has the expected tag.
 */
export class ExecutionImages implements ImageResolver {
  constructor(readonly dockerDir: string) {}

  contextDir(profile: RunnerProfile): string {
    return path.join(this.dockerDir, adapterFor(profile).dockerContext);
  }

  /** The tag the current build context produces. Recomputed on every call (a few small files). */
  tag(profile: RunnerProfile): string {
    return contextHash(this.contextDir(profile));
  }

  image(profile: RunnerProfile): string {
    return `${adapterFor(profile).imageRepository}:${this.tag(profile)}`;
  }
}
