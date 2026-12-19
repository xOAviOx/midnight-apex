import { cabin } from './Cabin';
import { noseAssembly } from './Nose';
import { shapes, coachwork } from './Coachwork';
import * as THREE from 'three';
import { texture, radialCanvas } from '../render/Textures';
import { Mesher, Role, type HalfProfile, type Section } from './Mesher';
import { CARS, type CarSpec } from './CarSpecs';
import { type Look, factory, currentLook, alloys } from './Custom';
import { paintBody } from './Paint';
import { HALF_BASE, HALF_TRACK, WHEEL_RADIUS } from './Suspension';

export interface CarVisual {
  spec: CarSpec;
  readonly look: Readonly<Look>;
  group: THREE.Group;
  steerPivots: THREE.Group[]; // front wheels (yaw)
  spinGroups: THREE.Group[]; // all wheels (roll)
  exhausts: THREE.Vector3[]; // local-space nitro spawn points
  paint: THREE.MeshPhysicalMaterial;
  glass: THREE.MeshPhysicalMaterial;
  headlights: THREE.Material[];
  tails: THREE.Material[];
  setBrake(v: number): void;
  setBoost(active: boolean): void;
  setBounce(comp: number[]): void; // per-corner visual drop, from suspension
  dispose(): void;
}

interface Materials {
  paint: THREE.MeshPhysicalMaterial;
  carbon: THREE.MeshStandardMaterial;
  chrome: THREE.MeshStandardMaterial;
  glass: THREE.MeshPhysicalMaterial;
  head: THREE.MeshStandardMaterial;
  tail: THREE.MeshStandardMaterial;
  amber: THREE.MeshStandardMaterial;
  tire: THREE.MeshStandardMaterial;
  rim: THREE.MeshStandardMaterial;
  interior: THREE.MeshStandardMaterial;
}

const wheelTireGeo = (() => {
  // lathe around Y then rotated so the axle lies on X
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.232, -0.145),
    new THREE.Vector2(0.249, -0.163),
    new THREE.Vector2(0.252, -0.167),
    new THREE.Vector2(0.256, -0.167),
    new THREE.Vector2(0.263, -0.163),
    new THREE.Vector2(0.29, -0.163),
    new THREE.Vector2(0.301, -0.165),
    new THREE.Vector2(0.305, -0.162),
    new THREE.Vector2(0.325, -0.152),
    new THREE.Vector2(WHEEL_RADIUS, -0.125),
    ...[-0.084, -0.027, 0.027, 0.084].flatMap((x) => [
      new THREE.Vector2(WHEEL_RADIUS, x - 0.005),
      new THREE.Vector2(0.338, x - 0.003),
      new THREE.Vector2(0.338, x + 0.003),
      new THREE.Vector2(WHEEL_RADIUS, x + 0.005),
    ]),
    new THREE.Vector2(WHEEL_RADIUS, 0.125),
    new THREE.Vector2(0.325, 0.152),
    new THREE.Vector2(0.26, 0.16),
    new THREE.Vector2(0.205, 0.128),
  ];
  const g = new THREE.LatheGeometry(pts, 64);
  g.rotateZ(Math.PI / 2);
  // Preserve the actual radial distance on the sidewall for the moulded lettering.
  for (let i = 0; i < g.attributes.uv.count; i++) {
    g.attributes.uv.setY(i, (pts[i % pts.length].x - 0.232) / 0.113);
  }
  return g;
})();

function rubberMap() {
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 128;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#212126';
  c.fillRect(0, 0, 2048, 128);
  for (let x = 0; x < 2048; x += 8) {
    c.fillStyle = '#292a2d';
    c.fillRect(x, 14, 4, 16);
  }
  c.fillStyle = '#333337';
  c.fillRect(0, 37, 2048, 2);
  c.fillRect(0, 98, 2048, 2);
  c.textAlign = 'center';
  for (const x of [256, 1280]) {
    c.font = 'italic 900 34px Arial';
    c.fillStyle = '#404146';
    c.fillText('V E L O C E', x, 81);
    c.font = 'bold 21px Arial';
    c.fillText('275 / 35  ZR 20      102 Y', x + 512, 73);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.anisotropy = 4;
  return map;
}

const wheelRimGeo = (() => {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.02, -0.123),
    new THREE.Vector2(0.07, -0.123),
    new THREE.Vector2(0.08, -0.117),
    new THREE.Vector2(0.171, -0.117),
    new THREE.Vector2(0.175, -0.105),
    new THREE.Vector2(0.176, -0.086),
    new THREE.Vector2(0.199, -0.086),
    new THREE.Vector2(0.205, -0.1),
    new THREE.Vector2(0.205, 0.1),
    new THREE.Vector2(0.19, 0.092),
    new THREE.Vector2(0.13, 0.075),
    new THREE.Vector2(0.02, 0.055),
  ];
  const g = new THREE.LatheGeometry(pts, 40);
  g.rotateZ(Math.PI / 2);
  const colors: number[] = [];
  for (let i = 0; i < g.attributes.position.count; i++) {
    const j = i % pts.length;
    const grey = j === 2 || j === 3 ? 0.24 : 0.014;
    colors.push(grey, grey, grey);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return g;
})();
const rotor = new THREE.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.45,
  metalness: 0.68,
  side: THREE.DoubleSide,
});
const brakeGeo = new THREE.BoxGeometry(0.04, 0.17, 0.069);
const brakePaint = new THREE.MeshStandardMaterial({ color: 0xe8250a, roughness: 0.36, metalness: 0.34 });

