// Frosty Coaster. All coordinates are CSS pixels in the current viewport.
(() => {
  const toggle = document.getElementById('winter-toggle');
  const canvas = document.getElementById('flurries');
  const ctx = canvas.getContext('2d');
  const root = document.documentElement;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const palette = getComputedStyle(root);
  const ice = palette.getPropertyValue('--accent-200').trim();
  const white = palette.getPropertyValue('--text-primary').trim();
  const storageKey = 'thirsty-coaster:winter';
  const random = Math.random;
  const banks = [...document.querySelectorAll('.dashboard > .panel')].map(panel => ({
    panel, depth: [], rect: null
  }));
  const flakes = [], hops = [], dust = [];
  let width, height, frame, previous = 0, stormEnd = 0;
  let enabled = true;
  try { enabled = localStorage.getItem(storageKey) !== 'off'; } catch {}
  let breeze;

  function toggleWinter(on) {
    enabled = on;
    root.classList.toggle('winter', on);
    toggle.setAttribute('aria-pressed', String(on));
    toggle.title = on ? 'Turn off Frosty Coaster' : 'Turn on Frosty Coaster';
    canvas.hidden = !on;
    cancelAnimationFrame(frame);
    hops.length = dust.length = 0;
    stormEnd = 0;
    if (on) resize();
  }
  toggle.onclick = () => {
    toggleWinter(!enabled);
    try { localStorage.setItem(storageKey, enabled ? 'on' : 'off'); } catch {}
  };

  function resize() {
    if (!enabled) return;
    width = root.clientWidth;
    height = innerHeight;
    const scale = Math.min(2, devicePixelRatio);
    canvas.width = width * scale;
    canvas.height = height * scale;
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    flakes.length = 0;
    const count = Math.min(180, Math.max(42, Math.round(width * height / 7200)));
    for (let i = 0; i < count; i++) flakes.push(flake(random() * height));
    cancelAnimationFrame(frame);
    previous = 0;
    draw(performance.now());
  }

  function flake(y) {
    const size = random();
    return {
      x: random() * width, y, phase: random() * 6.28,
      radius: size > .92 ? 3 + size * 3 : .65 + size * 1.6,
      speed: 17 + size * 33, vx: 0, vy: 0
    };
  }

  // Sample the ledge every six pixels. Small drifts are already present on arrival.
  function measure(bank, index) {
    const r = bank.rect = bank.panel.getBoundingClientRect();
    const n = Math.max(2, Math.ceil((r.width - 32) / 6));
    if (bank.depth.length === n + 1) return;
    bank.depth = Array.from({length:n + 1}, (_, i) => {
      const wave = Math.sin(i * .19 + index * 4) + .48 * Math.sin(i * .47 + index);
      return Math.max(0, 2.7 + 2.6 * wave + random() * 2);
    });
  }

  function ledge(bank, i, time) {
    const n = bank.depth.length - 1;
    const edge = Math.min(1, i / 3, (n - i) / 3);
    let lift = 0;
    for (const hop of hops) {
      const phase = (time - hop - 240 * i / n) / 460;
      if (phase > 0 && phase < 1) lift = Math.max(lift, Math.sin(phase * Math.PI) * (5 + bank.depth[i]));
    }
    return bank.rect.top - edge * (bank.depth[i] + lift);
  }

  function paintBank(bank, time) {
    const {rect:r, depth} = bank;
    if (r.top < -2 || r.top > height + 35) return;
    const left = r.left + 16, step = (r.width - 32) / (depth.length - 1);
    const gradient = ctx.createLinearGradient(0, r.top - 5, 0, r.top + 2);
    gradient.addColorStop(0, white);
    gradient.addColorStop(1, ice);
    ctx.fillStyle = gradient;
    ctx.globalAlpha = .91;
    ctx.beginPath();
    ctx.moveTo(left, r.top);
    let last = r.top;
    for (let i = 1; i < depth.length; i++) {
      const y = ledge(bank, i, time);
      ctx.quadraticCurveTo(left + step * (i - 1), last, left + step * (i - .5), (last + y) / 2);
      last = y;
    }
    ctx.lineTo(r.right - 16, r.top);
    // Little rounded overhangs along the underside of the snow.
    for (let i = depth.length - 2; i >= 0; i--) {
      const x = left + step * i;
      const y = r.top + Math.min(3, depth[i] * .38);
      ctx.quadraticCurveTo(x + step / 2, y + (i % 13 === 5 ? 4 : 0), x, y);
    }
    ctx.fill();
  }

  function crystal(x, y, radius, angle) {
    if (radius < 3) {
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(angle);
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      ctx.rotate(Math.PI / 3);
      ctx.moveTo(0,0); ctx.lineTo(0,radius);
      ctx.moveTo(-1.6,radius*.78); ctx.lineTo(0,radius*.52); ctx.lineTo(1.6,radius*.78);
    }
    ctx.stroke();
    ctx.restore();
  }

  function draw(time) {
    const still = reduced.matches;
    if (!still) frame = requestAnimationFrame(draw);
    if (previous && time - previous < 30 && !still) return;
    const dt = still ? 0 : Math.min(.05, (time - previous) / 1000);
    previous = time;
    ctx.clearRect(0,0,width,height);
    banks.forEach(measure);
    while (hops.length && time - hops[0] > 720) hops.shift();
    for (const bank of banks) paintBank(bank, time);
    ctx.fillStyle = white;
    ctx.strokeStyle = ice;
    ctx.lineWidth = 1.25;
    ctx.lineCap = 'round';
    if (breeze && time - breeze.at > 160) breeze = null;
    for (const f of flakes) {
      const before = f.y;
      if (breeze) {
        const dx = f.x - breeze.x, dy = f.y - breeze.y;
        const push = Math.max(0, 1 - Math.hypot(dx,dy) / 100);
        f.vx += dx * push * dt * 38;
        f.vy += dy * push * dt * 38;
      }
      f.vx *= Math.exp(-3 * dt);
      f.vy *= Math.exp(-3 * dt);
      f.x += (f.vx + 15 * Math.cos(f.phase + time / 1400)) * dt;
      f.y += (f.speed * (stormEnd > time ? 3 : 1) + f.vy) * dt;
      let muted = f.y < 80, settled = false;
      for (const bank of banks) {
        const {rect:r,depth} = bank;
        if (f.x < r.left || f.x > r.right) continue;
        if (f.y >= r.top && f.y <= r.bottom) muted = true;
        if (before > r.top || f.y < r.top - 34 || f.x < r.left + 16 || f.x > r.right - 16) continue;
        const i = Math.round((f.x - r.left - 16) / (r.width - 32) * (depth.length - 1));
        const y = ledge(bank, i, time);
        if (before <= y && f.y > y) {
          for (let j = Math.max(1,i-1); j <= Math.min(depth.length-2,i+1); j++) {
            depth[j] = Math.min(11, depth[j] + (j === i ? .9 : .4));
          }
          settled = true;
          break;
        }
      }
      if (settled || f.y > height + 8 || f.x < -10 || f.x > width + 10) {
        Object.assign(f, flake(settled ? random() * height : -6));
        continue;
      }
      ctx.globalAlpha = muted ? .12 : .48 + .28 * Math.sin(time / 850 + f.phase);
      crystal(f.x,f.y,f.radius,time / 1800 + f.phase);
    }
    for (let i=dust.length-1; i>=0; i--) {
      const grain = dust[i];
      const age = (time - grain.at) / 1000;
      if (age > .55) {
        dust.splice(i,1);
        continue;
      }
      const x = grain.bank.rect.left + grain.x + grain.vx * age;
      const y = grain.bank.rect.top - grain.vy * age + 270 * age * age;
      ctx.globalAlpha = .9 * (1 - age / .55);
      crystal(x, y, grain.radius, age * 4);
    }
    // Discrete grains briefly leave the ridge, then fall back under gravity.
    for (const hop of hops) {
      for (const bank of banks) {
        const {rect:r,depth} = bank;
        if (r.top < 0 || r.top > height + 70) continue;
        for (let i=2; i<depth.length-2; i+=3) {
          const u = i / (depth.length-1);
          const phase = (time - hop - 240*u) / 460;
          if (phase <= 0 || phase >= 1) continue;
          const rise = phase * (1-phase) * 4;
          ctx.globalAlpha = .95;
          crystal(r.left + 16 + (r.width-32)*u + 8*rise*Math.sin(i),
            r.top - depth[i] - rise*(21 + (i*19)%30), i%5 ? 1.9 : 5, phase*3);
        }
      }
    }
  }

  window.addEventListener('pointermove', e => {
    if (!enabled || reduced.matches) return;
    breeze = {x:e.clientX, y:e.clientY, at:performance.now()};
    for (const bank of banks) {
      const {depth,rect:r} = bank;
      const x = breeze.x - r.left;
      if (Math.abs(breeze.y - r.top) > 11 || x < 16 || x > r.width-16) continue;
      const i = Math.round((x-16) / (r.width-32) * (depth.length-1));
      if (depth[i] < 1 || dust.length >= 64) continue;
      depth[i] *= .48;
      for (let j=0; j<4; j++) {
        dust.push({bank, x, at:breeze.at, radius:1+random()*1.5,
          vx:random()*120-60, vy:75+random()*75});
      }
    }
  }, {passive:true});
  window.addEventListener('coaster-sip', e => {
    if (!enabled || reduced.matches) return;
    const now = performance.now();
    for (let i=0; i<Math.min(8,e.detail); i++) hops.push(now+i*200);
  });
  window.addEventListener('coaster-goal', () => {
    if (enabled && !reduced.matches) stormEnd = performance.now()+4000;
  });
  window.addEventListener('resize', resize);
  reduced.addEventListener('change', () => toggleWinter(enabled));
  function redrawStill() {
    if (enabled && reduced.matches) draw(performance.now());
  }
  window.addEventListener('scroll', redrawStill, {passive:true});
  const observer = new ResizeObserver(redrawStill);
  observer.observe(document.body);
  for (const bank of banks) observer.observe(bank.panel);
  toggleWinter(enabled);
})();
