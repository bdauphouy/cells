/* ── Coffee beans ──────────────────────────────────────────────────────────
 * Espresso mode's own weather (see lib/espresso.ts): when the page turns to
 * coffee, a handful of roasted beans pours in from above the screen, is caught
 * by the spiral and settles into orbit round it — a second helix, wound half a
 * turn out of step with the strip of cards, so the beans fill the gaps between
 * its turns instead of sitting in front of the clips. Turning espresso off
 * lets them go: they are flung outward and fall away.
 *
 * Imperative for the same reason scrub-hud is: SpiralCarousel's loop drives it
 * every frame, into the same scene as the cards.
 *
 * The beans are real geometry rather than sprites, so they turn in the light
 * like the objects they are:
 *
 * - one bean shape, built here from a deformed sphere — domed on one face, flat
 *   on the other, with the S-shaped crease cut down the middle of the flat
 *   face, its lips raised a little either side, and a pale fleck of silverskin
 *   left in the bottom of it, the way it survives a roast;
 * - a mottled roast in the vertex colours, a micro-relief normal map and an
 *   oily, uneven roughness, under a clearcoat for the sheen of a dark roast;
 * - lit by its own warm key, a rim from behind and a room environment for the
 *   reflections, none of which the cards' shaders listen to.
 *
 * Drawn as a single InstancedMesh. Every bean is a spring hanging off its slot
 * on the helix: the slot moves with the strip, the spring is what makes the
 * pour, the scrub and the pointer feel like they push something with weight.
 */

import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

const COUNT = 72;
const COUNT_LOW = 36;

/* Bean proportions, in bean lengths. A roasted arabica is roughly 11 x 8 x 5.5
 * mm, its flat face shallower than its dome. */
const HALF_L = 0.5;
const HALF_W = 0.36;
const DOME = 0.27;
const FLAT = 0.12;
const CREASE_DEPTH = 0.1;
const CREASE_WIDTH = 0.038;

const SIZE_MIN = 0.24; // world units, tip to tip
const SIZE_MAX = 0.36;

/* Where the ribbon sits: half a turn out of step with the cards (see the top
 * of the file), as far out as just past the cards and in to just inside them,
 * and loose enough up and down that it reads as a swarm rather than a rail. */
const RING_IN = -0.15;
const RING_OUT = 0.85;
const JITTER_Y = 0.85;
const JITTER_ANGLE = 0.18;
/* The ribbon is a band of the helix this tall either side of the middle; a
 * bean wraps from one end to the other, out of sight past the cloud banks. */
const BAND_Y = 3.9;
const BAND_FADE = 0.9;

/* Motion, per second unless noted. */
const FOLLOW = 0.85; // share of the strip's travel the ribbon keeps up with
const DRIFT = 0.07; // rad/s the ribbon slides along the helix on its own
const MAX_FOLLOW = 5; // rad/s — past this a fast scrub only whips, not flings
const BOB = 0.05;
const STIFFNESS = 14;
const DAMPING = 2 * Math.sqrt(STIFFNESS) * 0.62; // one soft overshoot
const GRAVITY = 11;
const POUR_STAGGER = 1.1; // s, over which the beans arrive
const GROW_RATE = 5;
const LEAVE_HOLD = 0.55; // s a released bean falls before it starts to shrink
const LEAVE_SHRINK = 3.5; // rate of that shrink
const PUSH_RADIUS = 0.6; // world units round the pointer's ray
const PUSH = 26;

type Bean = {
  u: number; // position along the band, 0..1
  ring: number; // radial offset from the cards' orbit
  dy: number;
  da: number;
  size: number;
  bobPhase: number;
  axis: THREE.Vector3;
  spin: number;
  q: THREE.Quaternion;
  offset: THREE.Vector3; // spring state: where the bean is, relative to its slot
  vel: THREE.Vector3;
  grow: number;
  delay: number;
  state: "parked" | "waiting" | "held" | "free";
  freeFor: number;
};