let materials: Materials | null = null;

export function carMaterials(): Materials {
  if (materials) return materials;
  materials = {
    paint: new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      metalness: 0.54,
      roughness: 0.24,
      clearcoat: 1.0,
      clearcoatRoughness: 0.16,
      envMapIntensity: 1.4,
      side: THREE.DoubleSide,
    }),
    carbon: new THREE.MeshStandardMaterial({
      color: 0x14161a,
      metalness: 0.5,
      roughness: 0.42,
      side: THREE.DoubleSide,
    }),
    chrome: new THREE.MeshStandardMaterial({
      color: 0xcfd6de,
      metalness: 1.0,
      roughness: 0.16,
      side: THREE.DoubleSide,
    }),
    glass: new THREE.MeshPhysicalMaterial({
      color: 0x0a0d12,
      metalness: 0.2,
      roughness: 0.06,
      transparent: false,
      opacity: 1,
      side: THREE.DoubleSide,
      envMapIntensity: 1.6,
    }),
    head: new THREE.MeshStandardMaterial({
      color: 0xe8f2ff,
      emissive: 0xbfd8ff,
      emissiveIntensity: 2.6,
      roughness: 0.3,
      metalness: 0.2,
      side: THREE.DoubleSide,
    }),
    tail: new THREE.MeshStandardMaterial({
      color: 0x30060a,
      emissive: 0xff0501,
      emissiveIntensity: 1.8,
      roughness: 0.3,
      metalness: 0.2,
      side: THREE.DoubleSide,
    }),
    amber: new THREE.MeshStandardMaterial({
      color: 0x402200,
      emissive: 0xffa028,
      emissiveIntensity: 1.6,
      roughness: 0.4,
      side: THREE.DoubleSide,
    }),
    tire: new THREE.MeshStandardMaterial({
      map: rubberMap(),
      roughness: 0.96,
      metalness: 0.0,
      side: THREE.DoubleSide,
    }),
    rim: new THREE.MeshStandardMaterial({
      color: 0x9aa3ad,
      metalness: 0.95,
      roughness: 0.28,
      side: THREE.DoubleSide,
    }),
    interior: new THREE.MeshStandardMaterial({
      color: 0x101216,
      roughness: 0.9,
      side: THREE.DoubleSide,
    }),
  };
  return materials;
}

type Shape = (typeof shapes)[CarSpec['style']];
type Point = [number, number, number];

