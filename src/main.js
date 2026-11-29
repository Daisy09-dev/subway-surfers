import * as THREE from 'three';
import { createRoadRushMusic } from './music.js';
import { createMultiplayer } from './multiplayer.js';
const roadMusic = createRoadRushMusic();

import { chooseQuestion, evaluateAnswer } from './quiz/questions.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// =====================================================================
// CONFIG – tweak the feel of the game here
// =====================================================================
let selectedLevel = 'beginner';
const LEVELS = { beginner:{speed:13,quizInterval:250}, intermediate:{speed:19,quizInterval:180}, pro:{speed:25,quizInterval:120} };
const CONFIG = {
  // Drop a rigged/animated GLB (e.g. from Meshy or Tripo) at this path to replace
  // the built-in runner. Clips whose names contain "run"/"walk", "jump" and
  // "roll"/"slide" are picked up automatically. Set to '' to always use the built-in runner.
  playerModel: 'assets/player.glb',
  playerModelHeight: 1.8,        // model is auto-scaled to this height (metres)
  playerModelRotationY: Math.PI, // most generated models face +Z; the runner runs toward -Z

  laneWidth: 2.4,
  startSpeed: 15,      // units per second
  maxSpeed: 36,
  acceleration: 0.22,  // speed gained per second
  gravity: 42,
  jumpVelocity: 13.5,  // peak ≈ 2.2 m: clears barriers, NOT trains (use the ramps)
  rollDuration: 0.7,
  movingTrainSpeed: 9,
};

// =====================================================================
// Constants & helpers
// =====================================================================
const LANE_W = CONFIG.laneWidth;
const TRAIN_H = 3.0;
const TRAIN_W = 2.1;
const RAMP_LEN = 7;
const TILE_LEN = 40;
const NUM_TILES = 6;
const SPAWN_AHEAD = 170;
const DESPAWN_BEHIND = 20;
const PLAYER_HALF_W = 0.32;
const PLAYER_HALF_D = 0.3;
const STAND_H = 1.75;
const ROLL_H = 0.9;
const TOP_SNAP = 0.45; // how far below a train roof you can be and still land on it

const laneX = (l) => (l - 1) * LANE_W;
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const damp = (k, dt) => 1 - Math.exp(-k * dt);
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function weighted(weights) {
  let total = 0;
  for (const k in weights) total += weights[k];
  let r = Math.random() * total;
  for (const k in weights) {
    r -= weights[k];
    if (r <= 0 && weights[k] > 0) return k;
  }
  return 'low';
}

// =====================================================================
// Renderer, scene, camera, lights
// =====================================================================
const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 3));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const SKY = 0x9fd8ff;
const scene = new THREE.Scene();
scene.background = null;
const landscapes = [
 ['01 · Coastal Sunset','coastal-sunset.jpg',0xe6a75e],
 ['02 · Province Road','province-mud.jpg',0xb9a18a],
 ['03 · Manila After Dark','manila-night.jpg',0x253343],
 ['04 · Mountain Barangay','mountain-village.jpg',0x9fd8ff]
];
const backdrop = document.createElement('div');
Object.assign(backdrop.style,{position:'fixed',inset:'0',backgroundSize:'cover',backgroundRepeat:'no-repeat',backgroundPosition:'50% 75%',backgroundColor:'#9fd8ff',pointerEvents:'none'});
backdrop.style.transform = 'none';
canvas.before(backdrop);
Object.assign(canvas.style,{position:'fixed',inset:'0',background:'transparent',zIndex:'1'});
// Perspective road flow: sample the photographic foreground as a repeating
// ground texture, keeping the original skyline and camera stationary.
const roadFlow = document.createElement('canvas');
Object.assign(roadFlow.style,{position:'fixed',inset:'0',width:'100%',height:'100%',pointerEvents:'none'});
backdrop.appendChild(roadFlow);
const flowCtx = roadFlow.getContext('2d');
let flowPhoto = null;
function drawRoadFlow(distance) {
 if (!flowPhoto || !flowCtx) return;
 const w=Math.min(innerWidth,1600), h=Math.round(w*innerHeight/innerWidth);
 if(roadFlow.width!==w || roadFlow.height!==h){roadFlow.width=w;roadFlow.height=h;}
 flowCtx.clearRect(0,0,w,h);
 const horizon=h*0.56, iw=flowPhoto.naturalWidth, ih=flowPhoto.naturalHeight;
 for(let y=Math.ceil(horizon+8);y<h;y+=2){
   const p=(y-horizon)/(h-horizon);
   const depth=5/Math.max(p,0.02);
   const phase=((depth+distance*0.16)%1+1)%1;
   const sy=ih*(0.79+phase*0.19);
   const half=w*0.48*p;
   flowCtx.globalAlpha=Math.min(0.85,p*1.8);
   flowCtx.drawImage(flowPhoto,iw*0.40,sy,iw*0.20,Math.max(1,ih*0.002),w/2-half,y,half*2,2);
 }
 flowCtx.globalAlpha=1;
}
let landscapeIndex = -1;
function updateLandscape(score) {
 const i = Math.floor(score / 250) % landscapes.length;
 if(i === landscapeIndex) return;
 landscapeIndex = i;
 const [name,file,color] = landscapes[i];
 document.getElementById('chapter-hud').textContent = name;
 if (typeof terrainRoad !== 'undefined') terrainRoad.color.setHex([0x77736c,0x927251,0x343b43,0x99958b][i]);
 sun.intensity = i === 2 ? 0.65 : 2.3;
 backdrop.style.backgroundColor = '#' + color.toString(16).padStart(6,'0');
 backdrop.style.backgroundImage = 'url("./assets/backgrounds/' + file + '")';
 flowPhoto=null;
 const photo=new Image();
 photo.onload=()=>{if(landscapeIndex===i) flowPhoto=photo;};
 photo.src='./assets/backgrounds/'+file;
 scene.fog.color.setHex(color);
 backdrop.setAttribute('aria-label',name);
}

scene.fog = new THREE.Fog(SKY, 95, 220);

const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 400);
camera.position.set(0, 4.3, 7.8);

scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7a66, 1.7));
const sun = new THREE.DirectionalLight(0xfff4e0, 2.3);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 30, bottom: -30, near: 1, far: 90 });
sun.shadow.bias = -0.0005;
scene.add(sun, sun.target);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// =====================================================================
// Procedural textures & materials
// =====================================================================
function canvasTexture(w, h, draw, rx = 1, ry = 1) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx, ry);
  t.anisotropy = 4;
  return t;
}
function stripes(colA, colB) {
  return canvasTexture(256, 64, (g, w, h) => {
    g.fillStyle = colA;
    g.fillRect(0, 0, w, h);
    g.fillStyle = colB;
    for (let x = -h; x < w + h; x += 64) {
      g.beginPath();
      g.moveTo(x, h);
      g.lineTo(x + h, 0);
      g.lineTo(x + h + 32, 0);
      g.lineTo(x + 32, h);
      g.fill();
    }
  });
}
const gravelTex = canvasTexture(256, 256, (g, w, h) => {
  g.fillStyle = '#9a8f80';
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 2500; i++) {
    const v = 110 + Math.random() * 90;
    g.fillStyle = `rgb(${v},${v - 8},${v - 20})`;
    g.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 3, 2 + Math.random() * 3);
  }
}, 8, 6);
const windowsTex = canvasTexture(128, 256, (g, w, h) => {
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, w, h);
  for (let y = 12; y < h - 10; y += 28) {
    for (let x = 10; x < w - 10; x += 30) {
      g.fillStyle = Math.random() < 0.3 ? '#fff1b8' : '#5d7088';
      g.fillRect(x, y, 18, 16);
    }
  }
});

const std = (o) => new THREE.MeshStandardMaterial(o);
const MAT = {
  gravel: std({ map: gravelTex, roughness: 1 }),
  bed: std({ color: 0x6b5847, roughness: 1 }),
  rail: std({ color: 0xc9ced6, metalness: 0.8, roughness: 0.3 }),
  sleeper: std({ color: 0x5a4030, roughness: 0.9 }),
  wall: std({ color: 0xb9b3a8, roughness: 0.95 }),
  wallTop: std({ color: 0x8f8a80, roughness: 0.95 }),
  buildings: [0xf2c6a0, 0xd98e73, 0xa7c4d9, 0xe8dcc0, 0xc7a6d9, 0x9fd1b5, 0xf0a1a1].map(
    (c) => std({ color: c, map: windowsTex, roughness: 0.9 })
  ),
  trains: [0x2f7de1, 0xe24b3b, 0x2bb673, 0xf2a72e, 0x8e5bd6].map((c) =>
    std({ color: c, roughness: 0.45, metalness: 0.25 })
  ),
  trainDark: std({ color: 0x1d2533, roughness: 0.7 }),
  trainWindow: std({ color: 0x9fd0ff, emissive: 0x1a3550, roughness: 0.15, metalness: 0.3 }),
  headlight: new THREE.MeshBasicMaterial({ color: 0xfff3a0 }),
  headlightHot: new THREE.MeshBasicMaterial({ color: 0xff5533 }),
  ramp: std({ color: 0x8c929c, roughness: 0.8, metalness: 0.2 }),
  post: std({ color: 0x555c66, roughness: 0.6, metalness: 0.4 }),
  stripeRW: std({ map: stripes('#ffffff', '#e8262b'), roughness: 0.6 }),
  stripeYB: std({ map: stripes('#ffd21a', '#1b1b1b'), roughness: 0.6 }),
  coin: std({ color: 0xffc61a, emissive: 0xb07000, emissiveIntensity: 0.6, metalness: 0.35, roughness: 0.3 }),
  // built-in runner
  hoodie: std({ color: 0xff7a1a, roughness: 0.8 }),
  pants: std({ color: 0x2b4c8c, roughness: 0.85 }),
  skin: std({ color: 0xf1c27d, roughness: 0.7 }),
  cap: std({ color: 0xe8253b, roughness: 0.6 }),
  shoe: std({ color: 0xffffff, roughness: 0.6 }),
};

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
function box(mat, sx, sy, sz, x = 0, y = 0, z = 0, shadow = true) {
  const m = new THREE.Mesh(UNIT_BOX, mat);
  m.scale.set(sx, sy, sz);
  m.position.set(x, y, z);
  m.castShadow = shadow;
  m.receiveShadow = true;
  return m;
}

