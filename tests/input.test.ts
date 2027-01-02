import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BELL_HANG } from '@/contracts/kit';
import type { LevelDef } from '@/contracts/level';
import { BellState, ContractKind, ContractState, Life, Slot } from '@/game/core/ids';
import { InputLayer, type InputHost, type Named } from '@/game/core/input';
import {
  actionOf, actionOfButton, actionOfMouse, ACTIONS, bind, bindButton, bindMouse, buttonFor, handName, isFree, isFreeButton, keyFor, keyName, keyOfEvent, keysFor, learn, MOUSE_ACTIONS, MOUSE_BUTTONS, mouseButton, mouseFor,
  PAD_ACTIONS, PAD_BUTTONS, readButtons, readKeys, readMouse, walkable, type KeyMap,
} from '@/game/core/keys';
import { printOf, printOn, PRINTS, shapeOf, toneOf } from '@/game/core/pad-print';
import { IsoCamera } from '@/game/render/camera';
import { createWorld } from '@/game/sim/create';
import { LmbMode } from '@/game/sim/hero';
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
let keys: KeyMap;
let mouse: KeyMap;
let buttons: KeyMap;
let playing: boolean;
let wasd: boolean;
let keeps: { attackStays: boolean; namesStay: boolean };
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
  wasd = true;
  keys = {};
  mouse = {};
  buttons = {};
  playing = true;
  keeps = { attackStays: false, namesStay: false };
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
  input = new InputLayer({ cam, world: () => world, blocked: () => blocked, wasd: () => wasd, keys: () => keys, mouse: () => mouse, buttons: () => buttons, playing: () => playing, keeps: () => keeps, named: () => named, hotkey: (k) => hotkeys.push(k) }, canvas as unknown as HTMLElement);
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

const key = (type: string, code: string, extra: object = {}): Event => {
  const { defaultPrevented, ...rest } = { defaultPrevented: false, ...extra };
  const e = Object.assign(new Event(type, { cancelable: true }), { code, repeat: false, metaKey: false, ctrlKey: false, ...rest });
  if (defaultPrevented) e.preventDefault();
  win.dispatchEvent(e);
  return e;
};