function buildBody(spec: CarSpec, sh: Shape, exhausts: THREE.Vector3[], look: Look): Mesher {
  const m = new Mesher();
  const rear = -sh.len / 2,
    nose = -rear;
  const coupe = spec.style === 'coupe' || spec.style === 'gt';

  const { deck } = sh;
  const width = coachwork(m, spec.style, look);
  const box = spec.style === 'coupe',
    retro = spec.style === 'curvy',
    gt = spec.style === 'gt',
    slick = spec.style === 'slick',
    hyper = spec.style === 'hyper',
    wedge = spec.style === 'wedge';
  const track = look.kit === 3;
  // Rear bumper, grilles, diffuser and wing
  const tailY = deck - 0.142;
  const face = (coords: number[][], z: number, role: number, thick = 0.014) => {
    m.addPanel(
      coords.map(([x, y]) => [x, y, z] as Point),
      role,
      thick,
      [0, 0, -1],
    );
  };
  face(
    [
      [-0.86, deck - 0.027],
      [0.86, deck - 0.027],
      [0.807, deck - 0.278],
      [-0.807, deck - 0.278],
    ],
    rear - 0.012,
    retro ? Role.Paint : Role.Carbon,
  );
  // Rounded, projecting bumper with a lip, plate recess and lower valance.
  const bumper: Section[] = [];
  for (const [offset, w, y, h] of [
    [0.39, 0.879, 0.445, 0.244],
    [0.18, 0.862, 0.469, 0.243],
    [0.03, 0.856, 0.47, 0.221],
    [-0.024, 0.849, 0.478, 0.204],
    [-0.061, 0.827, 0.504, 0.159],
    [-0.068, 0.778, 0.51, 0.139],
  ]) {
    bumper.push({
      z: rear + offset,
      profile: [
        [w - 0.036, y - h],
        [w, y - h + 0.046],
        [w, y + h - 0.067],
        [w - 0.012, y + h - 0.033],
        [w - 0.041, y + h - 0.007],
        [w - 0.11, y + h],
        [0, y + h + 0.006],
      ],
    });
  }
  m.addLoft(bumper.reverse(), Role.Paint, { capStart: 0.017 });
  const apron = hyper || slick ? 0.474 : wedge ? 0.425 : gt ? 0.345 : 0.37;
  face(
    [
      [-0.89, 0.14],
      [-0.81, apron],
      [-0.41, apron + 0.028],
      [-0.28, 0.33],
      [0.28, 0.33],
      [0.41, apron + 0.028],
      [0.81, apron],
      [0.89, 0.14],
    ],
    rear - 0.087,
    Role.Interior,
  );
  face(
    [
      [-0.248, 0.37],
      [0.248, 0.37],
      [0.255, 0.58],
      [-0.255, 0.58],
    ],
    rear - 0.089,
    Role.Carbon,
  );
  face(
    [
      [-0.85, 0.105],
      [0.85, 0.105],
      [0.9, 0.165],
      [-0.9, 0.165],
    ],
    rear + 0.027,
    Role.Carbon,
    0.12,
  );
  noseAssembly(m, spec.style, look);
  // Recessed number plate, reverse lights and brushed trim.
  for (const s of [-1, 1]) {
    face(
      [
        [s * 0.248, 0.433],
        [s * 0.36, 0.445],
        [s * 0.363, 0.476],
        [s * 0.248, 0.478],
      ],
      rear - 0.107,
      Role.Chrome,
      0.008,
    );
    m.addTube([s * 0.24, 0.37, rear - 0.102], [s * 0.24, 0.569, rear - 0.102], 0.008, 5, Role.Carbon);
    m.addTube([s * 0.237, 0.376, rear - 0.103], [0, 0.376, rear - 0.103], 0.006, 5, Role.Carbon);
    m.addTube(
      [s * 0.85, deck - 0.29, rear - 0.046],
      [s * 0.121, deck - 0.29, rear - 0.046],
      0.008,
      5,
      Role.Carbon,
    );
  }
  // Louvered bumper outlets behind the rear wheels, or the narrow
  // cooling slots under the light bar on the flat-six.
  for (const s of [-1, 1]) {
    if (hyper || wedge || slick) {
      face(
        [
          [s * 0.369, 0.394],
          [s * 0.817, 0.398],
          [s * 0.798, 0.598],
          [s * (wedge ? 0.614 : 0.431), 0.572],
        ],
        rear - 0.096,
        Role.Interior,
      );
      for (let i = 0; i < 5; i++) {
        const y = 0.419 + i * 0.032;
        const x = wedge ? 0.427 + 0.045 * i : 0.402 + 0.011 * i;
        m.addTube([s * x, y, rear - 0.116], [s * 0.783, y + 0.014, rear - 0.116], 0.008, 6, Role.Carbon);
      }
    } else if (gt) {
      for (let i = 0; i < 16; i++) {
        const x = 0.274 + i * 0.031;
        m.addTube(
          [s * x, 0.628, rear - 0.069],
          [s * (x + 0.022), 0.558, rear - 0.088],
          0.009,
          5,
          Role.Interior,
        );
      }
    } else if (box) {
      for (let i = 0; i < 3; i++) {
        const z = rear + 0.091 + i * 0.049,
          w = width(z) + 0.006;
        m.addTube([s * w, 0.406, z], [s * (w - 0.009), 0.546, z - 0.025], 0.012, 7, Role.Carbon);
      }
    }
    // A formed diffuser closes the valance underneath the tail pipes.
    m.addStrip(
      Array.from({ length: 20 }, (_, j) => {
        const u = j / 19,
          x = s * (0.209 + 0.717 * u);
        return [
          [x, 0.128, rear + 0.16],
          [x, 0.104, rear - 0.12 + 0.19 * u ** 8],
          [x, 0.118 + 0.056 * u ** 8, rear - 0.142 + 0.176 * u ** 8],
          [x, 0.163 + 0.035 * u ** 8, rear - 0.101 + 0.131 * u ** 8],
        ];
      }),
      Role.Carbon,
    );
  }
  // Small badge and center stop light in the smoked lamp panel.
  face(
    [
      [-0.135, deck - 0.055],
      [0.135, deck - 0.055],
      [0.12, deck - 0.069],
      [-0.12, deck - 0.069],
    ],
    rear - 0.03,
    Role.Tail,
  );
  face(
    [
      [-0.052, tailY - 0.047],
      [0, tailY + 0.032],
      [0.057, tailY - 0.047],
      [0, tailY - 0.005],
    ],
    rear - 0.056,
    Role.Chrome,
  );
  const attack = look.spoiler === 4;
  const wingY = deck + (attack ? 0.512 : coupe ? 0.296 : 0.31);
  const span = attack ? 1.075 : 0.931;
  if (look.spoiler >= 3) {
    m.addStrip(
      Array.from({ length: 25 }, (_, i) => {
        const u = i / 12 - 1;
        const x = span * u,
          h = wingY + 0.037 * u * u,
          z = rear + 0.103 * u * u;
        return [
          [x, h - 0.009, z + 0.136],
          [x, h + 0.01, z + 0.14],
          [x, h + 0.045, z - 0.137],
          [x, h + 0.038, z - 0.153],
          [x, h + 0.02, z - 0.143],
          [x, h - 0.021, z + 0.064],
          [x, h - 0.009, z + 0.136],
        ];
      }),
      box && !attack ? Role.Paint : Role.Carbon,
    );
    if (attack)
      m.addPanel(
        [
          [-span, wingY + 0.106, rear - 0.192],
          [span, wingY + 0.106, rear - 0.192],
          [span, wingY + 0.08, rear - 0.056],
          [-span, wingY + 0.08, rear - 0.056],
        ],
        Role.Carbon,
        0.02,
      );
  } else if (look.spoiler) {
    const duck = look.spoiler === 2;
    m.addStrip(
      Array.from({ length: 25 }, (_, i) => {
        const u = i / 12 - 1;
        const x = 0.865 * u,
          h = deck + (duck ? 0.16 : 0.084) - 0.063 * u * u,
          z = rear + 0.082 * u * u;
        return [
          [x, deck - 0.023, z + 0.272],
          [x, deck + 0.037 - 0.059 * u * u, z + 0.209],
          [x, h - 0.03, z - 0.035],
          [x, h, z - 0.08],
          [x, h - 0.026, z - 0.084],
          [x, deck - 0.027, z + 0.018],
        ];
      }),
      duck ? Role.Paint : Role.Carbon,
    );
  }
  for (const s of [-1, 1]) {
    if (look.spoiler >= 3) {
      const x = span * s;
      m.addPanel(
        [
          [x, wingY + (attack ? 0.152 : 0.095), rear - 0.144],
          [x, wingY + 0.052, rear + 0.198],
          [x, wingY - 0.025, rear + 0.194],
          [x, wingY - (attack ? 0.13 : 0.058), rear - 0.088],
        ],
        Role.Carbon,
        0.019,
        [s, 0, 0],
      );
      const b = s * (attack ? 0.43 : 0.633);
      m.addPanel(
        [
          [b, deck - 0.02, rear + 0.08],
          [b, deck - 0.02, rear + 0.253],
          [b, wingY, rear + 0.08],
          [b, wingY + 0.025, rear - 0.052],
        ],
        Role.Carbon,
        0.034,
        [s, 0, 0],
      );
    }
    // Heat shields and recessed bores. Use the actual outlet locations
    // for boost jets and exhaust particles, including the quad systems.
    const pipes = hyper
      ? [0.142]
      : wedge
        ? [0.319]
        : slick
          ? [0.196]
          : gt
            ? [0.523, 0.698]
            : retro
              ? [0.497, 0.658]
              : [0.606];
    for (const dx of pipes) {
      const ex = s * dx,
        cy = slick ? 0.291 : 0.255,
        scale = pipes.length === 2 ? 0.695 : 1;
      const count = wedge ? 6 : 36;
      m.addStrip(
        Array.from({ length: count + 1 }, (_, j) => {
          const angle = (j * 2 * Math.PI) / count;
          const edge = (r: number, dz: number): Point => [
            ex + scale * r * (hyper ? 1.17 : wedge ? 1.26 : 1) * Math.cos(angle),
            cy + scale * r * (gt ? 0.87 : hyper ? 0.825 : 1) * Math.sin(angle),
            rear - dz,
          ];
          return [
            edge(0.113, 0.056),
            edge(0.104, 0.133),
            edge(0.099, 0.141),
            edge(0.089, 0.141),
            edge(0.085, 0.133),
            edge(0.079, 0.1),
          ];
        }),
        Role.Chrome,
      );
      m.addTube([ex, cy, rear - 0.095], [ex, cy, rear - 0.112], scale * 0.09, 22, Role.Interior);
      exhausts.push(new THREE.Vector3(ex, cy, rear - 0.142));
    }
    for (const dx of hyper || slick
      ? [0.325, 0.548, 0.813]
      : wedge
        ? [0.069, 0.502, 0.751]
        : track
          ? [0.06, 0.205, 0.359, 0.813]
          : [0.083, 0.257, 0.812]) {
      const x = s * dx;
      m.addPanel(
        [
          [x, track ? 0.062 : 0.103, rear - (track ? 0.216 : 0.14)],
          [x, 0.236, rear - 0.046],
          [x, 0.19, rear + 0.18],
          [x, 0.083, rear + 0.19],
        ],
        Role.Carbon,
        0.018,
        [s, 0, 0],
      );
    }
    if (box || retro) {
      for (const x of retro ? [0.658] : [0.493, 0.726]) {
        const rad = retro ? 0.109 : x > 0.6 ? 0.108 : 0.092;
        m.addTube([x * s, tailY, rear - 0.025], [x * s, tailY, rear - 0.052], rad + 0.008, 24, Role.Interior);
        m.addTube([x * s, tailY, rear - 0.052], [x * s, tailY, rear - 0.063], rad, 32, Role.Tail);
        m.addTube([x * s, tailY, rear - 0.064], [x * s, tailY, rear - 0.068], rad * 0.72, 24, Role.Interior);
        m.addTube([x * s, tailY, rear - 0.069], [x * s, tailY, rear - 0.071], rad * 0.22, 12, Role.Tail);
        for (let n = 0; n < 20; n++) {
          const a = (n * Math.PI) / 10;
          const dx = x * s + rad * 0.84 * Math.sin(a),
            dy = tailY + rad * 0.84 * Math.cos(a);
          m.addTube([dx, dy, rear - 0.064], [dx, dy, rear - 0.067], 0.004, 5, Role.Chrome);
        }
      }
    } else {
      if (hyper || gt) {
        const t = tailY;
        face(
          [
            [0, t],
            [0.829 * s, t + 0.046],
            [0.81 * s, t + 0.087],
            [0, t + 0.021],
          ],
          rear - 0.044,
          Role.Tail,
        );
        if (gt)
          face(
            [
              [0.81 * s, t + 0.062],
              [0.774 * s, t - 0.043],
              [0.535 * s, t - 0.062],
              [0.519 * s, t - 0.026],
              [0.74 * s, t - 0.012],
            ],
            rear - 0.046,
            Role.Tail,
          );
      } else if (wedge) {
        for (const dx of [0.31, 0.527, 0.744]) {
          const x = s * dx;
          for (const dy of [0.062, -0.062])
            m.addTube(
              [x, tailY + dy, rear - 0.039],
              [x - 0.119 * s, tailY, rear - 0.039],
              0.015,
              6,
              Role.Tail,
            );
        }
      } else
        for (const off of [0, 0.069]) {
          face(
            [
              [0.79 * s, tailY + 0.068 - off],
              [0.76 * s, tailY + 0.037 - off],
              [0.18 * s, tailY - 0.003 - off],
              [0.2 * s, tailY + 0.024 - off],
            ],
            rear - 0.039,
            Role.Tail,
          );
        }
    }
    const x = width(nose - 0.262) - 0.002;
    m.addPanel(
      [
        [s * (x + 0.019), 0.411, nose - 0.328],
        [s * (x - 0.016), 0.398, nose - 0.199],
        [s * (x - 0.016), 0.376, nose - 0.194],
        [s * (x + 0.018), 0.39, nose - 0.317],
      ],
      Role.Amber,
      0.004,
      [s, 0, 0],
    );
    if (wedge || hyper || slick) {
      const x = s * (wedge ? 0.626 : 0.445);
      m.addTube([x, 0.568, rear - 0.116], [s * 0.787, 0.59, rear - 0.116], 0.009, 6, Role.Tail);
    } else if (gt) {
      face(
        [
          [s * 0.359, 0.444],
          [s * 0.733, 0.445],
          [s * 0.814, 0.473],
          [s * 0.365, 0.465],
        ],
        rear - 0.088,
        Role.Tail,
      );
    } else if (box) {
      face(
        [
          [s * 0.48, 0.445],
          [s * 0.79, 0.47],
          [s * 0.794, 0.486],
          [s * 0.49, 0.459],
        ],
        rear - 0.086,
        Role.Tail,
      );
    }
  }
  return m;
}