export type CoffeeBeans = {
  object: THREE.Object3D;
  /** Compiles the beans' shader ahead of time; see below. */
  warm(scene: THREE.Scene, camera: THREE.Camera): void;
  setOn(on: boolean): void;
  update(frame: {
    dt: number;
    /** The strip's speed, in cards per 60Hz frame. */
    speed: number;
    radius: number;
    verticalGap: number;
    angleGap: number;
    /** The helix phase at which a card faces the camera. */
    phase: number;
    camera: THREE.Camera;
    /** Pointer in NDC, or null when there is none to push with. */
    pointer: THREE.Vector2 | null;
  }): void;
  dispose(): void;
};

/* ── Noise ── */

// A tiny deterministic generator, so the beans and their textures are the
// same on every load.
const mulberry = (seed: number) => () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// Smooth 3D value noise over a hashed lattice, for the roast's mottling.
const hash3 = (x: number, y: number, z: number) => {
  const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return h - Math.floor(h);
};
const noise3 = (x: number, y: number, z: number) => {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const s = (t: number) => t * t * (3 - 2 * t);
  const fx = s(x - xi);
  const fy = s(y - yi);
  const fz = s(z - zi);
  const l = THREE.MathUtils.lerp;
  const c = (dx: number, dy: number, dz: number) =>
    hash3(xi + dx, yi + dy, zi + dz);
  return l(
    l(l(c(0, 0, 0), c(1, 0, 0), fx), l(c(0, 1, 0), c(1, 1, 0), fx), fy),
    l(l(c(0, 0, 1), c(1, 0, 1), fx), l(c(0, 1, 1), c(1, 1, 1), fx), fy),
    fz,
  );
};

/* The surface relief, in the bean's own shader: fine pitting and the faint
 * wrinkles of a roasted bean as a bump from 3D noise over the bean's own
 * space, and the oil sitting in patches on a dark roast as uneven roughness.
 * In 3D rather than from a texture because a bean has no honest uv layout —
 * any wrap of one stretches at the tips and bunches along the crease, and a
 * texture follows it there. Seeded per instance, so no two beans share a skin.
 */
const SURFACE_VERTEX = /* glsl */ `
varying vec3 vBeanPos;
`;
const SURFACE_FRAGMENT = /* glsl */ `
varying vec3 vBeanPos;
float beanHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float beanNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(beanHash(i), beanHash(i + vec3(1, 0, 0)), f.x),
        mix(beanHash(i + vec3(0, 1, 0)), beanHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(beanHash(i + vec3(0, 0, 1)), beanHash(i + vec3(1, 0, 1)), f.x),
        mix(beanHash(i + vec3(0, 1, 1)), beanHash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
`;
const BUMP = 0.7;

/* ── The bean ──
 * A parametric sphere with its poles at the bean's tips. Longitude is measured
 * from the crease, and bunched up there — the crease is a few hundredths of a
 * bean wide and needs the vertices, the smooth dome does not. Normals are
 * computed from the deformed surface, then stitched across the uv seam and
 * the poles, which a plain computeVertexNormals would leave split. */