// =====================================================================
// World tiles (ground, rails, walls, buildings) – recycled endlessly
// =====================================================================
const SLEEPERS_PER_LANE = 20;
const sleeperGeo = new THREE.BoxGeometry(1.9, 0.1, 0.35);
const groundGeo = new THREE.PlaneGeometry(70, TILE_LEN).rotateX(-Math.PI / 2);
const tiles = [];
const terrainRoad = std({map:gravelTex,color:0xb39a73,roughness:1});
const roadSurface = canvasTexture(512,512,(ctx,w,h)=>{
 ctx.fillStyle='#777777';ctx.fillRect(0,0,w,h);
 for(let i=0;i<24000;i++){const v=65+Math.floor(Math.random()*95);ctx.fillStyle='rgb('+v+','+v+','+v+')';ctx.fillRect(Math.random()*w,Math.random()*h,2,2);}
},2,8);
const movingRoad = std({map:roadSurface,color:0x77736c,roughness:0.85});
const lanePaint=std({color:0xe4ded0,roughness:0.9});
const poleMat=std({color:0x494747,roughness:0.7});
const lampMat=std({color:0xffdc98,emissive:0xffb34d,emissiveIntensity:1.3});
const terrainGrass = std({color:0x657747,roughness:1});
const timber = std({color:0x806044,roughness:1});
const roof = std({color:0x554437,roughness:1});
const leaves = std({color:0x416238,roughness:1});
const roofGeo = new THREE.ConeGeometry(1,1,4);
const crownGeo = new THREE.IcosahedronGeometry(1,0);

function makeTile() {
  const g = new THREE.Group();
  const ground = new THREE.Mesh(groundGeo, MAT.gravel);
  ground.receiveShadow = true;
  ground.material = terrainGrass;
  ground.visible = false;
  ground.scale.x = 0.55;
  g.add(ground);
  const roadShadow = new THREE.Mesh(new THREE.PlaneGeometry(LANE_W * 3 + 0.6, TILE_LEN).rotateX(-Math.PI/2), new THREE.ShadowMaterial({opacity:0.28}));
  roadShadow.receiveShadow = true;
  roadShadow.visible = true;
  g.add(roadShadow);
  const surface=new THREE.Mesh(new THREE.PlaneGeometry(LANE_W*3+0.6,TILE_LEN).rotateX(-Math.PI/2),movingRoad);
  surface.position.y=-0.015;surface.receiveShadow=true;g.add(surface);
  const markings=new THREE.Group();g.add(markings);
  for(let z=-TILE_LEN/2+2;z<TILE_LEN/2-1;z+=6)for(const x of [-LANE_W/2,LANE_W/2])markings.add(box(lanePaint,0.10,0.025,2.5,x,0.012,z,false));
  const rural=new THREE.Group(),urban=new THREE.Group();g.add(rural,urban);
  for(const side of [-1,1])for(let z=-TILE_LEN/2+5;z<TILE_LEN/2;z+=12){
    const x=side*(LANE_W*1.5+1.4);
    urban.add(box(poleMat,0.12,5.2,0.12,x,2.6,z,false));
    urban.add(box(poleMat,0.9,0.10,0.12,x-side*0.4,5.1,z,false));
    urban.add(box(lampMat,0.45,0.13,0.25,x-side*0.85,5.05,z,false));
    const trunk=box(timber,0.24,3.6,0.24,x+side*1.5,1.8,z,false);rural.add(trunk);
    const crown=new THREE.Mesh(crownGeo,leaves);crown.position.set(x+side*1.5,4,z);crown.scale.set(1.4,1.1,1.4);rural.add(crown);
    rural.add(box(timber,0.12,0.85,0.12,x,0.42,z,false));
  }
  g.userData.scenery={rural,urban,markings};
  for(const side of []) {
    for(let j=0;j<2;j++) {
      const z=-TILE_LEN/2+8+j*18, x=side*(8+j*2);
      g.add(box(timber,0.42,4,0.42,x,2,z));
      const crown=new THREE.Mesh(crownGeo,leaves); crown.position.set(x,4.5,z); crown.scale.set(2,1.5,2); crown.castShadow=true; g.add(crown);
      if(j===1){const hx=side*12; g.add(box(timber,5,2.8,4,hx,1.4,z)); const top=new THREE.Mesh(roofGeo,roof); top.rotation.y=Math.PI/4; top.scale.set(4,2,4); top.position.set(hx,3.7,z); top.castShadow=true; g.add(top);}
    }
  }

  const sleepers = new THREE.InstancedMesh(sleeperGeo, MAT.sleeper, 3 * SLEEPERS_PER_LANE);
  const m = new THREE.Matrix4();
  let i = 0;
  for (let l = 0; l < 3; l++) {
    // Rails hidden so the photographed road remains visible.

    for (let k = 0; k < SLEEPERS_PER_LANE; k++) {
      m.makeTranslation(laneX(l), 0.05, -TILE_LEN / 2 + (k + 0.5) * (TILE_LEN / SLEEPERS_PER_LANE));
      sleepers.setMatrixAt(i++, m);
    }
  }
  sleepers.receiveShadow = true;
  sleepers.visible = false;
  g.add(sleepers);

  const wallX = LANE_W * 1.5 + 0.9;
  for (const s of [-1, 1]) {


  }

  g.userData.buildings = [];
  for (const s of [-1, 1]) {
    for (let k = 0; k < 4; k++) {
      const b = box(MAT.buildings[0], 1, 1, 1, 0, 0, 0, false);
      b.userData = { side: s, slot: k };
      g.add(b);
      g.userData.buildings.push(b);
    }
  }
  randomizeBuildings(g);
  scene.add(g);
  return g;
}

function randomizeBuildings(tile) {
  for (const b of tile.userData.buildings) {
    const w = rand(6, 11);
    const h = rand(7, 24);
    const d = rand(7, 9.5);
    b.visible = false;
    b.material = pick(MAT.buildings);
    b.scale.set(w, h, d);
    b.position.set(b.userData.side * (6.2 + w / 2 + rand(0, 2.5)), h / 2, -TILE_LEN / 2 + b.userData.slot * 10 + 5);
  }
}

for (let i = 0; i < NUM_TILES; i++) tiles.push(makeTile());

// =====================================================================
// Obstacles: trains, ramps, barriers
// =====================================================================
const rampShape = new THREE.Shape();
rampShape.moveTo(0, 0);
rampShape.lineTo(0, TRAIN_H);
rampShape.lineTo(RAMP_LEN, 0);
rampShape.closePath();
const rampGeo = new THREE.ExtrudeGeometry(rampShape, { depth: TRAIN_W - 0.1, bevelEnabled: false });
rampGeo.rotateY(-Math.PI / 2); // shape x -> +z (toward the player), extrude depth -> -x
rampGeo.translate((TRAIN_W - 0.1) / 2, 0, 0);

// Train group origin = centre of the FRONT face at ground level; the body extends toward -z.
function makeTrain(L, withRamp, moving) {
  const g = new THREE.Group();
  const body = pick(MAT.trains);
  const bodyH = TRAIN_H - 0.35;
  g.add(box(body, TRAIN_W, bodyH, L, 0, 0.35 + bodyH / 2, -L / 2));
  g.add(box(MAT.trainDark, TRAIN_W - 0.3, 0.35, L - 0.6, 0, 0.175, -L / 2));
  for (const s of [-1, 1]) {
    g.add(box(MAT.trainWindow, 0.04, 0.7, L - 1.6, s * (TRAIN_W / 2 + 0.01), 2.05, -L / 2, false));
    g.add(box(MAT.trainDark, 0.04, 0.12, L - 0.4, s * (TRAIN_W / 2 + 0.01), 1.1, -L / 2, false));
  }
  g.add(box(MAT.trainWindow, TRAIN_W - 0.5, 0.8, 0.04, 0, 2.1, 0.01, false));
  g.add(box(MAT.trainDark, TRAIN_W - 0.4, 0.05, L - 0.4, 0, TRAIN_H + 0.02, -L / 2, false));
  const lightMat = moving ? MAT.headlightHot : MAT.headlight;
  for (const s of [-1, 1]) g.add(box(lightMat, 0.32, 0.22, 0.05, s * 0.65, 0.9, 0.02, false));
  if (withRamp) {
    const ramp = new THREE.Mesh(rampGeo, MAT.ramp);
    ramp.castShadow = true;
    ramp.receiveShadow = true;
    g.add(ramp);
  }
  return g;
}

function makeLowBarrier() {
  const g = new THREE.Group();
  for (const s of [-1, 1]) g.add(box(MAT.post, 0.12, 1.0, 0.12, s * 0.95, 0.5, 0));
  g.add(box(MAT.stripeRW, 2.0, 0.42, 0.12, 0, 0.78, 0));
  g.add(box(MAT.post, 2.0, 0.1, 0.1, 0, 0.25, 0));
  return g;
}

function makeHighBarrier() {
  const g = new THREE.Group();
  for (const s of [-1, 1]) g.add(box(MAT.post, 0.14, 2.9, 0.14, s * 1.05, 1.45, 0));
  g.add(box(MAT.stripeYB, 2.0, 1.35, 0.1, 0, 2.05, 0));
  return g;
}

const coinGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.09, 24).rotateX(Math.PI / 2);