// The six forged centres share a barrel. The lips, spoke edges, hub, bolts
// and vent holes are batched once per design and reused across all four corners.
const centres = new Map<number, THREE.BufferGeometry>();
function wheelCentre(kind: number) {
  const cached = centres.get(kind);
  if (cached) return cached;
  const m = new Mesher(),
    n = [10, 6, 5, 12, 10, 5][kind],
    branch = kind === 2 || kind === 4;
  const point = (r: number, a: number, x: number): Point => [x, r * Math.cos(a), r * Math.sin(a)];
  for (let i = 0; i < n; i++) {
    const a = (i * 2 * Math.PI) / n;
    for (const d of branch ? [-1, 1] : [1]) {
      const sweep = [0.09, 0, 0.32, 0.38, 0.31, -0.1][kind] * d;
      const width = [0.077, 0.151, 0.069, 0.174, 0.036, 0.235][kind];
      const offset = [0, 0, 0.115, 0.14, 0.041, 0.04][kind] * d;
      m.addStrip(
        [0.034, 0.074, 0.125, 0.178, 0.206, 0.22].map((r, j) => {
          const t = (r - 0.034) / 0.186,
            mid = a + offset + sweep * (branch ? Math.max(0, t - 0.29) : t * t);
          const w = width * (0.65 + (0.35 * 0.16) / r) * (kind === 3 ? 1.3 - t * 0.78 : 1);
          const x = [0.157, 0.163, 0.176, 0.18, 0.171, 0.165][j] - (kind === 5 ? 0.014 : 0);
          return [
            point(r, mid - w, x - 0.022),
            point(r, mid - w, x - 0.003),
            point(r, mid - w * 0.8, x),
            point(r, mid, x + 0.002),
            point(r, mid + w * 0.8, x),
            point(r, mid + w, x - 0.003),
            point(r, mid + w, x - 0.022),
          ];
        }),
        Role.Rim,
      );
    }
  }
  m.addTube([0.128, 0, 0], [0.165, 0, 0], 0.059, 32, Role.Rim, 0.051);
  m.addTube([0.162, 0, 0], [0.173, 0, 0], 0.024, 24, Role.Rim);
  const geo = m.buildRoles([Role.Rim], () => [1, 1, 1])!;
  centres.set(kind, geo);
  return geo;
}
const hardware = (() => {
  const m = new Mesher();
  for (const [count, r, x, rad] of [
    [5, 0.037, 0.166, 0.008],
    [27, 0.159, 0.117, 0.0045],
    [27, 0.143, 0.117, 0.004],
  ]) {
    for (let j = 0; j < count; j++) {
      const a = (2 * Math.PI * j) / count + r * 4,
        y = r * Math.cos(a),
        z = r * Math.sin(a);
      m.addTube([x, y, z], [x + (count === 5 ? 0.009 : 0.001), y, z], rad, 6, Role.Interior);
    }
  }
  return m.buildRoles([Role.Interior], () => [1, 1, 1])!;
})();
const lipGeo = new THREE.TorusGeometry(0.219, 0.01, 10, 64).rotateY(Math.PI / 2).translate(0.161, 0, 0);
function buildWheel(mats: Materials, kind: number, rim: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  g.add(
    new THREE.Mesh(wheelTireGeo, mats.tire),
    new THREE.Mesh(wheelRimGeo, rotor),
    new THREE.Mesh(lipGeo, kind === 4 || kind === 5 ? mats.chrome : rim),
    new THREE.Mesh(wheelCentre(kind), rim),
    new THREE.Mesh(hardware, mats.interior),
  );
  for (const item of g.children.slice(1)) item.scale.set(1, 1.106, 1.106);
  return g;
}

