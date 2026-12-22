const USE_MOCK = false; // Set to true for the standalone fixture demo.
const $ = id => document.getElementById(id);
const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Singapore' });
const shortDate = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Singapore' });
const liveDay = () => dayFormat.format(new Date());
const dateAtNoon = day => new Date(day + 'T12:00:00+08:00');
const dayLabel = day => shortDate.format(dateAtNoon(day));
const timestamp = ms => new Date(ms + 8 * 3600000).toISOString().slice(0, 19);
const time = t => t.slice(11, 16);
const duration = n => n < 60 ? n + ' min' : Math.floor(n / 60) + 'h' + (n % 60 ? ' ' + n % 60 + 'm' : '');
const number = n => n.toLocaleString('en-SG');
const set = (id, value) => {
  if ($(id).textContent !== String(value)) $(id).textContent = value;
};
function element(tag, text) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  return el;
}

let today, profile, plan, currentDay, selectedDay, chart;
let historyDays = [];
let previousSelection = 0;
let reading = false;
let requestedRefresh = false;
let connected = false;
let updatingStudy = false;
let profileLoaded = false;

let lastProfileUpdate = 0;
let lastHistoryUpdate = 0;
let historyLoaded = false;
const demo = { sips: [], elapsed: 0, runningSince: null, start: Date.now() };

async function api(name, {query = '', body, timeout = 5000} = {}) {
  const url = USE_MOCK ? 'mock/' + name + '.json' : '/api/' + name + query;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, {
      cache: 'no-store', signal: controller.signal,
      ...(body !== undefined && {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      }),
    });
    if (!response.ok) throw new Error(name + ' failed');
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

// The sample clock starts four minutes after the last sample sip, in Singapore.
function demoTime() {
  return demo.clock + Date.now() - demo.start;
}
function applyDemo(data) {
  if (!demo.clock) {
    const last = data.last_sip_at || timestamp(Date.now());
    demo.clock = Date.parse(last + '+08:00') + (data.minutes_since_sip || 0) * 60000;
  }
  const active = demo.runningSince !== null;
  const elapsed = demo.elapsed + (active ? Date.now() - demo.runningSince : 0);
  const extra = Math.floor(elapsed / 60000);
  if (active || demo.elapsed) data.studying = active;
  data.study_minutes += extra;
  if (extra) {
    const breakdown = data.goal_breakdown;
    breakdown.study = 50 * Math.round(data.study_minutes * 250 / 60 / 50);
    data.goal_ml = breakdown.base + breakdown.heat + breakdown.study;
  }
  // Demonstrate an idle reminder after one minute on the sample page.
  if (!demo.sips.length && data.minutes_since_sip != null) {
    const idle = Math.floor((Date.now() - demo.start) / 60000);
    data.minutes_since_sip += idle;
    if (idle > 0) data.remind = true;
  }
  if (demo.sips.length) {
    data.sips = [...demo.sips, ...data.sips];
    data.last_sip_at = demo.sips[0].t;
    data.intake_ml += demo.sips.reduce((n, sip) => n + sip.amount_ml, 0);
    data.minutes_since_sip = Math.floor((demoTime() - Date.parse(data.last_sip_at + '+08:00')) / 60000);
    data.remind = data.minutes_since_sip >= 1;
    if (plan && data.next_scheduled) {
      let target = 0;
      data.next_scheduled = plan.schedule.find(slot => {
        target += slot.amount_ml;
        return target > data.intake_ml && slot.time >= data.next_scheduled.time;
      }) || null;
    }
  }
  return data;
}
function connection(ok) {
  connected = ok;
  $('connection').dataset.state = !ok ? 'offline' : USE_MOCK ? 'demo' : 'live';
  set('connection', !ok ? 'Reconnecting' : USE_MOCK ? 'Demo data' : 'Live');
  $('study-toggle').disabled = !ok || updatingStudy;
  $('simulate').hidden = !USE_MOCK || !today;
  $('simulate').disabled = !ok;
}
async function pollToday() {
  if (reading) {
    requestedRefresh = true;
    return;
  }
  reading = true;
  try {
    const raw = await api('today', {timeout: 1900});
    if (!raw.goal_breakdown || !Number.isFinite(raw.intake_ml) || !(raw.goal_ml > 0)) {
      throw new Error('Invalid reading');
    }
    const day = USE_MOCK ? raw.last_sip_at?.slice(0, 10) || historyDays.at(-1)?.date || liveDay() : liveDay();
    if (!Array.isArray(raw.sips)) raw.sips = await sipsFor(day);
    const changedDay = day !== currentDay;
    const old = today;
    currentDay = day;
    today = USE_MOCK ? applyDemo(raw) : raw;
    renderToday(old);
    const reconnected = !connected;
    connection(true);
    const changedTotals = old?.intake_ml !== today.intake_ml || old?.goal_ml !== today.goal_ml;
    document.documentElement.dataset.ready = 'true';
    if (changedDay || reconnected || (!historyLoaded && Date.now() - lastHistoryUpdate > 15000)) {
      loadHistory();
    } else if (changedTotals) {
      syncHistory();
    }
    const changedPlan = old?.has_plan !== today.has_plan || old?.goal_breakdown.base !== today.goal_breakdown.base;
    if (changedDay || reconnected || (!profileLoaded && Date.now() - lastProfileUpdate > 15000) ||
        (changedPlan && plan?.base_goal_ml !== today.goal_breakdown.base)) {
      loadProfile();
    }
    if (changedDay || reconnected) loadCoach();
  } catch {
    connection(false);
    if (!today) {
      set('empty', 'Waiting for the coaster to reconnect…');
      set('calendar-status', 'Waiting for history…');
    }
  } finally {
    reading = false;
    if (requestedRefresh) {
      requestedRefresh = false;
      pollToday();
    }
  }
}

