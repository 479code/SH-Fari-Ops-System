/**
 * twin3d.js — interactive 3D station twin.
 *
 * Loads the station's own .glb model (see station-models.js), then adds what
 * the model doesn't have and must come from live data:
 *   - underground tanks under a see-through forecourt, filled to their real
 *     calculated stock, with the latest dip drawn as a marker line;
 *   - a pipe from each tank to every pump that draws from it (the pump's
 *     "Draws from tank" setting), so the tank-to-pump tie is visible;
 *   - clickable labels pinned to each dispenser and tank, carrying the same
 *     data-* hooks as the 2D illustration so bindHotspotClicks() works as is.
 *
 * Returns a handle with destroy(); callers must destroy before mounting
 * another twin so WebGL contexts aren't leaked when switching stations.
 */
import * as THREE from "../../vendor/three/three.module.min.js";
import { GLTFLoader } from "../../vendor/three/GLTFLoader.js";
import { OrbitControls } from "../../vendor/three/OrbitControls.js";
import { number } from "./format.js";
import { tankMetrics } from "./twin.js";

const PRODUCT_COLORS = { PMS: 0x1f9e8f, AGO: 0xc9952f, DPK: 0x5b7fd1 };
const productColor = (code) => PRODUCT_COLORS[code] ?? 0x7a8a93;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** True when the browser can create a WebGL context at all. */
export function webglAvailable() {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

/**
 * @param {HTMLElement} container  positioned element to fill
 * @param {object} opts
 *   config      entry from station-models.js
 *   pumps       pumps to place (lookup rows: id, name, productCode, tankId)
 *   tanks       tanks to draw (lookup rows: id, name, productCode)
 *   tankRows    Map tankId → /stock/tanks row (balance, latestDip…)
 *   readings    today's DSR readings (pumpName, netSales…)
 *   onError     called if the model can't be loaded
 */
export function mountStation3D(container, { config, pumps, tanks, tankRows, readings = [], onError }) {
  let disposed = false;
  let frame = 0;

  container.classList.add("twin3d");
  container.innerHTML = `<div class="twin3d-status">Loading 3D station…</div><div class="twin3d-labels"></div><button type="button" class="twin3d-reset btn btn-xs" title="Reset view">Reset view</button><div class="twin3d-hint">Drag to rotate · scroll to zoom · right-drag to pan</div>`;
  const status = container.querySelector(".twin3d-status");
  const labelLayer = container.querySelector(".twin3d-labels");

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.localClippingEnabled = true;
  renderer.domElement.className = "twin3d-canvas";
  container.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 16 / 9, 0.5, 400);
  const cam = config.camera ?? { position: [24, 17, 30], target: [0, 0.5, 2] };
  camera.position.set(...cam.position);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(...cam.target);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 10;
  controls.maxDistance = 95;
  controls.maxPolarAngle = Math.PI * 0.56; // allow a look slightly under the slab at the tanks
  controls.update();

  scene.add(new THREE.HemisphereLight(0xf4f8ff, 0x6b5a45, 1.15));
  const sun = new THREE.DirectionalLight(0xffffff, 2.1);
  sun.position.set(18, 30, 22);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xdfe8ff, 0.6);
  fill.position.set(-20, 12, -10);
  scene.add(fill);

  const anchors = []; // { el, world: Vector3 }
  const disposables = [];
  const track = (o) => (disposables.push(o), o);

  /* ---------------------------------------------------------------- Model */

  const loader = new GLTFLoader();
  loader.load(
    config.model,
    (gltf) => {
      if (disposed) return;
      const root = gltf.scene;
      if (config.upAxis === "z") root.rotation.x = -Math.PI / 2;
      scene.add(root);
      root.updateMatrixWorld(true);

      // See-through forecourt so the tanks underneath read clearly.
      root.traverse((o) => {
        if (o.isMesh && config.forecourtSlab?.test(o.name)) {
          o.material = o.material.clone();
          o.material.transparent = true;
          o.material.opacity = 0.3;
          o.material.depthWrite = false;
          track(o.material);
        }
      });

      const groundBox = new THREE.Box3().setFromObject(root);
      const groundTop = 0; // models are authored with the forecourt surface at 0
      buildUnderground(groundBox, groundTop);
      const dispensers = findDispensers(root);
      const tankPos = buildTanks();
      placePumps(dispensers, tankPos, groundTop);

      status.remove();
      start();
    },
    undefined,
    (err) => {
      if (disposed) return;
      console.error("3D model failed to load", err);
      status.textContent = "3D model could not be loaded.";
      onError?.(err);
    },
  );

  function buildUnderground(box, groundTop) {
    const zone = config.tankZone;
    const bottom = groundTop - zone.depth - zone.radius - 1.2;
    const w = box.max.x - box.min.x;
    const d = box.max.z - box.min.z;
    const geo = track(new THREE.BoxGeometry(w, groundTop - 0.42 - bottom, d));
    const soil = new THREE.Mesh(
      geo,
      track(new THREE.MeshStandardMaterial({ color: 0x8a6a48, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide })),
    );
    soil.position.set((box.min.x + box.max.x) / 2, (groundTop - 0.42 + bottom) / 2, (box.min.z + box.max.z) / 2);
    scene.add(soil);
    const edges = new THREE.LineSegments(track(new THREE.EdgesGeometry(geo)), track(new THREE.LineBasicMaterial({ color: 0x6f5435, transparent: true, opacity: 0.55 })));
    edges.position.copy(soil.position);
    scene.add(edges);
  }

  function findDispensers(root) {
    const found = [];
    root.traverse((o) => {
      const m = config.dispensers.exec(o.name);
      if (m) found.push({ node: o, order: [Number(m[1]), Number(m[2] ?? 0)] });
    });
    // One per island first, then the second side of each island.
    found.sort((a, b) => a.order[1] - b.order[1] || a.order[0] - b.order[0]);
    return found.map(({ node }) => {
      const b = new THREE.Box3().setFromObject(node);
      return { top: new THREE.Vector3((b.min.x + b.max.x) / 2, b.max.y, (b.min.z + b.max.z) / 2), base: new THREE.Vector3((b.min.x + b.max.x) / 2, b.min.y, (b.min.z + b.max.z) / 2) };
    });
  }

  /* ---------------------------------------------------------------- Tanks */

  function buildTanks() {
    const zone = config.tankZone;
    const n = Math.max(tanks.length, 1);
    const span = zone.xMax - zone.xMin;
    const slot = span / n;
    const r = zone.radius;
    const length = Math.max(2.5, Math.min(7, slot - 1.2 - 2 * r));
    const z = config.upAxis === "z" ? -zone.front : zone.front;
    const cy = -zone.depth;
    const out = new Map();

    tanks.forEach((tank, i) => {
      const row = tankRows.get(tank.id);
      const cx = zone.xMin + slot * (i + 0.5);
      const color = productColor(tank.productCode);
      const group = new THREE.Group();
      group.position.set(cx, cy, z);
      scene.add(group);

      const shellGeo = track(new THREE.CapsuleGeometry(r, length, 10, 32));
      const shell = new THREE.Mesh(
        shellGeo,
        track(new THREE.MeshPhysicalMaterial({ color: 0xd7e2e6, metalness: 0.35, roughness: 0.25, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide })),
      );
      shell.rotation.z = Math.PI / 2;
      group.add(shell);
      const outline = new THREE.LineSegments(track(new THREE.EdgesGeometry(shellGeo, 30)), track(new THREE.LineBasicMaterial({ color: 0x8ea3ab })));
      outline.rotation.z = Math.PI / 2;
      group.add(outline);

      const m = row ? tankMetrics(row) : null;
      const frac = m ? Math.max(0, Math.min(1, m.system / m.scale)) : 0;
      if (frac > 0.002) {
        // World-space plane: keep everything below the fluid surface.
        const levelY = cy - r + 2 * r * frac;
        const plane = new THREE.Plane(new THREE.Vector3(0, -1, 0), levelY);
        const liquid = new THREE.Mesh(
          track(new THREE.CapsuleGeometry(r * 0.94, length, 10, 32)),
          track(new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.05, clippingPlanes: [plane], side: THREE.DoubleSide })),
        );
        liquid.rotation.z = Math.PI / 2;
        group.add(liquid);
        // Flat fluid surface, sized to the tank's chord at that height.
        const half = Math.sqrt(Math.max(0, (r * 0.94) ** 2 - (levelY - cy) ** 2));
        if (half > 0.02) {
          const surface = new THREE.Mesh(track(new THREE.PlaneGeometry(length + 2 * half * 0.92, 2 * half)), track(new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.35, roughness: 0.2, side: THREE.DoubleSide })));
          surface.rotation.x = -Math.PI / 2;
          surface.position.y = levelY - cy;
          group.add(surface);
        }
      }
      if (m && m.dip !== null) {
        const dipFrac = Math.max(0, Math.min(1, m.dip / m.scale));
        const dy = -r + 2 * r * dipFrac;
        const half = Math.sqrt(Math.max(0, r * r - dy * dy));
        // Outline only (a dashed-style marker), so it never hides the fluid.
        const ring = new THREE.LineSegments(
          track(new THREE.EdgesGeometry(track(new THREE.BoxGeometry(length + 2 * half, 0.001, 2 * half + 0.04)))),
          track(new THREE.LineBasicMaterial({ color: m.bad ? 0xb83e46 : m.stale ? 0x9b7335 : 0x122e43 })),
        );
        ring.position.y = dy;
        group.add(ring);
      }

      const fillPort = new THREE.Vector3(cx, cy + r, z);
      out.set(tank.id, { top: fillPort, color });
      const tankEl = tankLabel(tank, row, m);
      tankEl.classList.add("below");
      anchors.push({ el: tankEl, world: new THREE.Vector3(cx, cy - r - 0.2, z) });
    });
    return out;
  }

  /* ---------------------------------------------------------------- Pumps */

  function placePumps(dispensers, tankPos, groundTop) {
    pumps.slice(0, dispensers.length).forEach((pump, i) => {
      const d = dispensers[i];
      const reading = readings.find((r) => r.pumpName === pump.name);
      anchors.push({ el: pumpLabel(pump, reading), world: d.top.clone().add(new THREE.Vector3(0, 0.35, 0)) });

      const tank = tankPos.get(pump.tankId);
      if (!tank) return;
      // Riser out of the tank, run just under the slab, then up into the dispenser.
      const runY = groundTop - 0.6;
      const pts = [tank.top, new THREE.Vector3(tank.top.x, runY, tank.top.z), new THREE.Vector3(d.base.x, runY, tank.top.z), new THREE.Vector3(d.base.x, runY, d.base.z), new THREE.Vector3(d.base.x, d.base.y + 0.15, d.base.z)];
      const path = new THREE.CurvePath();
      for (let k = 0; k < pts.length - 1; k++) path.add(new THREE.LineCurve3(pts[k], pts[k + 1]));
      const pipe = new THREE.Mesh(track(new THREE.TubeGeometry(path, 80, 0.07, 8, false)), track(new THREE.MeshStandardMaterial({ color: tank.color, roughness: 0.4, metalness: 0.4 })));
      scene.add(pipe);
    });
  }

  /* --------------------------------------------------------------- Labels */

  function pumpLabel(pump, reading) {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "asset-label twin3d-label pump";
    el.dataset.pumpId = pump.id;
    const value = reading?.netSales != null ? `${number(reading.netSales)} L` : "—";
    el.innerHTML = `<span class="label-name">${esc(pump.name)} · ${esc(pump.productCode)}</span><span class="label-value">${esc(value)}</span>${reading ? "" : "<small>No reading today</small>"}`;
    labelLayer.append(el);
    return el;
  }

  function tankLabel(tank, row, m) {
    const el = document.createElement("button");
    el.type = "button";
    el.className = `asset-label twin3d-label tank ${String(tank.productCode).toLowerCase()}`;
    el.dataset.tankCode = tank.productCode;
    el.dataset.tankId = tank.id;
    const status = !m ? "Not available" : m.dip === null ? "Dip reading needed" : m.stale ? "Dip needs refresh" : m.bad ? "Above tolerance" : "Within tolerance";
    const sev = !m || m.dip === null || m.stale ? "warn" : m.bad ? "bad" : "ok";
    el.innerHTML =
      `<span class="label-name">${esc(tank.productCode)} · ${esc(tank.name)}</span>` +
      `<span class="label-value">${m ? `${number(m.system)} L` : "—"}</span>` +
      `<span class="reading-line"><span>Latest dip</span><b>${m && m.dip !== null ? `${number(m.dip)} L` : "—"}</b></span>` +
      `<span class="variance-label ${sev}">${esc(status)}</span>`;
    labelLayer.append(el);
    return el;
  }

  /* ----------------------------------------------------------------- Loop */

  const v = new THREE.Vector3();
  function positionLabels() {
    const w = container.clientWidth;
    const h = container.clientHeight;
    for (const a of anchors) {
      v.copy(a.world).project(camera);
      const visible = v.z < 1 && v.x > -1.1 && v.x < 1.1 && v.y > -1.1 && v.y < 1.1;
      a.el.style.display = visible ? "" : "none";
      if (!visible) continue;
      a.el.style.left = `${(((v.x + 1) / 2) * w).toFixed(1)}px`;
      a.el.style.top = `${(((1 - v.y) / 2) * h).toFixed(1)}px`;
    }
  }

  function resize() {
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(container);
  resize();

  function tick() {
    if (disposed) return;
    frame = requestAnimationFrame(tick);
    if (!container.isConnected || container.offsetParent === null) return; // hidden (mobile / other page)
    controls.update();
    renderer.render(scene, camera);
    positionLabels();
  }
  function start() {
    resize();
    tick();
  }

  container.querySelector(".twin3d-reset").addEventListener("click", (e) => {
    e.stopPropagation();
    camera.position.set(...cam.position);
    controls.target.set(...cam.target);
    controls.update();
  });

  return {
    destroy() {
      disposed = true;
      cancelAnimationFrame(frame);
      ro.disconnect();
      controls.dispose();
      scene.traverse((o) => {
        if (o.isMesh) {
          o.geometry?.dispose();
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const mat of mats) {
            for (const key of Object.keys(mat)) if (mat[key]?.isTexture) mat[key].dispose();
            mat.dispose();
          }
        }
      });
      for (const d of disposables) d.dispose?.();
      renderer.dispose();
      renderer.forceContextLoss();
      container.classList.remove("twin3d");
      container.innerHTML = "";
    },
  };
}