// Soft contact shadows keep the tires and floor pan grounded on reflective streets.
const contactGeo = new THREE.PlaneGeometry(3.15, 6.45).rotateX(-Math.PI / 2);
let contactMat: THREE.MeshBasicMaterial;
function groundShadow(group: THREE.Group) {
  if (!contactMat) {
    const canvas = document.createElement('canvas');
    canvas.width = 96;
    canvas.height = 192;
    const g = canvas.getContext('2d')!;
    g.filter = 'blur(7px)';
    g.fillStyle = '#000';
    g.fillRect(16, 24, 64, 144);
    const map = new THREE.CanvasTexture(canvas);
    contactMat = new THREE.MeshBasicMaterial({
      map,
      transparent: true,
      opacity: 0.79,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
  }
  const shade = new THREE.Mesh(contactGeo, contactMat);
  shade.position.y = 0.058;
  shade.renderOrder = 4;
  shade.name = 'underbody';
  group.add(shade);
}
let plate: THREE.MeshBasicMaterial;
const plateGeo = new THREE.PlaneGeometry(0.435, 0.16);
function addPlate(group: THREE.Group, z: number) {
  if (!plate) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 96;
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#10151b';
    g.fillRect(0, 0, 256, 96);
    g.strokeStyle = '#555e67';
    g.lineWidth = 5;
    g.strokeRect(3, 3, 250, 90);
    g.fillStyle = '#eceef5';
    g.textAlign = 'center';
    g.font = 'bold 56px sans-serif';
    g.fillText('APEX', 128, 66);
    g.font = 'bold 13px sans-serif';
    g.fillStyle = '#f0b98e';
    g.fillText('PORT  MERIDIAN', 128, 19);
    for (const x of [18, 238])
      for (const y of [14, 81]) {
        g.fillStyle = '#a4a5aa';
        g.beginPath();
        g.arc(x, y, 3, 0, Math.PI * 2);
        g.fill();
      }
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    plate = new THREE.MeshBasicMaterial({ map });
  }
  const p = new THREE.Mesh(plateGeo, plate);
  p.position.set(0, 0.475, z - 0.106);
  p.rotation.y = Math.PI;
  group.add(p);
}

// The two additive shells share one geometry and material. Their narrow end
// points down local -Z, away from the car.
const jetGeo = new THREE.CylinderGeometry(0.09, 0.016, 1.06, 12, 1, true)
  .translate(0, -0.53, 0)
  .rotateX(Math.PI / 2);
const jetMat = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  side: THREE.DoubleSide,
  vertexShader: `varying float heat;
    void main(){heat=uv.y;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
  fragmentShader: `varying float heat;
    void main(){
      vec3 jet=mix(vec3(.08,.26,2.8),vec3(1.9,4.2,6.),pow(heat,4.));
      gl_FragColor=vec4(jet,heat*.72);
    }`,
});

export function buildCar(spec: CarSpec, opts: { player?: boolean; look?: Look } = {}): CarVisual {
  const mats = carMaterials();
  const sh = shapes[spec.style];
  const look = opts.look ?? (opts.player ? currentLook(spec) : factory(spec));
  const exhausts: THREE.Vector3[] = [];
  const mesher = buildBody(spec, sh, exhausts, look);
  if (opts.player) cabin(mesher, spec.style);

  const group = new THREE.Group();
  addPlate(group, -sh.len / 2);
  groundShadow(group);
  const geos: THREE.BufferGeometry[] = [];
  const add = (roles: number[], mat: THREE.Material, colorFor?: (r: number) => [number, number, number]) => {
    const g = mesher.buildRoles(roles, colorFor ?? (() => [1, 1, 1]));
    if (!g) return null;
    geos.push(g);
    const mesh = new THREE.Mesh(g, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = false;
    group.add(mesh);
    return mesh;
  };

  const paintMat = mats.paint.clone();
  const paint = add([Role.Paint], paintMat)!;
  paintBody(paintMat, paint.geometry, look);
  const alloy = mats.rim.clone();
  alloy.color.set(alloys[look.alloy]);
  alloy.metalness = 0.78;
  add([Role.Carbon], mats.carbon);
  add([Role.Chrome], mats.chrome);
  const glazing = opts.player ? mats.glass.clone() : mats.glass;
  if (opts.player) {
    glazing.color.set(0x17222c);
    glazing.metalness = 0.13;
    glazing.transparent = true;
    glazing.opacity = 0.55;
    glazing.depthWrite = false;
    glazing.envMapIntensity = 1.25;
  }
  add([Role.Glass], glazing);
  add([Role.Interior], mats.interior);
  add([Role.Amber], mats.amber);
  const headMat = mats.head.clone();
  const tailMat = mats.tail.clone();
  const headMesh = add([Role.Head], headMat);
  add([Role.Tail], tailMat);
  headMesh && (headMesh.castShadow = false);

  // wheels: steering pivot -> spin group -> meshes
  const steerPivots: THREE.Group[] = [];
  const spinGroups: THREE.Group[] = [];
  const corners: Array<[number, number, boolean]> = [
    [-HALF_TRACK, HALF_BASE, true],
    [HALF_TRACK, HALF_BASE, true],
    [-HALF_TRACK, -HALF_BASE, false],
    [HALF_TRACK, -HALF_BASE, false],
  ];
  for (const [x, z, front] of corners) {
    const pivot = new THREE.Group();
    pivot.position.set(x + Math.sign(x) * (look.kit >= 2 ? 0.055 : 0), WHEEL_RADIUS, z);
    const spin = new THREE.Group();
    const wheel = buildWheel(mats, look.rim, alloy);
    if (x < 0) wheel.scale.x = -1;
    // Attach the caliper to the steering knuckle so it does not spin with the rim.
    if (opts.player) {
      const caliper = new THREE.Mesh(brakeGeo, brakePaint);
      caliper.position.set(Math.sign(x) * 0.129, 0, front ? -0.138 : 0.138);
      pivot.add(caliper);
    }
    spin.add(wheel);
    pivot.add(spin);
    group.add(pivot);
    steerPivots.push(pivot);
    spinGroups.push(spin);
  }

  const flareMap = texture(
    radialCanvas(96, [
      [0, '#ff1001'],
      [0.24, '#ff090280'],
      [0.56, '#ff08012a'],
      [1, '#ff000000'],
    ]),
    true,
  );
  const flareMat = new THREE.SpriteMaterial({
    map: flareMap,
    opacity: 0.63,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  for (const side of [-1, 1]) {
    const flare = new THREE.Sprite(flareMat);
    flare.position.set(side * 0.61, sh.deck - 0.142, -sh.len / 2 - 0.11);
    flare.scale.set(0.82, 0.52, 1);
    group.add(flare);
  }
  const jets = exhausts.map((p) => {
    const jet = new THREE.Mesh(jetGeo, jetMat);
    jet.position.copy(p);
    jet.visible = false;
    group.add(jet);
    return jet;
  });
  const visual: CarVisual = {
    look,
    spec,
    group,
    steerPivots,
    spinGroups,
    exhausts,
    paint: paintMat,
    glass: glazing,
    headlights: [headMat],
    tails: [tailMat],
    setBoost(active: boolean) {
      for (const jet of jets) {
        jet.visible = active;
        if (active) jet.scale.z = 0.6 + Math.random() * 0.7;
      }
    },
    setBrake(v: number) {
      tailMat.emissiveIntensity = 1.58 + v * 2.4;
      flareMat.opacity = 0.7 + v * 0.8;
    },
    setBounce(drop: number[]) {
      for (let i = 0; i < 4; i++) steerPivots[i].position.y = WHEEL_RADIUS + (drop[i] ?? 0);
    },
    dispose() {
      for (const g of geos) g.dispose();
      paintMat.map?.dispose();
      paintMat.dispose();
      alloy.dispose();
      if (opts.player) glazing.dispose();
      headMat.dispose();
      flareMap.dispose();
      flareMat.dispose();
      tailMat.dispose();
    },
  };

  return visual;
}

export function buildTrafficCar(shape = 0): THREE.Group {
  // Sedan, estate and crossover share a wheelbase and contact footprint.
  const estate = shape === 1,
    suv = shape === 2;
  const m = new Mesher();
  const L = 4.4,
    hw = 0.88;
  const secs: Section[] = [];
  for (let i = 0; i <= 10; i++) {
    const z = -L / 2 + (i / 10) * L;
    const f = i / 10;
    const w = hw * (1 - 0.18 * Math.abs(f - 0.5) * 2 * 0.5);
    const top = (suv ? 0.78 : 0.62) + 0.1 * Math.sin(Math.PI * Math.min(1, Math.max(0, (f - 0.1) / 0.8)));
    const profile: HalfProfile = [
      [w * 0.98, 0.22],
      [w, 0.45],
      [w, top],
      [w * 0.81, top + 0.04],
      [w * 0.3, top + 0.06],
      [0, top + 0.07],
    ];
    secs.push({ z, profile });
  }
  m.addLoft(secs, Role.Interior, { capStart: 0.05, capEnd: 0.05 });
  const mats = carMaterials();
  const g = m.buildRoles([Role.Interior], () => [0.62, 0.63, 0.66]);
  const group = new THREE.Group();
  const body = new THREE.Mesh(
    g!,
    new THREE.MeshStandardMaterial({
      color: 0x565a60,
      roughness: 0.27,
      metalness: 0.51,
      side: THREE.DoubleSide,
    }),
  );
  body.castShadow = true;
  group.add(body);
  const glass = new Mesher();
  glass.addLoft(
    [estate || suv ? -2 : -1.62, estate || suv ? -1.5 : -0.82, -0.54, 0.28, 0.52, 1.32].map((z, i) => {
      const y = [0.76, 1.29, 1.35, 1.35, 1.29, 0.76][i] + (suv ? 0.3 : estate ? 0.08 : 0);
      return {
        z,
        profile: [
          [0.794, 0.68],
          [0.649, y - 0.04],
          [0, y],
        ] as HalfProfile,
      };
    }),
    Role.Glass,
  );
  const cap = new THREE.Mesh(
    glass.buildRoles([Role.Glass], () => [1, 1, 1])!,
    mats.glass,
  );
  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.076, estate || suv ? 1.85 : 1.15), body.material);
  roof.position.set(0, suv ? 1.63 : estate ? 1.41 : 1.33, estate || suv ? -0.54 : -0.14);
  group.add(cap, roof);
  // wheels
  const wheels: THREE.Mesh[] = [];
  for (const [x, z] of [
    [-0.82, 1.3],
    [0.82, 1.3],
    [-0.82, -1.3],
    [0.82, -1.3],
  ]) {
    const w = new THREE.Mesh(wheelTireGeo, mats.tire);
    w.position.set(x, 0.32, z);
    w.scale.set(0.94, 0.92, 0.94);
    wheels.push(w);
    group.add(w);
  }
  group.userData.wheels = wheels;
  groundShadow(group);
  addPlate(group, -L / 2 + 0.032);
  // Inset rear lamps, front running lights, mirror stalks and rims.
  const detail = new Mesher();
  const rearHeight = suv ? 1.55 : estate ? 1.33 : 1.27;
  for (const s of [-1, 1]) {
    if (estate || suv) {
      detail.addTube(
        [0.56 * s, rearHeight + 0.15, -1.4],
        [0.56 * s, rearHeight + 0.15, 0.33],
        0.035,
        6,
        Role.Chrome,
      );
      detail.addTube([0.787 * s, 0.749, -1.29], [0.656 * s, rearHeight, -1.29], 0.043, 6, Role.Carbon);
    }
    detail.addTube(
      [0.77 * s, suv ? 0.84 : 0.711, -1.85],
      [0.78 * s, suv ? 0.83 : 0.71, 1.24],
      0.02,
      5,
      Role.Chrome,
    );
    detail.addTube([0.8 * s, 0.78, 1.19], [0.65 * s, rearHeight, 0.46], 0.033, 6, Role.Carbon);
    detail.addTube([0.35 * s, 0.19, -2.12], [0.35 * s, 0.19, -2.32], 0.069, 10, Role.Chrome);
    for (let n = 0; n < 3; n++)
      detail.addTube([0, 0.32 + n * 0.06, 2.28], [s * 0.364, 0.32 + n * 0.06, 2.28], 0.016, 4, Role.Chrome);
  }
  detail.addTube([-0.73, 0.25, -2.24], [0.73, 0.25, -2.24], 0.069, 8, Role.Carbon);
  detail.addTube([-0.25, 0.68, -2.258], [0.25, 0.68, -2.258], 0.018, 5, Role.Chrome);
  for (const side of [-1, 1]) {
    const s = side;
    detail.addPanel(
      [
        [s * 0.38, 0.52, -2.27],
        [s * 0.79, 0.56, -2.27],
        [s * 0.79, 0.66, -2.27],
        [s * 0.38, 0.61, -2.27],
      ],
      Role.Tail,
      0.044,
      [0, 0, 1],
    );
    detail.addPanel(
      [
        [s * 0.33, 0.49, 2.26],
        [s * 0.77, 0.49, 2.26],
        [s * 0.794, 0.59, 2.26],
        [s * 0.33, 0.56, 2.26],
      ],
      Role.Head,
      0.08,
      [0, 0, -1],
    );
    detail.addTube([s * 0.77, 0.82, 0.63], [s * 0.99, 0.85, 0.63], 0.056, 6, Role.Carbon);
    detail.addTube([s * 0.8, 0.74, -0.26], [s * 0.65, 1.32, -0.26], 0.031, 6, Role.Carbon);
    detail.addTube([s * 0.85, 0.24, -1.07], [s * 0.85, 0.24, 1.07], 0.042, 5, Role.Carbon);
    for (const z of [-1.3, 1.3]) {
      detail.addTube([s * 0.92, 0.32, z], [s * 0.969, 0.32, z], 0.19, 16, Role.Rim);
      detail.addTube([s * 0.968, 0.32, z], [s * 0.981, 0.32, z], 0.12, 12, Role.Carbon);
    }
  }
  detail.addPanel(
    [
      [-0.31, 0.252, 2.27],
      [0.31, 0.252, 2.27],
      [0.38, 0.52, 2.27],
      [-0.38, 0.52, 2.27],
    ],
    Role.Carbon,
    0.036,
    [0, 0, -1],
  );
  group.userData.stopLights = mats.tail.clone();
  for (const [role, mat] of [
    [Role.Chrome, mats.chrome],
    [Role.Tail, group.userData.stopLights],
    [Role.Head, mats.head],
    [Role.Carbon, mats.carbon],
    [Role.Rim, mats.rim],
  ] as const)
    group.add(
      new THREE.Mesh(
        detail.buildRoles([role], () => [1, 1, 1])!,
        mat,
      ),
    );
  return group;
}

let glowTexture: THREE.Texture;
export function buildCopCar(): {
  group: THREE.Group;
  barMaterials: THREE.MeshStandardMaterial[];
  wheels: THREE.Mesh[];
} {
  const group = buildTrafficCar();
  // muscle proportions: widen + spoiler-ish stance
  group.scale.set(1.08, 1.06, 1.05);
  const mats = carMaterials();
  const body = group.children[0] as THREE.Mesh;
  (body.material as THREE.MeshStandardMaterial).color.setHex(0x0d1420);
  const barMats: THREE.MeshStandardMaterial[] = [];
  const barY = 1.44;
  for (const side of [-1, 1]) {
    const panel = new THREE.Mesh(
      new THREE.BoxGeometry(0.022, 0.47, 1.83),
      new THREE.MeshStandardMaterial({ color: 0xeaf2fc }),
    );
    panel.position.set(0.89 * side, 0.481, 0);
    group.add(panel);
  }
  for (const side of [-1, 1]) {
    const m = new THREE.MeshStandardMaterial({
      color: 0x111111,
      emissive: side < 0 ? 0x2244ff : 0xff2222,
      emissiveIntensity: 0,
      roughness: 0.4,
    });
    barMats.push(m);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.1, 0.16), m);
    bar.position.set(side * 0.22, barY, 0.25);
    group.add(bar);
    glowTexture ??= texture(
      radialCanvas(64, [
        [0, '#ffffff'],
        [0.14, '#ffffffae'],
        [0.48, '#ffffff38'],
        [1, '#ffffff00'],
      ]),
      true,
      1,
    );
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture,
        color: m.emissive,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    glow.position.set(side * 0.32, barY + 0.082, 0.25);
    glow.scale.set(2.76, 1.14, 1);
    const reflection = new THREE.Mesh(
      new THREE.PlaneGeometry(6, 7.6).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        map: glowTexture,
        color: m.emissive,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        opacity: 0.52,
      }),
    );
    reflection.position.set(1.24 * side, 0.062, 0);
    reflection.renderOrder = 5;
    group.add(glow, reflection);
    m.userData.pulse = (active: boolean) => {
      glow.visible = reflection.visible = active;
    };
  }
  const wheels = (group.userData.wheels as THREE.Mesh[]) ?? [];
  return { group, barMaterials: barMats, wheels };
}

export const ALL_SPECS = CARS;
