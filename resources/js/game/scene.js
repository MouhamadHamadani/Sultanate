/**
 * Three.js scene: ground, structure meshes, orbit camera, grid picking, hover
 * ghost and the selection coverage ring.
 *
 * Deliberately dumb about the game — it takes a Grid, draws it, and reports
 * which cell the pointer is over. No sim logic lives here, and no geometry
 * either: shapes come from buildings.js as plain descriptors.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PALETTE, describe, heightOf } from './buildings.js';

// One geometry per primitive type, scaled per mesh. Keeps allocation flat as
// the town grows instead of one geometry per box.
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const UNIT_CYL = new THREE.CylinderGeometry(1, 1, 1, 12);
const UNIT_DOME = new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2);

const materials = new Map();

function materialFor(color) {
    if (!materials.has(color)) {
        materials.set(color, new THREE.MeshLambertMaterial({ color }));
    }
    return materials.get(color);
}

/** Which structure a cell should draw. */
function kindOf(cell) {
    if (cell.building) return cell.building;
    if (cell.type === 'road') return 'road';
    if (cell.type === 'water') return 'channel';
    if (cell.type === 'residential') return 'housing';
    return null;
}

export class Scene {
    /**
     * @param {HTMLElement} mount
     * @param {import('./grid.js').Grid} grid
     * @param {{hero?: boolean}} opts  hero = decorative backdrop for the
     *        landing and sign-in screens: slow auto-orbit, nothing clickable.
     */
    constructor(mount, grid, { hero = false, ruinedAt = Infinity } = {}) {
        this.grid = grid;
        this.hero = hero;
        this.ruinedAt = ruinedAt;
        this.onPick = () => {};

        // Transparent clear: the sky is a CSS gradient on #stage, which is a
        // gradient for free instead of a skybox shader.
        this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
        this.renderer.setClearAlpha(0);
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        mount.appendChild(this.renderer.domElement);

        this.scene = new THREE.Scene();
        this.scene.fog = new THREE.Fog(0xd9cfb4, 45, 110);

        this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 250);
        this.camera.position.set(
            grid.w * 0.75,
            hero ? grid.w * 0.34 : grid.w * 0.62,   // hero sits low, near the horizon
            grid.h * 1.05,
        );

        this.controls = new OrbitControls(this.camera, this.renderer.domElement);
        this.controls.target.set(grid.w / 2, 0, grid.h / 2);
        this.controls.enableDamping = true;
        this.controls.maxPolarAngle = Math.PI / 2.2;
        this.controls.minDistance = 6;
        this.controls.maxDistance = 80;

        if (hero) {
            // OrbitControls already knows how to orbit on its own — no bespoke
            // yaw loop needed. Each input is disabled by its own flag rather
            // than via `enabled`, whose effect on autoRotate varies by version.
            this.controls.autoRotate = true;
            this.controls.autoRotateSpeed = 0.35;
            this.controls.enableZoom = false;
            this.controls.enablePan = false;
            this.controls.enableRotate = false;
        }

        this.scene.add(new THREE.HemisphereLight(0xcfe2ef, 0xb2a07c, 1.5));

        // Low, warm sun from the north-west, matching the design's shadows.
        const sun = new THREE.DirectionalLight(0xfff2d8, 1.7);
        sun.position.set(grid.w / 2 - 24, 30, grid.h / 2 + 20);
        sun.target.position.set(grid.w / 2, 0, grid.h / 2);
        sun.castShadow = true;
        sun.shadow.mapSize.set(2048, 2048);
        const span = Math.max(grid.w, grid.h) * 0.8;
        Object.assign(sun.shadow.camera, { left: -span, right: span, top: span, bottom: -span, far: 120 });
        sun.shadow.camera.updateProjectionMatrix();
        sun.shadow.bias = -0.0008;
        this.scene.add(sun, sun.target);

        const ground = new THREE.Mesh(
            new THREE.PlaneGeometry(grid.w + 40, grid.h + 40),
            new THREE.MeshLambertMaterial({ color: PALETTE.ground }),
        );
        ground.rotation.x = -Math.PI / 2;
        ground.position.set(grid.w / 2, 0, grid.h / 2);
        ground.receiveShadow = true;
        this.scene.add(ground);
        this.ground = ground;

        // The build grid is a tool, not scenery — the hero screens omit it.
        if (!hero) {
            const helper = new THREE.GridHelper(
                Math.max(grid.w, grid.h), Math.max(grid.w, grid.h), 0xb9a684, 0xc4ad82,
            );
            helper.position.set(grid.w / 2, 0.012, grid.h / 2);
            helper.material.opacity = 0.25;
            helper.material.transparent = true;
            this.scene.add(helper);
        }

        this.structures = new THREE.Group();
        this.scene.add(this.structures);

        this.ghost = new THREE.Mesh(
            UNIT_BOX,
            new THREE.MeshBasicMaterial({ color: 0xf2dca8, transparent: true, opacity: 0.45 }),
        );
        this.ghost.visible = false;
        this.scene.add(this.ghost);

        this.ring = new THREE.Mesh(
            new THREE.RingGeometry(0.9, 1, 64),
            new THREE.MeshBasicMaterial({
                color: 0xeecd8c, transparent: true, opacity: 0.55, side: THREE.DoubleSide,
            }),
        );
        this.ring.rotation.x = -Math.PI / 2;
        this.ring.visible = false;
        this.scene.add(this.ring);

