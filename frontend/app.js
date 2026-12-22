const USE_MOCK = false; // Set to true for the standalone fixture demo.
const AI_TIMEOUT_MS = 40000; // Allow Flask time to return a fallback after the 30s provider timeout.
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
  } catch (error) {
    if (error.name === 'TypeError' || error.name === 'AbortError') connection(false);
    throw error;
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
    if (!changedDay && old && today.intake_ml > old.intake_ml) {
      window.dispatchEvent(new CustomEvent('coaster-sip', {
        detail: Math.max(1, today.sips.length - old.sips.length)
      }));
    }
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
let walkFrame, restartWalk, drag;
let x, y, side, direction, crossing, lastLane, lastTime, home, restUntil;
const clamp = (v, low, high) => Math.max(low, Math.min(high, v));
const board = document.querySelector('.dashboard');

// Use the padded edges of cards and the open bands between complete rows.
// The artwork occupies the middle 70% of each transparent sprite frame.
function paths() {
  const area = board.getBoundingClientRect();
  const margin = area.left;
  const size = margin >= 100 ? 112 : margin >= 52 ? 88 : margin >= 36 ? 72 : 58;
  const inset = Math.min(64, Math.max(size * .36, margin * .55));
  const left = Math.max(size * .36, area.left - margin + inset);
  const right = document.documentElement.clientWidth - left;
  const gap = parseFloat(getComputedStyle(board).rowGap);
  const min = Math.max(size / 2, area.top - gap / 2);
  const max = Math.min(innerHeight - size / 2, area.bottom + gap / 2);
  const rows = panels.map(el => el.getBoundingClientRect());
  const lanes = rows.map(r => r.top - gap / 2).concat(area.bottom + gap / 2)
    .filter(line => line >= min && line <= max &&
      rows.every(r => line <= r.top - gap / 2 + 1 || line >= r.bottom + gap / 2 - 1));
  return {left, right, min, max, lanes, size, gap};
}

function nearest(path) {
  const {left, right, min, max, lanes} = path;
  const candidates = [left, right].map(edge => ({x: edge, y: clamp(y, min, max)}));
  for (const line of lanes) candidates.push({x: clamp(x, left, right), y: line, lane: true});
  const distance = p => Math.hypot(p.x - x, p.y - y);
  return candidates.sort((a,b) => distance(a) - distance(b))[0];
}

function draw(size, sway = 0) {
  trail.style.width = size + 'px';
  trail.style.height = size * .975 + 'px';
  const px = home && !home.lane ? x : x + sway;
  const py = home && !home.lane ? y + sway : y;
  trail.style.transform = `translate3d(${px - size / 2}px,${py - size * .4875}px,0) scaleX(${side})`;
}

let impact, recovery, streakMark, wobbleStart;
// Only count actual walking time. Pauses, drags and recovery never trigger a skid.
let slip, untilSlip = 6 + Math.random() * 3, stride = 0, foot = 1;
function endSlip() {
  slip = null;
  stride = 0;
  trail.classList.remove('slipping');
}

function clearTracks() {
  document.querySelectorAll('.pip-print').forEach(mark => mark.remove());
}
window.addEventListener('scroll', clearTracks, {passive:true});
window.addEventListener('resize', clearTracks);
$('winter-toggle').addEventListener('click', clearTracks);

// Build only in full-width gaps. Anchor the snowman to the page as Pip moves on.
let snowman, building = false, untilBuild = 3;
function clearSnowman() {
  snowman?.remove();
  snowman = null;
  building = false;
  trail.classList.remove('building');
}
function buildSnowman(path, scale) {
  const area = board.getBoundingClientRect();
  const height = Math.min(path.gap - 4, scale * .64);
  snowman = $('snow-friend').content.firstElementChild.cloneNode(true);
  snowman.style.height = height + 'px';
  snowman.style.left = x - area.left - side * scale * .61 + 'px';
  snowman.style.top = crossing - area.top + height / 2 + 'px';
  snowman.style.setProperty('--face', -side);
  snowman.addEventListener('animationend', event => {
    if (event.animationName === 'snowmelt') clearSnowman();
  });
  board.append(snowman);
  building = true;
  trail.classList.add('building');
  untilBuild = 35 + Math.random() * 25;
}
function checkSnowman() {
  if (!snowman) return;
  const rect = snowman.getBoundingClientRect();
  if (panels.some(panel => {
    const box = panel.getBoundingClientRect();
    return box.top < rect.bottom && box.bottom > rect.top;
  })) clearSnowman();
}
const snowLayout = new ResizeObserver(checkSnowman);
panels.forEach(panel => snowLayout.observe(panel));
window.addEventListener('resize', clearSnowman);
$('winter-toggle').addEventListener('click', clearSnowman);
reducedMotion.addEventListener('change', clearSnowman);

function winterStep(t, dt, path) {
  if (!document.documentElement.classList.contains('winter') || reducedMotion.matches) {
    if (slip) endSlip();
    return false;
  }
  const {left,right,min,max,lanes,size} = path;
  const across = crossing !== null;
  const scale = across ? Math.min(size,88) : size;
  const dx = across ? -side : 0, dy = across ? 0 : direction;
  if (building) {
    if (lanes.includes(crossing)) return true;
    clearSnowman();
    return false;
  }
  if (slip) {
    // A reflow can move the lane during the fall. Rejoin the normal route immediately.
    if (slip.width !== right || (across ? !lanes.includes(crossing) : y < min || y > max)) {
      endSlip();
      return false;
    }
    const progress = Math.min(1, (t-slip.start) / 620);
    const distance = scale * .92 * (1 - (1-progress) ** 2);
    x = clamp(slip.x + dx * distance, left, right);
    y = clamp(slip.y + dy * distance, min, max);
    return true;
  }
  if (t < restUntil || trail.classList.contains('dizzy') || dt <= 0) return false;
  const room = across ? (dx > 0 ? right-x : x-left) : (dy > 0 ? max-y : y-min);
  untilBuild -= dt;
  if (untilBuild <= 0 && !snowman && across && lanes.includes(crossing) &&
      x > left + scale * 1.55 && x < right - scale * 1.55) {
    buildSnowman(path, scale);
    return true;
  }
  untilSlip -= dt;
  if (untilSlip <= 0 && room > scale * 1.4) {
    untilSlip = 20 + Math.random() * 16;
    slip = {start:t, x, y, width:right};
    trail.classList.add('slipping');
    return true;
  }

  stride += dt * (across ? 130 : 76);
  if (stride >= scale * .28) {
    stride %= scale * .28;
    foot *= -1;
    const mark = element('span');
    mark.className = 'pip-print';
    mark.setAttribute('aria-hidden', 'true');
    mark.style.left = x - dy * foot * scale * .065 + 'px';
    mark.style.top = y + scale * .26 + dx * foot * scale * .055 + 'px';
    mark.style.transform = `rotate(${Math.atan2(dy, dx) + foot * .18}rad) scale(${scale/75})`;
    trail.before(mark);
    mark.onanimationend = mark.onanimationcancel = () => mark.remove();
  }
  return false;
}

function stop() {
  if (building) clearSnowman();
  endSlip();
  impact?.cancel();
  clearTimeout(recovery);
  streakMark?.remove();
  trail.classList.remove('dizzy', 'sitting', 'splat', 'stuck', 'peeling');
  trail.querySelectorAll('.spray').forEach(drop => drop.remove());
  cancelAnimationFrame(walkFrame);
  clearTimeout(restartWalk);
}
function park() {
  stop();
  clearTracks();
  drag = home = null;
  trail.classList.remove('resting', 'dragging', 'flying', 'landing', 'returning');
  trail.hidden = true;
  pip.classList.remove('walking');
}

function stroll() {
  park();
  if (document.hidden || reducedMotion.matches || $('lifestyle').open ||
      !['idle', 'thirsty'].includes(pip.dataset.mood)) return;
  const path = paths();
  y = clamp(pip.getBoundingClientRect().top + pip.offsetHeight / 2, path.min, path.max);
  x = path.right;
  side = 1;
  direction = -1;
  crossing = lastLane = null;
  restUntil = 0;
  pip.classList.add('walking');
  trail.hidden = false;
  lastTime = performance.now();
  step(lastTime);
}

function step(t) {
  const dt = Math.min((t - lastTime) / 1000, .05);
  lastTime = t;
  const path = paths();
  const {left, right, min, max, lanes, size} = path;
  let sway = 0;
  if (home) {
    if (home.lane ? !lanes.includes(home.y) : ![left,right].includes(home.x) || home.y < min || home.y > max)
      home = nearest(path);
    const dx = home.x - x, dy = home.y - y;
    const dizzy = trail.classList.contains('dizzy');
    const distance = Math.hypot(dx, dy);
    const fraction = Math.min(1, dt * (dizzy ? 130 : 320) / (distance || .01));
    // Sway across the route, tapering to zero at the clear landing spot.
    if (dizzy) sway = Math.sin((t - wobbleStart) / 75) * Math.min(size * .12, distance * .25);
    side = dx > 0 ? -1 : 1;
    x += dx * fraction;
    y += dy * fraction;
    if (fraction === 1) {
      side = x < (left + right) / 2 ? -1 : 1;
      crossing = home.lane ? y : null;
      lastLane = null;
      home = null;
      restUntil = t + (trail.classList.contains('dizzy') ? 260 : 1600);
      trail.classList.replace('returning','resting');
    }
  } else if (!winterStep(t, dt, path)) {
    if (crossing !== null && !lanes.includes(crossing)) {
      side = x < (left + right) / 2 ? -1 : 1;
      crossing = null;
    }
    if (t >= restUntil) trail.classList.remove('resting');
    const advance = t >= restUntil ? dt : 0;
    if (crossing === null) {
      x = side > 0 ? right : left;
      y = clamp(y + direction * advance * 76, min, max);
      const lane = lanes.find(line => Math.abs(line - y) < 4 && line !== lastLane);
      if (lane !== undefined && advance) y = crossing = lane;
      else if ((y <= min && direction < 0) || (y >= max && direction > 0)) {
        direction *= -1;
        lastLane = null;
      }
    } else {
      x = clamp(x - side * advance * 130, left, right);
      if (x === (side > 0 ? left : right)) {
        side *= -1;
        lastLane = crossing;
        crossing = null;
      }
    }
  }
  draw(crossing !== null || home ? Math.min(size, 88) : size, sway);
  walkFrame = requestAnimationFrame(step);
}

// Estimate release velocity from the last part of the gesture only.
function samplePointer(event) {
  const samples = drag.samples;
  samples.push({x:event.clientX, y:event.clientY, t:event.timeStamp});
  while (samples.length > 2 && samples[1].t < event.timeStamp - 90) samples.shift();
}

// Squash the outer frame along the collision normal, independent of sprite rotation.
function squish(nx, ny, speed) {
  const amount = clamp(speed / 4200, .16, .43);
  const scale = a => nx ? (1-a) + ' ' + (1+a*.54) : (1+a*.54) + ' ' + (1-a);
  impact?.cancel();
  impact = trail.animate([
    {scale:scale(amount), translate:nx*amount*44 + '% ' + ny*amount*44 + '%'},
    {scale:scale(-.12), translate:'0% 0%', offset:.62},
    {scale:'1 1', translate:'0% 0%'}
  ], {duration:210, easing:'ease-out'});
}

function land(dizzy) {
  trail.classList.remove('flying', 'splat');
  trail.classList.add('landing');
  if (dizzy) trail.classList.add('dizzy');
}

function splat(size) {
  impact?.cancel();
  trail.classList.replace('flying', 'splat');
  trail.style.setProperty('--tilt', '0deg');
  const width = document.documentElement.clientWidth;
  const center = clamp(x, size * .94, width - size * .94);
  trail.style.setProperty('--pool-shift', (center - x) * side + 'px');

  // Each bead arcs out, skips once, then accelerates back into the pool.
  for (let i = 0; i < 16; i++) {
    const drop = document.createElement('span');
    drop.className = 'spray';
    drop.setAttribute('aria-hidden', 'true');
    const diameter = size * (.055 + Math.random() * .09);
    drop.style.width = diameter + 'px';
    const reach = size * (.65 + Math.random() * 2.5);
    const height = size * (.5 + Math.random() * 1.85);
    const sign = i % 2 ? 1 : -1;
    const frames = [];
    for (let j = 0; j <= 40; j++) {
      const t = j / 40;
      const u = Math.min(1, t / .65);
      const arc = Math.min(1, u * 1.5);
      const skip = Math.max(0, u * 3 - 2);
      const rise = height * (4 * arc * (1-arc) + .6 * skip * (1-skip));
      const raw = x + sign * reach * u;
      const edge = clamp(raw, diameter, width - diameter);
      const reflected = edge + (edge - raw) * .6;
      const pull = Math.pow(Math.max(0, (t-.65)/.35), 2);
      const dx = reflected + (center-reflected)*pull - x;
      frames.push({transform:'translate(' + dx*side + 'px,' + (-rise) + 'px) scale(' + (1-pull) + ')'});
    }
    trail.append(drop);
    drop.animate(frames, {duration:850 + Math.random()*240, fill:'forwards'}).onfinish = () => drop.remove();
  }
}

function stickToWall(wall, size) {
  impact?.cancel();
  side = -wall;
  trail.style.setProperty('--tilt', '0deg');
  trail.classList.replace('flying', 'stuck');
  streakMark?.remove();
  const mark = document.createElement('span');
  streakMark = mark;
  mark.className = 'pip-wet';
  mark.setAttribute('aria-hidden', 'true');
  mark.style[wall < 0 ? 'left' : 'right'] = '0';
  trail.before(mark);

  const start = performance.now();
  const contact = clamp(y, size * .55, innerHeight - size * .55);
  const distance = Math.min(210, innerHeight * .26, innerHeight - contact - size * .55);
  mark.style.top = contact - size * .23 + 'px';
  function slide(now) {
    const elapsed = now - start;
    const progress = clamp((elapsed - 420) / 2100, 0, 1);
    const peel = clamp((elapsed - 2520) / 410, 0, 1);
    const travel = distance * progress ** 1.65;
    mark.style.height = size * .42 + travel + 'px';
    if (peel && !trail.classList.contains('peeling')) {
      trail.classList.add('peeling');
      mark.animate([{opacity:.68}, {opacity:0}], {duration:1500, fill:'forwards'})
        .onfinish = () => mark.remove();
    }
    const inset = size * (.23 + .66 * peel ** 2);
    x = wall < 0 ? inset : document.documentElement.clientWidth - inset;
    y = Math.min(innerHeight - size * .5, contact + travel - size * .34 * Math.sin(Math.PI * peel));
    draw(size);
    if (peel < 1) {
      walkFrame = requestAnimationFrame(slide);
    } else {
      trail.classList.remove('stuck', 'peeling');
      land(true);
    }
  }
  slide(start);
}

function fling(vx, vy) {
  const speed = Math.hypot(vx, vy);
  const sideways = Math.abs(vx) >= 1900 && Math.abs(vx) > 1.4 * Math.abs(vy);
  const limit = Math.min(1, 2400 / speed);
  vx *= limit;
  vy *= limit;
  let spin = (Math.sign(vx) || 1) * Math.min(1050, 450 + speed * .3);
  let angle = 0, pauseUntil = 0;
  let previous = performance.now();
  trail.classList.add('flying');

  function tumble(now) {
    const dt = Math.min(.033, (now - previous) / 1000);
    previous = now;
    if (now < pauseUntil) {
      walkFrame = requestAnimationFrame(tumble);
      return;
    }
    const {size} = paths();
    const radius = size * .45;
    const right = document.documentElement.clientWidth - radius;
    const floor = innerHeight - radius;
    vy += 2350 * dt;
    x += vx * dt;
    y += vy * dt;
    angle += spin * dt;
    if ((x <= radius && vx < 0) || (x >= right && vx > 0)) {
      if (sideways && y < floor) return stickToWall(Math.sign(vx), size);
      squish(Math.sign(vx), 0, Math.abs(vx));
      pauseUntil = now + 48;
      vx *= -.72;
      spin *= -.85;
    }
    if (y <= radius && vy < 0) {
      squish(0, -1, -vy);
      pauseUntil = now + 48;
      vy *= -.65;
    }
    x = clamp(x, radius, right);
    y = clamp(y, radius, floor);
    draw(size);
    trail.style.setProperty('--tilt', (angle % 360 + 540) % 360 - 180 + 'deg');
    if (y === floor && vy > 0) {
      if (speed >= 2200) return splat(size);
      if (vy < 430) return land(speed >= 1250);
      squish(0, 1, vy);
      pauseUntil = now + 48;
      vy *= -.48;
      vx *= .68;
      spin *= .68;
    }
    walkFrame = requestAnimationFrame(tumble);
  }
  walkFrame = requestAnimationFrame(tumble);
}

function movePip(event) {
  if (!drag || event.pointerId !== drag.id) return;
  samplePointer(event);
  if (!drag.moved && Math.hypot(event.clientX-drag.startX, event.clientY-drag.startY) < 4) return;
  drag.moved = true;
  pip.classList.add('walking');
  trail.hidden = false;
  trail.classList.add('dragging');
  const size = paths().size;
  const next = clamp(event.clientX - drag.dx, size*.36, innerWidth - size*.36);
  if (Math.abs(next-x) > 1) side = next > x ? -1 : 1;
  x = next;
  y = clamp(event.clientY - drag.dy, size/2, innerHeight - size/2);
  draw(size);
}

// Give the pointer a moment to catch a moving sprite.
trail.onpointerenter = event => {
  if (event.pointerType === 'mouse' && !drag && !home && !slip) {
    restUntil = performance.now() + 1800;
    trail.classList.add('resting');
  }
};
for (const target of [pip, trail]) {
  target.onpointerdown = event => {
    if (event.button !== 0 || drag || reducedMotion.matches) return;
    stop();
    const box = target.getBoundingClientRect();
    x = box.left + box.width / 2;
    y = box.top + box.height / 2;
    side ||= 1;
    direction ||= -1;
    drag = {id:event.pointerId, startX:event.clientX, startY:event.clientY,
            dx:event.clientX-x, dy:event.clientY-y, moved:false, samples:[]};
    samplePointer(event);
    target.setPointerCapture(event.pointerId);
    event.preventDefault();
  };
  target.onpointermove = movePip;
  target.onpointerup = target.onlostpointercapture = event => {
    if (!drag || drag.id !== event.pointerId) return;
    const {moved, samples} = drag;
    const last = samples[samples.length - 1];
    const fresh = event.type === 'pointerup' && event.timeStamp - last.t < 85;
    samplePointer(event);
    const first = samples[0];
    const seconds = Math.max(.016, (event.timeStamp - first.t) / 1000);
    const vx = (event.clientX - first.x) / seconds;
    const vy = (event.clientY - first.y) / seconds;
    drag = null;
    if (!moved) return greet();
    trail.classList.remove('dragging','resting');
    trail.classList.add('returning');
    if (fresh && Math.hypot(vx, vy) >= 550) return fling(vx, vy);
    trail.style.setProperty('--tilt', '0deg');
    trail.classList.add('landing');
  };
  target.onclick = event => {
    if (!event.detail || reducedMotion.matches) greet();
  };
}

// Keep the drop point fixed until both feet settle, then measure the current layout.
trail.addEventListener('animationend', event => {
  if (event.animationName === 'pack-snow' && building) {
    building = false;
    trail.classList.remove('building');
    side *= -1;
    restUntil = 0;
    untilSlip = Math.max(3, untilSlip);
    return;
  }
  if (event.animationName === 'ice-slip') {
    endSlip();
    return;
  }
  if (event.animationName === 'pool-reform' && trail.classList.contains('splat')) return land(true);
  if (event.animationName === 'pip-land' && trail.classList.contains('landing')) {
    trail.classList.remove('landing');
    if (trail.classList.contains('dizzy')) {
      trail.classList.add('sitting');
      return;
    }
  } else if (event.animationName === 'pip-rise' && trail.classList.contains('sitting')) {
    trail.classList.remove('sitting');
    recovery = setTimeout(() => trail.classList.remove('dizzy'), 3600);
  } else return;
  home = nearest(paths());
  wobbleStart = lastTime = performance.now();
  walkFrame = requestAnimationFrame(step);
});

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

// The coach API only supplies text. Distinguish direct reminders from general tips.
let coachWarning = false, lastDrinkAt = -Infinity;
function warnsAboutWater(message) {
  const text = message.toLowerCase().replaceAll('’', "'");
  return /\b(?:warning|dehydrated|dehydration|overdue|behind (?:on |your )?(?:schedule|goal|hydration)|falling behind|low (?:water )?intake)\b/.test(text)
    || /\b(?:without (?:a )?(?:sip|water|drink)|haven't (?:had|drunk|logged|sipped)|no (?:water|sips?|drinks?) (?:yet|logged|today))\b/.test(text)
    || /\b(?:drink (?:some )?water|take a sip|hydrate) now\b/.test(text);
}

const YELLOW_AFTER_MINUTES = 60;
function updatePipMood() {
  const longWait = today.minutes_since_sip >= YELLOW_AFTER_MINUTES;
  const thirsty = longWait || !today.intake_ml || today.remind || coachWarning;
  const mood = today.lifted ? 'lifted' : today.intake_ml >= today.goal_ml ? 'happy'
    : thirsty ? 'thirsty' : 'idle';
  // Color can change while the expression stays thirsty. Keep Pip mid-stride.
  const yellow = longWait && mood === 'thirsty';
  pip.classList.toggle('parched', yellow);
  trail.classList.toggle('parched', yellow);
  if (pip.dataset.mood !== mood) {
    pip.dataset.mood = trail.dataset.mood = mood;
    pip.title = mood === 'thirsty' ? 'Pip is thirsty' : 'Say hello to Pip';
    if (!drag && !trail.classList.contains('returning')) scheduleWalk();
  }
  return mood;
}

function renderCup({ weight_ml, lifted }) {
  $('cup').classList.toggle('lifted', lifted);
  // The unloaded coaster can report zero. Keep the last waterline until set down.
  if (lifted) {
    set('cup-reading', 'Drinking…');
    return;
  }

  const measured = Number.isFinite(weight_ml) && weight_ml >= 0;
  set('cup-reading', measured ? weight_ml + ' ml' : '—');
  const level = measured ? Math.min(weight_ml / 500, 1) : 0;
  const fill = $('cup-fill');
  // Show the first reading immediately, then animate between measurements.
  fill.classList.toggle('measured', measured && Boolean(fill.style.transform));
  fill.style.transform = measured ? 'scaleY(' + level + ')' : '';
}

function renderToday(old) {
  if (old && (today.intake_ml > old.intake_ml || today.last_sip_at !== old.last_sip_at)) {
    coachWarning = false;
    lastDrinkAt = Date.now();
  }
  const mood = updatePipMood();
  if (!drag && !trail.classList.contains('returning') && old && (today.intake_ml > old.intake_ml ||
      (mood === 'happy' && old.intake_ml < old.goal_ml))) greet();

  const data = today;
  const ratio = data.intake_ml / data.goal_ml;
  const temp = data.temp_c == null ? '—' : data.temp_c + '°C';
  set('temperature', temp);
  set('humidity', data.humidity == null ? '—' : data.humidity + '%');
  renderCup(data);
  set('today-date', dayLabel(currentDay));
  $('today-date').dateTime = currentDay;
  set('intake', data.intake_ml);
  $('intake').classList.toggle('wide', data.intake_ml >= 10000);
  set('goal', data.goal_ml);
  set('percent', Math.round(ratio * 100) + '%');
  const gauge = $('gauge');
  // Keep full turns so 99% to 101% animates forward through twelve o'clock.
  gauge.style.setProperty('--intake-angle', ratio + 'turn');
  gauge.classList.toggle('empty', ratio <= 0);
  gauge.classList.toggle('complete', ratio >= 1);
  gauge.setAttribute('aria-valuemax', data.goal_ml);
  gauge.setAttribute('aria-valuenow', Math.min(data.intake_ml, data.goal_ml));
  gauge.setAttribute('aria-valuetext', data.intake_ml + ' / ' + data.goal_ml + ' ml');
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
let lastCoachMessage;
async function loadCoach() {
  if (!connected) return;
  const requestedAt = Date.now();
  try {
    const coach = await api('coach', { timeout: AI_TIMEOUT_MS });
    if (!coach.message) throw new Error('No message');
    // Flask can reuse the previous tip for 60 seconds after a drink.
    if (requestedAt < lastDrinkAt) return;
    if (requestedAt - lastDrinkAt >= 60000 || coach.message !== lastCoachMessage) {
      coachWarning = warnsAboutWater(coach.message);
      updatePipMood();
    }
    lastCoachMessage = coach.message;
    set('coach-message', lastCoachMessage);
  } catch {
    if (!lastCoachMessage) set('coach-message', 'Waiting for your coach to reconnect…');
  }
}

// Plan generation stays on the server in live mode. No API keys in the page.
let profileRequest = 0;
async function loadProfile() {
  if (form.hasAttribute('aria-busy')) return;
  const request = ++profileRequest;
  lastProfileUpdate = Date.now();
  try {
    const result = await api('profile');
    if (request !== profileRequest) return;
    const profileWasRemoved = !!plan && !result.plan;
    profile = result.profile;
    plan = result.plan;
    renderPlan();
    if ((!profileLoaded || profileWasRemoved) && !plan && !$('lifestyle').open) openProfile();
    profileLoaded = true;
  } catch {
    if (request !== profileRequest) return;
    profileLoaded = false;
    if (!plan) set('rationale', 'Your plan is unavailable. Today’s intake is still being tracked.');
  }
}
function centerNextDrink(schedule) {
  const active = schedule.querySelector('.next');
  if (active) schedule.scrollLeft = active.offsetLeft - (schedule.clientWidth - active.offsetWidth) / 2;
}
new ResizeObserver(() => centerNextDrink($('schedule'))).observe($('schedule'));

function renderPlan(reveal = false) {
  set('plan-base', plan ? number(plan.base_goal_ml) + ' ml base' : '');
  set('rationale', plan?.rationale || 'Set your usual hours to get a daily drinking schedule.');
  const schedule = $('schedule');
  const previousNext = schedule.querySelector('.next time')?.dateTime;
  const scroll = schedule.scrollLeft;
  schedule.replaceChildren();
  $('tips').replaceChildren();
  if (!plan) return;
  schedule.dataset.wake = 'Wake ' + profile.wake_time;
  schedule.dataset.sleep = 'Sleep ' + profile.sleep_time;
  schedule.setAttribute('aria-label', 'Scheduled drinks from ' + profile.wake_time + ' to ' + profile.sleep_time);
  const next = today?.next_scheduled;
  const events = plan.schedule;
  // Fill dots in order using intake. The server owns the next planned time.
  let cumulative = 0;
  for (const [i, item] of events.entries()) {
    const row = element('li');
    cumulative += item.amount_ml;
    const logged = (today?.intake_ml ?? 0) >= cumulative;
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
    if (next?.time === item.time) {
      row.setAttribute('aria-current', 'step');
      row.append(element('b', 'Next'));
    }
    if (logged) {
      const status = element('span', 'Scheduled amount covered');
      status.className = 'sr-only';
      row.append(status);
    }
    schedule.append(row);
  }
  if (reveal || previousNext !== next?.time) centerNextDrink(schedule);
  else schedule.scrollLeft = scroll;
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
  ++profileRequest; // Ignore older reads that finish during or after this save.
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
      result = await api('profile', {body: values, timeout: AI_TIMEOUT_MS});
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
  const request = ++previousSelection;
  set('selected-status', cached ? '' : 'Loading sips…');
  try {
    const sips = cached || await sipsFor(day);
    if (request !== previousSelection) return;
    selectedDay = day;
    const row = historyDays.find(item => item.date === day);
    for (const cell of $('days').children) cell.setAttribute('aria-pressed', cell.dataset.date === day);
    set('selected-date', dayLabel(day));
    set('selected-volume', number(row.intake_ml) + ' / ' + number(row.goal_ml) + ' ml');
    $('chart').hidden = true;
    $('offline-plot').hidden = true;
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
  if (document.documentElement.classList.contains('winter')) {
    window.dispatchEvent(new Event('coaster-goal'));
    return;
  }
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
