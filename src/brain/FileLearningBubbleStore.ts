import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { LearningBubble, LearningBubbleStore } from './LearningBubbleRegistry';

type LegacyLearningBubble = LearningBubble & { synapse_ids?: string[] };

function normalizeBubble(value: unknown): LearningBubble {
  const legacy = value as LegacyLearningBubble;
  const { synapse_ids: _legacySynapseIds, ...current } = legacy;
  return { ...current, tether_ids: legacy.tether_ids ?? legacy.synapse_ids ?? [] };
}

/** Local file persistence. This is not the live Neon registry. */
export class FileLearningBubbleStore implements LearningBubbleStore {
  constructor(private readonly directory: string) {
    mkdirSync(directory, { recursive: true });
  }

  get(id: string): LearningBubble | undefined {
    try {
      return normalizeBubble(JSON.parse(readFileSync(this.file(id), 'utf8')));
    } catch {
      return undefined;
    }
  }

  put(bubble: LearningBubble): void {
    const target = this.file(bubble.bubble_id);
    const temporary = `${target}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify(bubble));
    renameSync(temporary, target);
  }

  list(): LearningBubble[] {
    return readdirSync(this.directory)
      .filter((name) => name.endsWith('.json'))
      .map((name) => normalizeBubble(JSON.parse(readFileSync(path.join(this.directory, name), 'utf8'))));
  }

  private file(id: string): string {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('Learning Bubble id is not a UUID.');
    return path.join(this.directory, `${id}.json`);
  }
}
