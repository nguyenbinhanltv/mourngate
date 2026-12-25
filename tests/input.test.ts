import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BELL_HANG } from '@/contracts/kit';
import type { LevelDef } from '@/contracts/level';
import { BellState, ContractKind, ContractState, Life, Slot } from '@/game/core/ids';
import { InputLayer, type InputHost, type Named } from '@/game/core/input';
import { IsoCamera } from '@/game/render/camera';
import { createWorld } from '@/game/sim/create';
import { createInput, type World } from '@/game/sim/world';
import { buildMourngate } from '@/game/systems/levels/mourngate';
import { createStats } from '@/game/systems/stats';

const bit = (slot: number): number => 1 << slot;
/** A pointer event as the browser sends it: `button` is the one that changed, `buttons` all that are down now. */
const pointer = (type: string, button: number, buttons: number, x = 0, y = 0): Event => Object.assign(new Event(type), { button, buttons, clientX: x, clientY: y });

let win: EventTarget;
let canvas: EventTarget;
let pad: { connected: boolean; axes: number[]; buttons: { pressed: boolean }[] } | null;
let hotkeys: string[];
let blocked: boolean;
let world: World;
let input: InputLayer;
let cam: InputHost['cam'];
let named: Named;
const intent = createInput();

const poll = (): void => {
  intent.pressed = 0;
  input.poll(intent);
};
const button = (i: number, pressed: boolean): void => void (pad!.buttons[i]!.pressed = pressed);

beforeEach(() => {
  win = new EventTarget();
  canvas = Object.assign(new EventTarget(), { getBoundingClientRect: () => ({ left: 0, top: 0 }) });
  // On the page a pointer event over the canvas also reaches the window.
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) {
    canvas.addEventListener(type, (e) => {
      const up = pointer(type, (e as PointerEvent).button, (e as PointerEvent).buttons, (e as PointerEvent).clientX, (e as PointerEvent).clientY);
      Object.defineProperty(up, 'target', { value: canvas });
      win.dispatchEvent(up);
    });
  }
  pad = null;
  hotkeys = [];
  blocked = false;
  named = { hoverLoot: -1, hoverStation: -1, hoverBell: -1, hoverLid: false };
  vi.stubGlobal('addEventListener', win.addEventListener.bind(win));
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false, activeElement: null, body: null }));
  vi.stubGlobal('HTMLElement', class {});
  vi.stubGlobal('navigator', { getGamepads: () => [pad] });
  world = createWorld(buildMourngate(), createStats(), 1);
  // One pixel is a centimetre, so the picking radius of 30 px is 0.3 m.
  cam = {
    screenToGround: () => false,
    worldToScreen: (x: number, _y: number, z: number, out: { x: number; y: number; visible: boolean }) => Object.assign(out, { x: x * 100, y: z * 100, visible: true }),
    zoomBy: () => {},
  } as unknown as InputHost['cam'];
  input = new InputLayer({ cam, world: () => world, blocked: () => blocked, wasd: () => true, named: () => named, hotkey: (k) => hotkeys.push(k) }, canvas as unknown as HTMLElement);
});
afterEach(() => {
  input.dispose();
  vi.unstubAllGlobals();
});