        this.raycaster = new THREE.Raycaster();
        this.pointer = new THREE.Vector2();
        this.hover = null;

        this.rebuild();
        this._bind(mount);
        this.resize();
    }

    /**
     * Rebuild every structure from the grid.
     *
     * ponytail: one mesh per primitive, rebuilt wholesale on each placement.
     * At 24x20 that is low thousands of meshes and holds fine; if the grid or
     * the detail grows, merge per-cell geometry or move to InstancedMesh keyed
     * by (colour, primitive) before optimising anything else.
     */
    rebuild() {
        for (const child of this.structures.children) child.geometry.dispose?.();
        this.structures.clear();

        for (let y = 0; y < this.grid.h; y++) {
            for (let x = 0; x < this.grid.w; x++) {
                const cell = this.grid.at(x, y);
                const kind = kindOf(cell);
                if (!kind) continue;

                const shape = describe(kind, {
                    x,
                    y,
                    watered: cell.watered,
                    ruined: cell.decay >= this.ruinedAt,
                });

                for (const p of shape) {
                    this.structures.add(this._mesh(p, x, y));
                }
            }
        }
    }

    /** One primitive → one mesh, positioned in world space. */
    _mesh(p, cellX, cellY) {
        let mesh;

        if (p.t === 'box') {
            mesh = new THREE.Mesh(UNIT_BOX, materialFor(p.color));
            mesh.scale.set(p.w, p.h, p.d);
            mesh.position.set(p.x, p.y + p.h / 2, p.z);
        } else if (p.t === 'cyl') {
            mesh = new THREE.Mesh(UNIT_CYL, materialFor(p.color));
            mesh.scale.set(p.r, p.h, p.r);
            mesh.position.set(p.x, p.y + p.h / 2, p.z);
        } else {
            mesh = new THREE.Mesh(UNIT_DOME, materialFor(p.color));
            mesh.scale.setScalar(p.r);
            mesh.position.set(p.x, p.y, p.z);
        }

        // Cell-local → world. Cell (x,y) spans [x, x+1] on the ground plane.
        mesh.position.x += cellX + 0.5;
        mesh.position.z += cellY + 0.5;

        // Ground-hugging pads would only shadow-acne themselves.
        mesh.castShadow = (p.h ?? p.r) > 0.12;
        mesh.receiveShadow = true;
        return mesh;
    }

    setGhost(toolId, placeables) {
        this.ghostTool = toolId;
        this.ghost.visible = false;
        if (!toolId) return;

        const p = placeables[toolId];
        const kind = p.building ?? toolId;
        this.ghostHeight = Math.max(0.3, heightOf(kind));
    }

    /** Draw the coverage circle for a selected building, or hide it. */
    showCoverage(x, y, radius) {
        if (!radius) {
            this.ring.visible = false;
            return;
        }
        this.ring.geometry.dispose();
        this.ring.geometry = new THREE.RingGeometry(radius - 0.12, radius, 96);
        this.ring.position.set(x + 0.5, 0.06, y + 0.5);
        this.ring.visible = true;
    }

    _bind(mount) {
        this.mount = mount;
        this._ro = new ResizeObserver(() => this.resize());
        this._ro.observe(mount);

        // A hero backdrop takes no input at all, so it wires up no pointer
        // handlers — clicks fall through to the copy sitting on top of it.
        if (this.hero) return;

        const el = this.renderer.domElement;
        let downAt = null;

        el.addEventListener('pointermove', (e) => {
            const r = el.getBoundingClientRect();
            this.pointer.x = ((e.clientX - r.left) / r.width) * 2 - 1;
            this.pointer.y = -((e.clientY - r.top) / r.height) * 2 + 1;
            this._updateHover();
        });

        el.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; });

        el.addEventListener('pointerup', (e) => {
            if (!downAt) return;
            const moved = Math.abs(e.clientX - downAt[0]) + Math.abs(e.clientY - downAt[1]);
            downAt = null;
            // Anything past a few pixels was an orbit drag, not a click.
            if (moved < 6 && this.hover) this.onPick(this.hover, e.shiftKey);
        });

        el.addEventListener('pointerleave', () => {
            this.hover = null;
            this.ghost.visible = false;
        });
    }

    _updateHover() {
        this.raycaster.setFromCamera(this.pointer, this.camera);
        const hit = this.raycaster.intersectObject(this.ground)[0];

        if (!hit) {
            this.hover = null;
            this.ghost.visible = false;
            return;
        }

        const x = Math.floor(hit.point.x);
        const y = Math.floor(hit.point.z);

        if (!this.grid.inBounds(x, y)) {
            this.hover = null;
            this.ghost.visible = false;
            return;
        }

        this.hover = [x, y];

        if (!this.ghostTool) {
            this.ghost.visible = false;
            return;
        }

        const free = this.grid.at(x, y).type === 'empty';
        const h = this.ghostHeight;
        this.ghost.scale.set(0.9, h, 0.9);
        this.ghost.position.set(x + 0.5, h / 2, y + 0.5);
        this.ghost.material.color.setHex(free ? 0xf2dca8 : 0xb0574a);
        this.ghost.visible = true;
    }

    resize() {
        const { clientWidth: w, clientHeight: h } = this.mount;
        if (!w || !h) return;
        this.renderer.setSize(w, h);
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
    }

    render() {
        this.controls.update();
        this.renderer.render(this.scene, this.camera);
    }
}
