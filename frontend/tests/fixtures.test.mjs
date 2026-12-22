// Run with "node --test tests/fixtures.test.mjs". The dashboard itself needs no Node tooling.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const mock = name => JSON.parse(readFileSync(new URL('../mock/' + name + '.json', import.meta.url)));
const today = mock('today');
const history = mock('history');
const {profile, plan} = mock('profile');
const fields = (object, names) => assert.deepEqual(Object.keys(object).sort(), names.split(' ').sort());
const total = rows => rows.reduce((amount, row) => amount + row.amount_ml, 0);

test('the today payload and the day detail agree on every sip', () => {
  fields(today, 'intake_ml goal_ml goal_breakdown has_plan next_scheduled temp_c humidity weight_ml lifted last_sip_at minutes_since_sip remind studying study_minutes sips');
  assert.deepEqual(today.sips, mock('sips'));
  assert.equal(total(today.sips), today.intake_ml);
  assert.equal(today.last_sip_at, today.sips[0].t);
  for (const [i, sip] of today.sips.entries()) {
    fields(sip, 't amount_ml');
    assert.ok(Number.isInteger(sip.amount_ml) && sip.amount_ml > 0);
    assert.ok(sip.t.startsWith(history.at(-1).date));
    if (i > 0) assert.ok(sip.t < today.sips[i-1].t);
  }
});

test('the base, heat and study adjustments sum to the displayed goal', () => {
  fields(today.goal_breakdown, 'base heat study');
  const calculated = plan.base_goal_ml + Math.max(0, today.temp_c - 26) * 100 + today.study_minutes / 60 * 250;
  assert.equal(today.goal_ml, Math.round(calculated / 50) * 50);
  assert.equal(today.goal_ml, Object.values(today.goal_breakdown).reduce((a,b) => a + b));
  assert.deepEqual([today.intake_ml, today.goal_ml], [900, 2600]);
});

test('history contains thirty consecutive Singapore dates and ends with today', () => {
  assert.equal(history.length, 30);
  for (const [i, row] of history.entries()) {
    fields(row, 'date intake_ml goal_ml');
    assert.match(row.date, /^\d{4}-\d{2}-\d{2}$/);
    if (i > 0) assert.equal(Date.parse(row.date) - Date.parse(history[i-1].date), 86400000);
    assert.ok(row.intake_ml >= 0 && row.goal_ml > 0);
  }
  assert.equal(history.at(-1).intake_ml, today.intake_ml);
  assert.equal(history.at(-1).goal_ml, today.goal_ml);
});

test('profile, plan and next drink follow section 5', () => {
  fields(mock('profile'), 'profile plan');
  fields(profile, 'weight_kg activity_level exercise_min_per_day caffeine_cups wake_time sleep_time study_hours_per_day notes');
  fields(plan, 'base_goal_ml rationale schedule tips source');
  assert.ok(['ai', 'fallback'].includes(plan.source));
  assert.ok(['sitting', 'walking', 'active'].includes(profile.activity_level));
  assert.equal(plan.tips.length, 3);
  assert.ok(plan.schedule.length >= 6 && plan.schedule.length <= 10);
  assert.equal(total(plan.schedule), plan.base_goal_ml);
  assert.equal(plan.base_goal_ml, today.goal_breakdown.base);
  let cumulative = 0;
  for (const item of plan.schedule) {
    fields(item, 'time amount_ml note');
    assert.match(item.time, /^([01]\d|2[0-3]):[0-5]\d$/);
    assert.ok(item.amount_ml >= 150 && item.amount_ml <= 400);
  }
  assert.deepEqual(plan.schedule.find(item => (cumulative += item.amount_ml) > today.intake_ml), today.next_scheduled);
});

test('the coach fixture is a single short message', () => {
  fields(mock('coach'), 'message');
  assert.ok(mock('coach').message.split(/\s+/).length < 30);
});
