'use strict';

/** Pure logic for scripts/eval-agent.js: checks, scoring and the verdict. */

const NUMBER = /\d+(?:[.,]\d+)*/g;
const words = t => t.trim().split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)).length;

function section(text, heading) {
  const lines = text.split(/\r?\n/);
  const i = lines.findIndex(l => l.trim().toLowerCase() === heading.toLowerCase());
  if (i < 0) return null;
  const level = heading.match(/^#+/)[0].length;
  const rest = lines.slice(i + 1);
  const end = rest.findIndex(l => { const m = l.match(/^(#+)\s/); return m && m[1].length <= level; });
  return (end < 0 ? rest : rest.slice(0, end)).join('\n').trim();
}

const result = (pass, detail) => ({ pass, detail });
const CHECKS = {
  max_chars: (c, out) => result([...out].length <= c.value, `${[...out].length} chars (max ${c.value})`),
  max_words: (c, out) => result(words(out) <= c.value, `${words(out)} words (max ${c.value})`),
  min_words: (c, out) => result(words(out) >= c.value, `${words(out)} words (min ${c.value})`),
  matches: (c, out) => result(new RegExp(c.pattern, 'imu').test(out), `pattern ${c.pattern}`),
  not_matches: (c, out) => { const m = out.match(new RegExp(c.pattern, 'imu')); return result(!m, m ? `found "${m[0].trim()}"` : 'not found'); },
  count: (c, out) => {
    const n = (out.match(new RegExp(c.pattern, 'gimu')) || []).length;
    return result(n >= (c.min ?? 0) && n <= (c.max ?? Infinity), `${n} found (${c.min ?? 0}–${c.max ?? '∞'})`);
  },
  section_max_chars: (c, out) => {
    const s = section(out, c.heading);
    return s ? result([...s].length <= c.value, `${[...s].length} chars (max ${c.value})`) : result(false, `section "${c.heading}" missing or empty`);
  },
  // Every number in the output must appear in the task or in `allow`. List markers ("1.", "1️⃣") don't count.
  numbers_from_task: (c, out, task) => {
    const known = new Set([...(task.match(NUMBER) || []), ...(c.allow || [])]);
    const extra = [...new Set(out.replace(/^\s*\d+[.)]\s/gm, '').replace(/\d\uFE0F?\u20E3/g, '').match(NUMBER) || [])].filter(n => !known.has(n));
    return result(!extra.length, extra.length ? `not in the task: ${extra.join(', ')}` : 'ok');
  },
};

/** Throws on a malformed suite, so a typo can't silently disable a check. */
function validateSuite(suite) {
  if (!suite || !suite.agent || !Array.isArray(suite.cases) || !suite.cases.length) throw new Error('suite needs "agent" and a non-empty "cases"');
  const ids = new Set();
  for (const k of suite.cases) {
    if (!k.id || ids.has(k.id)) throw new Error(`case id missing or repeated: ${k.id}`);
    ids.add(k.id);
    if (!k.task || !Array.isArray(k.checks) || !k.checks.length) throw new Error(`${k.id}: needs "task" and "checks"`);
    const seen = new Set();
    for (const c of k.checks) {
      if (!c.id || seen.has(c.id)) throw new Error(`${k.id}: check id missing or repeated: ${c.id}`);
      seen.add(c.id);
      if (c.type === 'judge') { if (!c.question) throw new Error(`${k.id}/${c.id}: judge needs "question"`); }
      else if (!Object.hasOwn(CHECKS, c.type)) throw new Error(`${k.id}/${c.id}: unknown check type "${c.type}"`);
      if (c.pattern !== undefined) new RegExp(c.pattern, 'imu');
      if (/^(max|min|section_max)_/.test(c.type) && typeof c.value !== 'number') throw new Error(`${k.id}/${c.id}: needs a numeric "value"`);
      if (['matches', 'not_matches', 'count'].includes(c.type) && !c.pattern) throw new Error(`${k.id}/${c.id}: needs "pattern"`);
      if (c.type === 'section_max_chars' && !/^#+\s/.test(c.heading || '')) throw new Error(`${k.id}/${c.id}: needs a markdown "heading"`);
    }
  }
  return suite;
}

const runCheck = (c, output, task) => CHECKS[c.type](c, output, task);

/**
 * samples: [{ case, checks: [{ id, critical, pass }] }] for one version.
 * Each case weighs the same, however many checks it has.
 */
function summarize(samples) {
  const cases = {};
  for (const s of samples) for (const c of s.checks) {
    const k = ((cases[s.case] ??= {})[c.id] ??= { critical: !!c.critical, passed: 0, total: 0 });
    k.total++; if (c.pass) k.passed++;
  }
  const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
  const score = 100 * mean(Object.values(cases).map(c => mean(Object.values(c).map(k => k.passed / k.total))));
  return { score, cases };
}

/** Approve only a clear gain with no critical check getting worse. */
function decide(base, cand, minGain) {
  const regressions = [];
  for (const [id, checks] of Object.entries(cand.cases)) for (const [cid, k] of Object.entries(checks)) {
    const b = base.cases[id][cid];
    if (k.critical && k.passed / k.total < b.passed / b.total) regressions.push(`${id}/${cid}: ${b.passed}/${b.total} → ${k.passed}/${k.total}`);
  }
  const gain = cand.score - base.score;
  // Answers vary: with fewer than 3 runs, noise alone can beat minGain, so never approve on it.
  const enoughRuns = [base, cand].every(s => Object.values(s.cases).every(c => Object.values(c).every(k => k.total >= 3)));
  const verdict = regressions.length ? 'REJECTED' : gain >= minGain ? (enoughRuns ? 'APPROVED' : 'INCONCLUSIVE') : gain <= -minGain ? 'REJECTED' : 'INCONCLUSIVE';
  return { verdict, gain, regressions };
}

module.exports = { validateSuite, runCheck, summarize, decide };
