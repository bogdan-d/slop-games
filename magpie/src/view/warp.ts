import * as THREE from 'three';
import { buildGate } from '../art/tunnel.ts';
import type { World } from '../play/world.ts';

/** The tunnel and its gates. */
export class WarpView {
  readonly root = new THREE.Group();
  private readonly gates: THREE.Group[];
  private readonly turn = new THREE.Quaternion();

  constructor(w: World) {
    const { tunnel, gates } = w.warp!;
    this.root.add(tunnel.root);
    this.gates = gates.map((gate) => {
      const mesh = buildGate(gate);
      tunnel.place(gate.s, 0, 0, mesh.position, mesh.quaternion);
      mesh.userData.level = mesh.quaternion.clone();
      this.root.add(mesh);
      return mesh;
    });
  }

  update(w: World): void {
    const { tunnel, gates, s } = w.warp!;
    tunnel.update(w.time);
    gates.forEach((gate, i) => {
      const mesh = this.gates[i]!;
      mesh.visible = gate.hp > 0 && gate.s > s - 40 && gate.s < s + 1100;
      if (gate.kind === 'iris') return;
      mesh.quaternion.copy(mesh.userData.level as THREE.Quaternion).multiply(this.turn.setFromAxisAngle(AXIS, gate.turn + gate.rate * w.time));
    });
  }

  dispose(w: World): void {
    this.root.removeFromParent();
    w.warp!.tunnel.dispose();
    for (const gate of this.gates) gate.traverse((o) => o instanceof THREE.Mesh && o.geometry.dispose());
  }
}
const AXIS = new THREE.Vector3(0, 0, 1);
