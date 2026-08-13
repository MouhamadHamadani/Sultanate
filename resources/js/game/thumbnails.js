/**
 * Live preview images for the BUILD panel buttons.
 *
 * Every structure is already described as data (`buildings.js: describe()`), so
 * the panel renders the real thing at boot rather than carrying a folder of
 * static art that would drift from the geometry the moment a shape changed. One
 * throwaway 3D scene, one render per kind, captured as a data URL and cached.
 *
 * Three.js is imported *dynamically*, and the whole thing is wrapped, so this
 * degrades exactly the way the main Scene does: on a machine with no WebGL —
 * or one that has simply run out of contexts, which a second renderer on the
 * page can genuinely do — it returns an empty map and every button keeps the
 * glyph it already had. The dynamic import is also what lets the fallback be
 * asserted under plain node, where `three` cannot resolve at all.
 */
import { describe } from './buildings.js';

/**
 * @param {string[]} kinds  keys of buildings.js BUILDERS
 * @param {number} px       square texture size; 2x the 30px button box
 * @returns {Promise<Object<string, string>>} kind → data URL. A kind missing
 *          from the map — or an empty map — means "keep the glyph".
 */
export async function thumbnails(kinds, px = 72) {
    const out = {};

    try {
        const THREE = await import('three');
        const { primitiveMesh } = await import('./scene.js');

        // preserveDrawingBuffer: toDataURL reads the buffer after the render,
        // and without this the browser is free to have cleared it by then.
        const renderer = new THREE.WebGLRenderer({
            antialias: true, alpha: true, preserveDrawingBuffer: true,
        });
        renderer.setSize(px, px);
        renderer.setClearAlpha(0);

        const scene = new THREE.Scene();
        scene.add(new THREE.HemisphereLight(0xcfe2ef, 0xb2a07c, 1.9));

        // Same warm key light as the town, from the same side, so a stall in
        // the panel is lit like the stall on the map.
        const sun = new THREE.DirectionalLight(0xfff2d8, 1.6);
        sun.position.set(-3, 6, 4);
        scene.add(sun);

        const group = new THREE.Group();
        scene.add(group);

        const box = new THREE.Box3();
        const point = new THREE.Vector3();

        for (const kind of kinds) {
            group.clear();

            // A straight run reads as a channel; the isolated basin an unset
            // mask draws reads as a puddle.
            for (const p of describe(kind, { x: 0, y: 0, watered: true, mask: 0b0101 })) {
                group.add(primitiveMesh(p));
            }

            group.updateMatrixWorld(true);
            box.setFromObject(group);

            /*
             * Fit the camera to the structure's real bounds rather than guess
             * from its height. These shapes are nothing like each other — a
             * road is 0.03 tall and 1.0 across, the watchtower is 5.7 by 0.5 —
             * and any single heuristic frames one of them badly: the first pass
             * here cropped the souk awnings at both edges and drew the tower as
             * a 12-pixel hairline in a 72-pixel box.
             *
             * Each kind is framed to fill, so the icons do not preserve relative
             * scale between structures. At a 30px button that is not readable
             * anyway, and the alternative is a mosque rendered as a speck.
             */
            const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 60);
            camera.position.set(1.7, 1.9, 2.3).setLength(24);
            camera.lookAt(box.getCenter(point));
            camera.updateMatrixWorld();

            let half = 0.05;   // floor, so a degenerate shape cannot divide by 0
            for (let corner = 0; corner < 8; corner++) {
                point.set(
                    corner & 1 ? box.max.x : box.min.x,
                    corner & 2 ? box.max.y : box.min.y,
                    corner & 4 ? box.max.z : box.min.z,
                ).applyMatrix4(camera.matrixWorldInverse);

                half = Math.max(half, Math.abs(point.x), Math.abs(point.y));
            }

            // Same half on both axes: the canvas is square, so this keeps the
            // structure's own proportions instead of stretching it to fit.
            half *= 1.06;
            Object.assign(camera, { left: -half, right: half, top: half, bottom: -half });
            camera.updateProjectionMatrix();

            renderer.render(scene, camera);
            out[kind] = renderer.domElement.toDataURL('image/png');
        }

        renderer.dispose();
        renderer.forceContextLoss();
    } catch {
        // No renderer, no thumbnails. Callers fall back to the glyph, which is
        // the button they had before this file existed.
        return {};
    }

    return out;
}
