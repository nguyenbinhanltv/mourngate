// Do transparent effects leave the normal target (ambient occlusion) and the glow target alone?
// An invisible effect must not change one pixel (additive: 1 level from fog).
// window.__check() -> per effect: mean and max pixel difference (0..255) against the same picture without it.
import { AdditiveBlending, BoxGeometry, Color, Mesh, MeshBasicNodeMaterial, MeshStandardNodeMaterial, NormalBlending, PlaneGeometry } from 'three/webgpu';
import { mrt, vec3, vec4 } from 'three/tsl';
import { bench } from './harness';

const { stage } = await bench();
stage.lights.setStatic([]);
const stone = new MeshStandardNodeMaterial({ color: 0x8a8a80, roughness: 0.9 });
for (let i = 0; i < 6; i++) {
  const b = new Mesh(new BoxGeometry(0.8, 1.2, 0.8).translate(0, 0.6, 0), stone);
  b.position.set(-3 + i * 1.1, 0, 1.6);
  stage.layers.props.add(b);
}
const lamp = new Mesh(new BoxGeometry(5, 0.3, 0.3), new MeshStandardNodeMaterial({ color: 0, emissive: new Color(1, 0.45, 0.1), emissiveIntensity: 3 }));
lamp.position.set(0, 0.3, -1.6);
stage.layers.props.add(lamp);

const quad = (additive: boolean, alpha: number, rule: boolean): Mesh => {
  const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: additive ? AdditiveBlending : NormalBlending });
  m.colorNode = vec4(0, 0, 0, alpha);
  if (rule) m.mrtNode = mrt({ normal: vec4(0), emissive: vec4(vec3(0), alpha) });
  const q = new Mesh(new PlaneGeometry(9, 6).rotateX(-Math.PI / 4), m);
  q.position.set(0, 2.2, 0.5);
  q.visible = false;
  stage.layers.fx.add(q);
  return q;
};
const cases = {
  'additive black, plain': quad(true, 1, false),
  'additive black, rule': quad(true, 1, true),
  'smoke alpha 0, plain': quad(false, 0, false),
  'smoke alpha 0, rule': quad(false, 0, true),
};
const grab = async (): Promise<Uint8ClampedArray> => {
  // Frames of zero length: film grain and drifting fog stand still, so every difference comes from the effect.
  for (let i = 0; i < 6; i++) {
    await new Promise(requestAnimationFrame);
    stage.renderer.updateFrame(0);
    stage.render(0);
  }
  const c = new OffscreenCanvas(960, 540);
  const g = c.getContext('2d')!;
  g.drawImage(stage.renderer.domElement, 0, 0, 960, 540);
  return g.getImageData(0, 0, 960, 540).data;
};
const diff = (a: Uint8ClampedArray, b: Uint8ClampedArray): { mean: number; max: number } => {
  let sum = 0;
  let max = 0;
  for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i]! - b[i]!); sum += d; if (d > max) max = d; }
  return { mean: +(sum / a.length).toFixed(3), max };
};
(window as unknown as Record<string, unknown>).__check = async () => {
  await stage.renderer.setAnimationLoop(null);
  stage.renderer.frameAutoUpdate = false;
  for (const q of Object.values(cases)) { q.visible = true; await grab(); q.visible = false; }
  const base = await grab();
  const out: Record<string, unknown> = { backend: stage.backend, brightest: base.reduce((m, v, i) => (i % 4 === 3 ? m : Math.max(m, v)), 0), 'nothing (noise floor)': diff(base, await grab()) };
  for (const [name, q] of Object.entries(cases)) { q.visible = true; out[name] = diff(base, await grab()); q.visible = false; }
  return out;
};
