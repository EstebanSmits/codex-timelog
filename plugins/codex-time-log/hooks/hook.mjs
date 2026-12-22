import { readFileSync } from 'node:fs';
import { loadConfig } from '../lib/config.mjs';
import { makeLiveEvents, appendLive } from '../lib/events.mjs';

try {
  const config = loadConfig();
  if (config.enabled) {
    const input = JSON.parse(readFileSync(0, 'utf8'));
    for (const event of makeLiveEvents(input, config)) appendLive(config.directory, event);
  }
} catch {
  process.stderr.write('Codex Time Log could not record an event. Check local configuration and permissions.\n');
}