// =====================================================================
// Player (built-in blocky runner, optionally replaced by a GLB)
// =====================================================================
function makeRunner() {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  body.add(box(MAT.hoodie, 0.7, 0.72, 0.42, 0, 1.17, 0));
  body.add(box(MAT.skin, 0.44, 0.44, 0.42, 0, 1.78, 0));
  body.add(box(MAT.cap, 0.48, 0.14, 0.46, 0, 2.0, 0));
  body.add(box(MAT.cap, 0.4, 0.05, 0.25, 0, 1.95, 0.3)); // cap brim (faces camera = backwards cap)
  const limb = (mat, w, h, x, y) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, 0);
    pivot.add(box(mat, w, h, w, 0, -h / 2, 0));
    body.add(pivot);
    return pivot;
  };
  const armL = limb(MAT.hoodie, 0.18, 0.66, -0.45, 1.5);
  const armR = limb(MAT.hoodie, 0.18, 0.66, 0.45, 1.5);
  const legL = limb(MAT.pants, 0.24, 0.8, -0.18, 0.82);
  const legR = limb(MAT.pants, 0.24, 0.8, 0.18, 0.82);
  legL.add(box(MAT.shoe, 0.28, 0.14, 0.38, 0, -0.78, -0.05));
  legR.add(box(MAT.shoe, 0.28, 0.14, 0.38, 0, -0.78, -0.05));
  scene.add(root);
  return { root, body, armL, armR, legL, legR };
}
const runner = makeRunner();


// A stylized motorcycle rider follows the runner. All geometry is generated locally.
function makeBikeChaser() {
  const root = new THREE.Group();
  const dark = new THREE.MeshStandardMaterial({color:0x172335,roughness:0.7});
  const blue = new THREE.MeshStandardMaterial({color:0x1674d1,metalness:0.3,roughness:0.4});
  const silver = new THREE.MeshStandardMaterial({color:0xd5e6ef,metalness:0.65,roughness:0.3});
  const helmet = new THREE.MeshStandardMaterial({color:0xffd33d,roughness:0.5});
  function part(material,w,h,d,x,y,z) {
    const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),material);
    m.position.set(x,y,z);m.castShadow=true;root.add(m);return m;
  }
  for (const z of [-0.85,0.85]) {
    const tire=new THREE.Mesh(new THREE.TorusGeometry(0.42,0.14,9,16),dark);
    tire.rotation.y=Math.PI/2;tire.position.set(0,0.48,z);tire.castShadow=true;root.add(tire);
    const hub=new THREE.Mesh(new THREE.CylinderGeometry(0.13,0.13,0.15,12),silver);
    hub.rotation.z=Math.PI/2;hub.position.set(0,0.48,z);root.add(hub);
  }
  part(blue,0.65,0.35,1.4,0,0.94,0);
  part(dark,0.62,0.15,0.7,0,1.2,0.18);
  part(silver,1.12,0.12,0.12,0,1.45,-0.72);
  part(dark,0.5,0.85,0.38,0,1.75,0.16);
  part(helmet,0.52,0.48,0.5,0,2.38,-0.04);
  part(silver,0.4,0.12,0.07,0,2.38,-0.31);
  part(dark,0.22,0.72,0.2,-0.36,1.62,-0.28);
  part(dark,0.22,0.72,0.2,0.36,1.62,-0.28);
  root.scale.setScalar(0.85);
  scene.add(root);
  return root;
}
const bikeChaser = makeBikeChaser();
// Remote player is a simple cyan runner, positioned relative to the local player.
const remoteRoot = new THREE.Group();
const remoteMat = new THREE.MeshStandardMaterial({color:0x00e5ff,roughness:0.6});
const remoteHead = new THREE.Mesh(new THREE.BoxGeometry(0.43,0.43,0.43),remoteMat);
remoteHead.position.y=1.75;remoteRoot.add(remoteHead);
const remoteTorso = new THREE.Mesh(new THREE.BoxGeometry(0.7,0.8,0.4),remoteMat);
remoteTorso.position.y=1.13;remoteRoot.add(remoteTorso);
for(const x of [-0.21,0.21]){
  const leg=new THREE.Mesh(new THREE.BoxGeometry(0.22,0.8,0.3),remoteMat);
  leg.position.set(x,0.4,0);remoteRoot.add(leg);
}
remoteRoot.visible=false;scene.add(remoteRoot);
let remoteState=null;
const roomStatus=document.getElementById('room-status');
const multiplayer=createMultiplayer(data=>{remoteState=data;remoteRoot.visible=!!data;},msg=>{if(roomStatus)roomStatus.textContent=msg;});
document.getElementById('create-room')?.addEventListener('click',async e=>{
  e.stopPropagation();const code=await multiplayer.create();
  if(code)document.getElementById('room-code').value=code;
});
document.getElementById('join-room')?.addEventListener('click',e=>{
  e.stopPropagation();multiplayer.join(document.getElementById('room-code').value);
});
document.getElementById('leave-room')?.addEventListener('click',e=>{e.stopPropagation();multiplayer.close();});
let lastNetworkSend=0;
function updateMultiplayer(t){
  if(multiplayer.connected&&t-lastNetworkSend>0.075){
    lastNetworkSend=t;
    multiplayer.send({x:G.px,y:G.py,z:G.pz,score:G.score,state:G.state});
  }
  if(remoteState&&G.state!=='menu'&&G.state!=='over'){
    remoteRoot.visible=true;
    // Relative offset keeps the other racer visible even if their runs start at different times.
    const delta=Math.max(-7,Math.min(7,(remoteState.z-G.pz)*0.14));
    remoteRoot.position.lerp(new THREE.Vector3(remoteState.x,Math.max(0,remoteState.y),G.pz+delta-2),0.16);
  } else remoteRoot.visible=false;
}

function updateBikeChaser(dt,t) {
  bikeChaser.visible = G.state === 'crashed' || ((G.state === 'playing' || G.state === 'quiz') && road.trust < 60);
  if(!bikeChaser.visible)return;
  const catching = G.state === 'crashed';
  const targetZ = G.pz + (catching ? 1.5 : 3.0);
  const targetX = G.px + (catching ? 0.55 : 1.85);
  bikeChaser.position.x += (targetX-bikeChaser.position.x)*damp(5,dt);
  bikeChaser.position.z += (targetZ-bikeChaser.position.z)*damp(catching?5:3,dt);
  bikeChaser.position.y = 0.05+Math.sin(t*18)*0.035;
  bikeChaser.rotation.z = Math.sin(t*2.5)*0.035;
}

