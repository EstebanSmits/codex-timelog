import { readFileSync } from 'node:fs';
import { loadConfig } from '../lib/config.mjs';
import { makeLiveEvent, appendLive } from '../lib/events.mjs';

try {
  const config = loadConfig();
  if (config.enabled) {
    const input = JSON.parse(readFileSync(0, 'utf8'));
    const event = makeLiveEvent(input, config);
    if (event) appendLive(config.directory, event);
  }
} catch {
  // Tracking must never block a Codex turn. Avoid printing payloads or paths.
  process.stderr.write('Codex Time Log could not record an event. Check local configuration and permissions.\n');
}
