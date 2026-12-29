// Records the race shots of the Grand Prix film from the running game, one frame at a time.
//   npx vite --port 5199        (in the repository root)
//   node film/capture-race.mjs [shot ...]
//   PREVIEW=1 node film/capture-race.mjs [shot ...]     only the middle frame of each
//   node film/capture-race.mjs --decals OUT.png     saves the sticker sheet for blender/car_film.py
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = fileURLToPath(new URL('public/shots/race/', import.meta.url));
const url = process.env.GAME_URL ?? 'http://localhost:5199/race.html?debug';

const SHOTS = {
  grid: {
    frames: 48,
    setup: () => { game.begin(); drive(3.5); },
    // Back over the grid from the last row to the first.
    frame: (i, t) => { step(); rig(3.2 - 1.2 * t, 3.4 + 2.2 * t, 22 - 26 * t, 0, 0.3, -10 - 26 * t, 46); },
  },
  suspension: {
    frames: 60,
    // Weave on and off the long kerb in front of the medina, so the left wheels climb and drop.
    setup: () => { solo(2868, 30); game.steerTo = (s) => -5.35 - 0.8 * Math.sin((s - 2868) / 5.2); drive(0.7); },
    frame: (i, t) => { step(); rig(-0.5 - 0.35 * t, 0.86, -3.75, -0.62, 0.32, -1.7, 44); },
  },
  mirror: {
    frames: 48,
    setup: () => { solo(START + 40, 46); drive(1); },
    frame: (i, t) => { step(); rig(-2.7 + 0.3 * t, 1.02, -2.2 + 1.7 * t, -0.35, 0.5, -0.1 + 0.5 * t, 46); },
  },
  brake: {
    frames: 48,
    setup: () => { solo(braking() - 52, 72); drive(0.4); },
    frame: (i, t) => { step(); rig(2.5 - 0.5 * t, 0.75, 4.9, 0.25, 0.42, 1.6, 40); },
  },
  blur: {
    frames: 48,
    setup: () => { solo(START - 130, 68, 14); drive(0.6); },
    frame: (i, t) => { step(); rig(-6.6, 0.95, 1.2 - 2.4 * t, 0, 0.5, 0, 38); },
  },
  tone: {
    frames: 48,
    both: true,
    setup: () => { solo(START + 20, 62, 16); drive(0.5); },
    frame: (i, t) => { step(); rig(0.9 - 0.6 * t, 0.85, 6.2, -0.2, 0.9, -4, 48); },
  },
  away: {
    frames: 96,
    setup: () => { solo(START + 150, 60, 13); drive(0.6); },
    frame: (i, t) => { step(); rig(-1.5 + 1.5 * t, 1.5 + 5.5 * t * t, 6.4 + 7 * t, 0, 1.0 + 1.2 * t, -6, 46 + 8 * t); },
  },
};

const args = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

async function open() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', (e) => console.log(e.message));
  await page.goto(url);
  await page.waitForFunction(() => window.game, undefined, { timeout: 60000 });
  return page;
}

