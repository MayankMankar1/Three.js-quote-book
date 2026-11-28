// Renderer, camera, desk, lighting and small props.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

function woodTextures() {
  const W = 2048, H = 1024;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  const rough = document.createElement('canvas'); rough.width = W; rough.height = H;
  const rg = rough.getContext('2d');
  rg.fillStyle = 'rgb(140,140,140)'; rg.fillRect(0, 0, W, H);

  // Everything below is periodic in x and y so the texture tiles without seams.
  const TAU = Math.PI * 2;
  const wave = (k) => (TAU * k) / W;
  const planks = 3, ph = H / planks;
  for (let p = 0; p < planks; p++) {
    const y0 = p * ph;
    const hue = 21 + Math.random() * 5, light = 15 + Math.random() * 5;
    g.fillStyle = `hsl(${hue}, 44%, ${light}%)`;
    g.fillRect(0, y0, W, ph);
    // grain: long wavy lines whose waves repeat exactly across the width
    const k1 = 1 + Math.floor(Math.random() * 2), k2 = 3 + Math.floor(Math.random() * 4);
    const ph1 = Math.random() * TAU, ph2 = Math.random() * TAU;
    for (let i = 0; i < 260; i++) {
      const yy = y0 + Math.random() * ph;
      const amp = 3 + Math.random() * 9, local = Math.random() * TAU;
      const dark = Math.random() > 0.4;
      g.strokeStyle = dark ? `rgba(18,8,3,${0.07 + Math.random() * 0.2})` : `rgba(196,136,84,${0.025 + Math.random() * 0.06})`;
      g.lineWidth = 0.6 + Math.random() * (dark ? 2.4 : 1.3);
      rg.strokeStyle = dark ? 'rgba(215,215,215,0.22)' : 'rgba(110,110,110,0.18)';
      rg.lineWidth = g.lineWidth;
      g.beginPath(); rg.beginPath();
      for (let x = 0; x <= W; x += 16) {
        const y = yy + Math.sin(x * wave(k1) + ph1 + i * 0.05) * amp * 1.8 + Math.sin(x * wave(k2) + ph2 + local) * amp * 0.5;
        if (x === 0) { g.moveTo(x, y); rg.moveTo(x, y); } else { g.lineTo(x, y); rg.lineTo(x, y); }
      }
      g.stroke(); rg.stroke();
    }
    // soft seam between boards
    g.fillStyle = 'rgba(8,3,1,0.55)'; g.fillRect(0, y0, W, 2);
  }
  // overall tone variation (drawn wrapped so it tiles)
  for (let i = 0; i < 18; i++) {
    const x = Math.random() * W, y = Math.random() * H, r = 200 + Math.random() * 420;
    const col = Math.random() > 0.5 ? 'rgba(255,190,120,0.045)' : 'rgba(0,0,0,0.11)';
    for (const ox of [-W, 0, W]) for (const oy of [-H, 0, H]) {
      const grd = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
      grd.addColorStop(0, col); grd.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grd; g.fillRect(0, 0, W, H);
    }
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const roughnessMap = new THREE.CanvasTexture(rough);
  for (const t of [map, roughnessMap]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2.2, 2.2); t.anisotropy = 8; }
  return { map, roughnessMap };
}

function inkBottle() {
  const group = new THREE.Group();
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0xdfe6ee, roughness: 0.04, metalness: 0, transmission: 1, thickness: 0.04,
    ior: 1.5, clearcoat: 1, attenuationColor: new THREE.Color(0x8fa3b8), attenuationDistance: 0.6,
  });
  const body = new THREE.Mesh(new RoundedBoxGeometry(0.2, 0.2, 0.2, 4, 0.03), glass);
  body.position.y = 0.1;
  group.add(body);
  const ink = new THREE.Mesh(new RoundedBoxGeometry(0.17, 0.12, 0.17, 3, 0.02), new THREE.MeshStandardMaterial({ color: 0x060a1c, roughness: 0.1 }));
  ink.position.y = 0.072;
  group.add(ink);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.03, 32), glass);
  neck.position.y = 0.215;
  group.add(neck);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.05, 40), new THREE.MeshPhysicalMaterial({ color: 0x111111, roughness: 0.3, clearcoat: 0.6 }));
  cap.position.y = 0.25;
  group.add(cap);
  // paper label
  const lc = document.createElement('canvas'); lc.width = 256; lc.height = 128;
  const lg = lc.getContext('2d');
  lg.fillStyle = '#efe4cb'; lg.fillRect(0, 0, 256, 128);
  lg.strokeStyle = '#7a6448'; lg.lineWidth = 3; lg.strokeRect(8, 8, 240, 112);
  lg.fillStyle = '#3a2c1e'; lg.textAlign = 'center';
  lg.font = 'italic 34px Georgia, serif'; lg.fillText('Encre', 128, 60);
  lg.font = '16px Georgia, serif'; lg.fillText('BLEU-NOIR · No. 7', 128, 92);
  const labelTex = new THREE.CanvasTexture(lc); labelTex.colorSpace = THREE.SRGBColorSpace;
  const label = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.075), new THREE.MeshStandardMaterial({ map: labelTex, roughness: 0.9 }));
  label.position.set(0, 0.1, 0.1012);
  group.add(label);
  group.traverse((o) => { if (o.isMesh) { o.castShadow = o !== label; o.receiveShadow = true; } });
  return group;
}

export function createStage(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(container.clientWidth, container.clientHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const bg = new THREE.Color(0x0b0806);
  scene.background = bg;
  scene.fog = new THREE.Fog(bg, 5.5, 11);

  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.32;

  const camera = new THREE.PerspectiveCamera(34, container.clientWidth / container.clientHeight, 0.05, 40);
  camera.position.set(0, 2.9, 2.45);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 0.04, 0.08);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 0.9;
  controls.maxDistance = 6.5;
  controls.maxPolarAngle = 1.32;
  controls.minPolarAngle = 0.02;
  controls.screenSpacePanning = false;
  controls.update();

  // desk
  const wood = woodTextures();
  const desk = new THREE.Mesh(new THREE.PlaneGeometry(14, 10), new THREE.MeshStandardMaterial({ ...wood, color: 0xffffff, roughness: 0.86, metalness: 0 }));
  desk.rotation.x = -Math.PI / 2;
  desk.receiveShadow = true;
  scene.add(desk);

  // warm lamp key light from the upper left
  const lamp = new THREE.SpotLight(0xffd2a0, 95, 0, 0.62, 0.75, 2);
  lamp.position.set(-2.3, 4.1, -1.3);
  lamp.target.position.set(0.15, 0, 0.1);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(2048, 2048);
  lamp.shadow.camera.near = 2; lamp.shadow.camera.far = 9;
  lamp.shadow.bias = -0.00012;
  lamp.shadow.normalBias = 0.012;
  lamp.shadow.radius = 4;
  scene.add(lamp, lamp.target);

  // cool, dim fill so shadows are not pitch black
  const fill = new THREE.DirectionalLight(0x9fb4d8, 0.35);
  fill.position.set(3, 2.5, 3);
  scene.add(fill);
  scene.add(new THREE.HemisphereLight(0xffe6c8, 0x1a0f08, 0.35));

  const bottle = inkBottle();
  bottle.position.set(1.36, 0, -0.66);
  bottle.rotation.y = -0.35;
  scene.add(bottle);

  function resize() {
    const w = container.clientWidth, h = container.clientHeight;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);

  return { renderer, scene, camera, controls, lamp, resize };
}