// Pip reacts to changes, never to unchanged two-second polls.
const pip = $('pip');
let settle;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const trail = $('pip-trail');
const panels = [...document.querySelectorAll('.dashboard > .panel')];
let walkFrame, restartWalk;

function park() {
  cancelAnimationFrame(walkFrame);
  clearTimeout(restartWalk);
  trail.hidden = true;
  pip.classList.remove('walking');
}

function stroll() {
  park();
  if (document.hidden || reducedMotion.matches || $('lifestyle').open ||
      !['idle', 'waiting'].includes(pip.dataset.mood)) return;

  const box = pip.getBoundingClientRect();
  let y = Math.max(28, Math.min(innerHeight - 28, box.top + box.height / 2));
  let side = 1, direction = -1, crossing = null, fraction = 0, last = performance.now();
  let lastLane = null;
  pip.classList.add('walking');
  trail.hidden = false;

  function step(t) {
    const dt = Math.min((t - last) / 1000, .05);
    last = t;
    const board = document.querySelector('.dashboard').getBoundingClientRect();
    const margin = Math.min(board.left, document.documentElement.clientWidth - board.right);
    const inset = Math.min(44, Math.max(16, margin / 2));
    const left = board.left - margin + inset;
    const right = board.right + margin - inset;
    // Measure the actual rows so resizing, reminders and new sips move the path too.
    const rects = panels.map(panel => panel.getBoundingClientRect());
    const lanes = rects.map(r => r.top - 20).concat(Math.max(...rects.map(r => r.bottom)) + 20)
      .filter(line => line > 22 && line < innerHeight - 22 &&
        rects.every(r => line <= r.top - 19 || line >= r.bottom + 19));
    if (crossing !== null && !lanes.includes(crossing)) {
      // A scroll removed the path. Resume along the nearer edge.
      if (fraction > .5) side *= -1;
      crossing = null;
    }
    if (crossing === null) {
      y = Math.min(innerHeight - 24, Math.max(24, y + direction * dt * 70));
      if (y <= 24 || y >= innerHeight - 24) {
        direction *= -1;
        lastLane = null;
      }
      const lane = lanes.find(line => Math.abs(line - y) < 4 && line !== lastLane);
      if (lane !== undefined) {
        y = crossing = lane;
        fraction = 0;
      }
    }
    let x = side > 0 ? right : left;
    if (crossing !== null) {
      fraction = Math.min(1, fraction + dt / Math.max(3, (right - left) / 115));
      x -= side * fraction * (right - left);
      if (fraction === 1) {
        side *= -1;
        lastLane = crossing;
        crossing = null;
      }
    }
    const scale = crossing === null ? Math.min(1.9, Math.max(1, margin / 40)) : 1;
    trail.style.transform = `translate3d(${x - 20}px,${y - 19.5}px,0) scale(${side * scale},${scale})`;
    walkFrame = requestAnimationFrame(step);
  }
  walkFrame = requestAnimationFrame(step);
}

