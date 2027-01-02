// The fixed moments that scripts/rounds/shoot.mjs photographs. `stageScenes` runs in the page and leaves window.S behind.
/** Name of a scene and what it shows. The name is the scene type of a vote: none may lose. */
export const SCENES = {
  'snow-walk': 'the courtyard, nobody near, the hero on his way',
  'snow-fight': 'a fight of the bot in the courtyard',
  'crypt-walk': 'the nave and its side rooms, nobody near',
  'crypt-fight': 'a fight of the bot in the crypt',
  'hall-walk': 'an undervault from a seed, nobody near',
  'inlay': 'an undervault from a seed, he walks by a slab, a medallion or a grate that lies in the snow',
  'hall-fight': 'a fight of the bot in an undervault',
  'frost-fight': 'the same in the crypt with the second hero',
  arena: 'the sunken choir, empty',
  cantor: 'Osmund in his choir, the bot fights him',
  wright: 'Wystan in his yard, the bot fights him',
  pack: 'a pack around the hero, who strikes with the basic attack',
  core: 'the core skill at its blow, in a pack',
  ultimate: 'the ultimate at its blow, in a pack',
  nail: 'the Last Nail ends an elite in a pack; odd seeds the first hero, even ones the second',
  answer: 'a blow goes through an evade in a pack, and the hero answers it (film it): 1 and 2 with the basic attack, 3 and 4 with the core skill; odd seeds the first hero, even ones the second',
  fallen: 'the hero walks up to his own dead; odd seeds the first hero in the crypt, even ones the second in the snow',
  chilled: 'nine bodies around the hero: a third as they are, a third chilled, a third frozen; odd seeds in the crypt, even ones in the snow; from 3 on the second hero',
  frost: 'the second hero in a pack: odd seeds the ice out of the floor, even ones the shell of shards round him',
  flight: 'the shots of the second hero on their way into a pack (film it): 1 and 2 one bolt, 3 and 4 the three of the last cast, 5 to 8 the star; odd seeds in the crypt, even ones in the snow',
  blast: 'fire has just struck the ground in a pack, and the next warning lies over it: 1 and 4 a falling stone, 2 and 5 a heavy blow, 3 and 6 lightning; odd seeds on snow, even ones in the crypt',
  hands: 'the hero nearer than the game ever shows him, for what his hands do; odd seeds the first hero, even ones the second: 1 and 2 he stands, 3 and 4 he runs, 5 and 6 the basic attack, 7 and 8 the core skill, 9 to 15 he stands with each of the other weapons',
  stride: 'the hero starts to run on open snow and runs on, seen whole and from near (film it, 16x50): odd seeds the first hero, even ones the second; 1 and 2 away to one side, and every two seeds on an eighth of a turn further; 17 and 18 he runs and then stops, 19 to 25 he runs with each of the other weapons, as in `hands`, from 27 on again as from 1 on, in other places',
  warned: 'an enemy has announced a blow, halfway to it: 1 and 2 the cone of Osmund, 3 and 4 that of Wystan, 5 and 6 that of a hauler on snow, 7 and 8 in the crypt; 9 a circle and 10 a lane of Osmund, 11 a lane of Wystan, to compare',
  cracks: 'the floor a moment after a heavy blow: 1 and 2 the bell of Osmund in his choir, 3 and 4 his chains, 5 and 6 the lid of Wystan; 7 the bell on snow, 8 in the crypt, 9 and 10 the nails of the first hero; 11 the bell in the crypt from its first moment on (film it)',
  life: 'globes of life and a flask lie in a pack: odd seeds in the crypt, even ones in the snow; 3 and 4 with a red warning beside them, 5 and 6 near enough to see what they are, 7 and 8 the hero is hurt and they come to him (film it); from 9 on as 1 and 2',
  candles: 'three candles stand in the ring of a vigil: odd seeds in the snow, even ones in the crypt; 1 and 2 he looks at them, 3 and 4 he stands by one and it is half his, 5 and 6 he has just taken it (film it)',
  lights: 'grave lights in an undervault: 1 and 2 five of them follow him, 3 and 4 he stands at the basin and chooses, 5 and 6 they lie on the water, 7 and 8 in a fight; odd seeds the first hero, even ones the second',
  hidden: 'something large stands between the camera and the hero: 1 to 4 haulers, 5 Osmund, 6 Wystan, 7 and 8 he walks past one (film it); odd seeds the first hero, even ones the second',
};

