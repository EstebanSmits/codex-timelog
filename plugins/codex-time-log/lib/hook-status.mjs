import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const expected = ['sessionStart', 'userPromptSubmit', 'stop', 'interrupt', 'sessionEnd'];

export function summarizeHooks(hooks) {
  const own = hooks.filter(h => typeof h.pluginId === 'string' &&
    (h.pluginId === 'codex-time-log' || h.pluginId.startsWith('codex-time-log@')));
  if (!own.length) return { state: 'not-found', warning: 'Codex Time Log hooks were not found in this Codex context. Check plugin installation and hook settings.' };
  const pending = own.filter(h => ['untrusted', 'modified'].includes(h.trustStatus));
  if (pending.length) return { state: 'needs-trust', count: pending.length,
    warning: 'Codex Time Log tracking is paused because hooks need review. Open Codex Settings > Hooks (or /hooks), review and trust the Codex Time Log hooks.' };
  if (own.some(h => !h.enabled)) return { state: 'disabled', warning: 'One or more Codex Time Log hooks are disabled. Review them in Settings > Hooks or /hooks.' };
  if (own.some(h => !['trusted', 'managed'].includes(h.trustStatus)))
    return { state: 'unknown', warning: 'Codex did not provide a recognized trust status. Check Settings > Hooks.' };
  if (expected.some(event => !own.some(h => h.eventName === event)))
    return { state: 'incomplete', warning: 'Some Codex Time Log hooks are missing. Review the plugin installation and Settings > Hooks.' };
  return { state: 'ready' };
}

// Query the local app-server without starting a thread or sending a model request.
export function probeHooks({ executable, args, timeout = 5000 } = {}) {
  if (!executable) {
    if (process.env.CODEX_APP_RUNTIME_CLI_PATH) {
      executable = process.env.CODEX_APP_RUNTIME_CLI_PATH;
      args = ['app-server', '--stdio'];
    } else if (process.platform === 'win32') {
      executable = 'cmd.exe'; args = ['/d', '/s', '/c', 'codex app-server --stdio'];
    } else { executable = 'codex'; args = ['app-server', '--stdio']; }
  }
  return new Promise(resolve => {
    let child, timer, done = false;
    const unavailable = { state: 'unavailable', warning: 'Unable to check Codex hook trust. Verify Settings > Hooks or run /hooks in Codex.' };
    function finish(result) {
      if (done) return;
      done = true; clearTimeout(timer);
      if (child) { child.stdin.destroy(); child.kill(); }
      resolve(result);
    }
    try {
      child = spawn(executable, args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
      child.on('error', () => finish(unavailable));
      child.on('exit', () => finish(unavailable));
      child.stdin.on('error', () => finish(unavailable));
      timer = setTimeout(() => finish(unavailable), timeout);
      const send = message => child.stdin.write(JSON.stringify(message) + '\n');
      const lines = createInterface({ input: child.stdout });
      lines.on('line', line => {
        if (done) return;
        let msg;
        try { msg = JSON.parse(line); } catch { return; }
        if (msg.id === 1) {
          if (msg.error) return finish(unavailable);
          send({ method: 'initialized' });
          send({ id: 2, method: 'hooks/list', params: { cwds: [process.cwd()] } });
        }
        if (msg.id === 2) {
          const entry = msg.result?.data?.[0];
          if (!entry || !Array.isArray(entry.hooks) || entry.errors?.length) return finish(unavailable);
          finish(summarizeHooks(entry.hooks));
        }
      });
      send({ id: 1, method: 'initialize', params: {
        clientInfo: { name: 'codex-time-log', version: '2.0.0' },
        capabilities: { experimentalApi: true, requestAttestation: false }
      } });
    } catch { finish(unavailable); }
  });
}
