// Adapted from claude-code-timelog (Apache-2.0). See licenses/Apache-2.0.txt and THIRD_PARTY_NOTICES.md.
// Small helpers for lists of [start, end, label].

const byStart = (a, b) => a[0] - b[0] || a[1] - b[1];

function union(list) {
  const out = [];
  for (const [a, b] of [...list].sort(byStart)) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) {
      last[1] = Math.max(last[1], b);
    } else if (b > a) {
      out.push([a, b]);
    }
  }
  return out;
}

// Parts of `list` outside `cover`, which must come
// from union(). Labels are kept.
function subtract(list, cover) {
  const out = [];
  for (const [start, end, label] of list) {
    let a = start;
    // First covering interval that ends after a.
    let lo = 0;
    let hi = cover.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cover[mid][1] <= a) lo = mid + 1;
      else hi = mid;
    }
    for (; lo < cover.length && a < end; lo++) {
      const [c, d] = cover[lo];
      if (c >= end) break;
      if (c > a) out.push([a, c, label]);
      a = Math.max(a, d);
    }
    if (a < end) out.push([a, end, label]);
  }
  return out;
}

// Gives every moment to one label: the interval that
// started first keeps it.
function claim(list) {
  const out = [];
  let covered = -Infinity;
  for (const [a, b, label] of [...list].sort(byStart)) {
    const from = Math.max(a, covered);
    if (b > from) {
      out.push([from, b, label]);
      covered = b;
    }
  }
  return out;
}

const total = (list) =>
  list.reduce((sum, [a, b]) => sum + b - a, 0);

export { claim, subtract, total, union };
