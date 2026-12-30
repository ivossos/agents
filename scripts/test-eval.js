'use strict';
const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { spawnSync } = require('child_process');
const { validateSuite, runCheck, summarize, decide } = require('./lib/eval-core');

const ROOT = path.join(__dirname, '..');
const pass = (c, out, task = '') => runCheck(c, out, task).pass;

test('numbers_from_task flags invented numbers and ignores list markers', () => {
  const c = { type: 'numbers_from_task', allow: ['500'] };
  assert.ok(pass(c, '1️⃣ Mapeamento\n2️⃣ Câmbio'));
  assert.ok(pass(c, '1. R$ 128,4 milhões\n2. diferença de 500 mil', 'R$ 128,4 milhões'));
  assert.ok(!pass(c, 'economia de 73%', 'R$ 128,4 milhões'));
});
test('section_max_chars measures only its own section and fails when missing', () => {
  const c = { type: 'section_max_chars', heading: '## X', value: 5 };
  assert.ok(pass(c, '## LinkedIn\nmuito longo\n## X\ncurto'));
  assert.ok(!pass(c, '## X\nlongo demais'));
  assert.ok(!pass(c, 'sem seções'));
});
test('lengths and counts', () => {
  assert.ok(pass({ type: 'max_chars', value: 3 }, 'ação'.slice(0, 3)));
  assert.ok(!pass({ type: 'max_words', value: 2 }, 'um dois três'));
  assert.ok(pass({ type: 'count', pattern: '#\\p{L}+', min: 2, max: 2 }, '#EPM #Orçamento'));
});
test('every committed suite is valid and names an existing agent', () => {
  const ids = new Set(require('./lib/agent-parser').loadAgents(ROOT).map(a => a.id));
  const dir = path.join(ROOT, 'evals', 'cases');
  for (const f of fs.readdirSync(dir)) {
    const s = validateSuite(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
    assert.ok(ids.has(s.agent)); assert.equal(f, `${s.agent}.json`);
  }
});
test('a misspelled check type is an error', () => {
  assert.throws(() => validateSuite({ agent: 'a', cases: [{ id: 'k', task: 't', checks: [{ id: 'c', type: 'max_char', value: 1 }] }] }), /unknown check type/);
});

const sum = (crit, other, runs = 3) => summarize([...Array(runs).keys()].map(i => ({ case: 'k', checks: [{ id: 'crit', critical: true, pass: i < crit }, { id: 'other', pass: i < other }] })));
test('verdicts', () => {
  assert.equal(decide(sum(3, 0), sum(3, 3), 3).verdict, 'APPROVED');
  assert.equal(decide(sum(3, 3), sum(3, 0), 3).verdict, 'REJECTED');
  assert.equal(decide(sum(3, 2), sum(3, 2), 3).verdict, 'INCONCLUSIVE');
  const d = decide(sum(3, 0), sum(2, 3), 3); // big gain, but a critical check got worse
  assert.equal(d.verdict, 'REJECTED'); assert.equal(d.regressions.length, 1);
  assert.equal(decide(sum(1, 0, 1), sum(1, 1, 1), 3).verdict, 'INCONCLUSIVE'); // too few runs to approve
});

test('a failing CLI exits 2, never a verdict', () => {
  const r = spawnSync(process.execPath, [path.join(__dirname, 'eval-agent.js'), 'content-creator', '--measure', '--runs', '1'], { env: { ...process.env, CLAUDE_BIN: path.join(os.tmpdir(), 'no-such-claude') }, encoding: 'utf8' });
  assert.equal(r.status, 2); assert.match(r.stderr, /Evaluation failed/); assert.doesNotMatch(r.stdout, /Score/);
});