// Original animated 3D meme-style pursuers, unlocked by checkpoint progression.
// Not based on identifiable copyrighted meme characters or recordings.
// Checkpoint meme billboards: stand on road ahead, pop, then pursue the runner.
// The supplied screenshots are visual references; these are lightweight drawn sprites.
const memeArt=[
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 220"><rect width="220" height="220" rx="24" fill="#efb56c"/><ellipse cx="110" cy="116" rx="78" ry="82" fill="#e7ba83"/><ellipse cx="54" cy="83" rx="28" ry="57" fill="#b9844f"/><ellipse cx="168" cy="83" rx="28" ry="57" fill="#b9844f"/><ellipse cx="81" cy="116" rx="9" ry="11" fill="#2b211d"/><ellipse cx="140" cy="116" rx="9" ry="11" fill="#2b211d"/><ellipse cx="110" cy="145" rx="24" ry="17" fill="#53392d"/><path d="M72 169 Q111 193 151 167" fill="none" stroke="#53392d" stroke-width="8" stroke-linecap="round"/><path d="M28 45 L8 4 M192 45 L213 4" stroke="#fff4db" stroke-width="8"/><text x="110" y="211" text-anchor="middle" font-size="18" font-weight="900" fill="#4b2d1d">DOGGO ALERT!</text></svg>`,
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 220"><rect width="220" height="220" rx="24" fill="#39435f"/><path d="M40 122 Q15 9 110 11 Q209 9 180 126" fill="#33202b"/><ellipse cx="110" cy="113" rx="73" ry="88" fill="#efc6b2"/><path d="M33 96 Q30 4 107 14 Q192 0 189 93 L164 66 L62 67Z" fill="#2d1c28"/><ellipse cx="83" cy="108" rx="11" ry="14" fill="#fff"/><ellipse cx="139" cy="108" rx="11" ry="14" fill="#fff"/><circle cx="84" cy="109" r="5"/><circle cx="140" cy="109" r="5"/><ellipse cx="111" cy="159" rx="25" ry="36" fill="#5e2535"/><ellipse cx="111" cy="179" rx="12" ry="9" fill="#e67d91"/><text x="110" y="215" text-anchor="middle" font-size="19" font-weight="900" fill="#fff">AAAAAH!</text></svg>`
];
const memeMilestones=[15,45];
// Screen-space picture companions remain visible on mobile even when the 3D camera moves.
const memeOverlay=document.createElement('div');
memeOverlay.id='meme-chase-overlay';
Object.assign(memeOverlay.style,{position:'fixed',inset:'0',pointerEvents:'none',zIndex:'2',overflow:'hidden'});
document.body.appendChild(memeOverlay);
const memeCards=memeArt.map((svg,i)=>{
  const img=document.createElement('img');
  img.alt=i===0?'Chasing dog meme':'Chasing screaming meme';
  img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
  Object.assign(img.style,{position:'absolute',bottom:i===0?'16%':'24%',left:i===0?'4%':'auto',right:i===1?'4%':'auto',width:'clamp(70px,19vw,150px)',height:'auto',filter:'drop-shadow(0 5px 9px #0009)',display:'none',transition:'transform 120ms linear'});
  memeOverlay.appendChild(img);return img;
});
const memeSprites=memeArt.map((svg,i)=>{
  const texture=new THREE.TextureLoader().load('data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg));
  texture.colorSpace=THREE.SRGBColorSpace;
  const material=new THREE.MeshBasicMaterial({map:texture,transparent:true,side:THREE.DoubleSide,depthWrite:false});
  const mesh=new THREE.Mesh(new THREE.PlaneGeometry(2.15,2.15),material);
  mesh.visible=false;mesh.position.set(i===0?-2.4:2.4,1.7,-memeMilestones[i]);
  scene.add(mesh);
  return {mesh,unlocked:false,pop:0,lastObstacle:-Infinity};
});
function resetMemeSprites(){
  memeSprites.forEach((m,i)=>{
    if(m.throwing)scene.remove(m.throwing.projectile);
    m.unlocked=false;m.pop=0;m.lastObstacle=-Infinity;m.throwing=null;
    m.mesh.visible=false;
    memeCards[i].style.display='none';
    m.mesh.position.set(i===0?-2.4:2.4,1.7,-memeMilestones[i]);
    m.mesh.scale.setScalar(1);
  });
}
// Animated obstacle throw: the pursuer winds up, launches a visible barrier,
// and the barrier becomes collidable only after landing on the road.
function memeObstacle(m,i){
  if(m.throwing)return false;
  const lane=G.lane;
  const z=G.pz-Math.max(38,G.speed*2.4);
  if(obstacles.some(o=>o.lane===lane&&o.zMin<z+9&&o.zMax>z-9))return false;
  const projectile=new THREE.Group();
  const material=new THREE.MeshStandardMaterial({color:i===0?0xff7c2e:0xff33a8,roughness:0.65});
  const body=new THREE.Mesh(new THREE.BoxGeometry(1.65,0.65,0.45),material);
  projectile.add(body);
  for(const x of [-0.65,0.65]){
    const stripe=new THREE.Mesh(new THREE.BoxGeometry(0.2,0.7,0.49),new THREE.MeshStandardMaterial({color:0xffffff}));
    stripe.position.x=x;projectile.add(stripe);
  }
  projectile.position.set(m.mesh.position.x,2.3,G.pz+2);
  scene.add(projectile);
  m.throwing={projectile,lane,z,elapsed:0,duration:0.95,start:projectile.position.clone()};
  return true;
}
function updateMemeThrow(m,i,dt){
  const shot=m.throwing;
  if(!shot)return;
  if(G.state!=='playing')return;
  shot.elapsed+=dt;
  const p=Math.min(1,shot.elapsed/shot.duration);
  const ease=p*p*(3-2*p);
  shot.projectile.position.set(
    shot.start.x+(laneX(shot.lane)-shot.start.x)*ease,
    2.3+Math.sin(p*Math.PI)*3.2-2.0*ease,
    shot.start.z+(shot.z-shot.start.z)*ease
  );
  shot.projectile.rotation.x+=dt*8;
  shot.projectile.rotation.z+=dt*5;
  if(p>=1){
    scene.remove(shot.projectile);
    // A real, collidable low barrier appears where the projectile lands.
    if(!obstacles.some(o=>o.lane===shot.lane&&o.zMin<shot.z+4&&o.zMax>shot.z-4)){
      const o=spawnObstacle('low',shot.lane,shot.z);
      o.memeCreated=true;
      o.mesh.traverse?.(part=>{
        if(part.isMesh&&part.material?.color&&part.material.isMeshStandardMaterial){
          part.material=part.material.clone();
          part.material.color.setHex(i===0?0xff7c2e:0xff33a8);
        }
      });
    }
    m.throwing=null;
  }
}
function updateMemeSprites(dt,t){
  const active=G.state==='playing'||G.state==='crashed'||G.state==='quiz';
  memeSprites.forEach((m,i)=>{
    if(!active){m.mesh.visible=false;memeCards[i].style.display='none';return;}
    const milestone=memeMilestones[i];
    const distance=milestone-G.score;
    if(!m.unlocked&&distance<=0){
      m.unlocked=true;m.pop=1;playOriginalChaseCue(i);
    }
    m.mesh.visible=m.unlocked||distance<70;
    memeCards[i].style.display=m.unlocked?'block':'none';
    if(m.unlocked){
      const throwPhase=m.throwing?Math.min(1,m.throwing.elapsed/m.throwing.duration):0;
      const lean=m.throwing?Math.sin(throwPhase*Math.PI)*30:Math.sin(t*5+i)*7;
      memeCards[i].style.transform='translateY('+Math.round(Math.sin(t*9+i)*12-(m.throwing?20*Math.sin(throwPhase*Math.PI):0))+'px) rotate('+Math.round((i===0?1:-1)*lean)+'deg) scale('+(1+m.pop*0.5)+')';
    }
    if(!m.mesh.visible)return;
    if(!m.unlocked){
      m.mesh.position.set(i===0?-2.4:2.4,1.7,-milestone);
      m.mesh.scale.setScalar(1);
    }else{
      const tx=G.px+(i===0?-2.15:2.15),tz=G.pz+3.1+i*1.1;
      m.mesh.position.x+=(tx-m.mesh.position.x)*Math.min(1,dt*5);
      m.mesh.position.z+=(tz-m.mesh.position.z)*Math.min(1,dt*5);
      m.pop=Math.max(0,m.pop-dt*2);
      m.mesh.scale.setScalar(1+Math.sin(t*9+i)*0.08+m.pop*0.7);
      updateMemeThrow(m,i,dt);
      if(G.state==='playing'&&G.score-m.lastObstacle>95){
        if(memeObstacle(m,i))m.lastObstacle=G.score;
      }
    }
    m.mesh.position.y=1.65+Math.sin(t*8+i)*0.2;
    m.mesh.quaternion.copy(camera.quaternion);
  });
}
function playOriginalChaseCue(level){
  ensureAudio();if(!actx)return;
  const notes=level===0?[420,630,840]:[290,220,160];
  notes.forEach((freq,i)=>{
    const at=actx.currentTime+0.03+i*0.15;
    const o=actx.createOscillator(),g=actx.createGain();
    o.type=level===0?'triangle':'sawtooth';
    o.frequency.setValueAtTime(freq,at);
    o.frequency.exponentialRampToValueAtTime(freq*0.75,at+0.15);
    g.gain.setValueAtTime(0.0001,at);
    g.gain.exponentialRampToValueAtTime(0.055,at+0.02);
    g.gain.exponentialRampToValueAtTime(0.0001,at+0.17);
    o.connect(g).connect(actx.destination);o.start(at);o.stop(at+0.18);
  });
}

// Optional GLB character
let glb = null; // { pivot, mixer, actions: {run, jump, roll}, current }
if (CONFIG.playerModel) {
  new GLTFLoader().load(
    CONFIG.playerModel,
    (gltf) => {
      const model = gltf.scene;
      model.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      const inner = new THREE.Group();
      inner.add(model);
      let bb = new THREE.Box3().setFromObject(model);
      const size = bb.getSize(new THREE.Vector3());
      model.scale.setScalar(CONFIG.playerModelHeight / (size.y || 1));
      bb = new THREE.Box3().setFromObject(model);
      const c = bb.getCenter(new THREE.Vector3());
      model.position.set(-c.x, -bb.min.y, -c.z);
      const pivot = new THREE.Group();
      pivot.add(inner);
      inner.rotation.y = CONFIG.playerModelRotationY;
      runner.root.add(pivot);
      runner.body.visible = false;

      const mixer = new THREE.AnimationMixer(model);
      const clips = gltf.animations || [];
      const find = (...names) => clips.find((cl) => names.some((n) => cl.name.toLowerCase().includes(n)));
      const actions = {};
      const runClip = find('run', 'sprint', 'jog', 'walk') || clips[0];
      const jumpClip = find('jump');
      const rollClip = find('roll', 'slide', 'crouch');
      if (runClip) actions.run = mixer.clipAction(runClip);
      if (jumpClip) actions.jump = mixer.clipAction(jumpClip);
      if (rollClip) actions.roll = mixer.clipAction(rollClip);
      if (actions.run) actions.run.play();
      glb = { pivot, mixer, actions, current: actions.run || null };
      console.info(`[runner] Loaded ${CONFIG.playerModel} with clips:`, clips.map((cl) => cl.name));
    },
    undefined,
    () => console.info(`[runner] No model at ${CONFIG.playerModel} – using the built-in runner.`)
  );
}

function playGlbAction(name) {
  if (!glb) return;
  const next = glb.actions[name] || glb.actions.run;
  if (!next || next === glb.current) return;
  next.reset().fadeIn(0.12).play();
  if (glb.current) glb.current.fadeOut(0.12);
  glb.current = next;
}

// =====================================================================
// Audio (tiny synth blips, no files needed)
// =====================================================================
let actx = null;
function ensureAudio() {
  try {
    if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
  } catch {
    actx = null;
  }
}
function beep(freq, dur = 0.08, type = 'square', vol = 0.04, slide = 1) {
  if (!actx) return;
  const t = actx.currentTime;
  const o = actx.createOscillator();
  const g = actx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide !== 1) o.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(actx.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

// Original cartoon-style game-over sting; no third-party meme audio samples.
function playMemeGameOver() {
  ensureAudio();
  if (!actx) return;
  const now=actx.currentTime+0.04;
  const notes=[392,311,247,175];
  notes.forEach((hz,i)=>{
    const start=now+i*0.21, duration=i===3?0.55:0.23;
    const osc=actx.createOscillator(),gain=actx.createGain();
    osc.type='sawtooth';
    osc.frequency.setValueAtTime(hz,start);
    osc.frequency.exponentialRampToValueAtTime(hz*0.72,start+duration);
    gain.gain.setValueAtTime(0.0001,start);
    gain.gain.exponentialRampToValueAtTime(0.075,start+0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001,start+duration);
    osc.connect(gain).connect(actx.destination);
    osc.start(start);osc.stop(start+duration+0.02);
  });
  // Short goofy 'boing' after the descending wah-wah.
  const start=now+0.94,osc=actx.createOscillator(),gain=actx.createGain();
  osc.type='triangle';
  osc.frequency.setValueAtTime(130,start);
  osc.frequency.exponentialRampToValueAtTime(520,start+0.13);
  osc.frequency.exponentialRampToValueAtTime(95,start+0.39);
  gain.gain.setValueAtTime(0.0001,start);
  gain.gain.exponentialRampToValueAtTime(0.09,start+0.025);
  gain.gain.exponentialRampToValueAtTime(0.0001,start+0.4);
  osc.connect(gain).connect(actx.destination);
  osc.start(start);osc.stop(start+0.42);
}

// =====================================================================
// Game state
// =====================================================================
const ui = {
  score: document.getElementById('score-hud'),
  coins: document.getElementById('coins-hud'),
  best: document.getElementById('best-hud'),
  menu: document.getElementById('menu'),
  over: document.getElementById('over'),
  finalScore: document.getElementById('final-score'),
  finalCoins: document.getElementById('final-coins'),
  finalBest: document.getElementById('final-best'),
  newBest: document.getElementById('new-best'),
  flash: document.getElementById('flash'),
  loading: document.getElementById('loading'),
  quizOverlay: document.getElementById('quiz-overlay'),
  quizTopic: document.getElementById('quiz-topic'),
  quizProgress: document.getElementById('quiz-progress'),
  quizQuestion: document.getElementById('quiz-question'),
  quizChoices: document.getElementById('quiz-choices'),
  quizFeedback: document.getElementById('quiz-feedback'),
  quizNext: document.getElementById('quiz-next'),
};

function loadBest() {
  try {
    return Number(localStorage.getItem('subwayRushBest')) || 0;
  } catch {
    return 0;
  }
}
function saveBest(v) {
  try {
    localStorage.setItem('subwayRushBest', String(v));
  } catch {
    /* storage unavailable – keep best in memory only */
  }
}

const G = {
  state: 'menu', // menu | playing | crashed | over
  px: 0, py: 0, pz: 0, vy: 0,
  lane: 1, prevLane: 1,
  speed: CONFIG.startSpeed,
  grounded: true,
  rollTimer: 0,
  stumbleTimer: 0,
  crashTimer: 0,
  shake: 0,
  phase: 0,
  coins: 0,
  score: 0,
  best: loadBest(),
  nextRowZ: -45,
  laneEnd: [Infinity, Infinity, Infinity],
  overAt: 0,
  quizCount: 0,
  quizCorrect: 0,
  nextQuizScore: 150,
  lastQuestionId: null,
};
const road = { trust: 70, answered: 0, correct: 0, bumps: 0, crashes: 0, route: 'standard' };
const scenarios = [
 {id:'yield',topic:'Emergency response',prompt:'An ambulance approaches with lights and siren. What should you do?',choices:['Race ahead','Give way when safe','Block its lane'],answer:1,explanation:'Make room safely for emergency responders.'},
 {id:'rain',topic:'Weather hazard',prompt:'Heavy rain reduces visibility. What is the safest response?',choices:['Slow down and increase following distance','Speed up','Follow closely'],answer:0,explanation:'Reduced speed and extra space help manage wet-road hazards.'},
 {id:'crossing',topic:'Pedestrian crossing',prompt:'A pedestrian is crossing ahead. What should you do?',choices:['Sound the horn and continue','Overtake','Yield and let them cross safely'],answer:2,explanation:'Protect vulnerable road users by yielding safely.'}
];
let scenarioIndex = 0;
let activeScenario = false;
function refreshRoute() { road.route = road.trust >= 80 ? 'safe route' : road.trust < 60 ? 'high alert' : 'standard'; }
function missionText() { return road.correct >= 3 && road.trust >= 80 ? 'Mission complete: Safety Champion' : 'Mission: 3 correct answers + 80 trust (' + Math.min(3,road.correct) + '/3)'; }
function roadScore() {
  const knowledge = road.answered ? 100 * road.correct / road.answered : 0;
  const awareness = Math.max(0, 100 - 20 * road.bumps - 40 * road.crashes);
  return Math.round(0.5 * road.trust + 0.3 * knowledge + 0.2 * awareness);
}
function roadStatus() { return `RIQ ${roadScore()} · Trust ${road.trust} · ${road.route}`; }
const obstacles = [];
const coins = [];
ui.best.textContent = `BEST ${G.best}`;

function resetGame() {
  resetEncounter();
  shield=0;blast=0;gateZ=null;gateOpen=false;quizGate.visible=false;
  for(const h of roadHazards)scene.remove(h.mesh);
  roadHazards.length=0;
  scenarioIndex = 0; activeScenario = false;
  Object.assign(road, { trust: 70, answered: 0, correct: 0, bumps: 0, crashes: 0, route: 'standard' });
  for (const o of obstacles) scene.remove(o.mesh);
  obstacles.length = 0;
  for (const c of coins) scene.remove(c.mesh);
  coins.length = 0;
  Object.assign(G, {
    px: 0, py: 0, pz: 0, vy: 0, lane: 1, prevLane: 1,
    speed: LEVELS[selectedLevel].speed, grounded: true, rollTimer: 0, stumbleTimer: 0,
    crashTimer: 0, shake: 0, phase: 0, coins: 0, score: 0, nextRowZ: -45,
    laneEnd: [Infinity, Infinity, Infinity],
    quizCount: 0, quizCorrect: 0, nextQuizScore: LEVELS[selectedLevel].quizInterval, lastQuestionId: null,
  });
  tiles.forEach((t, i) => {
    t.position.z = TILE_LEN - i * TILE_LEN;
    randomizeBuildings(t);
  });
  bikeChaser.position.set(1.85,0,3.0);
  bikeChaser.visible = false;
  closeLiveQuiz();
  runner.root.rotation.set(0, 0, 0);
  runner.root.position.set(0, 0, 0);
  runner.body.scale.set(1, 1, 1);
  if (glb) glb.pivot.scale.set(1, 1, 1);
  playGlbAction('run');
  spawnAhead();
}

function startGame() {
  selectedLevel = document.querySelector('input[name="difficulty"]:checked')?.value || selectedLevel;
  ensureAudio();
  resetGame();
  G.state = 'playing';
  roadMusic.resume();
  ui.menu.classList.add('hidden');
  ui.over.classList.add('hidden');
  ui.quizOverlay.classList.add('hidden');
  beep(520, 0.1, 'square', 0.04, 1.5);
}


// Live checkpoint: gameplay and music continue.
let shield=0, blast=0, gateZ=null, gateOpen=false;
const quizGate=new THREE.Group();
const gateMat=new THREE.MeshStandardMaterial({color:0xffb52c,emissive:0x996000});
for(const x of [-LANE_W*1.45,LANE_W*1.45]){const p=new THREE.Mesh(new THREE.BoxGeometry(.22,3.4,.3),gateMat);p.position.set(x,1.7,0);quizGate.add(p);}
const gateBar=new THREE.Mesh(new THREE.BoxGeometry(LANE_W*2.9,.42,.3),gateMat);gateBar.position.y=1.2;quizGate.add(gateBar);
const gateSign=document.createElement('canvas');gateSign.width=1024;gateSign.height=128;const gc=gateSign.getContext('2d');gc.fillStyle='#17242a';gc.fillRect(0,0,1024,128);gc.fillStyle='#ffdc69';gc.font='bold 56px sans-serif';gc.textAlign='center';gc.fillText('ANSWER TO PASS',512,84);
const sign=new THREE.Mesh(new THREE.PlaneGeometry(LANE_W*2.9,.7),new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(gateSign),side:THREE.DoubleSide}));sign.position.y=3.2;quizGate.add(sign);scene.add(quizGate);quizGate.visible=false;
const powerHud=document.createElement('div');powerHud.style.cssText='position:fixed;left:12px;top:120px;z-index:20;color:white;background:#17242acc;padding:8px 12px;border-radius:12px;pointer-events:none';document.body.append(powerHud);
let activeQuestion = null;
let quizDeadline = 0;
const memeVideo = document.createElement('video');
memeVideo.src = './assets/quiz-meme.mp4';
memeVideo.loop = true;
memeVideo.muted = false;
memeVideo.volume = 0.85;
let memeActive = false;
memeVideo.playsInline = true;
memeVideo.preload = 'metadata';
memeVideo.style.cssText = 'width:100%;max-height:48px;object-fit:contain;border-radius:8px';
ui.quizQuestion.before(memeVideo);
memeVideo.addEventListener('click',()=>{memeVideo.muted=false;roadMusic.pause();memeVideo.play().catch(()=>roadMusic.resume());});
function closeLiveQuiz(){
  activeQuestion = null;
  quizDeadline = 0;
  memeVideo.pause();
  if(memeActive){memeActive=false;if(G.state==='playing')roadMusic.resume();}
  ui.quizOverlay.classList.add('hidden');
}
function showQuiz(){
  if(G.state !== 'playing' || activeQuestion) return;
  activeScenario = G.quizCount % 2 === 0;
  activeQuestion = activeScenario ? scenarios[scenarioIndex++ % scenarios.length] : chooseQuestion(G.lastQuestionId, Math.random, selectedLevel);
  G.lastQuestionId = activeQuestion.id;
  G.quizCount++;
  quizDeadline = performance.now()+10000;
  gateZ=G.pz-Math.max(45,G.speed*7);gateOpen=false;quizGate.position.set(0,0,gateZ);quizGate.visible=true;gateBar.position.y=1.2;gateMat.color.setHex(0xffb52c);
  ui.quizTopic.textContent = 'ROAD CHALLENGE';
  ui.quizQuestion.textContent = activeQuestion.prompt;
  ui.quizFeedback.textContent = '';
  ui.quizNext.classList.add('hidden');
  ui.quizChoices.replaceChildren();
  activeQuestion.choices.forEach((choice,index)=>{
    const button=document.createElement('button');
    button.className='quiz-choice';
    button.type='button';
    button.textContent=(index+1)+'. '+choice;
    button.addEventListener('click',()=>answerQuiz(index));
    ui.quizChoices.append(button);
  });
  ui.quizOverlay.classList.remove('hidden');
  memeVideo.currentTime=0;
  memeActive=true;
  roadMusic.pause();
  memeVideo.play().catch(()=>{ui.quizFeedback.textContent='Tap video to enable sound';roadMusic.resume();});
  updateLiveQuiz();
}
function updateLiveQuiz(){
  if(gateZ!==null){
    quizGate.visible=G.state==='playing';
    if(gateOpen)gateBar.position.y=Math.min(3.7,gateBar.position.y+.12);
    if(G.pz<gateZ-5){quizGate.visible=false;gateZ=null;}
  }
  powerHud.textContent='Shield: '+shield+' · Meme blast: '+blast;
  if(!activeQuestion)return;
  if(G.state!=='playing'){closeLiveQuiz();return;}
  const remaining=Math.max(0,Math.ceil((quizDeadline-performance.now())/1000));
  ui.quizProgress.textContent=remaining+'s remaining';
  if(!remaining||(gateZ!==null&&G.pz<=gateZ+1)){
    if(shield>0){shield--;gateOpen=true;gateMat.color.setHex(0x42d9ff);closeLiveQuiz();return;}
    road.answered++;road.trust=Math.max(0,road.trust-18);refreshRoute();road.crashes++;gameOver();quizGate.visible=false;
  }
}
function answerQuiz(index){
  if(G.state!=='playing'||!activeQuestion||performance.now()>=quizDeadline)return;
  const button=ui.quizChoices.children[index];
  if(!button||button.disabled)return;
  const result=activeScenario?{correct:index===activeQuestion.answer}:evaluateAnswer(activeQuestion,index);
  if(result.correct){
    road.answered++;road.correct++;G.quizCorrect++;G.coins+=5;
    road.trust=Math.min(100,road.trust+12);refreshRoute();gateOpen=true;gateMat.color.setHex(0x40e68b);closeLiveQuiz();
  }else{
    road.trust=Math.max(0,road.trust-18);refreshRoute();
    wrongCount++;button.disabled=true;ui.quizFeedback.textContent='Getting closer! Try again.';
  }
}
window.addEventListener('keydown',e=>{
  if(activeQuestion && /^Digit[1-4]$/.test(e.code)&&!e.repeat){e.preventDefault();answerQuiz(Number(e.code.slice(-1))-1);}
});
 
