import { BoxGeometry, CapsuleGeometry, Mesh, MeshStandardNodeMaterial, PlaneGeometry } from 'three/webgpu';
import { createStage, type StageHandle } from '@/game/render/stage';
import type { Quality } from '@/game/render/types';
import { U } from '@/game/render/uniforms';

/**
 * Test bench for visual modules: a real stage with a plain floor, a 1.95 m stand-in hero and a few blocks.
 * URL: ?mood=snow|crypt|boss &gl=1 (WebGL2) &q=low|medium|high &hero=x,z &bare=1 (no props) &dt=0.016 (fixed step, so
 * two runs show the same frame). window.__ready turns true after 3 frames, window.__stage is the stage, window.__t the
 * bench time in seconds.
 */
export interface Bench {
  stage: StageHandle;
  query: URLSearchParams;
  /** Stand-in hero position; write it to walk. */
  hero: { x: number; z: number };
  onFrame(cb: (dt: number, t: number) => void): void;
}

export async function bench(): Promise<Bench> {
  const query = new URLSearchParams(location.search);
  document.body.style.cssText = 'margin:0;background:#000;overflow:hidden';
  const canvas = document.body.appendChild(document.createElement('canvas'));
  canvas.style.cssText = 'display:block;width:100vw;height:100vh';
  const stage = await createStage(canvas, { forceWebGL: query.get('gl') === '1', quality: (query.get('q') as Quality | null) ?? 'high' });
  // Captures must not change size because the machine is busy.
  stage.autoResolution = query.get('auto') === '1';
  const fit = (): void => stage.resize(innerWidth, innerHeight);
  addEventListener('resize', fit);
  fit();
  stage.setMood((query.get('mood') ?? 'crypt') as 'snow' | 'crypt' | 'boss', 0.001);
  const [hx, hz] = (query.get('hero') ?? '0,0').split(',').map(Number) as [number, number];
  const at = { x: hx, z: hz };
  U.hero.value.set(hx, 0, hz);
  stage.cam.snap(hx, hz);
  if (query.get('bare') !== '1') {
    const stone = new MeshStandardNodeMaterial({ color: 0x3c3d36, roughness: 0.85 });
    const floor = new Mesh(new PlaneGeometry(120, 120).rotateX(-Math.PI / 2), stone);
    floor.receiveShadow = true;
    stage.layers.ground.add(floor);
    const hero = new Mesh(new CapsuleGeometry(0.4, 1.15, 6, 16).translate(0, 0.975, 0), new MeshStandardNodeMaterial({ color: 0xcfc5ae, roughness: 0.7 }));
    hero.position.set(hx, 0, hz);
    hero.castShadow = hero.receiveShadow = true;
    stage.layers.actors.add(hero);
    for (const [x, z, h] of [[-5, -4, 5], [5, -4, 5], [-6, 3, 1], [6.5, 2, 2.4]] as const) {
      const b = new Mesh(new BoxGeometry(1.4, h, 1.4).translate(0, h / 2, 0), stone);
      b.position.set(x, 0, z);
      b.castShadow = b.receiveShadow = true;
      stage.layers.props.add(b);
    }
    stage.lights.setStatic([{ kind: 'brazier', x: -3.4, y: 1.5, z: -3 }, { kind: 'torch', x: 5, y: 2.2, z: -3 }]);
  }
  const cbs: ((dt: number, t: number) => void)[] = [];
  const g = window as unknown as Record<string, unknown>;
  const fixed = Number(query.get('dt') ?? 0);
  let last = performance.now();
  let t = 0;
  let frames = 0;
  stage.renderer.setAnimationLoop(() => {
    const now = performance.now();
    const dt = fixed || Math.min(0.1, (now - last) / 1000);
    last = now;
    t += dt;
    for (const cb of cbs) cb(dt, t);
    U.hero.value.set(at.x, 0, at.z);
    stage.cam.update(at.x, at.z, 0, 0, dt);
    stage.render(dt);
    g.__t = t;
    if (++frames === 3) g.__ready = true;
  });
  g.__stage = stage;
  return { stage, query, hero: at, onFrame: (cb) => void cbs.push(cb) };
}
