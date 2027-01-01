import { Vector3 } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { EnemyState, EnemyType } from '@/game/core/ids';
import { IsoCamera } from '@/game/render/camera';
import { inSight, sightTo } from '@/game/sim/sight';
import { AI, ENEMIES, SIGHT } from '@/game/sim/tuning';
import type { World } from '@/game/sim/world';
import { arena, dummy, input, run, seconds } from './sim-arena';

const { Votary, Oathbound, Hauler } = EnemyType;
/** A hero who outlives the test. */
const field = (): World => { const w = arena({ ai: true }); w.debug.god = true; return w; };
const TURNS = Array.from({ length: 72 }, (_, k) => (k / 72) * Math.PI * 2);

/** Every wind-up that begins while the hero stands still, with how far inside the picture it does. */
function watch(w: World, time: number): { type: number; inside: number }[] {
  const begun: { type: number; inside: number }[] = [];
  run(w, input({ stand: true }), seconds(time), () => {
    const e = w.enemies;
    for (let i = 0; i < e.cap; i++) if (e.life[i] && e.state[i] === EnemyState.Windup && e.stateT[i] === 0) begun.push({ type: e.type[i]!, inside: inSight(w, i) });
  });
  return begun;
}

describe('what the player sees', () => {
  it('is the picture of the camera, less half a metre and the bar of the skills', () => {
    const rig = new IsoCamera();
    rig.snap(0, 0);
    const at = new Vector3();
    const onScreen = (a: number, d: number): { x: number; y: number } => { at.set(Math.sin(a) * d, 1, Math.cos(a) * d).project(rig.camera); return { x: Math.abs(at.x), y: at.y }; };
    for (const a of TURNS) {
      const d = sightTo(Math.sin(a), Math.cos(a));
      const edge = onScreen(a, d);
      expect(edge.x, `${a} to the side`).toBeLessThan(1);
      expect(edge.y, `${a} up`).toBeLessThan(1);
      expect(edge.y, `${a} over the bar`).toBeGreaterThan(-0.72);
      // And it gives nothing away: a metre and a half farther out is at the edge or past it.
      const past = onScreen(a, d + 1.5);
      expect(Math.max(past.x, past.y, -past.y / 0.72), `${a} beyond`).toBeGreaterThan(0.99);
    }
  });

  it('does not depend on the length of the direction', () => {
    for (const a of TURNS) expect(sightTo(Math.sin(a) * 7, Math.cos(a) * 7)).toBeCloseTo(sightTo(Math.sin(a), Math.cos(a)), 6);
    expect(sightTo(0, 0)).toBe(SIGHT.down);
  });
});

describe('nobody strikes from outside the picture', () => {
  it.each([['below', 0, 1], ['above', 0, -1], ['beside', 1, 0], ['in a corner', 0.8, 0.6]] as const)('%s the hero they come in first, and then they do strike', (_, dx, dz) => {
    const w = field();
    for (const [k, type] of [Votary, Oathbound, Hauler].entries()) dummy(w, dx * 12 + dz * (k - 1) * 1.6, dz * 12 - dx * (k - 1) * 1.6, { type });
    const begun = watch(w, 12);
    for (const { inside } of begun) expect(inside).toBeGreaterThanOrEqual(-1e-3);
    for (const type of [Votary, Oathbound, Hauler]) expect(begun.filter((b) => b.type === type).length, `type ${type}`).toBeGreaterThan(1);
  });

  it('a caster below the hero backs off, but stays in the picture', () => {
    const w = field();
    const i = dummy(w, 0, 1.6, { type: Votary });
    // SIGHT ends half a metre inside the picture: he may slide a little before he stands.
    let out = 0;
    let far = 0;
    run(w, input({ stand: true }), seconds(8), () => { if (inSight(w, i) < -0.4) out++; far = Math.max(far, w.enemies.z[i]!); });
    expect(out).toBe(0);
    expect(far).toBeGreaterThan(SIGHT.down - SIGHT.room);
  });

  it.each([1, -1])('a caster who has little room below the hero goes round to where there is more, side %i', (side) => {
    const w = field();
    const i = dummy(w, side * 1.2, 3.6, { type: Votary });
    const angle = (): number => Math.atan2(w.enemies.x[i]! * side, w.enemies.z[i]!);
    const before = angle();
    run(w, input({ stand: true }), seconds(14));
    expect(angle()).toBeGreaterThan(before + 0.5);
  });

  it('leaves every caster a place to stand in every direction', () => {
    for (const { keepMin, attacks } of Object.values(ENEMIES)) {
      if (!keepMin) continue;
      const reach = Math.min(AI.castRange, ...attacks.filter((a) => a.range > 5).map((a) => a.range));
      for (const a of TURNS) {
        const edge = sightTo(Math.sin(a), Math.cos(a));
        const least = Math.min(keepMin, edge - SIGHT.room);
        expect(least).toBeGreaterThan(3);
        expect(Math.min(edge, reach) - least, 'between backing off and the edge').toBeGreaterThan(1.2);
      }
    }
  });
});