function gameOver() {
  closeLiveQuiz();
  roadMusic.pause();
  playMemeGameOver();
  G.state = 'over';
  G.overAt = performance.now();
  const isBest = G.score > G.best;
  if (isBest) {
    G.best = G.score;
    saveBest(G.best);
  }
  const finalRoad = document.getElementById('road-final');
  if (finalRoad) finalRoad.textContent = roadStatus() + ' · ' + missionText();
  ui.finalScore.textContent = G.score;
  ui.finalCoins.textContent = G.coins;
  ui.finalBest.textContent = G.best;
  ui.best.textContent = `BEST ${G.best}`;
  ui.newBest.classList.toggle('hidden', !isBest);
  ui.over.classList.remove('hidden');
}

function flash(opacity = 0.45) {
  ui.flash.style.transition = 'none';
  ui.flash.style.opacity = opacity;
  requestAnimationFrame(() => {
    ui.flash.style.transition = 'opacity .35s';
    ui.flash.style.opacity = 0;
  });
}

function crash() {
  if (G.state !== 'playing') return;
  roadMusic.pause();
  road.crashes++;
  road.trust = Math.max(0, road.trust - 20);
  refreshRoute();
  G.state = 'crashed';
  G.crashTimer = 0.9;
  G.shake = 0.6;
  flash(0.55);
  beep(160, 0.45, 'sawtooth', 0.07, 0.35);
}

