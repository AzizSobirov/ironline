import { Input } from './game/input';
import { MILLI_TO_PX, TILE_PX } from './game/camera';
import { Renderer } from './game/renderer';
import { TICK_MS, World, type Command } from './sim/world';

const SEED = 20260;
const PLAYER = 0;

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

async function main(): Promise<void> {
  const renderer = await Renderer.create($('game'));
  let world = World.create(SEED);
  renderer.setWorld(world);

  // Boshlang'ich kamera: o'yinchi bazasi
  renderer.cam.zoom = window.innerWidth < 800 ? 0.8 : 1.1;
  renderer.cam.cx = 9 * TILE_PX;
  renderer.cam.cy = (world.map.h - 7) * TILE_PX;
  renderer.cam.clamp();

  // ---- lockstep'ga tayyor tuzilma: hamma harakat Command orqali, tik bo'yicha jurnalga yoziladi
  const selection = new Set<number>();
  let queue: Command[] = [];
  const cmdLog = new Map<number, Command[]>();
  let acc = 0;
  let ended = false;

  const submit = (c: Command): void => {
    queue.push(c); // tarmoq qo'shilganda: serverga yuboriladi, tik raqami bilan qaytib keladi
  };

  const alpha = (): number => Math.min(1, acc / TICK_MS);

  // ------------------------------------------------------------------ kiritish
  const input = new Input($('game'), renderer.cam, {
    click(sx, sy, additive, touch) {
      const w = renderer.cam.screenToWorld(sx, sy);
      const radius = touch ? TILE_PX * 1.3 : TILE_PX * 0.85;
      const u = renderer.pickUnit(world, w.x, w.y, radius, PLAYER, alpha());
      if (u) {
        if (additive && selection.has(u.id)) selection.delete(u.id);
        else {
          if (!additive) selection.clear();
          selection.add(u.id);
        }
        return;
      }
      if (touch && selection.size > 0) {
        orderMoveTo(w.x, w.y);
        return;
      }
      if (!additive) selection.clear();
    },
    box(x0, y0, x1, y1, additive) {
      const ids = renderer.unitsInScreenRect(world, x0, y0, x1, y1, PLAYER, alpha());
      if (!additive) selection.clear();
      for (const id of ids) selection.add(id);
    },
    boxPreview: (r) => renderer.setBox(r),
    order(sx, sy) {
      const w = renderer.cam.screenToWorld(sx, sy);
      orderMoveTo(w.x, w.y);
    },
  });

  function orderMoveTo(wx: number, wy: number): void {
    if (selection.size === 0) return;
    const maxX = world.map.w * TILE_PX;
    const maxY = world.map.h * TILE_PX;
    const x = Math.min(maxX - 1, Math.max(0, wx));
    const y = Math.min(maxY - 1, Math.max(0, wy));
    submit({ type: 'move', ids: [...selection], x: Math.round(x / MILLI_TO_PX), y: Math.round(y / MILLI_TO_PX) });
    renderer.addPing(x, y);
  }

  // ------------------------------------------------------------------- HUD
  $('btn-all').addEventListener('click', () => {
    selection.clear();
    for (const u of world.units) if (u.team === PLAYER) selection.add(u.id);
  });
  $('btn-stop').addEventListener('click', () => {
    if (selection.size) submit({ type: 'stop', ids: [...selection] });
  });
  $('btn-verify').addEventListener('click', () => {
    // Replay: boshidan, faqat buyruqlar jurnali bilan qayta o'ynab, hash'ni solishtiramiz.
    const t0 = performance.now();
    const w2 = World.create(SEED);
    const target = world.tick;
    for (let t = 0; t < target; t++) w2.step(cmdLog.get(t) ?? []);
    const ok = w2.hash() === world.hash() && w2.tick === world.tick;
    const el = $('st-verify');
    el.style.display = '';
    el.textContent = `${ok ? '✔ bir xil' : '✘ MOS EMAS'} (${target} tik, ${Math.round(performance.now() - t0)} ms)`;
    el.style.color = ok ? '#7dff9a' : '#ff7a6a';
  });

  const stUnits = $('st-units');
  const stTick = $('st-tick');
  const stHash = $('st-hash');
  const banner = $('banner');
  let hudTimer = 0;

  function updateHud(): void {
    stUnits.textContent = `Siz: ${world.teamAlive(0)}  |  Dushman: ${world.teamAlive(1)}  |  Tanlangan: ${selection.size}`;
    stTick.textContent = `tik ${world.tick}`;
    stHash.textContent = `hash ${world.hash().toString(16).padStart(8, '0')}`;
  }

  // -------------------------------------------------------------- o'yin sikli
  renderer.app.ticker.add((ticker) => {
    const dt = Math.min(ticker.deltaMS, 250);
    input.tick(dt);

    if (!ended) {
      acc += dt;
      while (acc >= TICK_MS) {
        acc -= TICK_MS;
        const cmds = queue;
        queue = [];
        if (cmds.length) cmdLog.set(world.tick, cmds);
        renderer.addEvents(world.step(cmds));

        for (const id of [...selection]) if (!world.unitById(id)) selection.delete(id);

        const mine = world.teamAlive(PLAYER);
        const theirs = world.teamAlive(1);
        if (mine === 0 || theirs === 0) {
          ended = true;
          banner.style.display = 'flex';
          banner.textContent = theirs === 0 ? "G'alaba!" : "Mag'lubiyat";
          banner.style.color = theirs === 0 ? '#9dffb0' : '#ff9a8a';
          break;
        }
      }
    }

    renderer.update(world, ended ? 1 : alpha(), selection, dt);

    hudTimer += dt;
    if (hudTimer > 200) {
      hudTimer = 0;
      updateHud();
    }
  });

  // Debug uchun konsolga ochamiz
  (window as unknown as Record<string, unknown>).__rts = { get world() { return world; }, reset: () => {
    world = World.create(SEED);
    renderer.setWorld(world);
    selection.clear();
    cmdLog.clear();
    queue = [];
    ended = false;
    acc = 0;
    banner.style.display = 'none';
  } };
}

main().catch((e) => {
  console.error(e);
  document.body.insertAdjacentHTML('beforeend', `<pre style="color:#f88;padding:12px">${String(e)}</pre>`);
});