function scheduleWalk() {
  park();
  restartWalk = setTimeout(stroll, 2000);
}
document.addEventListener('visibilitychange', scheduleWalk);
reducedMotion.addEventListener('change', scheduleWalk);
$('lifestyle').addEventListener('close', scheduleWalk);
function greet() {
  clearTimeout(settle);
  scheduleWalk();
  pip.classList.remove('greeting');
  void pip.offsetWidth;
  pip.classList.add('greeting');
  settle = setTimeout(() => pip.classList.remove('greeting'), 1250);
}
pip.onclick = greet;
function renderToday(old) {
  const mood = today.lifted ? 'lifted' : today.intake_ml >= today.goal_ml ? 'happy'
    : today.remind ? 'waiting' : 'idle';
  if (pip.dataset.mood !== mood) {
    pip.dataset.mood = mood;
    scheduleWalk();
  }
  if (old && (today.intake_ml > old.intake_ml ||
      (mood === 'happy' && old.intake_ml < old.goal_ml))) greet();

  const data = today;
  const ratio = data.intake_ml / data.goal_ml;
  const temp = data.temp_c == null ? '—' : data.temp_c + '°C';
  set('temperature', temp);
  set('humidity', data.humidity == null ? '—' : data.humidity + '%');
  set('today-date', dayLabel(currentDay));
  $('today-date').dateTime = currentDay;
  set('intake', data.intake_ml);
  $('intake').classList.toggle('wide', data.intake_ml >= 10000);
  set('goal', data.goal_ml);
  set('percent', Math.round(ratio * 100) + '%');
  const gauge = $('gauge');
  gauge.style.setProperty('--sweep', Math.min(100, ratio * 100));
  gauge.classList.toggle('complete', ratio >= 1);
  gauge.setAttribute('aria-valuemax', data.goal_ml);
  gauge.setAttribute('aria-valuenow', Math.min(data.intake_ml, data.goal_ml));
  gauge.setAttribute('aria-valuetext', data.intake_ml + ' / ' + data.goal_ml + ' ml');
  $('marker').setAttribute('visibility', ratio > 0 && ratio < 1 ? 'visible' : 'hidden');
  $('arc').style.visibility = ratio > 0 ? 'visible' : 'hidden';
  if (ratio >= 1 && old && old.intake_ml < old.goal_ml) celebrate();

  const since = data.minutes_since_sip;
  set('last-sip', !data.last_sip_at ? 'None yet' : since === 0 ? 'Just now' : duration(since) + ' ago');
  $('last-sip').dateTime = data.last_sip_at || '';
  $('last-sip').title = data.last_sip_at ? time(data.last_sip_at) + ' SGT' : '';
  $('reminder').hidden = !data.remind;
  if (data.remind) {
    const notice = since == null ? 'No water logged yet today.' : "You haven't had water in " + since + ' min';
    const label = $('reminder').querySelector('span');
    if (label.textContent !== notice) label.textContent = notice;
  }
  const studying = data.studying;
  const toggle = $('study-toggle');
  toggle.setAttribute('aria-pressed', studying);
  toggle.querySelector('span').textContent = studying ? 'Stop Study' : 'Start Study';
  toggle.querySelector('use').setAttribute('href', 'assets/icons.svg#' + (studying ? 'stop' : 'play'));
  syncTimer(data);
  set('goal-title', data.goal_ml > data.goal_breakdown.base ? 'Why today’s goal is higher' : 'Today’s goal');
  set('goal-total', number(data.goal_ml));
  set('base-label', data.has_plan ? 'Your plan base' : 'Daily base');
  set('heat-detail', temp);
  set('study-detail', duration(data.study_minutes));
  for (const name of ['base', 'heat', 'study']) {
    const ml = data.goal_breakdown[name];
    set(name, (name === 'base' ? '' : '+') + number(ml) + ' ml');
    const segment = document.querySelector('.segments .' + name);
    segment.style.flexGrow = ml;
    segment.hidden = !ml;
  }
  if (JSON.stringify(old?.sips) !== JSON.stringify(data.sips)) {
    renderSips('sips', data.sips, old?.sips);
    $('empty').hidden = !!data.sips.length;
    set('empty', 'No sips yet. Your first drink will appear here.');
    set('sip-count', data.sips.length + (data.sips.length === 1 ? ' sip' : ' sips'));
  }
  if (plan && (old?.intake_ml !== data.intake_ml || old?.last_sip_at !== data.last_sip_at || old?.next_scheduled?.time !== data.next_scheduled?.time)) {
    renderPlan();
  }
}