describe('mouse buttons', () => {
  it('uses the core skill while the left button is held, and stops when both are up', () => {
    canvas.dispatchEvent(pointer('pointerdown', 0, 1));
    poll();
    expect([intent.held, intent.pressed]).toEqual([bit(Slot.Basic), bit(Slot.Basic)]);
    // The second button is reported as a move.
    canvas.dispatchEvent(pointer('pointermove', 2, 3));
    poll();
    expect([intent.held, intent.pressed]).toEqual([bit(Slot.Basic) | bit(Slot.Core), bit(Slot.Core)]);
    canvas.dispatchEvent(pointer('pointermove', 0, 2));
    poll();
    expect([intent.held, intent.pressed]).toEqual([bit(Slot.Core), 0]);
    canvas.dispatchEvent(pointer('pointerup', 2, 0));
    poll();
    expect([intent.held, intent.pressed]).toEqual([0, 0]);
  });

  it('presses once however far the pointer moves', () => {
    canvas.dispatchEvent(pointer('pointerdown', 0, 1));
    poll();
    canvas.dispatchEvent(pointer('pointermove', -1, 1, 40, 40));
    poll();
    expect([intent.held, intent.pressed]).toEqual([bit(Slot.Basic), 0]);
  });

  it('lets go when the contact is cancelled or the release happened outside the window', () => {
    canvas.dispatchEvent(pointer('pointerdown', 0, 1));
    win.dispatchEvent(pointer('pointercancel', 0, 0));
    poll();
    expect(intent.held).toBe(0);
    canvas.dispatchEvent(pointer('pointerdown', 0, 1));
    canvas.dispatchEvent(pointer('pointermove', -1, 0));
    poll();
    expect(intent.held).toBe(0);
  });

  it('ignores a press that began on a panel', () => {
    win.dispatchEvent(pointer('pointermove', 0, 1));
    poll();
    expect([intent.held, intent.pressed]).toEqual([0, 0]);
  });
});

it('lets go of everything, loot names included, when the window loses the focus', () => {
  win.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { code: 'AltLeft' }));
  win.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { code: 'KeyD' }));
  canvas.dispatchEvent(pointer('pointerdown', 0, 1));
  win.dispatchEvent(new Event('blur'));
  poll();
  expect(hotkeys).toEqual(['labels-on', 'labels-off']);
  expect([intent.held, intent.pressed, intent.moveX]).toEqual([0, 0, 0]);
});