function stumble() {
  if (G.stumbleTimer > 0) {
    crash();
    return;
  }
  road.bumps++;
  road.trust = Math.max(0, road.trust - 10);
  refreshRoute();
  G.stumbleTimer = 3.5;
  G.shake = 0.35;
  flash(0.3);
  beep(220, 0.2, 'triangle', 0.06, 0.6);
}

// =====================================================================
// Spawning
// =====================================================================
function addCoin(x, y, z) {
  const mesh = new THREE.Mesh(coinGeo, MAT.coin);
  mesh.position.set(x, y, z);
  scene.add(mesh);
  coins.push({ mesh, taken: false, lane: Math.round(x / LANE_W) + 1 });
}

function movingTrainAllowed(lane, z) {
  // A train driving toward the player must not sweep through anything already placed
  // in its lane, and nothing hard may be ahead in any lane (keeps every row escapable).
  return !obstacles.some((o) => (o.lane === lane && o.zMax > z - 1) || (o.hard && o.zMin > z));
}

function spawnObstacle(type, lane, z) {
  const x = laneX(lane);
  let o;
  if (type === 'low') {
    o = { type, lane, x, w: 2.0, y0: 0, y1: 1.0, zMin: z - 0.15, zMax: z + 0.15, hard: false, mesh: makeLowBarrier() };
    o.mesh.position.set(x, 0, z);
  } else if (type === 'high') {
    o = { type, lane, x, w: 2.0, y0: 1.35, y1: 2.75, zMin: z - 0.1, zMax: z + 0.1, hard: false, mesh: makeHighBarrier() };
    o.mesh.position.set(x, 0, z);
  } else {
    const L = Math.round(rand(14, 26));
    const ramp = type === 'ramp';
    const moving = type === 'moving';
    const front = ramp ? z - RAMP_LEN : z;
    o = {
      type, lane, x, w: TRAIN_W, y0: 0, y1: TRAIN_H - TOP_SNAP,
      zMin: front - L, zMax: front, walkTop: TRAIN_H, ramp, train: true,
      vz: moving ? CONFIG.movingTrainSpeed : 0, hard: !ramp,
      mesh: makeTrain(L, ramp, moving),
    };
    o.mesh.position.set(x, 0, front);
    if (moving) {
      // clear coins this train would drive through
      for (const c of coins) {
        if (c.lane === lane && c.mesh.position.z > z - 1) {
          c.taken = true;
          c.mesh.visible = false;
        }
      }
    }
  }
  o.prevZMax = o.zMax;
  scene.add(o.mesh);
  obstacles.push(o);
  G.laneEnd[lane] = Math.min(G.laneEnd[lane], o.zMin);
  return o;
}

const roadHazards=[];
const hazardMat=(color,roughness=0.85)=>new THREE.MeshStandardMaterial({color,roughness});
function spawnRow(z) {
 const free=[true,true,true];
 if(Math.random()<0.72){
 const lane=Math.floor(Math.random()*3),kind=pick(['bump','lamp','crack','puddle']);
 free[lane]=false;
 const mesh=new THREE.Group();mesh.position.set(laneX(lane),0,z);
 const add=(geo,mat,x,y,zz)=>{const m=new THREE.Mesh(geo,mat);m.position.set(x,y,zz);mesh.add(m);return m;};
 let pole=null;
 if(kind==='bump'){
 const m=add(new THREE.CylinderGeometry(0.32,0.32,LANE_W*0.9,16),hazardMat(0x393939),0,0,0);m.rotation.z=Math.PI/2;
 for(let x=-LANE_W*.35;x<LANE_W*.4;x+=.45){const stripe=add(new THREE.BoxGeometry(.19,.04,.35),hazardMat(0xe6b32d),x,.32,0);}
 }else if(kind==='puddle'){
 const m=add(new THREE.CircleGeometry(1,32),new THREE.MeshStandardMaterial({color:0x28caff,emissive:0x087799,roughness:.12}),0,.045,0);m.rotation.x=-Math.PI/2;m.scale.set(LANE_W*.43,1.6,1);
 }else if(kind==='crack'){
 const mat=hazardMat(0x171514);let x=-LANE_W*.43,zz=0;
 for(let i=0;i<7;i++){const nx=x+LANE_W*.86/7,nz=rand(-.42,.42);const dx=nx-x,dz=nz-zz;const m=add(new THREE.BoxGeometry(Math.hypot(dx,dz),.035,.13),mat,(x+nx)/2,.055,(zz+nz)/2);m.rotation.y=-Math.atan2(dz,dx);x=nx;zz=nz;}
 mesh.visible=false;
 }else{
 pole=new THREE.Group();pole.position.x=LANE_W*.48;mesh.add(pole);
 const metal=hazardMat(0x64696b,.45);
 const stem=new THREE.Mesh(new THREE.CylinderGeometry(.075,.11,3.8,10),metal);stem.position.y=1.9;pole.add(stem);
 const head=new THREE.Mesh(new THREE.BoxGeometry(.6,.18,.28),hazardMat(0xffce75));head.position.set(-.25,3.8,0);pole.add(head);
 }
 const power=kind==='puddle'?(Math.random()<.5?'shield':'blast'):null;
 if(power==='blast'){mesh.children[0].material.color.setHex(0xffd33d);mesh.children[0].material.emissive.setHex(0xaa7700);}
 scene.add(mesh);roadHazards.push({mesh,kind,pole,hit:false,power});
 }
 placeCoins(z,[],free);
}
function updateRoadHazards(dt,prevPz){
 for(let i=roadHazards.length-1;i>=0;i--){
 const h=roadHazards[i],p=h.mesh.position,d=G.pz-p.z;
 if(d< -20){scene.remove(h.mesh);roadHazards.splice(i,1);continue;}
 if(h.kind==='crack'&&d<22)h.mesh.visible=true;
 if(h.pole&&d<28)h.pole.rotation.z=Math.min(Math.PI/2,h.pole.rotation.z+dt*2.8);
 if(!h.hit&&prevPz>=p.z-1.4&&G.pz<=p.z+1.4&&Math.abs(G.px-p.x)<LANE_W*.45){
 h.hit=true;
 if(G.py>(h.kind==='lamp'?1.2:.42))continue;
 if(h.power){h.mesh.visible=false;if(h.power==='shield'){shield=Math.min(3,shield+1);road.trust=Math.min(100,road.trust+5);}else if(activeQuestion){gateOpen=true;gateMat.color.setHex(0xffd33d);closeLiveQuiz();}else{blast=Math.min(3,blast+1);}beep(880,.2,'sine',.05,1.5);refreshRoute();continue;}
 road.trust=Math.max(0,road.trust-8);road.bumps++;summonHazardMeme();refreshRoute();
 G.speed=Math.max(CONFIG.startSpeed*.65,G.speed*(h.kind==='puddle'?.72:.82));G.shake=.16;
 }
 }
}