export async function stageScenes() {
  const load = (m) => import(`/src/game/${m}.ts`);
  const [ids, enemies, nav, rng, bot, { LOOKS }, { U }] = await Promise.all(['core/ids', 'sim/enemies', 'sim/nav', 'core/rng', 'sim/bot', 'core/looks', 'render/uniforms'].map(load));
  const { rng: chance } = await load('vfx/shared');
  const { hazardSpec, spawnHazard } = await load('sim/hazards');
  const { damageHero } = await load('sim/combat');
  const { dropGlobe, dropPotion } = await load('sim/loot');
  const { offerCandles } = await load('sim/candles');
  const { setWisps } = await load('sim/wisps');
  const { EnemyType, EnemyState, Life, Slot, Tier, ClassId } = ids;
  const game = window.__game;
  const { views } = game;
  const { stage, vfx, decals } = views;
  const { renderer, cam } = stage;
  renderer.setAnimationLoop(null);
  // In the settings and not on the stage: every change of a setting puts "auto" back, and then the long steps of this script
  // look like a slow machine and the pictures get softer, the second one of a pair more than the first.
  game.setSettings({ damageNumbers: true, quality: 'high' });

  const draw = stage.render.bind(stage);
  let owed = 0;
  // Views run every frame, and only a picture that is kept is drawn.
  stage.render = (dt) => { owed += dt; U.time.value += dt; };
  const render = () => { renderer.updateFrame(owed); draw(owed); owed = 0; };

  const dice = (seed) => {
    let s = 20251 + seed * 7919;
    Math.random = () => {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  let w, h, e, level;
  const born = structuredClone(game.profile);
  /** A new world and a new hero every time: broken urns, experience and open gates of the last scene would show. */
  const enter = async (run, seed) => {
    dice(seed);
    Object.assign(game.profile, structuredClone(born));
    await game.startRun(run);
    game.openPanel(null);
    w = game.world; h = w.hero; e = w.enemies; level = w.level;
  };
  /** This hero, and in his own clothes: the class alone leaves him in those of the other, as no player ever sees him. */
  const be = (classId) => {
    h.classId = game.profile.classId = classId;
    views.wear(game.profile.equipped[classId]);
  };
  /** Everything as if the page had just opened: the clock at 0, no lights of old blows, no marks, nobody there. */
  const reset = (seed) => {
    dice(seed);
    game.autopilot = null;
    game.frozen = false;
    cam.wantZoom = 1;
    for (let i = 0; i < e.cap; i++) if (e.life[i]) enemies.freeEnemy(w, i);
    w.boss = -1;
    for (const pool of [w.hazards, w.projectiles, w.loot]) { pool.active.fill(0); pool.used = 0; }
    w.director.groupState.fill(3);
    w.director.groupNext.fill(0);
    w.director.breather = Infinity;
    w.events.clear();
    vfx.clear();
    decals.clear();
    // Sparks and marks throw dice of their own. Left alone they fall differently in the two films of a pair.
    chance.reseed(700 + seed);
    decals.rng.reseed(900 + seed);
    views.hud.text.clear();
    views.hud.text.serial = 0;
    for (const f of stage.lights.flashes) { f.t = 1e6; f.peak = 0; }
    owed = 0;
    draw(-U.time.value);
    U.time.value = 0;
    U.windShift.value.set(0, 0, 0);
    w.time = 0;
    w.rng = new rng.Rng(700 + seed);
    w.debug.god = true;
    h.hp = w.stats.maxHp;
    h.resource = w.stats.maxResource;
    h.cooldown.fill(0);
    h.buffs.fill(0);
    h.state = 0;
  };
  const still = (n = 1, dt = 1 / 30) => { for (let i = 0; i < n; i++) { views.frame(w, 1, dt, 1, false); w.events.clear(); } };
  const play = (n = 1, dt = 1 / 60) => { for (let i = 0; i < n; i++) game.advance(dt); };

  const cellAt = (x, z) => {
    const cx = Math.floor((x - level.originX) * 2);
    const cz = Math.floor((z - level.originZ) * 2);
    return cx < 0 || cz < 0 || cx >= level.w || cz >= level.h ? -1 : cz * level.w + cx;
  };
  const moodAt = (x, z) => level.zones[level.zone[cellAt(x, z)]]?.mood ?? 'crypt';
  const visit = (x, z, yaw = 0) => {
    const at = { x, z };
    nav.nearestOpen(w.nav, x, z, h.radius, at);
    window.__sim.placeHero(w, at.x, at.z, yaw);
    still(1, 0.26);
    cam.snap(h.x, h.z);
    stage.setMood(moodAt(h.x, h.z), 0);
    still(12);
    for (let i = 0; i < 3; i++) { still(10); render(); }
  };
  const foe = (type, dx, dz, tier = Tier.Normal) => {
    const i = enemies.spawnEnemy(w, type, h.x + dx, h.z + dz, tier, 0, -1, false);
    e.state[i] = EnemyState.Chase;
    e.yaw[i] = e.pyaw[i] = Math.atan2(-dx, -dz);
    return i;
  };
  const near = (r) => { let n = 0; for (let i = 0; i < e.cap; i++) if (e.life[i] === Life.Alive && Math.hypot(e.x[i] - h.x, e.z[i] - h.z) < r) n++; return n; };
  const fights = (mood) => level.spawns.filter((s) => moodAt(s.x, s.z) === mood);
  const pickOf = (all, seed) => all[((seed * 5 + 1) * 7) % all.length];

  /** All but the two that they begin with; odd places for the first hero, even ones for the second. */
  const WEAPONS = ['flail_censer', 'orb_umbral', 'warhammer', 'scythe_choir', 'falchion', 'mace_nail', 'mace_nail'];
  /** The hero walks for a moment, so that he is seen in the pose the player sees most. */
  const walk = (seed) => {
    const a = seed * 2.4;
    game.autopilot = (_, out) => Object.assign(out, { moveX: Math.sin(a), moveZ: Math.cos(a), aimX: h.x + Math.sin(a), aimZ: h.z + Math.cos(a), held: 0, pressed: 0, clickMove: false, stand: false, hoverEnemy: -1, hoverLoot: -1, hoverStation: -1, interact: false });
    play(36);
  };
  /** The pack of a place wakes and the bot fights it, until blows fall. */
  const brawl = (spot, seed) => {
    const g = level.spawns.indexOf(spot);
    visit(spot.x, spot.z + 2.5, Math.PI);
    w.director.breather = 0;
    w.director.groupState.fill(3);
    w.director.groupState[g] = 0;
    game.autopilot = bot.createBot(null, false, false);
    let n = 0;
    while (n++ < 420 && near(4.5) < 3) play(1);
    if (near(8) < 3) for (let k = 0; k < 7; k++) foe(k % 5 === 4 ? EnemyType.Oathbound : EnemyType.Husk, Math.sin(k * 0.9 + seed) * (3 + (k % 3)), Math.cos(k * 0.9 + seed) * (3 + (k % 3)));
    play(40 + seed * 9);
  };
  const ring = (seed) => {
    const spot = pickOf(seed % 2 ? fights('crypt') : fights('snow'), seed);
    visit(spot.x, spot.z, 0.6);
    for (let k = 0; k < 8; k++) foe([0, 0, 3, 0, 0, 1, 0, 2][k], Math.sin(k * 0.78 + seed) * (1.9 + (k % 3) * 0.5), Math.cos(k * 0.78 + seed) * (1.9 + (k % 3) * 0.5));
    for (let i = 0; i < e.cap; i++) if (e.life[i]) { e.maxHp[i] *= 6; e.hp[i] = e.maxHp[i]; }
  };
  const press = (slot) => {
    let first = true;
    game.autopilot = (_, out) => {
      const bit = 1 << slot;
      Object.assign(out, { moveX: 0, moveZ: 0, aimX: h.x + 1.2, aimZ: h.z + 1.6, held: bit, pressed: first ? bit : 0, clickMove: false, stand: true, hoverEnemy: -1, hoverLoot: -1, hoverStation: -1, interact: false });
      first = false;
    };
  };
  const great = (type, seed) => {
    const { boss } = level;
    boss.type = type;
    w.director.groupState.fill(3);
    visit(boss.x, boss.z + boss.arenaRadius * 0.45, Math.PI);
    w.director.breather = 0;
    for (let i = 0; i < 1500 && !(w.boss >= 0 && e.state[w.boss] !== EnemyState.Cutscene); i++) play(1);
    game.autopilot = bot.createBot(null, false, false);
    play(300 + seed * 130);
  };

  const CAMPAIGN = { kind: 'campaign', tier: 0, seed: 7 };
  const hall = (seed) => ({ kind: 'dungeon', tier: 0, seed: 400 + seed });
  const inHall = (seed) => pickOf(level.spawns.filter((s) => Math.hypot(s.x - level.boss.x, s.z - level.boss.z) > 20), seed);
  const STAGE = {
    'snow-walk': [() => CAMPAIGN, (s) => { const at = pickOf(fights('snow'), s); visit(at.x, at.z); walk(s); }],
    'snow-fight': [() => CAMPAIGN, (s) => brawl(pickOf(fights('snow'), s), s)],
    'crypt-walk': [() => CAMPAIGN, (s) => { const at = pickOf(fights('crypt'), s); visit(at.x, at.z); walk(s); }],
    'crypt-fight': [() => CAMPAIGN, (s) => brawl(pickOf(fights('crypt'), s), s)],
    'hall-walk': [hall, (s) => { const at = inHall(s); visit(at.x, at.z); walk(s); }],
    'hall-fight': [hall, (s) => brawl(inHall(s), s)],
    inlay: [hall, (s) => {
      const at = pickOf(level.props.filter((p) => p.piece.startsWith('floor_') && moodAt(p.x, p.z) === 'snow'), s);
      if (!at) throw new Error(`no slab lies in the snow of undervault ${400 + s}`);
      visit(at.x - 1.5, at.z + 1.5);
      walk(s);
    }],
    'frost-fight': [() => CAMPAIGN, (s) => { be(ClassId.Rimebinder); brawl(pickOf(fights('crypt'), s + 3), s); }],
    arena: [() => CAMPAIGN, (s) => { const { boss } = level; visit(boss.x + Math.sin(s * 2) * 4, boss.z + Math.cos(s * 2) * 4); walk(s); }],
    cantor: [() => ({ kind: 'bossrush', tier: 0, seed: 11 }), (s) => great(EnemyType.Boss, s)],
    wright: [() => ({ kind: 'bossrush', tier: 0, seed: 11 }), (s) => great(EnemyType.Wright, s)],
    pack: [() => CAMPAIGN, (s) => { ring(s); press(Slot.Basic); play(14); }],
    core: [() => CAMPAIGN, (s) => { ring(s); press(Slot.Core); play(16); }],
    ultimate: [() => CAMPAIGN, (s) => { ring(s); press(Slot.Ultimate); play(40); }],
    nail: [() => CAMPAIGN, (s) => {
      be(s % 2 ? ClassId.Penitent : ClassId.Rimebinder);
      ring(s);
      const i = foe(EnemyType.Oathbound, 1.3, 1.7, Tier.Elite);
      e.hp[i] = e.maxHp[i] * 0.08;
      // First the mark over him, then the blow.
      play(6);
      press(Slot.Basic);
      play(2);
    }],
    answer: [() => CAMPAIGN, (s) => {
      be(s % 2 ? ClassId.Penitent : ClassId.Rimebinder);
      ring(s);
      for (let k = 0; k < 4; k++) foe(EnemyType.Husk, 3.4 + (k % 2) * 0.9, 4.2 + k * 0.5);
      w.debug.god = false;
      h.charges.fill(1);
      let n = 0;
      const give = 1 << (s < 3 ? Slot.Basic : Slot.Core);
      game.autopilot = (_, out) => {
        n++;
        h.hp = w.stats.maxHp;
        if (n === 7) { damageHero(w, 50, -1, 0); w.debug.god = true; }
        const pressed = n === 3 ? 1 << Slot.Evade : n === 32 ? give : 0;
        Object.assign(out, { moveX: n < 8 ? 0.6 : 0, moveZ: n < 8 ? 0.8 : 0, aimX: h.x + 1.2, aimZ: h.z + 1.6, held: pressed, pressed, clickMove: false, stand: n > 24, hoverEnemy: -1, hoverLoot: -1, hoverStation: -1, interact: false });
      };
    }],
    frost: [() => CAMPAIGN, (s) => {
      be(ClassId.Rimebinder);
      ring(s);
      press(s % 2 ? Slot.Tactical : Slot.Guard);
      play(s % 2 ? 42 : 34);
    }],
    flight: [() => CAMPAIGN, (s) => {
      be(ClassId.Rimebinder);
      const spot = pickOf(s % 2 ? fights('crypt') : fights('snow'), s);
      visit(spot.x, spot.z, 0.6);
      for (let k = 0; k < 6; k++) foe([0, 3, 0, 1, 0, 3][k], (s > 2 && s < 5 ? 7 : 4.5) + Math.sin(k * 1.05 + s) * 1.6, (s > 2 && s < 5 ? 9.3 : 6) + Math.cos(k * 1.05 + s) * 1.4);
      for (let i = 0; i < e.cap; i++) if (e.life[i]) e.maxHp[i] = e.hp[i] = 1e5;
      press(s > 4 ? Slot.Core : Slot.Basic);
      const own = () => { let n = 0; for (let i = 0; i < w.projectiles.cap; i++) if (w.projectiles.active[i] && w.projectiles.team[i] === 0) n++; return n; };
      for (let n = 0; n < 240 && own() < (s > 2 && s < 5 ? 3 : 1); n++) play(1);
      play(s > 4 ? 16 : s > 2 ? 6 : 8);
    }],
    blast: [() => CAMPAIGN, (s) => {
      const spot = pickOf(s % 2 ? fights('snow') : fights('crypt'), s);
      visit(spot.x, spot.z, 0.6);
      for (let k = 0; k < 6; k++) foe([0, 3, 0, 1, 0, 3][k], -1.6 + Math.sin(k * 1.05 + s) * 1.5, -1.3 + Math.cos(k * 1.05 + s) * 1.3);
      for (let i = 0; i < e.cap; i++) if (e.life[i]) e.maxHp[i] = e.hp[i] = 1e5;
      const at = { x: h.x - 1.6, z: h.z - 1.3, yaw: s, radius: 2.3 };
      const [id, hit] = [['lightningmark', 56], ['cindermeteor', 27], ['slamcrack', 0]][s % 3];
      vfx.play(id, at);
      game.autopilot = (_, out) => Object.assign(out, { moveX: 0, moveZ: 0, aimX: h.x - 1, aimZ: h.z - 1, held: 0, pressed: 0, clickMove: false, stand: true, hoverEnemy: -1, hoverLoot: -1, hoverStation: -1, interact: false });
      play(Math.max(0, hit - 30));
      spawnHazard(w, Object.assign(hazardSpec(ids.HazardKind.MortarRed, ids.HazardShape.Circle, 1, h.x + 0.5, h.z + 0.4, 2.3), { windup: 1.6 }));
      play(Math.min(30, hit) + [9, 18, 30][(s * 2) % 3]);
    }],
    warned: [(s) => (s > 4 && s < 9 ? CAMPAIGN : { kind: 'bossrush', tier: 0, seed: 11 }), (s) => {
      const { Cone, Circle, Rect } = ids.HazardShape;
      const want = s === 9 ? Circle : s > 9 ? Rect : Cone;
      if (s > 4 && s < 9) {
        const spot = pickOf(s < 7 ? fights('snow') : fights('crypt'), s);
        visit(spot.x, spot.z, 0.6);
        for (let k = 0; k < 3; k++) foe([EnemyType.Hauler, EnemyType.Husk, EnemyType.Husk][k], Math.sin(k * 2.1 + s) * 2.4, Math.cos(k * 2.1 + s) * 2.4);
        game.autopilot = (_, out) => Object.assign(out, { moveX: 0, moveZ: 0, aimX: h.x + 1, aimZ: h.z + 1, held: 0, pressed: 0, clickMove: false, stand: true, hoverEnemy: -1, hoverLoot: -1, hoverStation: -1, interact: false });
      } else great(s === 3 || s === 4 || s === 11 ? EnemyType.Wright : EnemyType.Boss, s % 2 ? 0 : 2);
      const { hazards } = w;
      const halfway = () => hazards.active.findIndex((on, i) => on && hazards.team[i] === 1 && hazards.shape[i] === want && hazards.t[i] >= hazards.windup[i] * 0.5 && hazards.t[i] < hazards.windup[i] * 0.75);
      w.debug.god = true;
      for (let n = 0; n < 2400 && halfway() < 0; n++) {
        for (let i = 0; i < e.cap; i++) if (e.life[i] && i !== w.boss) e.hp[i] = e.maxHp[i] = 1e5;
        play(1);
      }
      if (halfway() < 0) console.error(`warned.${s}: nobody announced such a blow`);
    }],
    cracks: [() => CAMPAIGN, (s) => {
      const { boss } = level;
      const spot = s < 7 ? { x: boss.x + Math.sin(s * 2) * 5, z: boss.z + Math.cos(s * 2) * 5 } : pickOf(s % 2 && s < 11 ? fights('snow') : fights('crypt'), s);
      visit(spot.x, spot.z, 0.6);
      game.autopilot = (_, out) => Object.assign(out, { moveX: 0, moveZ: 0, aimX: h.x + 1, aimZ: h.z + 1, held: 0, pressed: 0, clickMove: false, stand: true, hoverEnemy: -1, hoverLoot: -1, hoverStation: -1, interact: false });
      const yaw = s * 1.7;
      const lane = (power, length) => ({ power, x: h.x - Math.sin(yaw) * length * 0.45, z: h.z - Math.cos(yaw) * length * 0.45, dx: Math.sin(yaw), dz: Math.cos(yaw), tx: h.x + Math.sin(yaw) * length * 0.55, tz: h.z + Math.cos(yaw) * length * 0.55 });
      const [id, at] = s > 8 && s < 11 ? ['naildrive', { radius: 2.4, x: h.x + 1.4, z: h.z + 0.8 }]
        : s > 6 || s < 3 ? ['slamcrack', { radius: 4.4, x: h.x - 1.2, z: h.z + 0.6 }]
          : s < 5 ? ['chainline', lane(1.2, 15)] : ['coffinlid', { ...lane(1.6, 7), radius: 1.6 }];
      vfx.play(id, { yaw, ...at });
      play(s > 10 ? 1 : 110);
    }],
    chilled: [() => CAMPAIGN, (s) => {
      be(s < 3 ? ClassId.Penitent : ClassId.Rimebinder);
      const spot = pickOf(s % 2 ? fights('crypt') : fights('snow'), s);
      visit(spot.x, spot.z, 0.6);
      const kinds = [EnemyType.Husk, EnemyType.Oathbound, EnemyType.Votary, EnemyType.Hauler];
      const state = [];
      for (let k = 0; k < 9; k++) state[foe(kinds[(k * 3 + s) % 4], Math.sin(k * 0.7 + s) * (2.1 + (k % 3) * 0.8), Math.cos(k * 0.7 + s) * (2.1 + (k % 3) * 0.8))] = (k + s) % 3;
      game.autopilot = (_, out) => Object.assign(out, { moveX: 0, moveZ: 0, aimX: h.x + 1, aimZ: h.z + 1, held: 0, pressed: 0, clickMove: false, stand: true, hoverEnemy: -1, hoverLoot: -1, hoverStation: -1, interact: false });
      for (let n = 0; n < 24; n++) {
        for (let i = 0; i < e.cap; i++) if (e.life[i]) {
          e.maxHp[i] = e.hp[i] = 1e5;
          if (state[i] === 1) e.chill[i] = 3;
          // First they walk, so that nobody freezes in the pose of birth.
          if (state[i] === 2 && n > 10) e.freeze[i] = 3;
        }
        play(1);
      }
    }],
    life: [() => CAMPAIGN, (s) => {
      const spot = pickOf(s % 2 ? fights('crypt') : fights('snow'), s);
      const [near, hurt] = [s === 5 || s === 6, s === 7 || s === 8];
      if (near) cam.wantZoom = 0.35;
      visit(spot.x, spot.z, 0.6);
      const far = hurt ? 3.4 : near ? 1.1 : 2.1;
      for (let k = 0; k < 4; k++) (k === 3 ? dropPotion : dropGlobe)(w, h.x + Math.sin(k * 1.5 + s) * (far + k * 0.3), h.z + Math.cos(k * 1.5 + s) * (far + k * 0.3));
      if (!near && !hurt) for (let k = 0; k < 5; k++) foe([0, 3, 0, 1, 0][k], Math.sin(k * 1.25 + s + 0.6) * (2 + (k % 3) * 0.9), Math.cos(k * 1.25 + s + 0.6) * (2 + (k % 3) * 0.9));
      for (let i = 0; i < e.cap; i++) if (e.life[i]) e.maxHp[i] = e.hp[i] = 1e5;
      game.autopilot = (_, out) => Object.assign(out, { moveX: 0, moveZ: 0, aimX: h.x + 1, aimZ: h.z + 1, held: 0, pressed: 0, clickMove: false, stand: true, hoverEnemy: -1, hoverLoot: -1, hoverStation: -1, interact: false });
      play(50);
      if (s === 3 || s === 4) spawnHazard(w, Object.assign(hazardSpec(ids.HazardKind.MortarRed, ids.HazardShape.Circle, 1, h.x + 1.2, h.z + 1.4, 2), { windup: 1.6 }));
      play(40);
      if (!hurt) return;
      h.hp = w.stats.maxHp * 0.4;
      w.debug.god = false;
      // He walks up to the first of them.
      game.autopilot = (_, out) => Object.assign(out, { moveX: Math.sin(s), moveZ: Math.cos(s), aimX: h.x + Math.sin(s), aimZ: h.z + Math.cos(s), held: 0, pressed: 0, clickMove: false, stand: false, hoverEnemy: -1, hoverLoot: -1, hoverStation: -1, interact: false });
    }],
    candles: [(s) => ({ kind: 'waves', tier: 0, seed: s }), (s) => {
      be(s % 4 > 1 ? ClassId.Penitent : ClassId.Rimebinder);
      visit(Math.sin(s) * 3, Math.cos(s) * 3, 0.6);
      w.director.wave = 2;
      w.candles.kept = w.candles.taken = 0;
      offerCandles(w);
      w.director.breather = 12;
      const c = w.candles;
      const aim = () => (s < 3 ? [0, 0] : [c.x[1] - h.x, c.z[1] - h.z]);
      game.autopilot = (_, out) => {
        const [x, z] = aim();
        const go = s > 2 && Math.hypot(x, z) > 0.6;
        return Object.assign(out, { moveX: go ? x : 0, moveZ: go ? z : 0, aimX: h.x + x, aimZ: h.z + z + 0.01, held: 0, pressed: 0, clickMove: false, stand: false, hoverEnemy: -1, hoverLoot: -1 });
      };
      play(s < 3 ? 110 : 40);
      if (s > 2) for (let k = 0; k < 90 && c.held < (s < 5 ? 0.55 : 0.95); k++) play(1);
    }],
    lights: [hall, (s) => {
      be(s % 2 ? ClassId.Penitent : ClassId.Rimebinder);
      w.wisps.count = s < 7 ? 5 : 3;
      if (s > 6) return brawl(inHall(s), s);
      if (s < 3) {
        const at = inHall(s);
        visit(at.x, at.z);
        walk(s);
        play(50);
        return;
      }
      const basin = level.stations.find((o) => o.kind === 'basin');
      visit(basin.x + Math.sin(basin.rotY) * 1.6, basin.z + Math.cos(basin.rotY) * 1.6, basin.rotY + Math.PI);
      game.autopilot = (_, out) => Object.assign(out, { moveX: 0, moveZ: 0, aimX: basin.x, aimZ: basin.z, held: 0, pressed: 0, clickMove: false, stand: true, hoverEnemy: -1, hoverLoot: -1, hoverStation: -1 });
      play(30);
      if (s > 4) setWisps(w, basin.x, basin.z);
      play(s > 4 ? 70 : 10);
    }],
    hidden: [(s) => (s === 5 || s === 6 ? { kind: 'bossrush', tier: 0, seed: 11 } : CAMPAIGN), (s) => {
      const man = s % 2 ? ClassId.Penitent : ClassId.Rimebinder;
      if (s > 6) {
        be(man);
        const spot = pickOf(s % 2 ? fights('crypt') : fights('snow'), s - 6);
        visit(spot.x - 1.8, spot.z, 1.5);
        const i = foe(EnemyType.Hauler, 1.8, 1.5);
        game.autopilot = (_, out) => {
          [e.x[i], e.z[i]] = [e.px[i], e.pz[i]] = [spot.x, spot.z + 1.5];
          Object.assign(out, { moveX: 1, moveZ: 0, aimX: h.x + 2, aimZ: h.z, held: 0, pressed: 0, clickMove: false, stand: false, hoverEnemy: -1, hoverLoot: -1, hoverStation: -1, interact: false });
        };
        return;
      }
      if (s > 4) {
        great(s === 5 ? EnemyType.Boss : EnemyType.Wright, 0);
        be(man);
        cam.snap(h.x, h.z);
      } else {
        be(man);
        const spot = pickOf(s < 3 ? fights('crypt') : fights('snow'), s);
        visit(spot.x, spot.z, 0.2);
        foe(EnemyType.Hauler, s % 2 ? 0.35 : -0.4, 1.35, s === 4 ? Tier.Elite : Tier.Normal);
        foe(EnemyType.Husk, -1.9, 0.5);
        foe(EnemyType.Husk, 1.8, -0.9);
        if (s === 3) foe(EnemyType.Hauler, -1.3, 1.9);
        for (let i = 0; i < e.cap; i++) if (e.life[i]) { e.maxHp[i] *= 6; e.hp[i] = e.maxHp[i]; }
      }
      press(Slot.Basic);
      play(10 + s * 2);
      if (s < 5) return;
      // He walks and charges as he likes, so he is held in front of the hero.
      const [x, z] = s === 5 ? [0.3, 2.7] : [-0.7, 2];
      for (let i = 0; i < 20; i++) {
        [e.x[w.boss], e.z[w.boss]] = [e.px[w.boss], e.pz[w.boss]] = [h.x + x, h.z + z];
        play(1);
      }
    }],
    hands: [() => CAMPAIGN, (s) => {
      be(s % 2 ? ClassId.Penitent : ClassId.Rimebinder);
      const at = pickOf(fights('snow'), 1 + (s % 3));
      cam.wantZoom = 0.3;
      visit(at.x, at.z, 0.5);
      // He carries what the profile says, and that stays as it is: the other weapons are only put in his hand.
      if (s > 8) { views.actors.setEquipment(WEAPONS[s - 9], null, null); play(60); }
      else if (s > 6) { press(Slot.Core); play(h.classId ? 23 : 15); }
      else if (s > 4) { press(Slot.Basic); play(h.classId ? 9 : 8); }
      else if (s > 2) walk(0.2);
      // Long enough for the end of the last blow to be over.
      else play(60);
    }],
    stride: [() => CAMPAIGN, (s) => {
      be(s % 2 ? ClassId.Penitent : ClassId.Rimebinder);
      const a = Math.floor((s - 1) / 2) * (Math.PI / 4) + 0.4;
      const [ux, uz] = [Math.sin(a), Math.cos(a)];
      // Six metres with nothing in the way, or he would stand before a stone after half a second.
      const lanes = [];
      for (let z = level.originZ + 1; z < level.originZ + level.h / 2; z += 1.5) for (let x = level.originX + 1; x < level.originX + level.w / 2; x += 1.5) {
        if (moodAt(x, z) === 'snow' && nav.isOpen(w.nav, x, z, 0.8) && nav.castCircle(w.nav, x, z, ux, uz, 6.5, 0.8) >= 6.4) lanes.push({ x, z });
      }
      const at = pickOf(lanes, s);
      cam.wantZoom = 0.5;
      visit(at.x, at.z, a);
      play(30);
      const go = (on) => { game.autopilot = (_, out) => Object.assign(out, { moveX: on ? ux : 0, moveZ: on ? uz : 0, aimX: h.x + ux, aimZ: h.z + uz, held: 0, pressed: 0, clickMove: false, stand: !on, hoverEnemy: -1, hoverLoot: -1, hoverStation: -1, interact: false }); };
      go(true);
      if (s > 18 && s < 26) { views.actors.setEquipment(WEAPONS[s - 19], null, null); play(40); }
      else if (s > 16 && s < 19) { play(36); go(false); }
    }],
    fallen: [() => CAMPAIGN, (s) => {
      be(s % 2 ? ClassId.Penitent : ClassId.Rimebinder);
      const at = pickOf(s % 2 ? fights('crypt') : fights('snow'), s);
      visit(at.x, at.z);
      Object.assign(w.fallen, { state: 2, x: h.x + 2.6, z: h.z + 1.2, yaw: s, classId: h.classId, wave: 0, ash: 0 });
      game.autopilot = (_, out) => Object.assign(out, { moveX: 0, moveZ: 0, aimX: h.x + 2, aimZ: h.z + 1, held: 0, pressed: 0, clickMove: false, stand: true });
      play(50);
      game.autopilot = (_, out) => Object.assign(out, { moveX: 0.9, moveZ: 0.42, aimX: h.x + 2, aimZ: h.z + 1, held: 0, pressed: 0, clickMove: false, stand: false });
      play(4);
    }],
  };

  const size = [renderer.domElement.width, renderer.domElement.height];
  const overlay = document.querySelector('.hud-overlay');
  const base64 = (blob) => new Promise((done) => { const r = new FileReader(); r.onload = () => done(r.result.slice(r.result.indexOf(',') + 1)); r.readAsDataURL(blob); });
  /** Draws the frozen moment again. Without time in it, so that a switch is the only difference. */
  const photo = (ink, x, y, wide, high) => {
    renderer.updateFrame(0);
    draw(owed);
    owed = 0;
    ink.drawImage(renderer.domElement, x, y, wide, high);
    if (overlay?.width) ink.drawImage(overlay, x, y, wide, high);
  };
  const pack = async (c) => {
    const ink = c.getContext('2d');
    const { data } = ink.getImageData(0, 0, c.width, c.height);
    return { w: c.width, h: c.height, px: await base64(new Blob([data])), jpg: await base64(await c.convertToBlob({ type: 'image/jpeg', quality: 0.92 })) };
  };
  const turn = (names, v) => { for (const n of names) LOOKS[n] = v; };
  let met = false;
  const stageIt = async (scene, seed) => {
    const [run, go] = STAGE[scene];
    await enter(run(seed), seed);
    // The second hero comes from the network when he is first asked for. A blow that began before that had no ribbon, and only in the first film.
    if (!met) for (const one of [ClassId.Rimebinder, ClassId.Penitent]) {
      be(one);
      views.actors.sync(w, 0);
      await views.actors.ready(views.lacksFoe(w));
      views.actors.sync(w, 0);
    }
    met = true;
    be(ClassId.Penitent);
    reset(seed);
    go(seed);
    views.actors.sync(w, 0);
    // Another class, or other pieces, arrive from the network a moment later: without this the second picture shows another man.
    await views.actors.ready(views.lacksFoe(w));
    views.actors.sync(w, 0);
  };

  window.S = { LOOKS, ids, game, get w() { return w; }, play, still, render, async take({ scene, seed, looks, film, replay }) {
    const states = looks.length ? [['old', 0], ['new', 1]] : [['new', null]];
    const out = {};
    const worn = new Set();
    for (const [k, [state, v]] of states.entries()) {
      if (v !== null) turn(looks, v);
      if (k === 0 || replay || film) await stageIt(scene, seed);
      if (film) {
        const [n, ms] = film;
        const cols = Math.ceil(Math.sqrt(n));
        const [tw, th] = [Math.round(size[0] / 2), Math.round(size[1] / 2)];
        const c = new OffscreenCanvas(tw * cols, th * Math.ceil(n / cols));
        const ink = c.getContext('2d', { willReadFrequently: true });
        ink.font = '20px sans-serif';
        for (let i = 0; i < n; i++) {
          const [x, y] = [(i % cols) * tw, Math.floor(i / cols) * th];
          photo(ink, x, y, tw, th);
          ink.fillStyle = '#fff';
          ink.fillText(`${i * ms} ms`, x + 10, y + 26);
          play(Math.round((ms / 1000) * 60));
        }
        out[state] = await pack(c);
      } else {
        // The views read the switches once more, in no time.
        game.frozen = true;
        views.frame(w, 1, 0, 1, false);
        const c = new OffscreenCanvas(...size);
        photo(c.getContext('2d', { willReadFrequently: true }), 0, 0, ...size);
        out[state] = await pack(c);
      }
      worn.add(JSON.stringify([h.classId, views.actors.shown]));
      if (stage.autoResolution || stage.resolution !== 1) throw new Error(`${scene}.${seed}: drawn at ${stage.resolution} of the full resolution`);
    }
    if (worn.size > 1) throw new Error(`${scene}.${seed}: the hero changed his clothes between the pictures: ${[...worn].join(' and ')}`);
    turn(looks, 1);
    game.autopilot = null;
    return out;
  } };
}