function beanGeometry(nu: number, nv: number) {
  const roastDark = new THREE.Color("#1f0f07");
  const roastMid = new THREE.Color("#45250f");
  const roastHigh = new THREE.Color("#66391b");
  const groove = new THREE.Color("#120803");
  const chaff = new THREE.Color("#b8925e");

  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const c = new THREE.Color();

  for (let j = 0; j <= nv; j++) {
    const v = j / nv;
    const theta = v * Math.PI;
    const st = Math.sin(theta);
    const ct = Math.cos(theta);
    for (let i = 0; i <= nu; i++) {
      const t = (i / nu) * 2 - 1;
      // Dense round the crease (t = 0), sparse over the dome.
      const phi = Math.PI * (0.38 * t + 0.62 * t * t * t);
      const sx = st * Math.sin(phi);
      const sz = -st * Math.cos(phi); // negative: the flat face

      const y = HALF_L * ct;
      // A touch narrower at one end, as most beans are.
      const x = HALF_W * (1 - 0.06 * ct) * sx;
      let z =
        sz < 0
          ? -FLAT * Math.pow(-sz, 0.55)
          : DOME * Math.pow(sz, 0.9);

      // The crease: an S down the length of the flat face, deepest in the
      // middle and narrowing toward the tips, with its two lips swollen.
      const face = THREE.MathUtils.smoothstep(-sz, 0.04, 0.3);
      const centre = 0.05 * Math.sin((y / HALF_L) * 2.6);
      const width = CREASE_WIDTH * (0.55 + 0.45 * st);
      const d = x - centre;
      const g = Math.exp(-((d / width) ** 2));
      const lips = Math.exp(-((d / (width * 3)) ** 2));
      z += face * (CREASE_DEPTH * (0.4 + 0.6 * st) * g - 0.018 * lips);

      // Nothing natural is this regular.
      const lump = (noise3(x * 6 + 3, y * 6, z * 6) - 0.5) * 0.035;
      const k = 1 + lump;
      positions.push(x * k, y * k, z * k);
      uvs.push(i / nu, v);

      // The roast: mottled, a little darker toward the tips, darkest down the
      // crease walls, with silverskin caught in patches along the bottom.
      const n =
        noise3(x * 9, y * 9, z * 9) * 0.65 + noise3(x * 23, y * 23, z * 23) * 0.35;
      c.copy(roastDark).lerp(roastMid, THREE.MathUtils.smoothstep(n, 0.2, 0.65));
      c.lerp(roastHigh, THREE.MathUtils.smoothstep(n, 0.68, 0.9) * 0.6);
      c.lerp(roastDark, (1 - st) * 0.35);
      const walls = face * Math.exp(-((d / (width * 1.9)) ** 2));
      c.lerp(groove, walls * 0.75);
      const fleck = THREE.MathUtils.smoothstep(
        noise3(y * 14 + 11, 0, 5),
        0.45,
        0.7,
      );
      c.lerp(chaff, face * Math.exp(-((d / (width * 0.45)) ** 2)) * fleck * st);
      colors.push(c.r, c.g, c.b);
    }
  }

  const row = nu + 1;
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * row + i;
      const b = a + row;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  const normal = geometry.getAttribute("normal") as THREE.BufferAttribute;
  const n = new THREE.Vector3();
  const m = new THREE.Vector3();
  for (let j = 0; j <= nv; j++) {
    const a = j * row;
    const b = a + nu;
    n.fromBufferAttribute(normal, a).add(m.fromBufferAttribute(normal, b));
    n.normalize();
    normal.setXYZ(a, n.x, n.y, n.z);
    normal.setXYZ(b, n.x, n.y, n.z);
  }
  for (const j of [0, nv]) {
    n.set(0, j === 0 ? 1 : -1, 0);
    for (let i = 0; i <= nu; i++) normal.setXYZ(j * row + i, n.x, n.y, n.z);
  }
  normal.needsUpdate = true;
  geometry.computeBoundingSphere();
  return geometry;
}

