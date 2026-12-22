// Adapted from claude-code-timelog (Apache-2.0). See licenses/Apache-2.0.txt and THIRD_PARTY_NOTICES.md.
// The time calculation. Works on events from any tool.
//
// attention  last event in a session -> your next input
//            there, when the gap is within the limit
// window     attention, plus gaps between any two of
//            your inputs, across sessions, within it
// agent      time between agent events in a session
//
// Attention and window give each moment to one label.
// Agent time can overlap between labels.

import { claim, subtract, total, union } from './intervals.mjs';

const isHuman = (e) =>
  e.event === 'input' && e.actor === 'human' && !e.copy;
const isAgent = (e) =>
  e.event === 'agent_activity' || e.event === 'agent_end';

function buildTimeline(events, limitMs) {
  const attention = [];
  const gaps = [];
  const agent = [];
  const waits = [];
  const last = new Map();
  let lastInput = null;
  for (const e of events) {
    const prev = last.get(e.session);
    if (prev && e.t > prev.t && !e.copy) {
      const within = e.t - prev.t <= limitMs;
      if (isHuman(e)) {
        if (within) attention.push([prev.t, e.t, e]);
      } else if (isAgent(e) && prev.event !== 'agent_end') {
        (within ? agent : waits).push([prev.t, e.t, e]);
      }
    }
    if (e.event !== 'session_end') last.set(e.session, e);
    else last.delete(e.session);
    if (!isHuman(e)) continue;
    if (
      lastInput &&
      e.t > lastInput.t &&
      e.t - lastInput.t <= limitMs
    ) {
      gaps.push([lastInput.t, e.t, e]);
    }
    lastInput = e;
  }
  const owned = claim(attention);
  return {
    attention: owned,
    window: [...owned, ...subtract(gaps, union(owned))],
    agent,
    waits,
    inputs: events.filter(isHuman),
  };
}

function summarise(line) {
  const window = union(line.window);
  const agent = union(line.agent);
  const sec = (ms) => Math.round(ms / 1000);
  const autonomous = total(subtract(agent, window));
  return {
    attention_s: sec(total(line.attention)),
    window_s: sec(total(window)),
    agent_s: sec(total(agent)),
    concurrent_s: sec(total(agent) - autonomous),
    autonomous_s: sec(autonomous),
    elapsed_s: sec(total(union([...window, ...agent]))),
    inputs: line.inputs.length,
  };
}

export { buildTimeline, summarise };