describe('one press instead of a key held down', () => {
  const basic = bit(Slot.Basic);
  const click = (): void => {
    canvas.dispatchEvent(pointer('pointerdown', 0, 1));
    poll();
    canvas.dispatchEvent(pointer('pointerup', 0, 0));
  };
  const tap = (code: string): void => {
    key('keydown', code);
    poll();
    key('keyup', code);
  };
  /** What the hero is told, after one more frame without a press. */
  const told = (): [held: number, pressed: number, stays: boolean] => {
    poll();
    return [intent.held, intent.pressed, intent.stays];
  };
  const attackKeys = (): string[] => hotkeys.filter((k) => k.startsWith('attack'));
  const nameKeys = (): string[] => hotkeys.filter((k) => k.startsWith('labels'));

  it('lasts as long as the button for everybody who did not ask for it', () => {
    click();
    expect(told()).toEqual([0, 0, false]);
    key('keydown', 'AltLeft');
    key('keyup', 'AltLeft');
    expect(nameKeys()).toEqual(['labels-on', 'labels-off']);
    expect(attackKeys()).toEqual([]);
  });

  it('starts the basic skill with one click and ends it with the next, which is no blow', () => {
    keeps.attackStays = true;
    click();
    expect([intent.held, intent.pressed, intent.stays]).toEqual([basic, basic, true]);
    expect(told()).toEqual([basic, 0, true]);
    click();
    expect([intent.held, intent.pressed, intent.stays]).toEqual([0, 0, false]);
    expect(told()).toEqual([0, 0, false]);
    expect(attackKeys()).toEqual(['attack-on', 'attack-off']);
  });

  it('ends it although the button is still down', () => {
    keeps.attackStays = true;
    click();
    canvas.dispatchEvent(pointer('pointerdown', 0, 1));
    expect(told()).toEqual([0, 0, false]);
    expect(told()).toEqual([0, 0, false]);
  });

  it('does the same with a key and with the gamepad, and one ends what the other has begun', () => {
    keeps.attackStays = true;
    keys = bind(keys, 'basic', 'KeyV');
    tap('KeyV');
    expect(told()).toEqual([basic, 0, true]);
    click();
    expect(told()).toEqual([0, 0, false]);
    pad = { connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 16 }, () => ({ pressed: false })) };
    button(0, true);
    poll();
    expect([intent.held, intent.pressed, intent.stays]).toEqual([basic, basic, true]);
    button(0, false);
    expect(told()).toEqual([basic, 0, true]);
    button(0, true);
    expect(told()).toEqual([0, 0, false]);
  });

  it('leaves the other skills to their buttons', () => {
    keeps.attackStays = true;
    click();
    canvas.dispatchEvent(pointer('pointerdown', 2, 2));
    expect(told()).toEqual([basic | bit(Slot.Core), bit(Slot.Core), true]);
    canvas.dispatchEvent(pointer('pointerup', 2, 0));
    expect(told()).toEqual([basic, 0, true]);
  });

  it('rests behind a panel and goes on after it, and ends with the setting', () => {
    keeps.attackStays = true;
    click();
    blocked = true;
    expect(told()).toEqual([0, 0, false]);
    blocked = false;
    win.dispatchEvent(new Event('blur'));
    expect(told()).toEqual([basic, 0, true]);
    keeps.attackStays = false;
    expect(told()).toEqual([0, 0, false]);
    expect(attackKeys()).toEqual(['attack-on', 'attack-off']);
  });

  describe('where the left button also walks', () => {
    beforeEach(() => {
      wasd = false;
      keeps.attackStays = true;
      world.enemies.life.fill(0);
      Object.assign(world.hero, { x: 0, z: 0 });
      world.enemies.life[0] = Life.Alive;
      world.enemies.x[0] = 3;
      world.enemies.z[0] = world.enemies.scale[0] = 0;
      world.enemies.radius[0] = 0.36;
    });
    const at = (x: number): void => void win.dispatchEvent(pointer('pointermove', -1, 0, x, 0));
    const clickAt = (x: number): void => {
      canvas.dispatchEvent(pointer('pointerdown', 0, 1, x, 0));
      poll();
      world.hero.lmb = intent.hoverEnemy >= 0 ? LmbMode.Attack : LmbMode.Walk;
      canvas.dispatchEvent(pointer('pointerup', 0, 0, x, 0));
    };

    it('goes after whoever was clicked until the hero has nobody left, and says nothing about it', () => {
      clickAt(300);
      expect([intent.held, intent.stays, intent.stand]).toEqual([basic, true, false]);
      at(900);
      expect(told()).toEqual([basic, 0, true]);
      world.hero.lmb = LmbMode.None;
      expect(told()).toEqual([0, 0, false]);
      expect(attackKeys()).toEqual([]);
    });

    it('follows a click on the ground instead, and the button while it is down', () => {
      clickAt(300);
      clickAt(900);
      expect([intent.held, intent.pressed, intent.stays]).toEqual([basic, basic, false]);
      expect(told()).toEqual([0, 0, false]);
      canvas.dispatchEvent(pointer('pointerdown', 0, 1, 900, 0));
      poll();
      expect(told()).toEqual([basic, 0, false]);
    });

    it('strikes in place with the key, until the key or a click', () => {
      keys = bind(keys, 'basic', 'KeyV');
      tap('KeyV');
      expect(told()).toEqual([basic, 0, true]);
      expect(intent.stand).toBe(true);
      key('keydown', 'KeyV');
      expect(told()).toEqual([0, 0, false]);
      expect(intent.stand).toBe(false);
      key('keyup', 'KeyV');
      tap('KeyV');
      clickAt(900);
      expect([intent.pressed, intent.stays, intent.stand]).toEqual([basic, false, false]);
      expect(attackKeys()).toEqual(['attack-on', 'attack-off', 'attack-on', 'attack-off']);
    });
  });

  it('shows the names of loot until the next press, whatever happens to the window', () => {
    keeps.namesStay = true;
    tap('AltLeft');
    win.dispatchEvent(new Event('blur'));
    poll();
    expect(nameKeys()).toEqual(['labels-on']);
    tap('AltRight');
    expect(nameKeys()).toEqual(['labels-on', 'labels-off']);
  });

  it('takes back an Alt that led to another window, and ignores one behind a panel', () => {
    keeps.namesStay = true;
    key('keydown', 'AltLeft');
    win.dispatchEvent(new Event('blur'));
    expect(nameKeys()).toEqual(['labels-on', 'labels-off']);
    blocked = true;
    tap('AltLeft');
    expect(nameKeys()).toHaveLength(2);
  });

  it('puts the names out with the setting', () => {
    keeps.namesStay = true;
    tap('AltLeft');
    keeps.namesStay = false;
    poll();
    poll();
    expect(nameKeys()).toEqual(['labels-on', 'labels-off']);
  });
});