function placeCoins(z, placed, free) {
  if (Math.random() < 0.2) return;
  const options = [];
  for (let l = 0; l < 3; l++) {
    const o = placed.find((p) => p.lane === l);
    if (!o) {
      if (free[l]) options.push({ l, kind: 'line' });
    } else if (o.type === 'low') options.push({ l, kind: 'arc', o });
    else if (o.type === 'high') options.push({ l, kind: 'under', o });
    else if (o.type === 'ramp') options.push({ l, kind: 'ramp', o }, { l, kind: 'ramp', o });
  }
  if (!options.length) return;
  const { l, kind, o } = pick(options);
  const x = laneX(l);
  if (kind === 'line') {
    for (let i = 0; i < 7; i++) addCoin(x, 1.0, z + 3 - i * 2.2);
  } else if (kind === 'arc') {
    for (let i = 0; i < 7; i++) {
      const dz = (i - 3) * 1.6;
      addCoin(x, 1.0 + 1.3 * (1 - (dz / 4.8) ** 2), z + dz);
    }
  } else if (kind === 'under') {
    for (let i = 0; i < 5; i++) addCoin(x, 0.55, z + 4 - i * 2);
  } else if (kind === 'ramp') {
    for (const u of [5.6, 4, 2.4, 0.8]) addCoin(x, TRAIN_H * (1 - u / RAMP_LEN) + 1, o.zMax + u);
    for (let zz = o.zMax - 1.5; zz > o.zMin + 1; zz -= 2.4) addCoin(x, TRAIN_H + 1, zz);
  }
}

function spawnAhead() {
  while (G.nextRowZ > G.pz - SPAWN_AHEAD) {
    spawnRow(G.nextRowZ);
    G.nextRowZ -= rand(17, 25) + G.speed * 0.35;
  }
}

// =====================================================================
// Physics helpers
// =====================================================================
function groundAt(px, pz, py) {
  let g = 0;
  for (const o of obstacles) {
    if (!o.train || Math.abs(px - o.x) > o.w / 2) continue;
    if (pz <= o.zMax + 0.2 && pz >= o.zMin - 0.2 && py >= o.walkTop - TOP_SNAP) g = Math.max(g, o.walkTop);
    if (o.ramp) {
      const u = pz - o.zMax;
      if (u >= 0 && u <= RAMP_LEN) {
        const h = o.walkTop * (1 - u / RAMP_LEN);
        if (py >= h - 0.7) g = Math.max(g, h);
      }
    }
  }
  return g;
}

function overlaps(o, px, py, pz, h) {
  return (
    px + PLAYER_HALF_W > o.x - o.w / 2 &&
    px - PLAYER_HALF_W < o.x + o.w / 2 &&
    py + h > o.y0 &&
    py < o.y1 &&
    pz + PLAYER_HALF_D > o.zMin &&
    pz - PLAYER_HALF_D < o.zMax
  );
}

// =====================================================================
// Input
// =====================================================================
function move(dir) {
  if (G.state !== 'playing') return;
  const nl = clamp(G.lane + dir, 0, 2);
  if (nl === G.lane) return;
  G.prevLane = G.lane;
  G.lane = nl;
  beep(380, 0.05, 'triangle', 0.03);
}
function jump() {
  if (G.state !== 'playing' || !G.grounded) return;
  G.vy = CONFIG.jumpVelocity;
  G.grounded = false;
  G.rollTimer = 0;
  beep(440, 0.12, 'square', 0.035, 1.8);
}
function roll() {
  if (G.state !== 'playing') return;
  if (!G.grounded) G.vy = -28; // fast drop, roll on landing
  G.rollTimer = CONFIG.rollDuration;
  beep(300, 0.12, 'triangle', 0.04, 0.5);
}

const musicToggle = document.getElementById('music-toggle');
const musicVolume = document.getElementById('music-volume');
musicToggle?.addEventListener('click', (e) => {
  e.stopPropagation();
  roadMusic.setMuted(!roadMusic.muted);
  musicToggle.textContent = roadMusic.muted ? '🔇 Music off' : '🎵 Music on';
  musicToggle.setAttribute('aria-pressed', String(!roadMusic.muted));
});
musicVolume?.addEventListener('input', (e) => roadMusic.setVolume(Number(e.target.value) / 100 * 0.5));

window.addEventListener('keydown', (e) => {
  const k = e.code;
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(k)) e.preventDefault();
  if (G.state === 'quiz') return;
  if (G.state === 'menu' || (G.state === 'over' && performance.now() - G.overAt > 400)) {
    if (k === 'Enter' || k === 'Space') startGame();
    return;
  }
  if (k === 'ArrowLeft' || k === 'KeyA') move(-1);
  else if (k === 'ArrowRight' || k === 'KeyD') move(1);
  else if (k === 'ArrowUp' || k === 'KeyW' || k === 'Space') jump();
  else if (k === 'ArrowDown' || k === 'KeyS') roll();
});

let gesture = null;
window.addEventListener('pointerdown', (e) => {
  ensureAudio();
  gesture = { x: e.clientX, y: e.clientY };
});
window.addEventListener('pointermove', (e) => {
  if (!gesture || G.state !== 'playing') return;
  const dx = e.clientX - gesture.x;
  const dy = e.clientY - gesture.y;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 30) return;
  gesture = null; // fire once per swipe, as soon as it is long enough
  if (Math.abs(dx) > Math.abs(dy)) move(Math.sign(dx));
  else if (dy < 0) jump();
  else roll();
});
window.addEventListener('pointerup', () => (gesture = null));
window.addEventListener('pointercancel', () => (gesture = null));

document.getElementById('play-btn').addEventListener('click', startGame);
ui.over.addEventListener('click', () => {
  if (performance.now() - G.overAt > 400) startGame();
});

// =====================================================================
// Update
// =====================================================================
const tmpLook = new THREE.Vector3();

function updatePlaying(dt) {
  G.speed = Math.min(CONFIG.maxSpeed, G.speed + CONFIG.acceleration * dt);
  const prevPz = G.pz;
  G.pz -= G.speed * dt;
  G.px += (laneX(G.lane) - G.px) * damp(16, dt);
  G.rollTimer = Math.max(0, G.rollTimer - dt);
  G.stumbleTimer = Math.max(0, G.stumbleTimer - dt);

  // moving trains
  for (const o of obstacles) {
    o.prevZMax = o.zMax;
    if (o.vz) {
      const d = o.vz * dt;
      o.zMax += d;
      o.zMin += d;
      o.mesh.position.z += d;
    }
  }

  // vertical physics
  const g = groundAt(G.px, G.pz, G.py);
  if (G.vy > 0 || G.py > g + 0.02) {
    G.vy -= CONFIG.gravity * dt;
    G.py += G.vy * dt;
    if (G.py <= g) {
      G.py = g;
      G.vy = 0;
      G.grounded = true;
    } else G.grounded = false;
  } else {
    G.py = g;
    G.vy = 0;
    G.grounded = true;
  }

  // collisions
  const h = G.rollTimer > 0 ? ROLL_H : STAND_H;
  for (const o of obstacles) {
    if (!overlaps(o, G.px, G.py, G.pz, h)) continue;
    const wasInFront = prevPz - PLAYER_HALF_D >= o.prevZMax - 0.25;
    if (o.train && !wasInFront) {
      // side bump while changing lanes: bounce back
      const side = Math.sign(G.px - o.x) || 1;
      G.px = o.x + side * (o.w / 2 + PLAYER_HALF_W + 0.02);
      G.lane = G.prevLane;
      stumble();
    } else {
      crash();
    }
    if (G.state !== 'playing') return;
  }

  updateRoadHazards(dt,prevPz);
  // coins
  for (const c of coins) {
    if (c.taken) continue;
    const p = c.mesh.position;
    if (Math.abs(p.x - G.px) < 0.85 && Math.abs(p.z - G.pz) < 0.9 && Math.abs(p.y - (G.py + h / 2)) < 1.15) {
      c.taken = true;
      c.mesh.visible = false;
      G.coins++;
      beep(1320, 0.07, 'square', 0.025, 1.3);
    }
  }

  G.score = Math.floor(-G.pz);
  spawnAhead();
  recycle();
}

function recycle() {
  const camZ = G.pz + 8;
  for (const t of tiles) {
    if (t.position.z - TILE_LEN / 2 > camZ) {
      t.position.z -= NUM_TILES * TILE_LEN;
      randomizeBuildings(t);
    }
  }
  for (let i = obstacles.length - 1; i >= 0; i--) {
    if (obstacles[i].zMin > G.pz + DESPAWN_BEHIND) {
      scene.remove(obstacles[i].mesh);
      obstacles.splice(i, 1);
    }
  }
  for (let i = coins.length - 1; i >= 0; i--) {
    if (coins[i].mesh.position.z > G.pz + DESPAWN_BEHIND) {
      scene.remove(coins[i].mesh);
      coins.splice(i, 1);
    }
  }
}