function renderSips(id, sips, previous) {
  const list = document.createDocumentFragment();
  const rows = sips.slice().sort((a, b) => b.t.localeCompare(a.t));
  const added = previous ? Math.max(0, rows.length - previous.length) : 0;
  for (const [index, sip] of rows.entries()) {
    const row = $('sip-row').content.firstElementChild.cloneNode(true);
    row.querySelector('time').dateTime = sip.t;
    row.querySelector('time').textContent = time(sip.t);
    row.querySelector('strong').textContent = sip.amount_ml + ' ml';
    if (index < added) row.classList.add('new');
    list.append(row);
  }
  $(id).replaceChildren(list);
  if (added) set('announcement', rows[0].amount_ml + ' ml logged. Total ' + today.intake_ml + ' ml.');
}

$('simulate').onclick = () => {
  if (!USE_MOCK || !connected) return;
  demo.sips.unshift({ t: timestamp(demoTime()), amount_ml: 120 });
  pollToday();
};
$('study-toggle').onclick = async () => {
  updatingStudy = true;
  $('study-toggle').disabled = true;
  $('study-error').hidden = true;
  try {
    if (USE_MOCK) {
      if (demo.runningSince !== null) {
        demo.elapsed += Date.now() - demo.runningSince;
        demo.runningSince = null;
      } else demo.runningSince = Date.now();
    } else {
      const action = today.studying ? 'stop' : 'start';
      const result = await api('study/' + action, {body: {}});
      if (!result.ok) throw new Error('Study change failed');
    }
    await pollToday();
  } catch {
    set('study-error', 'Couldn’t change the study timer. Please try again.');
    $('study-error').hidden = false;
  } finally {
    updatingStudy = false;
    $('study-toggle').disabled = !connected;
  }
};
async function loadCoach() {
  if (!connected) return;
  try {
    const coach = await api('coach', { timeout: 10000 });
    if (!coach.message) throw new Error('No message');
    set('coach-message', coach.message);
  } catch {
    set('coach-message', 'Your sips still count while the coach is offline. Check the log after you put your cup down.');
  }
}

// Plan generation stays on the server in live mode. No API keys in the page.
async function loadProfile() {
  lastProfileUpdate = Date.now();
  try {
    const result = await api('profile');
    const profileWasRemoved = !!plan && !result.plan;
    profile = result.profile;
    plan = result.plan;
    renderPlan();
    if ((!profileLoaded || profileWasRemoved) && !plan && !$('lifestyle').open) openProfile();
    profileLoaded = true;
  } catch {
    profileLoaded = false;
    if (!plan) set('rationale', 'Your plan is unavailable. Today’s intake is still being tracked.');
  }
}
function renderPlan(reveal = false) {
  set('plan-base', plan ? number(plan.base_goal_ml) + ' ml base' : '');
  set('rationale', plan?.rationale || 'Set your usual hours to get a daily drinking schedule.');
  const schedule = $('schedule');
  schedule.replaceChildren();
  $('tips').replaceChildren();
  if (!plan) return;
  const next = today.next_scheduled;
  const events = plan.schedule;
  // Fill dots in order using intake. The server owns the next planned time.
  let cumulative = 0;
  for (const [i, item] of events.entries()) {
    const row = element('li');
    cumulative += item.amount_ml;
    const logged = today.intake_ml >= cumulative && next?.time !== item.time;
    row.classList.toggle('done', logged);
    row.classList.toggle('next', next?.time === item.time);
    if (reveal) {
      row.classList.add('reveal');
      row.style.animationDelay = i * 40 + 'ms';
    }
    row.title = item.note;
    const dot = element('i');
    dot.setAttribute('aria-hidden', 'true');
    const label = element('time', item.time);
    label.dateTime = item.time;
    row.append(label, dot, element('small', item.amount_ml + ' ml'));
    if (next?.time === item.time) row.append(element('b', 'Next'));
    if (logged) {
      const status = element('span', 'Scheduled amount covered');
      status.className = 'sr-only';
      row.append(status);
    }
    schedule.append(row);
  }
  for (const tip of plan.tips) {
    const row = element('li');
    const icon = $('sip-row').content.querySelector('svg').cloneNode(true);
    row.append(icon, element('span', tip));
    $('tips').append(row);
  }
}