describe('targets', () => {
  /** One living enemy in a high slot, as after older bodies have been cleared. */
  const lone = (slot: number, dx: number): void => {
    const e = world.enemies;
    e.life.fill(Life.Free);
    e.used = 1;
    e.life[slot] = Life.Alive;
    e.x[slot] = world.hero.x + dx;
    e.z[slot] = world.hero.z;
    e.radius[slot] = 0.36;
    e.scale[slot] = 1;
  };

  it('finds an enemy in the last slot under the pointer', () => {
    const slot = world.enemies.cap - 1;
    lone(slot, 3);
    win.dispatchEvent(pointer('pointermove', -1, 0, world.enemies.x[slot]! * 100, world.enemies.z[slot]! * 100));
    poll();
    expect(intent.hoverEnemy).toBe(slot);
  });

  it('aims the gamepad at an enemy in the last slot', () => {
    const slot = world.enemies.cap - 1;
    lone(slot, 3);
    pad = { connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 16 }, () => ({ pressed: false })) };
    button(0, true);
    poll();
    expect([intent.hoverEnemy, intent.pressed]).toEqual([slot, bit(Slot.Basic)]);
  });

  /** A level with something 3 m beside the hero, seen by the camera of the game. The pointer goes to a height above a point beside it. */
  const seen = (more: Partial<LevelDef>): ((height: number, aside: number, front?: number) => void) => {
    const { x, z } = world.hero;
    world = createWorld({ ...buildMourngate(), spawns: [], ...more }, createStats(), 1);
    const eye = new IsoCamera();
    eye.setSize(1280, 720);
    eye.snap(x, z);
    Object.assign(cam, { screenToGround: eye.screenToGround.bind(eye), worldToScreen: eye.worldToScreen.bind(eye) });
    const at = { x: 0, y: 0, visible: false };
    return (height, aside, front = 0) => {
      eye.worldToScreen(x + 3 + aside, height, z + front, at);
      win.dispatchEvent(pointer('pointermove', -1, 0, at.x, at.y));
      poll();
    };
  };
  const withBell = (): ((height: number, aside?: number) => number) => {
    const { x, z } = world.hero;
    const point = seen({ bells: [{ x: x + 3, z, rotY: 0, rule: 0, places: [x, z] }] });
    return (height, aside = 0) => {
      point(height, aside);
      return intent.hoverBell;
    };
  };

  it('finds a standing bell under the pointer from its sill to its headstock, and nothing beside it', () => {
    const over = withBell();
    for (const height of [0, 1, BELL_HANG - 0.5, BELL_HANG, 3.3]) expect(over(height), `${height} m up`).toBe(0);
    for (const aside of [-0.8, 0.8]) expect(over(1.5, aside), `${aside} m aside`).toBe(0);
    for (const aside of [-1.8, 1.8]) expect(over(1.5, aside), `${aside} m aside`).toBe(-1);
    expect(over(5)).toBe(-1);
  });

  it('forgets a bell that has rung, and all of them behind a panel', () => {
    const over = withBell();
    world.bells.state[0] = BellState.Called;
    expect(over(1)).toBe(-1);
    world.bells.state[0] = BellState.Unrung;
    expect(over(1)).toBe(0);
    blocked = true;
    expect(over(1)).toBe(-1);
  });

  it('finds the nailed coffin under the pointer from end to end however it stands, and nothing beside it', () => {
    const { x, z } = world.hero;
    for (const rotY of [-0.6, 0, 0.6]) {
      const point = seen({ contract: { kind: ContractKind.Lid, x: x + 3, z, rotY, seed: 0.5, gifts: [1, 2, 4], every: 1, bell: -1 } });
      const over = (height: number, along: number, across: number): boolean => {
        point(height, Math.cos(rotY) * along + Math.sin(rotY) * across, Math.cos(rotY) * across - Math.sin(rotY) * along);
        return intent.hoverLid;
      };
      const name = `turned ${rotY}`;
      for (const [height, along, across] of [[0.6, 0, 0], [0.6, -1, 0], [0.6, 1, 0], [1.1, 0, 0], [0.2, 0, 0.4]] as const) expect(over(height, along, across), `${name}, ${along}, ${across}`).toBe(true);
      for (const [along, across] of [[-1.8, 0], [1.8, 0], [0, 1.6], [0, -1.8]] as const) expect(over(0.6, along, across), `${name}, ${along}, ${across}`).toBe(false);
      world.contract.state = ContractState.Running;
      expect(over(0.6, 0, 0), name).toBe(false);
      world.contract.state = ContractState.Open;
      blocked = true;
      expect(over(0.6, 0, 0), name).toBe(false);
      blocked = false;
    }
  });
});

it('takes the name of a thing for the thing, whatever ground lies behind the name', () => {
  const read = (): unknown[] => [intent.hoverLoot, intent.hoverStation, intent.hoverBell, intent.hoverLid];
  poll();
  expect(read()).toEqual([-1, -1, -1, false]);
  named = { hoverLoot: 5, hoverStation: 2, hoverBell: 1, hoverLid: true };
  poll();
  expect(read()).toEqual([5, 2, 1, true]);
  // The pointer lies where the hand left it while he plays with a gamepad.
  pad = { connected: true, axes: [1, 0, 0, 0], buttons: Array.from({ length: 16 }, () => ({ pressed: false })) };
  poll();
  expect(read()).toEqual([5, -1, -1, false]);
  pad = null;
  win.dispatchEvent(pointer('pointermove', -1, 0, 1, 1));
  blocked = true;
  poll();
  expect(read()).toEqual([-1, -1, -1, false]);
});

it('does not take a gamepad button that was pressed in a panel', () => {
  pad = { connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 16 }, () => ({ pressed: false })) };
  poll();
  blocked = true;
  button(12, true);
  button(15, true);
  poll();
  blocked = false;
  poll();
  expect(intent.pressed).toBe(0);
  expect(hotkeys).toEqual([]);
  button(12, false);
  poll();
  button(12, true);
  poll();
  expect(intent.pressed).toBe(bit(Slot.Potion));
});