async function record(name) {
  const shot = SHOTS[name];
  const page = await open();
  await page.evaluate(async () => {
    const { autopilot } = await import('/src/race/autopilot.ts');
    const { pursuitSteer } = await import('/src/race/CarPhysics.ts');
    const { circuit, START_S } = await import('/src/race/circuit.ts');
    for (let i = 0; i < 6000 && !game.ready; i++) {
      game.step(1 / 60);
      await new Promise((r) => setTimeout(r, 8));
    }
    const { car } = game;
    const c = game.race.camera;
    const V = c.position.constructor;
    const input = () => {
      const d = autopilot(car, 0.86);
      if (game.steerTo) d.steer = Math.max(-1, Math.min(1, pursuitSteer(car, game.steerTo(car.place.s + 7 + car.forward * 0.3)) / car.lock));
      return d;
    };
    const step = () => game.step(1 / 24, input());
    Object.assign(window, {
      circuit, step, START: START_S,
      drive: (s) => { for (let i = 0; i < s * 24; i++) step(); },
      /** Where the ideal lap loses the most speed. */
      braking: () => {
        let best = 0, at = 0;
        for (let i = 0; i < circuit.count; i++) {
          const drop = circuit.speed[i] - circuit.speed[circuit.wrap(i + 20)];
          if (drop > best) { best = drop; at = i; }
        }
        return (at / circuit.count) * circuit.length;
      },
      /** Puts your car on the racing line. Rivals follow `gap` metres apart ahead, or stay out of the shot. */
      solo: (s, speed, gap = 0) => {
        game.begin();
        for (let i = 0; i < 60 * 12 && game.director.phase !== 'racing'; i++) game.step(1 / 60, { throttle: 0, brake: 0, steer: 0, ers: false, drs: false });
        car.reset(s, circuit.at(s).line);
        car.forward = speed;
        car.gear = 6;
        game.director.player.lastS = car.place.s;
        game.rivals.forEach((r, i) => { r.reset(gap ? s + gap * (i + 0.9) : s + 900 + i * 60, 0); r.speed = speed; });
        game.springs.forEach((x) => x.reset());
        game.effects.clear();
      },
      rig: (x, y, z, tx, ty, tz, fov) => {
        const { group } = game.models[0];
        group.updateMatrixWorld(true);
        c.up.set(0, 1, 0);
        c.position.copy(group.localToWorld(new V(x, y, z)));
        c.fov = fov;
        c.lookAt(group.localToWorld(new V(tx, ty, tz)));
        c.updateProjectionMatrix();
        c.updateMatrixWorld(true);
      },
    });
    game.look.motion.shutter = 1 / 44;
  });
  await page.evaluate(`(${shot.setup})()`);
  // Photograph the stretch of street this shot drives through.
  await page.evaluate(() => {
    game.probes.taken = 0;
    for (let i = 0; i < 3; i++) game.render();
    game.probes.taken = 99;
  });
  await page.addStyleTag({ content: '#hud { visibility: hidden }' });
  const passes = shot.both ? [name, `${name}-raw`] : [name];
  for (const p of passes) {
    rmSync(`${root}${p}/`, { recursive: true, force: true });
    mkdirSync(`${root}${p}/`, { recursive: true });
  }
  await page.evaluate(`(${shot.frame})(0, 0); game.render();`);
  const middle = shot.frames >> 1;
  for (let i = process.env.PREVIEW ? middle : 0; i < (process.env.PREVIEW ? middle + 1 : shot.frames); i++) {
    if (process.env.PREVIEW) await page.evaluate(`for (let k = 0; k < ${middle}; k++) (${shot.frame})(k, k / ${shot.frames - 1}); game.render();`);
    await page.evaluate(`(${shot.frame})(${i}, ${i / (shot.frames - 1)}); game.render();`);
    const file = `${String(i).padStart(3, '0')}.jpg`;
    await page.screenshot({ path: `${root}${name}/${file}`, type: 'jpeg', quality: 93, timeout: 60000 });
    if (!shot.both) continue;
    // The same light without the tone curve: everything above 1 clips.
    await page.evaluate(() => {
      const m = game.post.grade.material;
      window.curve ??= m.fragmentShader;
      m.fragmentShader = window.curve.replace('aces(hdr * uExposure)', 'clamp(hdr, 0.0, 1.0)');
      m.needsUpdate = true;
      game.post.draw(game.post.grade, null);
      m.fragmentShader = window.curve;
      m.needsUpdate = true;
    });
    await page.screenshot({ path: `${root}${name}-raw/${file}`, type: 'jpeg', quality: 93, timeout: 60000 });
  }
  await page.close();
  console.log(name, shot.frames, 'frames');
}

if (args[0] === '--decals') {
  const page = await open();
  const png = await page.evaluate(() => game.grid.decals[0].mesh.material.map.image.toDataURL('image/png'));
  // Blender reads one car's row, so cut out the first.
  const row = await page.evaluate(async (src) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: 1024, height: 192 });
    c.getContext('2d').drawImage(img, 0, 0);
    return c.toDataURL('image/png');
  }, png);
  writeFileSync(args[1], Buffer.from(row.split(',')[1], 'base64'));
} else {
  // Two pages at a time keep a four-core machine usable.
  const queue = args.length ? args : Object.keys(SHOTS);
  await Promise.all([0, 1].map(async () => { for (let n; (n = queue.shift()); ) await record(n); }));
}
await browser.close();