describe('keys of one\'s own', () => {

  it('walks, strikes and opens panels with the keys of the game', () => {
    key('keydown', 'KeyW');
    key('keydown', 'KeyD');
    key('keydown', 'KeyQ');
    poll();
    expect(intent.moveX).toBeCloseTo(Math.SQRT1_2);
    expect(intent.moveZ).toBeCloseTo(-Math.SQRT1_2);
    expect([intent.pressed, intent.held]).toEqual([bit(Slot.Tactical), bit(Slot.Tactical)]);
    key('keyup', 'KeyW');
    key('keyup', 'KeyD');
    key('keyup', 'KeyQ');
    poll();
    expect([intent.moveX, intent.moveZ, intent.held]).toEqual([0, 0, 0]);
    for (const code of ['KeyC', 'KeyI', 'Tab', 'KeyM', 'KeyG', 'AltRight', 'Escape']) key('keydown', code);
    key('keyup', 'AltRight');
    expect(hotkeys).toEqual(['character', 'character', 'map', 'map', 'interact', 'labels-on', 'escape', 'labels-off']);
  });

  it('does on another key what it did on the old one, and nothing there any more', () => {
    keys = bind(bind({}, 'guard', 'Digit1'), 'up', 'ArrowUp');
    key('keydown', 'Digit1');
    key('keydown', 'ArrowUp');
    poll();
    expect([intent.pressed, intent.moveZ]).toEqual([bit(Slot.Guard), -1]);
    key('keyup', 'Digit1');
    key('keyup', 'ArrowUp');
    key('keydown', 'KeyE');
    key('keydown', 'KeyW');
    poll();
    expect([intent.pressed, intent.held, intent.moveZ]).toEqual([0, 0, 0]);
  });

  it('strikes with a key beside the mouse, and never walks with it', () => {
    wasd = false;
    keys = bind({}, 'basic', 'KeyV');
    key('keydown', 'KeyV');
    poll();
    expect([intent.pressed, intent.held, intent.stand]).toEqual([bit(Slot.Basic), bit(Slot.Basic), true]);
  });

  it('leaves to a panel what the panel needs, whatever the key does in the fight', () => {
    keys = bind(bind({}, 'character', 'Space'), 'map', 'ArrowLeft');
    blocked = true;
    for (const code of ['Space', 'ArrowLeft', 'Tab', 'Enter']) expect(key('keydown', code).defaultPrevented, code).toBe(false);
    expect(hotkeys).toEqual([]);
    key('keydown', 'KeyK');
    expect(hotkeys).toEqual(['skills']);
  });

  it('does not act on a key that a control has used', () => {
    key('keydown', 'KeyC', { defaultPrevented: true });
    expect(hotkeys).toEqual([]);
  });

  it('never leaves two actions on one key: the other one takes the old key', () => {
    const swapped = bind({}, 'evade', 'KeyQ');
    expect(swapped).toEqual({ evade: 'KeyQ', tactical: 'Space' });
    expect(bind(swapped, 'evade', 'Space')).toEqual({});
    // The second skill of the mouse has no key to give.
    expect(bind({}, 'core', 'KeyF')).toEqual({ core: 'KeyF', potion: '' });
    let map: KeyMap = {};
    const codes = ['KeyQ', 'Space', 'Shift', 'Tab', 'KeyI', 'Digit4', 'KeyG', 'Alt'];
    for (let i = 0; i < 200; i++) {
      map = bind(map, ACTIONS[(i * 7) % ACTIONS.length]!, codes[(i * 5) % codes.length]!);
      const used = ACTIONS.map((a) => keyFor(map, a)).filter(Boolean);
      expect(new Set(used).size).toBe(used.length);
      expect(readKeys(JSON.parse(JSON.stringify(map)))).toEqual(map);
    }
  });

  it('keeps the second key of a panel until somebody else wants it', () => {
    expect(keysFor({}, 'map')).toEqual(['KeyM', 'Tab']);
    expect(keysFor(bind({}, 'map', 'Tab'), 'map')).toEqual(['Tab']);
    const map = bind({}, 'evade', 'Tab');
    expect(keysFor(map, 'map')).toEqual(['KeyM']);
    expect(actionOf(map, 'Tab')).toBe('evade');
  });

  it('takes no key that the browser, Esc or a panel needs', () => {
    for (const code of ['Escape', 'F5', 'F3', 'ControlLeft', 'MetaLeft', 'Delete', 'Backspace', 'CapsLock', '', 'toString']) expect(isFree(keyOfEvent(code)), code).toBe(false);
    for (const code of ['KeyZ', 'Digit0', 'Numpad7', 'ShiftRight', 'AltLeft', 'Semicolon', 'Enter']) expect(isFree(keyOfEvent(code)), code).toBe(true);
  });

  it('reads only what makes sense out of a save', () => {
    expect(readKeys(undefined)).toEqual({});
    expect(readKeys({ evade: 'F5', guard: 3, potion: 'KeyV', nothing: 'KeyB', core: '' })).toEqual({ potion: 'KeyV' });
    expect(readKeys({ evade: 'KeyQ' })).toEqual({});
  });

  it('names a key by what is printed on it', () => {
    expect(['KeyQ', 'Digit3', 'Numpad3', 'Space', 'Semicolon'].map(keyName)).toEqual(['Q', '3', 'Num 3', 'Space', ';']);
    learn([['KeyQ', 'a'], ['Semicolon', 'ö'], ['KeyB', 'и'], ['F1', 'x'], ['Numpad3', '3']]);
    expect(['KeyQ', 'Semicolon', 'KeyB', 'Numpad3'].map(keyName)).toEqual(['A', 'Ö', 'B', 'Num 3']);
    learn([['KeyQ', 'q'], ['Semicolon', ';']]);
  });
});

