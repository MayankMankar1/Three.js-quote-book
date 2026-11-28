// A fountain pen built from lathe profiles. The group's origin is the nib tip and
// its +Y axis runs up the barrel, so posing the pen = placing the tip + aiming the axis.

import * as THREE from 'three';

const lathe = (profile, segs = 40, phiStart = 0, phiLength = Math.PI * 2) =>
  new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segs, phiStart, phiLength);

export function buildPen() {
  const pen = new THREE.Group();
  pen.name = 'pen';

  const resin = new THREE.MeshPhysicalMaterial({ color: 0x0c0c10, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.06 });
  const gold = new THREE.MeshStandardMaterial({ color: 0xd8ad55, metalness: 1, roughness: 0.26 });
  const nibMat = new THREE.MeshStandardMaterial({ color: 0xe2c27a, metalness: 1, roughness: 0.2, side: THREE.DoubleSide });
  const feedMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.55 });

  // nib: a curved shell that narrows to a point, slightly flattened
  const nibProfile = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    nibProfile.push([0.0012 + 0.0165 * Math.pow(t, 0.8), t * 0.092]);
  }
  const nib = new THREE.Mesh(lathe(nibProfile, 28, -Math.PI * 0.62, Math.PI * 1.24), nibMat);
  nib.scale.set(1, 1, 0.55);
  nib.position.z = 0.002;
  pen.add(nib);
  // slit + breather hole on the nib's top face
  const slit = new THREE.Mesh(new THREE.BoxGeometry(0.0009, 0.05, 0.0009), feedMat);
  slit.position.set(0, 0.026, 0.0059);
  slit.rotation.x = 0.108;
  pen.add(slit);
  const hole = new THREE.Mesh(new THREE.SphereGeometry(0.0016, 10, 8), feedMat);
  hole.position.set(0, 0.052, 0.0084);
  pen.add(hole);

  // feed under the nib
  const feed = new THREE.Mesh(lathe([[0.0005, 0.006], [0.006, 0.03], [0.011, 0.07], [0.013, 0.095]], 20), feedMat);
  feed.scale.set(1, 1, 0.7);
  feed.position.z = -0.003;
  pen.add(feed);

  // grip section → ring → barrel → end cap
  const section = lathe([[0.0125, 0.082], [0.0155, 0.1], [0.0172, 0.15], [0.0192, 0.172], [0.0192, 0.178]], 40);
  pen.add(new THREE.Mesh(section, resin));
  pen.add(new THREE.Mesh(lathe([[0.0198, 0.177], [0.0212, 0.18], [0.0212, 0.19], [0.0198, 0.193]], 40), gold));
  const barrel = lathe([[0.0196, 0.192], [0.0214, 0.21], [0.0218, 0.4], [0.0212, 0.62], [0.0204, 0.7]], 48);
  pen.add(new THREE.Mesh(barrel, resin));
  pen.add(new THREE.Mesh(lathe([[0.0205, 0.698], [0.0213, 0.702], [0.0213, 0.712], [0.0205, 0.716]], 40), gold));
  const end = lathe([[0.0203, 0.714], [0.0196, 0.73], [0.016, 0.746], [0.009, 0.756], [0.0001, 0.759]], 40);
  pen.add(new THREE.Mesh(end, resin));

  pen.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return pen;
}

// The pen cap, resting on the desk.
export function buildCap() {
  const cap = new THREE.Group();
  const resin = new THREE.MeshPhysicalMaterial({ color: 0x0c0c10, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.06 });
  const gold = new THREE.MeshStandardMaterial({ color: 0xd8ad55, metalness: 1, roughness: 0.26 });
  cap.add(new THREE.Mesh(lathe([[0.0, 0.0], [0.016, 0.004], [0.0225, 0.02], [0.0235, 0.08], [0.024, 0.25], [0.0242, 0.262]], 48), resin));
  cap.add(new THREE.Mesh(lathe([[0.0243, 0.254], [0.0252, 0.258], [0.0252, 0.276], [0.0243, 0.28]], 40), gold));
  cap.add(new THREE.Mesh(lathe([[0.0242, 0.278], [0.0242, 0.29]], 40, 0, Math.PI * 2), resin));
  // clip
  const clipShape = new THREE.Shape();
  clipShape.moveTo(-0.004, 0); clipShape.lineTo(0.004, 0); clipShape.lineTo(0.0035, 0.17); clipShape.quadraticCurveTo(0, 0.185, -0.0035, 0.17); clipShape.closePath();
  const clip = new THREE.Mesh(new THREE.ExtrudeGeometry(clipShape, { depth: 0.0022, bevelEnabled: true, bevelSize: 0.0008, bevelThickness: 0.0008, bevelSegments: 2 }), gold);
  clip.position.set(0, 0.06, 0.026);
  clip.rotation.x = -0.02;
  cap.add(clip);
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.0038, 14, 10), gold);
  ball.position.set(0, 0.075, 0.0285);
  cap.add(ball);
  cap.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return cap;
}

// Orientation that points the pen's +Y along `dir` with the nib's top (local +Z) facing `up`.
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), _m = new THREE.Matrix4();
export function penQuaternion(dir, up, out = new THREE.Quaternion()) {
  _y.copy(dir).normalize();
  _z.copy(up).addScaledVector(_y, -up.dot(_y)).normalize();
  _x.crossVectors(_y, _z).normalize();
  _m.makeBasis(_x, _y, _z);
  return out.setFromRotationMatrix(_m);
}
