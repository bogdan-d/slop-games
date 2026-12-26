import * as THREE from 'three';
import { type RockKind, rockSet } from '../art/rocks.ts';
import type { Body } from '../play/types.ts';

const PER_SHAPE = 150;

/** Dust and rubble colour of each kind of rock. */
export const RUBBLE: Record<RockKind, THREE.Color> = {
  stone: new THREE.Color(0x6b7688), crystal: new THREE.Color(0xff8cc6), obsidian: new THREE.Color(0x2a2438), shell: new THREE.Color(0xe8dfc8),
  ice: new THREE.Color(0xbfe4ff), magma: new THREE.Color(0x8a3818), glass: new THREE.Color(0x26303e),
};

/** Draws every rock of one kind with four instanced meshes. */
export class RockView {
  readonly root = new THREE.Group();
  private readonly meshes: THREE.InstancedMesh[];
  private readonly counts: number[];

  constructor(kind: RockKind) {
    const { shapes, material } = rockSet(kind);
    this.meshes = shapes.map((shape) => {
      const mesh = new THREE.InstancedMesh(shape, material, PER_SHAPE);
      mesh.frustumCulled = false;
      mesh.setColorAt(0, new THREE.Color(1, 1, 1));
      return mesh;
    });
    this.counts = this.meshes.map(() => 0);
    this.root.add(...this.meshes);
  }

  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly s = new THREE.Vector3();
  private readonly c = new THREE.Color();

  add(rock: Body, time: number): void {
    const i = rock.id % this.meshes.length;
    const n = this.counts[i]!;
    if (n >= PER_SHAPE) return;
    const mesh = this.meshes[i]!;
    this.q.setFromAxisAngle(rock.axis, rock.id + rock.spin * time);
    mesh.setMatrixAt(n, this.m.compose(rock.at, this.q, this.s.setScalar(rock.radius)));
    // What is ours turns teal, so a thrown rock is never mistaken for a loose one.
    if (rock.side === 'us') this.c.setRGB(0.7, 2.6, 2.3);
    else if (rock.side === 'them') this.c.setRGB(3.2, 0.9, 0.6);
    else this.c.setScalar(1 + rock.flash * 2.5 + (rock.fuse > 0 && rock.fuse < 0.3 ? 5 : 0));
    mesh.setColorAt(n, this.c);
    this.counts[i] = n + 1;
  }

  flush(): void {
    this.meshes.forEach((mesh, i) => {
      mesh.count = this.counts[i]!;
      this.counts[i] = 0;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
    });
  }

  dispose(): void {
    for (const mesh of this.meshes) mesh.dispose();
  }
}