describe('buttons of the mouse of one\'s own', () => {
  /** Presses and lets go of one button, as MouseEvent.button counts it, and tells what a frame made of it. */
  const press = (button: number): readonly [pressed: number, held: number] => {
    const mask = 1 << MOUSE_BUTTONS.indexOf(mouseButton(button)!);
    canvas.dispatchEvent(pointer('pointerdown', button, mask));
    poll();
    const seen = [intent.pressed, intent.held] as const;
    canvas.dispatchEvent(pointer('pointerup', button, 0));
    poll();
    expect(intent.held).toBe(0);
    return seen;
  };
  /** The event that the browser sends beside the pointer event; true when its own answer to it was taken away. */
  const side = (type: string, button: number, target: EventTarget = canvas): boolean => {
    const e = Object.assign(new Event(type, { cancelable: true }), { button });
    Object.defineProperty(e, 'target', { value: target });
    win.dispatchEvent(e);
    return e.defaultPrevented;
  };

  it('does on another button what it did on the old one, and nothing there any more', () => {
    for (const button of [1, 3, 4]) expect(press(button)).toEqual([0, 0]);
    mouse = bindMouse(bindMouse(bindMouse({}, 'evade', 'back'), 'potion', 'right'), 'ultimate', 'middle');
    expect(press(0)).toEqual([bit(Slot.Basic), bit(Slot.Basic)]);
    expect(press(1)).toEqual([bit(Slot.Ultimate), bit(Slot.Ultimate)]);
    expect(press(2)).toEqual([bit(Slot.Potion), bit(Slot.Potion)]);
    expect(press(3)).toEqual([bit(Slot.Evade), bit(Slot.Evade)]);
    expect(press(4)).toEqual([0, 0]);
  });

  it('opens, talks and strikes in place from the mouse', () => {
    mouse = bindMouse(bindMouse(bindMouse({}, 'map', 'middle'), 'interact', 'forward'), 'stand', 'back');
    press(1);
    canvas.dispatchEvent(pointer('pointerdown', 4, 16));
    poll();
    expect(intent.interact).toBe(true);
    expect(hotkeys).toEqual(['map', 'interact']);
    intent.interact = false;
    canvas.dispatchEvent(pointer('pointerup', 4, 0));
    wasd = false;
    canvas.dispatchEvent(pointer('pointerdown', 3, 8));
    poll();
    expect([intent.stand, intent.pressed, intent.held]).toEqual([true, 0, 0]);
    canvas.dispatchEvent(pointer('pointerup', 3, 0));
    poll();
    expect(intent.stand).toBe(false);
  });

  it('shows the names of loot while the button is down, also while the key is, or until the next press', () => {
    mouse = bindMouse({}, 'labels', 'middle');
    canvas.dispatchEvent(pointer('pointerdown', 1, 4));
    poll();
    key('keydown', 'AltLeft');
    key('keyup', 'AltLeft');
    poll();
    expect(hotkeys).toEqual(['labels-on', 'labels-on']);
    canvas.dispatchEvent(pointer('pointerup', 1, 0));
    poll();
    expect(hotkeys.pop()).toBe('labels-off');
    keeps = { ...keeps, namesStay: true };
    hotkeys = [];
    press(1);
    poll();
    expect(hotkeys).toEqual(['labels-on']);
    press(1);
    expect(hotkeys).toEqual(['labels-on', 'labels-off']);
  });

  it('walks with the button of the basic skill, wherever that is', () => {
    wasd = false;
    keeps = { ...keeps, attackStays: true };
    mouse = bindMouse({}, 'basic', 'right');
    expect(mouse).toEqual({ basic: 'right', core: 'left' });
    canvas.dispatchEvent(pointer('pointerdown', 2, 2));
    poll();
    poll();
    // Nobody is under the cursor: the hero follows the button that is down, and the other one does not walk.
    expect([intent.held, intent.clickMove, intent.stays]).toEqual([bit(Slot.Basic), true, false]);
    canvas.dispatchEvent(pointer('pointerup', 2, 0));
    expect(press(0)).toEqual([bit(Slot.Core), bit(Slot.Core)]);
    // Without W A S D that button cannot be missing; whoever has the left one gives it back.
    const none = bindMouse(bindMouse({}, 'evade', 'left'), 'potion', 'right');
    expect([mouseFor(none, 'basic'), mouseFor(none, 'core')]).toEqual(['', '']);
    expect(walkable(none, true)).toBe(none);
    expect(walkable(none, false)).toEqual({ core: '', potion: 'right' });
    expect(walkable(mouse, false)).toBe(mouse);
  });

  it('never leaves two actions on one button, and reads only what makes sense out of a save', () => {
    let map: KeyMap = {};
    for (let i = 0; i < 200; i++) {
      map = bindMouse(map, MOUSE_ACTIONS[(i * 7) % MOUSE_ACTIONS.length]!, ['', ...MOUSE_BUTTONS][(i * 5) % 6]!);
      const used = ACTIONS.map((a) => mouseFor(map, a)).filter(Boolean);
      expect(new Set(used).size).toBe(used.length);
      for (const b of used) expect(mouseFor(map, actionOfMouse(map, b)!)).toBe(b);
      expect(readMouse(JSON.parse(JSON.stringify(map)))).toEqual(map);
    }
    expect(readMouse({ evade: 'KeyQ', up: 'middle', guard: 3, potion: 'back' })).toEqual({ potion: 'back' });
    expect(readMouse({ evade: 'left' })).toEqual({});
  });

  it('keeps the page where it is when a thumb presses, and only while somebody plays', () => {
    for (const type of ['mousedown', 'mouseup', 'auxclick']) for (const button of [3, 4]) expect(side(type, button), type).toBe(true);
    expect([side('mousedown', 1), side('mousedown', 1, win), side('mousedown', 0), side('mousedown', 2)]).toEqual([true, false, false, false]);
    playing = false;
    expect(side('mouseup', 3)).toBe(false);
  });

  it('closes with the thumb what the thumb has opened, and leaves the other three buttons to the panel', () => {
    mouse = bindMouse(bindMouse({}, 'character', 'back'), 'skills', 'middle');
    press(3);
    side('mousedown', 3);
    expect(hotkeys).toEqual(['character']);
    blocked = true;
    side('mousedown', 3, win);
    side('mouseup', 3, win);
    side('mousedown', 1, win);
    side('mousedown', 4, win);
    expect(hotkeys).toEqual(['character', 'character']);
  });

  it('opens no menu on a panel that the same press has opened', () => {
    mouse = bindMouse({}, 'character', 'right');
    const menu = (button: number): boolean => {
      const e = Object.assign(new Event('contextmenu', { cancelable: true }), { button });
      win.dispatchEvent(e);
      return e.defaultPrevented;
    };
    press(2);
    expect(menu(2)).toBe(true);
    // The gamepad asks an item for its action with an event of the same name.
    expect(menu(0)).toBe(false);
    win.dispatchEvent(pointer('pointerdown', 2, 2));
    expect(menu(2)).toBe(false);
  });

  it('has a short name for where a key would stand', () => {
    expect(handName({}, {}, 'evade')).toBe('Space');
    expect(handName({}, {}, 'core')).toBe('RMB');
    expect(handName({ evade: '' }, { evade: 'back' }, 'evade')).toBe('M4');
    expect(handName({ evade: '' }, {}, 'evade')).toBe('');
  });
});