const form = $('profile');
const fields = form.elements;
function updateInputs() {
  set('exercise-value', fields.exercise_min_per_day.value + ' min');
  set('study-value', fields.study_hours_per_day.value + ' h');
  $('minus').disabled = $('cups').valueAsNumber <= 0;
  $('plus').disabled = $('cups').valueAsNumber >= 6;
}
function openProfile() {
  form.reset();
  for (const [key, value] of Object.entries(profile || {})) {
    if (fields.namedItem(key)) fields.namedItem(key).value = value;
  }
  updateInputs();
  $('form-error').hidden = true;
  set('privacy', USE_MOCK ? 'Demo only. This loads the sample plan and does not save your answers.' :
    'Saved on the shared coaster. The server may send these details to OpenAI for coaching. Leave out sensitive information.');
  park();
  $('lifestyle').showModal();
}
$('edit').onclick = openProfile;
$('cancel').onclick = () => $('lifestyle').close();
$('minus').onclick = () => { $('cups').stepDown(); updateInputs(); };
$('plus').onclick = () => { $('cups').stepUp(); updateInputs(); };
form.oninput = updateInputs;
form.onsubmit = async event => {
  event.preventDefault();
  if (form.hasAttribute('aria-busy')) return;
  const values = Object.fromEntries(new FormData(form));
  for (const key of ['weight_kg', 'exercise_min_per_day', 'study_hours_per_day', 'caffeine_cups']) {
    values[key] = Number(values[key]);
  }
  $('form-error').hidden = true;
  $('build').disabled = true;
  document.querySelector('.fields').inert = true;
  $('build').querySelector('span').textContent = 'Designing your plan…';
  form.setAttribute('aria-busy', 'true');
  try {
    let result;
    if (USE_MOCK) {
      await new Promise(resolve => setTimeout(resolve, 2000));
      const fixture = await api('profile');
      result = fixture.plan;
      profile = fixture.profile;
    } else {
      result = await api('profile', {body: values, timeout: 15000});
    }
    if (!result || !result.base_goal_ml || !Array.isArray(result.schedule) || !Array.isArray(result.tips)) throw new Error();
    plan = result;
    if (!USE_MOCK) profile = values;
    profileLoaded = true;
    $('lifestyle').close();
    await pollToday();
    renderPlan(true);
    loadCoach();
  } catch {
    set('form-error', 'Your plan could not be saved. Check the connection and try again.');
    $('form-error').hidden = false;
  } finally {
    $('build').disabled = false;
    document.querySelector('.fields').inert = false;
    $('build').querySelector('span').textContent = 'Build my plan';
    form.removeAttribute('aria-busy');
  }
};

// The API supplies whole minutes. Keep seconds moving between readings.
let timerAnchor = 0;
let timerMinutes;
function syncTimer(data) {
  if (!data.studying) {
    timerMinutes = null;
    set('duration', duration(data.study_minutes));
    return;
  }
  if (timerMinutes !== data.study_minutes) {
    timerAnchor = Date.now();
    timerMinutes = data.study_minutes;
  }
  tick();
}
function tick() {
  if (timerMinutes == null || !connected) return;
  const seconds = timerMinutes * 60 + Math.floor((Date.now() - timerAnchor) / 1000);
  const parts = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  set('duration', parts.map(n => String(n).padStart(2, '0')).join(':'));
}

