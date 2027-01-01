import { describe, expect, it } from 'vitest';
import { EnemyType } from '@/game/core/ids';
import { covered, coveredByLimbs, forward, LIMBS, pullOf } from '@/game/render/ahead';
import { CAMERA } from '@/game/render/camera';
import { ENEMIES } from '@/game/sim/tuning';

const behind = (type: number, side: number, near: number): number => forward(covered(side, near, ENEMIES[type]!.radius, ENEMIES[type]!.height));
const LARGE = [EnemyType.Hauler, EnemyType.Boss, EnemyType.Wright];
const SMALL = [EnemyType.Husk, EnemyType.Votary, EnemyType.Oathbound];

describe('the hero behind somebody large', () => {
  it('comes to the front when the body touches him from the side of the camera', () => {
    for (const type of LARGE) expect(behind(type, 0.2, ENEMIES[type]!.radius + 0.4), ENEMIES[type]!.name).toBe(1);
  });

  it('stays where he is beside a body, before it, and behind the small ones', () => {
    for (const type of LARGE) {
      const { radius, name } = ENEMIES[type]!;
      expect(behind(type, radius + 0.4, 1), name).toBe(0);
      expect(behind(type, 0, -radius - 0.4), name).toBe(0);
    }
    for (const type of SMALL) expect(behind(type, 0, 0.8), ENEMIES[type]!.name).toBe(0);
  });

  it('is free again as soon as the view passes over the head of the body', () => {
    for (const type of LARGE) {
      const { radius, height, name } = ENEMIES[type]!;
      // From here on not even his feet are covered.
      const over = height / Math.tan((CAMERA.pitchDeg * Math.PI) / 180) + radius;
      expect(behind(type, 0, over), name).toBe(0);
    }
    // A taller body covers him from further away: 3 m in front of him a hauler no longer does, both great enemies do.
    expect([EnemyType.Hauler, EnemyType.Wright, EnemyType.Boss].map((type) => behind(type, 0, 3))).toEqual([0, 1, 1]);
  });

  it('comes to the front under the limbs of a great enemy, whose trunk is beside or behind him', () => {
    for (const type of [EnemyType.Boss, EnemyType.Wright]) {
      const { height, radius, name } = ENEMIES[type]!;
      const limbs = LIMBS[type]!;
      const under = (side: number, near: number): number => forward(coveredByLimbs(side, near, limbs, height));
      expect(limbs, name).toBeGreaterThan(radius);
      // Beside the trunk, and before it with an arm between him and the camera.
      expect([under(radius + 0.4, 1), under(0.5, -radius - 0.3), under(-radius, 1.8)], name).toEqual([1, 1, 1]);
      // Out of reach to the side, and far enough before or behind him.
      expect([under(limbs + 0.1, 0), under(0, -limbs - 0.1), under(0, limbs + height)], name).toEqual([0, 0, 0]);
      // The pull brings him past the end of the arm that points at the camera.
      expect(pullOf(-1, limbs) * Math.cos((CAMERA.pitchDeg * Math.PI) / 180), name).toBeGreaterThan(limbs - 1);
    }
  });

  it('changes without a jump as he walks past', () => {
    let last = 0;
    for (let x = -3; x <= 3; x += 0.02) {
      const now = behind(EnemyType.Hauler, x, 1.4);
      expect(Math.abs(now - last)).toBeLessThan(0.16);
      last = now;
    }
  });

  it('is brought past the front of the body', () => {
    for (const type of LARGE) {
      const { radius } = ENEMIES[type]!;
      // Along the view ray, seen from above.
      const ground = pullOf(2, radius) * Math.cos((CAMERA.pitchDeg * Math.PI) / 180);
      expect(ground).toBeGreaterThan(2 + radius);
    }
  });
});