describe('buttons of one\'s own', () => {
  const at = (name: (typeof PAD_BUTTONS)[number]): number => PAD_BUTTONS.indexOf(name);
  const plug = (): void => { pad = { connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false })) }; };
  const names = (): string[] => hotkeys.filter((k) => k.startsWith('labels'));
  const push = (name: (typeof PAD_BUTTONS)[number]): void => {
    button(at(name), true);
    poll();
    button(at(name), false);
  };

  it('has the buttons of the game at first', () => {
    plug();
    for (const [name, slot] of [['A', Slot.Basic], ['X', Slot.Core], ['B', Slot.Guard], ['Y', Slot.Ultimate], ['RB', Slot.Evade], ['LB', Slot.Tactical], ['LT', Slot.Swap], ['Up', Slot.Potion]] as const) {
      push(name);
      expect([intent.pressed, intent.held], name).toEqual([bit(slot), bit(slot)]);
      intent.pressed = 0;
      poll();
      expect([intent.pressed, intent.held], name).toEqual([0, 0]);
    }
    for (const name of ['Start', 'Back', 'Down', 'Left', 'Right', 'L3', 'R3'] as const) {
      push(name);
      expect(intent.interact, name).toBe(name === 'Down');
      intent.interact = false;
      poll();
    }
    expect(hotkeys).toEqual(['escape', 'map', 'interact', 'skills', 'character']);
  });

  it('does on another button what it did on the old one, and nothing there any more', () => {
    plug();
    buttons = bindButton(bindButton({}, 'guard', 'R3'), 'help', 'L3');
    push('B');
    expect([intent.pressed, intent.held]).toEqual([0, 0]);
    poll();
    push('R3');
    expect([intent.pressed, intent.held]).toEqual([bit(Slot.Guard), bit(Slot.Guard)]);
    poll();
    push('L3');
    expect(hotkeys).toEqual(['help']);
  });

  it('never leaves two actions on one button, and keeps Start as the way out', () => {
    const swapped = bindButton({}, 'evade', 'A');
    expect(swapped).toEqual({ evade: 'A', basic: 'RB' });
    expect(bindButton(swapped, 'evade', 'RB')).toEqual({});
    expect(bindButton({}, 'help', 'RT')).toEqual({ help: 'RT', labels: '' });
    expect(isFreeButton('Start')).toBe(false);
    expect(['A', 'RT', 'L3', 'Up'].every(isFreeButton)).toBe(true);
    expect(['', 'Guide', 'KeyA', 'toString'].some(isFreeButton)).toBe(false);
    let map: KeyMap = {};
    const free = PAD_BUTTONS.filter(isFreeButton);
    for (let i = 0; i < 300; i++) {
      map = bindButton(map, PAD_ACTIONS[(i * 7) % PAD_ACTIONS.length]!, i % 11 ? free[(i * 4) % free.length]! : '');
      const used = PAD_ACTIONS.map((a) => buttonFor(map, a)).filter(Boolean);
      expect(new Set(used).size).toBe(used.length);
      expect(readButtons(JSON.parse(JSON.stringify(map)))).toEqual(map);
      for (const a of PAD_ACTIONS) if (buttonFor(map, a)) expect(actionOfButton(map, buttonFor(map, a))).toBe(a);
    }
  });

  it('reads only what makes sense out of a save', () => {
    expect(readButtons(undefined)).toEqual({});
    expect(readButtons({ evade: 'Start', guard: 3, potion: 'L3', up: 'R3', nothing: 'R3', core: '' })).toEqual({ potion: 'L3', core: '' });
    expect(readButtons({ evade: 'A' })).toEqual({});
  });

  it('shows the names of loot while the button is down, also through a panel and when the gamepad is gone', () => {
    plug();
    button(at('RT'), true);
    poll();
    poll();
    expect(names()).toEqual(['labels-on']);
    button(at('RT'), false);
    poll();
    poll();
    expect(names()).toEqual(['labels-on', 'labels-off']);
    button(at('RT'), true);
    poll();
    blocked = true;
    button(at('RT'), false);
    poll();
    expect(names()).toEqual(['labels-on', 'labels-off', 'labels-on', 'labels-off']);
    blocked = false;
    button(at('RT'), true);
    poll();
    pad = null;
    poll();
    expect(names()).toHaveLength(6);
    expect(names().at(-1)).toBe('labels-off');
  });

  it('holds them on while the key or the button is still down', () => {
    plug();
    button(at('RT'), true);
    poll();
    key('keydown', 'AltLeft');
    button(at('RT'), false);
    poll();
    expect(names().at(-1)).toBe('labels-on');
    key('keyup', 'AltLeft');
    expect(names().at(-1)).toBe('labels-off');
    button(at('RT'), true);
    poll();
    key('keydown', 'AltLeft');
    key('keyup', 'AltLeft');
    poll();
    expect(names().at(-1)).toBe('labels-on');
  });

  it('shows them until the next press of it, if the player wants that', () => {
    plug();
    keeps.namesStay = true;
    push('RT');
    poll();
    poll();
    expect(names()).toEqual(['labels-on']);
    push('RT');
    poll();
    expect(names()).toEqual(['labels-on', 'labels-off']);
    blocked = true;
    push('RT');
    expect(names()).toHaveLength(2);
  });

  it('knows what he has in his hands', () => {
    plug();
    poll();
    expect(input.mode).toBe('mouse');
    button(at('L3'), true);
    poll();
    expect(input.mode).toBe('pad');
    button(at('L3'), false);
    key('keydown', 'KeyD');
    poll();
    expect([input.mode, intent.moveX]).toEqual(['mouse', 1]);
    key('keyup', 'KeyD');
    // Also in a panel, where the stick moves the focus.
    blocked = true;
    pad!.axes[1] = 1;
    poll();
    expect(input.mode).toBe('pad');
    pad!.axes[1] = 0;
    win.dispatchEvent(pointer('pointermove', -1, 0));
    poll();
    expect(input.mode).toBe('mouse');
  });
});