function animateRunner(dt, t) {
  const r = runner;
  r.root.visible = true;
  r.body.visible = !glb;
  r.root.position.set(G.px, G.py, G.pz);
  const rolling = G.rollTimer > 0;
  const k = damp(18, dt);

  if (G.state === 'quiz') return;
  if (G.state === 'crashed' || G.state === 'over') {
    r.root.rotation.x += (1.25 - r.root.rotation.x) * damp(6, dt);
    if (glb) glb.mixer.update(0);
    return;
  }

  r.root.rotation.z = clamp((G.px - laneX(G.lane)) * 0.12, -0.35, 0.35);
  if (G.state === 'menu') {
    // idle bounce on the menu screen
    G.phase += dt * 3;
  } else {
    G.phase += dt * (6 + G.speed * 0.6);
  }
  const s = Math.sin(G.phase);

  // built-in runner pose
  if (rolling) {
    r.body.scale.y += (0.5 - r.body.scale.y) * k;
    r.legL.rotation.x = r.legR.rotation.x = -1.4;
    r.armL.rotation.x = r.armR.rotation.x = -2.2;
  } else if (!G.grounded) {
    r.body.scale.y += (1 - r.body.scale.y) * k;
    r.legL.rotation.x = -1.0;
    r.legR.rotation.x = 0.5;
    r.armL.rotation.x = r.armR.rotation.x = -2.6;
  } else {
    r.body.scale.y += (1 - r.body.scale.y) * k;
    const amp = G.state === 'menu' ? 0.15 : 0.95;
    r.legL.rotation.x = s * amp;
    r.legR.rotation.x = -s * amp;
    r.armL.rotation.x = -s * amp * 0.9;
    r.armR.rotation.x = s * amp * 0.9;
  }
  r.body.position.y = G.grounded && !rolling ? Math.abs(s) * 0.07 : 0;

  // GLB character
  if (glb) {
    const want = rolling ? 'roll' : !G.grounded ? 'jump' : 'run';
    playGlbAction(want);
    if (glb.actions.run) glb.actions.run.timeScale = G.state === 'menu' ? 0.4 : G.speed / CONFIG.startSpeed;
    const sy = rolling && !glb.actions.roll ? 0.55 : 1;
    glb.pivot.scale.y += (sy - glb.pivot.scale.y) * k;
    glb.mixer.update(dt);
  }
}

function updateCamera(dt, t) {
  const tx = G.px * 0.85;
  const ty = 1.95 + G.py * 0.25;
  camera.position.x += (tx - camera.position.x) * damp(8, dt);
  camera.position.y += (ty - camera.position.y) * damp(6, dt);
  camera.position.z = G.pz + 6.8;
  if (G.shake > 0) {
    G.shake = Math.max(0, G.shake - dt);
    camera.position.x += (Math.random() - 0.5) * G.shake;
    camera.position.y += (Math.random() - 0.5) * G.shake;
  }
  tmpLook.set(camera.position.x, -1.8, G.pz - 24);
  backdrop.style.backgroundPosition = `${50 - camera.position.x * 0.8}% 50%`;
  camera.lookAt(tmpLook);
  const portraitBoost = camera.aspect < 1 ? (1 - camera.aspect) * 30 : 0; // wider view on phones
  const fov = 75 + portraitBoost;
  if (Math.abs(camera.fov - fov) > 0.05) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
  sun.position.set(G.px + 8, 22, G.pz + 6);
  sun.target.position.set(G.px, 0, G.pz - 12);
}

let lastScore = -1;
let lastCoins = -1;
function updateHud() {
  updateLandscape(G.score);

  const hud = document.getElementById('road-hud');
  const status = roadStatus();
  document.getElementById('mission-hud').textContent = missionText();
  document.getElementById('trust-meter').value = road.trust;
  if (hud && hud.textContent !== status) hud.textContent = status;
  if (G.score !== lastScore) ui.score.textContent = (lastScore = G.score);
  if (G.coins !== lastCoins) ui.coins.textContent = (lastCoins = G.coins);
}

const graphics = document.getElementById('graphics-quality');
graphics.addEventListener('change',()=>{const high=graphics.value==='high';renderer.setPixelRatio(high?Math.min(devicePixelRatio,2):1);renderer.shadowMap.enabled=high;renderer.setSize(innerWidth,innerHeight);});
const timer = new THREE.Timer();
// Roadside photo encounters replace physical obstacles.
const encounterFiles=['dog-meme.jpg','meme.jpeg','meme1.jpeg','meme3.jpeg','meme4.jpeg'];
const encounterTextures=encounterFiles.map(f=>{const t=new THREE.TextureLoader().load('./assets/'+f);t.colorSpace=THREE.SRGBColorSpace;return t;});
const photoDog=new THREE.Mesh(new THREE.PlaneGeometry(1.8,2.45),new THREE.MeshBasicMaterial({map:encounterTextures[0],side:THREE.DoubleSide}));
scene.add(photoDog);photoDog.visible=false;
let encounterIndex=0, encounterZ=null, encounterPhase='waiting', wrongCount=0;
const extraMemes=[];
function clearExtraMemes(){for(const m of extraMemes){scene.remove(m);m.material.dispose();}extraMemes.length=0;}
function summonHazardMeme(){if(G.state!=='playing')return;if(!activeQuestion){encounterPhase='chasing';encounterZ=G.pz;showQuiz();}if(extraMemes.length>=4)return;const m=new THREE.Mesh(photoDog.geometry,new THREE.MeshBasicMaterial({map:encounterTextures[(encounterIndex+extraMemes.length+1)%encounterTextures.length],side:THREE.DoubleSide}));m.position.set(G.px+(extraMemes.length%2?3:-3),1.225,G.pz+2);scene.add(m);extraMemes.push(m);}
function resetEncounter(){clearExtraMemes();encounterIndex=0;encounterZ=null;encounterPhase='waiting';wrongCount=0;photoDog.visible=false;}
function updatePhotoDog(dt,t){
 if(!activeQuestion||G.state!=='playing')clearExtraMemes();
 for(let i=0;i<extraMemes.length;i++){const m=extraMemes[i],side=i%2?1:-1;m.position.x+=(G.px+side*(2.4+Math.floor(i/2)*1.6)-m.position.x)*Math.min(1,dt*4);m.position.z=G.pz+1.2+Math.floor(i/2)*.8;m.position.y=1.225+Math.abs(Math.sin(t*11+i))*.22;m.quaternion.copy(camera.quaternion);const im=m.material.map.image;if(im?.width&&im?.height)m.scale.x=im.width/im.height*2.45/1.8;}

 if(G.state!=='playing'){photoDog.visible=false;return;}
 if(encounterZ===null){encounterZ=G.pz-55;encounterPhase='waiting';wrongCount=0;photoDog.material.map=encounterTextures[encounterIndex%5];photoDog.material.needsUpdate=true;}
 const side=encounterIndex%2===0?-1:1;
 photoDog.visible=true;
 if(encounterPhase==='waiting'){
 photoDog.position.set(side*4.5,1.225,encounterZ);
 if(G.pz<=encounterZ){encounterPhase='chasing';showQuiz();if(blast>0&&activeQuestion){blast--;gateOpen=true;gateMat.color.setHex(0xffd33d);closeLiveQuiz();}}
 }else if(!activeQuestion){
 photoDog.visible=false;encounterIndex++;encounterZ=null;return;
 }else{
 const progress=1-Math.max(0,quizDeadline-performance.now())/10000;
 const tx=G.px+side*Math.max(1.1,2.5-wrongCount*0.35-progress*0.5);
 const tz=G.pz+Math.max(0.5,3.5-progress*2-wrongCount*0.5);
 photoDog.position.x+=(tx-photoDog.position.x)*Math.min(1,dt*4);
 photoDog.position.z+=(tz-photoDog.position.z)*Math.min(1,dt*5);
 photoDog.position.y=1.225+Math.abs(Math.sin(t*11))*0.22;
 }
 const img=photoDog.material.map.image;if(img?.width&&img?.height)photoDog.scale.set(img.width/img.height*2.45/1.8,1,1);
 photoDog.quaternion.copy(camera.quaternion);
}
function frame(timestamp) {
  timer.update(timestamp);
  const dt = Math.min(timer.getDelta(), 0.05);
  const t = timer.getElapsed();

  if (G.state === 'playing') updatePlaying(dt);
  else if (G.state === 'crashed') {
    G.crashTimer -= dt;
    if (G.crashTimer <= 0) gameOver();
  }

  for (const c of coins) if (!c.taken && G.state !== 'quiz') c.mesh.rotation.y += dt * 3;
  animateRunner(dt, t);
  bikeChaser.visible=false;
  updateLiveQuiz();
  updateMultiplayer(t);
  updateCamera(dt, t);
  updatePhotoDog(dt,t);
  updateHud();
  // Real world-space surfaces and recycled scenery replace screen-space strip scrolling.
  roadFlow.style.display='none';
  const chapter=Math.max(0,landscapeIndex);
  movingRoad.color.setHex([0x77736c,0x927251,0x343b43,0x99958b][chapter]);
  movingRoad.roughness=chapter===2?0.35:0.85;
  for(const tile of tiles){
    const scenery=tile.userData.scenery;
    if(scenery){scenery.rural.visible=chapter===1||chapter===3;scenery.urban.visible=chapter===0||chapter===2;scenery.markings.visible=chapter!==1;}
    for(const building of tile.userData.buildings||[])building.visible=chapter===2;
  }
  // Continuous piecewise downhill bend, with unchanged gameplay coordinates.
  const hill = d => {const q=Math.max(0,d);return -0.045*d-0.19*(q-24*(1-Math.exp(-q/24)));};
  const samples = z => hill(G.pz-z);
  scene.matrixAutoUpdate=true;scene.matrix.identity();scene.matrixWorldNeedsUpdate=true;
  for(const tile of tiles){
    const z=tile.position.z, half=TILE_LEN/2;
    const near=samples(z+half), far=samples(z-half);
    tile.matrixAutoUpdate=false;
    tile.matrix.set(1,0,0,tile.position.x,0,1,(near-far)/TILE_LEN,(near+far)/2,0,0,1,z,0,0,0,1);
    tile.matrixWorldNeedsUpdate=true;
  }
  const shifted=[];
  for(const obj of [...coins.map(c=>c.mesh),...roadHazards.map(h=>h.mesh),quizGate,photoDog,...extraMemes]){
    shifted.push([obj,obj.position.y]);obj.position.y+=samples(obj.position.z);
  }
  renderer.render(scene,camera);
  for(const [obj,y] of shifted)obj.position.y=y;
  requestAnimationFrame(frame);
}

resetGame();
ui.loading.remove();
requestAnimationFrame(frame);

// Small debug handle (handy for testing in the console)
window.__game = { G, obstacles, coins, start: startGame, move, jump, roll, CONFIG };