async function loadHistory() {
  lastHistoryUpdate = Date.now();
  try {
    const rows = await api('history', { query: '?days=35' });
    const first = timestamp(dateAtNoon(currentDay).getTime() - 34 * 86400000).slice(0, 10);
    historyDays = rows.filter(row => row.date >= first && row.date <= currentDay)
      .sort((a, b) => a.date.localeCompare(b.date));
    historyLoaded = true;
    set('calendar-status', '');
    syncHistory();
  } catch {
    set('calendar-status', 'History is unavailable. Reconnecting…');
    historyLoaded = false;
  }
}
function syncHistory() {
  historyDays = historyDays.filter(row => row.date !== currentDay).slice(-34);
  historyDays.push({date: currentDay, intake_ml: today.intake_ml, goal_ml: today.goal_ml});
  const dayMs = 86400000;
  const todayTime = dateAtNoon(currentDay).getTime();
  const week = historyDays.filter(row => todayTime - dateAtNoon(row.date) < 7 * dayMs);
  set('average', number(Math.round(week.reduce((sum, row) => sum + row.intake_ml, 0) / week.length)) + ' ml');
  const byAmount = week.slice().sort((a, b) => a.intake_ml - b.intake_ml);
  for (const [id, row] of [['best', byAmount.at(-1)], ['worst', byAmount[0]]]) {
    $(id).replaceChildren(element('span', number(row.intake_ml) + ' ml'), element('small', dayLabel(row.date)));
  }
  // Keep yesterday's streak visible until the current day is over.
  let streak = 0;
  let expected = todayTime;
  for (const row of historyDays.slice().reverse()) {
    if (dateAtNoon(row.date).getTime() !== expected) break;
    expected -= dayMs;
    if (row.intake_ml >= row.goal_ml) streak++;
    else if (row.date !== currentDay) break;
  }
  set('streak', streak + (streak === 1 ? ' day' : ' days'));
  renderCalendar();
  if (!selectedDay || selectedDay === currentDay || !historyDays.some(day => day.date === selectedDay)) {
    selectDay(currentDay, today.sips);
  }
}
function renderCalendar() {
  const focused = document.activeElement.dataset.date;
  const days = document.createDocumentFragment();
  for (const row of historyDays) {
    const cell = element('button', Number(row.date.slice(-2)));
    cell.type = 'button';
    cell.dataset.date = row.date;
    cell.style.gridColumn = dateAtNoon(row.date).getDay() || 7;
    const fraction = row.intake_ml / row.goal_ml;
    cell.dataset.level = fraction >= 1 ? 3 : fraction >= .75 ? 2 : fraction >= .5 ? 1 : 0;
    const label = dayLabel(row.date) + ' · ' + number(row.intake_ml) + ' / ' + number(row.goal_ml) + ' ml';
    cell.title = label;
    cell.setAttribute('aria-label', label);
    cell.setAttribute('aria-pressed', row.date === selectedDay);
    if (row.date === currentDay) cell.setAttribute('aria-current', 'date');
    cell.onclick = () => selectDay(row.date);
    days.append(cell);
  }
  $('days').replaceChildren(days);
  if (focused) $('days').querySelector('[data-date="' + focused + '"]')?.focus({preventScroll: true});
}