describe('what is printed on the gamepad', () => {
  /** As the browsers write them: Chromium, Firefox, Safari. */
  const IDS: readonly (readonly [string, string])[] = [
    ['DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', 'playstation'],
    ['Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)', 'playstation'],
    ['054c-05c4-Wireless Controller', 'playstation'],
    ['DUALSHOCK 4 Wireless Controller Extended Gamepad', 'playstation'],
    ['Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)', 'nintendo'],
    ['Joy-Con L+R (STANDARD GAMEPAD Vendor: 057e Product: 200e)', 'nintendo'],
    ['57e-2009-Pro Controller', 'nintendo'],
    ['Pro Controller Extended Gamepad', 'nintendo'],
    // One Joy-Con lies on its side: its letters are turned by a quarter.
    ['Joy-Con (R) (STANDARD GAMEPAD Vendor: 057e Product: 2007)', 'xbox'],
    ['Xbox 360 Controller (XInput STANDARD GAMEPAD)', 'xbox'],
    ['Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)', 'xbox'],
    ['Some Revolution Pro Controller (STANDARD GAMEPAD Vendor: 146b Product: 0d01)', 'xbox'],
    ['Some Revolution Pro Controller', 'xbox'],
    ['', 'xbox'],
  ];
  it.each(IDS)('knows %s', (id, print) => {
    expect(printOf({ id, mapping: 'standard' })).toBe(print);
  });

  it('does not guess where the order of the buttons is unknown, or nothing is told', () => {
    expect(printOf({ id: IDS[0]![0], mapping: '' })).toBe('xbox');
    expect(printOf({})).toBe('xbox');
  });

  it('has a name of its own for every button, and a sign or a colour only where the gamepad has one', () => {
    for (const print of PRINTS) if (print !== 'auto') expect(new Set(PAD_BUTTONS.map((b) => printOn(b, print))).size, print).toBe(PAD_BUTTONS.length);
    expect(['A', 'B', 'X', 'Y'].map((b) => printOn(b, 'nintendo'))).toEqual(['B', 'A', 'Y', 'X']);
    expect(['A', 'RT', 'L3', 'L stick'].map((b) => printOn(b, 'playstation'))).toEqual(['Cross', 'R2', 'L3', 'L stick']);
    expect(PAD_BUTTONS.filter((b) => shapeOf(printOn(b, 'playstation')))).toEqual(['A', 'B', 'X', 'Y']);
    expect(PAD_BUTTONS.some((b) => shapeOf(b) || toneOf(printOn(b, 'nintendo'), 'nintendo'))).toBe(false);
  });

  it('finds out as soon as a gamepad is there, and once more for another one', () => {
    pad = { connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false })) };
    poll();
    expect(input.print).toBe('xbox');
    Object.assign(pad, { id: IDS[0]![0], mapping: 'standard' });
    poll();
    expect([input.mode, input.print]).toEqual(['mouse', 'playstation']);
    Object.assign(pad, { id: IDS[4]![0] });
    poll();
    expect(input.print).toBe('nintendo');
  });
});