export function createCoffeeBeans(
  renderer: THREE.WebGLRenderer,
  { lowPower, reducedMotion }: { lowPower: boolean; reducedMotion: boolean },
): CoffeeBeans {
  const count = lowPower ? COUNT_LOW : COUNT;
  const geometry = lowPower ? beanGeometry(64, 40) : beanGeometry(112, 64);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const envMap = pmrem.fromScene(room, 0.04).texture;
  room.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  });
  pmrem.dispose();

  const material = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.5, // varied per fragment; see SURFACE_FRAGMENT
    metalness: 0,
    clearcoat: 0.45,
    clearcoatRoughness: 0.3,
    sheen: 0.12,
    sheenColor: new THREE.Color("#8a5a36"),
    sheenRoughness: 0.6,
    envMap,
    envMapIntensity: 0.35,
    /* Not for blending — the beans are solid — but to be drawn in the
     * transparent pass, after the grid backdrop (which skips the depth test
     * and would otherwise paint its lines across them) and before the cards
     * (see renderOrder in SpiralCarousel). */
    transparent: true,
  });

  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${SURFACE_VERTEX}`)
      .replace(
        "#include <begin_vertex>",
        // Offset per instance, so each bean is a different patch of noise.
        `#include <begin_vertex>
        vBeanPos = position * 16.0 + float(gl_InstanceID) * vec3(7.31, 3.17, 5.71);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${SURFACE_FRAGMENT}`)
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        float oil = smoothstep(0.3, 0.7, beanNoise(vBeanPos * 0.35));
        roughnessFactor = mix(0.26, 0.62, oil);`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        {
          // Pitting over wrinkles, as a bump: the height's screen-space
          // slope tilts the normal (three's own bump-map method, from a
          // height that is computed rather than sampled).
          float h = beanNoise(vBeanPos) * 0.6 + beanNoise(vBeanPos * 2.7) * 0.4;
          vec3 sx = normalize(dFdx(-vViewPosition));
          vec3 sy = normalize(dFdy(-vViewPosition));
          vec3 r1 = cross(sy, normal);
          vec3 r2 = cross(normal, sx);
          float det = dot(sx, r1) * faceDirection;
          vec2 dh = vec2(dFdx(h), dFdy(h)) * ${BUMP.toFixed(2)};
          vec3 grad = sign(det) * (dh.x * r1 + dh.y * r2);
          normal = normalize(abs(det) * normal - grad);
        }`,
      );
  };

  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  // Instances span the whole helix; the base bean's bounds say nothing.
  mesh.frustumCulled = false;
  mesh.renderOrder = 0;
  mesh.visible = false;

  const rand = mulberry(42);
  const tint = new THREE.Color();
  const beans: Bean[] = [];
  for (let i = 0; i < count; i++) {
    const axis = new THREE.Vector3(
      rand() - 0.5,
      rand() - 0.5,
      rand() - 0.5,
    ).normalize();
    const q = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize(),
      rand() * Math.PI * 2,
    );
    beans.push({
      // Evenly along the band with a little play, so no stretch of it is bare.
      u: (i + rand() * 0.8) / count,
      ring: RING_IN + rand() * (RING_OUT - RING_IN),
      dy: (rand() * 2 - 1) * JITTER_Y,
      da: (rand() * 2 - 1) * JITTER_ANGLE,
      size: SIZE_MIN + rand() * (SIZE_MAX - SIZE_MIN),
      bobPhase: rand() * Math.PI * 2,
      axis,
      spin: 0.35 + rand() * 0.9,
      q,
      offset: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      grow: 0,
      delay: rand() * POUR_STAGGER,
      state: "parked",
      freeFor: 0,
    });
    // Lighter and darker roasts in the same bag.
    const shade = 0.8 + rand() * 0.38;
    tint.setRGB(shade, shade * (0.97 + rand() * 0.04), shade * 0.95);
    mesh.setColorAt(i, tint);
  }
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

  // The beans' own light. The cards are unlit ShaderMaterials and ignore it.
  const group = new THREE.Group();
  const key = new THREE.DirectionalLight("#ffe0b8", 2.8);
  key.position.set(-3, 5, 6);
  const rim = new THREE.DirectionalLight("#ffb46e", 1.5);
  rim.position.set(4, 1.5, -5);
  const fill = new THREE.HemisphereLight("#f0d6b2", "#1e130c", 0.3);
  group.add(key, rim, fill, mesh);

  let on = false;
  let sinceOn = 0;
  let time = 0;

  const slot = new THREE.Vector3();
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const matrix = new THREE.Matrix4();
  const spinStep = new THREE.Quaternion();
  const ray = new THREE.Ray();
  const closest = new THREE.Vector3();
  const away = new THREE.Vector3();
  const hidden = new THREE.Matrix4().makeScale(0, 0, 0);

  const setOn = (next: boolean) => {
    if (next === on) return;
    on = next;
    sinceOn = 0;
    for (const bean of beans) {
      if (on) {
        // A bean still falling from the last time is caught where it is;
        // one already gone waits its turn in the pour.
        bean.state = bean.state === "free" ? "held" : "waiting";
      } else if (bean.state === "held" || bean.state === "waiting") {
        if (bean.state === "waiting") {
          bean.state = "parked";
          continue;
        }
        bean.state = "free";
        bean.freeFor = 0;
        // Tossed a little up and about, then gravity and the spin of the
        // spiral have them (see the "free" branch of update).
        bean.vel.x += (rand() - 0.5) * 1.5;
        bean.vel.y += 1 + rand() * 2;
        bean.vel.z += (rand() - 0.5) * 1.5;
      }
    }
    mesh.visible = true;
  };

  const update: CoffeeBeans["update"] = ({
    dt,
    speed,
    radius,
    verticalGap,
    angleGap,
    phase,
    camera,
    pointer,
  }) => {
    if (!mesh.visible) return;
    time += dt;
    sinceOn += dt;

    // The cards' helix climbs `k` per radian; the beans' is the same helix
    // half a turn further on. See the top of the file.
    const k = verticalGap / angleGap;
    const lift = Math.PI * k;
    const sMin = (-BAND_Y - lift) / k;
    const span = (2 * BAND_Y) / k;

    // The strip moves `speed` cards per 60Hz frame; that is angleGap radians
    // of orbit per card, of which the ribbon keeps FOLLOW.
    const follow = THREE.MathUtils.clamp(
      speed * 60 * angleGap * FOLLOW,
      -MAX_FOLLOW,
      MAX_FOLLOW,
    );
    const travel =
      ((reducedMotion ? follow : follow + DRIFT) * dt) / span;
    const rush = Math.min(Math.abs(follow) / MAX_FOLLOW, 1);

    if (pointer) {
      ray.origin.setFromMatrixPosition(camera.matrixWorld);
      ray.direction
        .set(pointer.x, pointer.y, 0.5)
        .unproject(camera)
        .sub(ray.origin)
        .normalize();
    }

    let any = false;
    for (let i = 0; i < beans.length; i++) {
      const bean = beans[i];
      bean.u = (((bean.u - travel) % 1) + 1) % 1;

      if (bean.state === "parked") {
        mesh.setMatrixAt(i, hidden);
        continue;
      }
      any = true;

      const s = sMin + bean.u * span;
      const angle = s + phase + bean.da;
      const r = radius + bean.ring;
      const bob = reducedMotion
        ? 0
        : Math.sin(time * 0.9 + bean.bobPhase) * BOB;
      const y = (s + Math.PI) * k + bean.dy + bob;
      slot.set(Math.cos(angle) * r, y, Math.sin(angle) * r);

      if (bean.state === "waiting" && sinceOn >= bean.delay) {
        bean.state = "held";
        if (reducedMotion) {
          bean.offset.set(0, 0, 0);
          bean.vel.set(0, 0, 0);
        } else {
          // Poured from above the top of the screen, a little further out
          // than its slot and behind it round the orbit, so it is drawn into
          // place along the spiral rather than dropped straight down.
          const out = 0.6 + rand() * 1.6;
          const lead = -0.9 - rand() * 0.7;
          const a0 = angle + lead;
          const r0 = r + out;
          bean.offset.set(
            Math.cos(a0) * r0 - slot.x,
            BAND_Y + 0.8 + rand() * 1.8 - y,
            Math.sin(a0) * r0 - slot.z,
          );
          bean.vel.set(0, -3 - rand() * 2, 0);
        }
      }
      if (bean.state === "waiting") {
        mesh.setMatrixAt(i, hidden);
        continue;
      }

      if (bean.state === "held") {
        // A spring back to the slot, stepped finely enough to stay stable on
        // a long frame.
        for (let left = dt; left > 0; left -= 1 / 120) {
          const h = Math.min(left, 1 / 120);
          bean.vel.addScaledVector(bean.offset, -STIFFNESS * h);
          bean.vel.multiplyScalar(Math.max(0, 1 - DAMPING * h));
          bean.offset.addScaledVector(bean.vel, h);
        }
        bean.grow += (1 - bean.grow) * (1 - Math.exp(-GROW_RATE * dt));
      } else {
        bean.freeFor += dt;
        bean.vel.y -= GRAVITY * dt;
        // Outward, away from the axis, as if spun off the spiral.
        away.set(slot.x + bean.offset.x, 0, slot.z + bean.offset.z);
        if (away.lengthSq() > 1e-6)
          bean.vel.addScaledVector(away.normalize(), 3 * dt);
        bean.offset.addScaledVector(bean.vel, dt);
        if (bean.freeFor > LEAVE_HOLD)
          bean.grow *= Math.exp(-LEAVE_SHRINK * dt);
        if (bean.grow < 0.01 || reducedMotion) {
          bean.state = "parked";
          bean.grow = 0;
          bean.offset.set(0, 0, 0);
          bean.vel.set(0, 0, 0);
          mesh.setMatrixAt(i, hidden);
          continue;
        }
      }

      pos.copy(slot).add(bean.offset);

      // The pointer brushes beans aside; they swing back on their spring.
      let stir = 0;
      if (pointer && bean.state === "held") {
        ray.closestPointToPoint(pos, closest);
        away.subVectors(pos, closest);
        const dist = away.length();
        if (dist < PUSH_RADIUS && dist > 1e-4) {
          const f = (1 - dist / PUSH_RADIUS) ** 2;
          bean.vel.addScaledVector(away.divideScalar(dist), f * PUSH * dt);
          stir = f;
        }
      }

      if (!reducedMotion) {
        // Tumbling, faster in flight, under a scrub and when brushed.
        const flight = Math.min(bean.vel.length() / 4, 1);
        const w = bean.spin * (1 + flight * 3 + rush * 4 + stir * 6);
        spinStep.setFromAxisAngle(bean.axis, w * dt);
        bean.q.multiply(spinStep);
      }

      // Shrunk away at the ends of the band, where it wraps.
      const edge = THREE.MathUtils.smoothstep(
        BAND_Y - Math.abs(y - bean.dy - bob),
        0,
        BAND_FADE,
      );
      const size = bean.size * bean.grow * edge;
      scale.set(size, size, size);
      matrix.compose(pos, bean.q, scale);
      mesh.setMatrixAt(i, matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    // Everything has gone and nothing is coming: stop drawing, stop updating.
    if (!any && !on) mesh.visible = false;
  };

  /* A physical material is one of three's heaviest programs to link, and
   * left to the first frame the beans are drawn on it would land on the click
   * that pours them, as a stall. Built while the loader is still up instead,
   * with the mesh made visible just for the call, since compile skips hidden
   * objects. Not compileAsync: in this three it polls a program it has not
   * always made yet and throws. */
  const warm = (scene: THREE.Scene, camera: THREE.Camera) => {
    const was = mesh.visible;
    mesh.visible = true;
    renderer.compile(group, camera, scene);
    mesh.visible = was;
  };

  return {
    object: group,
    warm,
    setOn,
    update,
    dispose() {
      geometry.dispose();
      material.dispose();
      envMap.dispose();
      mesh.dispose();
      key.dispose();
      rim.dispose();
      fill.dispose();
    },
  };
}