async function sipsFor(day) {
  const rows = await api('sips', {query: '?date=' + encodeURIComponent(day)});
  if (!USE_MOCK) return rows;
  if (day === rows[0]?.t.slice(0, 10)) return [...demo.sips, ...rows];
  // For earlier sample days, spread the history total across realistic cup readings.
  let remaining = historyDays.find(row => row.date === day)?.intake_ml || 0;
  const samples = [];
  const count = Math.ceil(remaining / 155);
  for (let i = 0; i < count; i++) {
    const slots = count - i;
    const typical = rows[i % rows.length]?.amount_ml || 150;
    const amount_ml = slots === 1 ? remaining : Math.round(remaining / slots * typical / 150);
    const hour = Math.floor(465 + 870 * i / count);
    const t = day + 'T' + [Math.floor(hour / 60), hour % 60, 0].map(n => String(n).padStart(2, '0')).join(':');
    samples.push({ t, amount_ml });
    remaining -= amount_ml;
  }
  return samples;
}
async function selectDay(day, cached) {
  selectedDay = day;
  const request = ++previousSelection;
  const row = historyDays.find(item => item.date === day);
  for (const cell of $('days').children) cell.setAttribute('aria-pressed', cell.dataset.date === day);
  set('selected-date', dayLabel(day));
  set('selected-volume', number(row.intake_ml) + ' / ' + number(row.goal_ml) + ' ml');
  set('selected-status', cached ? '' : 'Loading sips…');
  $('selected-sips').replaceChildren();
  $('chart').hidden = true;
  try {
    const sips = cached || await sipsFor(day);
    if (request !== previousSelection) return; // A slower request for an earlier selection finished last.
    set('selected-status', sips.length ? '' : 'No sips logged on this day.');
    renderSips('selected-sips', sips);
    if (sips.length) drawChart(sips);
  } catch {
    if (request === previousSelection) set('selected-status', 'Couldn’t load these sips. Select the day to retry.');
  }
}

let chartRows = [];
function drawChart(sips) {
  chartRows = sips.slice().sort((a,b) => a.t.localeCompare(b.t));
  $('chart').hidden = false;
  $('history-plot').hidden = !window.Chart;
  $('offline-plot').hidden = !!window.Chart;
  const labels = chartRows.map(sip => time(sip.t));
  const values = chartRows.map(sip => sip.amount_ml);
  if (!window.Chart) {
    const max = Math.max(...values);
    const bars = chartRows.map((sip, index) => {
      const column = element('div');
      column.title = time(sip.t) + ' · ' + sip.amount_ml + ' ml';
      column.style.setProperty('--level', 100 * sip.amount_ml / max + '%');
      column.append(element('i'));
      if (index % Math.ceil(values.length / 4) === 0) column.append(element('span', labels[index]));
      return column;
    });
    $('offline-plot').replaceChildren(...bars);
    return;
  }
  const style = getComputedStyle(document.documentElement);
  const color = name => style.getPropertyValue('--' + name).trim();
  const ticks = {color: color('text-secondary'), font: {family: 'Inter', size: 12}};
  chart?.destroy();
  chart = new Chart($('history-plot'), {
    type: 'bar',
    data: { labels, datasets: [{data: values, label: 'ml', backgroundColor: color('chart-1'), borderRadius: 4, maxBarThickness: 32}] },
    options: {
      animation: false, maintainAspectRatio: false, responsive: true,
      plugins: {legend: {display: false}, tooltip: {callbacks: {label: ctx => ctx.raw + ' ml'}}},
      scales: {
        x: {ticks: {...ticks, maxTicksLimit: 5, maxRotation: 0}, grid: {display: false}},
        y: {beginAtZero: true, ticks: {...ticks, maxTicksLimit: 4}, grid: {color: color('separator-border')}},
      },
    },
  });
}
// Draw lightweight bars immediately. A slow script must not hold up the demo.
window.addEventListener('load', () => {
  const library = document.createElement('script');
  library.src = 'assets/chart.umd.min.js';
  library.onload = () => {
    if (!$('chart').hidden) drawChart(chartRows);
  };
  document.head.append(library);
});

let celebratedDay;
function celebrate() {
  if (celebratedDay === currentDay || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  celebratedDay = currentDay;
  const snow = element('div');
  snow.className = 'snow';
  snow.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 72; i++) {
    const flake = element('i');
    flake.style.left = Math.random() * 100 + '%';
    flake.style.animationDelay = Math.random() * .9 + 's';
    flake.style.animationDuration = (2 + Math.random()) + 's';
    snow.append(flake);
  }
  document.body.append(snow);
  setTimeout(() => snow.remove(), 4000);
}

// The fine lines behind the tip echo the surface of the water.
for (let i = 0; i < 14; i++) {
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M 150 158 Q 310 ' + (68 + i * 6) + ' 420 ' + (112 + i * 3) +
    ' T 625 ' + (12 + i * 6));
  path.setAttribute('opacity', .48 - i * .022);
  document.querySelector('.ripples').append(path);
}
pollToday();
setInterval(pollToday, 2000);
setInterval(loadCoach, 60000);
setInterval(tick, 1000);
