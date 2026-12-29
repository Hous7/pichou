// Records film shots from the running game, one frame at a time, so slow machines give the same footage.
//   npx vite --port 5199        (in the repository root)
//   node film/capture.mjs [shot ...]
import { mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = fileURLToPath(new URL('public/shots/', import.meta.url));
const url = process.env.GAME_URL ?? 'http://localhost:5199/?debug';

/** Each shot: frames at 24 fps, whether the cockpit overlay shows, and code that runs in the page. */
const SHOTS = {
  valley: {
    frames: 60,
    setup: () => { fly(3); },
    frame: (i, t) => { step({ roll: i < 26 ? 0.75 : -0.9, pitch: 0.12, boost: i > 20 }); around(-15 + 9 * t, 2.2 + 3 * t, -21 + 12 * t, 38); },
  },
  flyby: {
    frames: 48,
    setup: () => {
      const c = game.city;
      place(c.x - 60, c.y + 46, c.z + 640, 0);
      game.flight.speed = 200;
      fly(0.7, { boost: true });
      eye = new V(c.x - 88, c.y + 30, c.z + 190);
    },
    frame: () => { step({ boost: true }); from(eye, Math.min(46, Math.max(11, 2600 / eye.distanceTo(game.flight.position)))); },
  },
  raiders: {
    frames: 48,
    setup: () => {
      fight(4, 0.2);
      // Line them up behind their leader, as they arrive.
      const lead = game.combat.raiders.find((r) => r.ace);
      const at = new V(game.city.x + 250, game.city.y + 210, game.city.z + 1300);
      game.combat.raiders.forEach((r, n) => {
        const k = r === lead ? 0 : n + 1;
        r.direction.set(-0.12, 0, -1).normalize();
        r.position.copy(at).add(new V((k % 2 ? 1 : -1) * Math.ceil(k / 2) * 21, -Math.ceil(k / 2) * 3, Math.ceil(k / 2) * 17));
        r.evade = 0;
      });
      place(at.x - 60, at.y, at.z - 1500, Math.PI);
      window.leader = lead;
    },
    frame: (i, t) => {
      step({});
      look(new V(15 - 8 * t, 3.5, -34 - 6 * t).applyQuaternion(leader.quaternion).add(leader.position), leader.position, 40);
    },
  },
  lock: {
    frames: 72,
    hud: true,
    setup: () => { fight(2, 0); for (const r of game.combat.raiders) r.hasMissile = false; hunt(() => game.combat.lock.progress >= 0.7 && range() < 600 && range() > 420 && off() < 0.12); },
    frame: (i) => { if (i === 12) game.input.trigger('missile'); chase({}); },
  },
  gun: {
    frames: 48,
    hud: true,
    setup: () => { fight(2, 0); game.chase.view = 'near'; hunt(() => range() < 330 && off() < 0.1); },
    frame: () => chase({ gun: true }),
  },
  flares: {
    frames: 48,
    setup: () => {
      fly(2);
      const f = game.flight;
      game.combat.ordnance.fireFrom(new V(30, 26, 330).applyQuaternion(f.quaternion).add(f.position), f.forward.clone().multiplyScalar(170), game.combat.player);
    },
    frame: (i, t) => { if (i === 10 || i === 18 || i === 26) game.input.trigger('flares'); step({ roll: 0.8, pitch: 0.35, boost: i > 8 }); around(8 - 14 * t, 4, -27, 44); },
  },
  away: {
    frames: 96,
    setup: () => { const c = game.city; place(c.x - 300, c.y + 120, c.z + 760, -0.32); fly(0.5); },
    frame: (i, t) => { step({ boost: i > 40, pitch: 0.12, roll: -0.12 }); around(-5 + 5 * t, 7 + 3 * t, 26 + 14 * t, 46 + 8 * t); },
  },
};

const wanted = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

async function record(name) {
  const shot = SHOTS[name];
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', (e) => console.log(name, e.message));
  await page.goto(url);
  await page.waitForFunction(() => window.game, undefined, { timeout: 60000 });
  await page.evaluate(async () => {
    const { steerToward } = await import('/src/aircraft/autopilot.ts');
    const { terrainHeight } = await import('/src/world/heightfield.ts');
    const none = { pitch: 0, roll: 0, boost: false, gun: false };
    const f = game.flight;
    const FRAME = 1 / 24;
    const V = f.position.constructor;
    const load = async () => {
      for (let i = 0; i < 3000; i++) {
        game.terrain.update(f.position, f.forward);
        await new Promise((r) => setTimeout(r, 8));
        if (game.terrain.pendingChunks === 0 && i > 20) break;
      }
    };
    const c = game.chase.camera;
    const range = () => game.combat.lock.target?.position.distanceTo(f.position) ?? Infinity;
    const off = () => (game.combat.lock.target ? game.combat.lead.clone().sub(f.position).angleTo(f.forward) : 9);
    const step = (input) => game.step(FRAME, { ...none, ...input });
    const chase = (input) => step({ ...(game.combat.lock.target ? steerToward(f, game.combat.lead, terrainHeight) : none), ...input });
    const look = (at, target, fov) => {
      c.up.set(0, 1, 0);
      c.position.copy(at);
      c.fov = fov;
      c.lookAt(target);
      c.updateProjectionMatrix();
      c.updateMatrixWorld();
    };
    Object.assign(window, {
      V, step, chase, look, range, off, eye: null,
      load,
      from: (at, fov) => look(at, f.position, fov),
      // Camera offset in the aircraft's heading frame, so it banks inside the shot.
      around: (x, y, z, fov) => look(new V(x, y, z).applyAxisAngle(new V(0, 1, 0), f.heading).add(f.position), f.position, fov),
      place: (x, y, z, heading) => { f.reset(new V(x, y, z), heading); game.effects.breakTrails(); game.chase.snap(f); },
      fly: (s, input = {}) => { for (let i = 0; i < s * 24; i++) step(input); },
      fight: (wave, wait) => {
        game.begin('mission');
        game.combat.mission.wave = wave;
        game.combat.shield = 1e6;
        for (let i = 0; i < 24 * (4.1 + wait); i++) step({});
      },
      hunt: (until) => { for (let i = 0; i < 24 * 120 && !until(); i++) chase({}); },
    });
    await load();
    step({});
    game.begin('free');
  });
  // Speed blur streaks from the nose, so it only suits cameras behind the aircraft.
  await page.evaluate((on) => { game.post.blurEnabled = on; }, Boolean(shot.hud));
  await page.evaluate(`(${shot.setup})()`);
  await page.evaluate(() => load());
  await page.addStyleTag({ content: `.help, .toast, .loading { display: none !important } ${shot.hud ? '' : '#hud { visibility: hidden }'}` });
  const folder = `${root}${name}/`;
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  let kills = await page.evaluate(() => game.combat.mission.kills);
  for (let i = 0; i < shot.frames; i++) {
    await page.evaluate(`(${shot.frame})(${i}, ${i / (shot.frames - 1)}); game.render();`);
    await page.screenshot({ path: `${folder}${String(i).padStart(3, '0')}.jpg`, type: 'jpeg', quality: 93, timeout: 60000 });
    const now = await page.evaluate(() => game.combat.mission.kills);
    if (now > kills) console.log(name, 'kill at frame', i);
    kills = now;
  }
  await page.close();
  console.log(name, shot.frames, 'frames');
}

// Two pages at a time keep a four-core machine usable.
const queue = wanted.length ? wanted : Object.keys(SHOTS);
await Promise.all([0, 1].map(async () => { for (let n; (n = queue.shift()); ) await record(n); }));
await browser.close();
