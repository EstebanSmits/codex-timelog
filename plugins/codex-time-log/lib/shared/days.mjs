// Adapted from claude-code-timelog (Apache-2.0). See licenses/Apache-2.0.txt and THIRD_PARTY_NOTICES.md.
// Calendar days in the configured time zone.

const QUARTER = 900000;

// Every zone offset is a multiple of 15 minutes, so a
// day can only change on a quarter hour.
function dayKeeper(timeZone) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const cache = new Map();
  const dayOf = (t) => {
    const slot = Math.floor(t / QUARTER);
    if (!cache.has(slot)) {
      cache.set(slot, fmt.format(slot * QUARTER));
    }
    return cache.get(slot);
  };
  // Cuts one interval at each local midnight.
  const split = ([start, end, label]) => {
    const out = [];
    let a = start;
    let day = dayOf(a);
    let t = (Math.floor(a / QUARTER) + 1) * QUARTER;
    for (; t < end; t += QUARTER) {
      if (dayOf(t) !== day) {
        out.push([a, t, label, day]);
        a = t;
        day = dayOf(t);
      }
    }
    out.push([a, end, label, day]);
    return out;
  };
  return { dayOf, split };
}

function shiftDay(day, n) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function isDay(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !isNaN(d) && d.toISOString().startsWith(s);
}

// Monday of the week holding `day`.
function weekStart(day) {
  const d = new Date(`${day}T00:00:00Z`).getUTCDay();
  return shiftDay(day, -((d + 6) % 7));
}

export { dayKeeper, isDay, shiftDay, weekStart };
