/**
 * station-models.js — which stations have a 3D model, and how it's laid out.
 *
 * To give another station its own 3D twin:
 *   1. Put the .glb file in frontend/assets/models/ (keep it under ~5 MB).
 *   2. Add an entry below, keyed by the station's code or name (either works,
 *      case-insensitive). Stations without an entry keep the standard
 *      illustration.
 *
 * Fields:
 *   model       path to the .glb, served from the frontend folder
 *   upAxis      "z" for models exported Z-up (trimesh, Blender default export
 *               off), "y" otherwise
 *   dispensers  regex matching the dispenser node names in the model, in the
 *               order pumps are assigned to them. Pumps are taken in name order
 *               and spread one per island first (island 1, 2, 3, 4), then
 *               onto the second side of each island
 *   tankZone    where the underground tanks are drawn, in the model's own
 *               units/axes: x range, the "depth" coordinate on the forecourt
 *               (the model's front-to-back axis) and the burial depth below
 *               ground. The tanks aren't part of the model — they're drawn
 *               live from the stock data, so their level is always real.
 */
export const STATION_MODELS = [
  {
    keys: ["sh fari yola", "yola"],
    model: "/assets/models/sh-fari-yola.glb",
    upAxis: "z",
    dispensers: /^part_\d+_Fuel_dispenser_(\d+)-(\d+)$/,
    forecourtSlab: /Large_forecourt_slab/,
    tankZone: { xMin: -15, xMax: 15, front: -12, depth: 3.1, radius: 1.6 },
    camera: { position: [30, 22, 42], target: [0, -0.5, 3] },
  },
];

export function modelFor(station) {
  if (!station) return null;
  const code = String(station.code ?? "").toLowerCase().trim();
  const name = String(station.name ?? "").toLowerCase().trim();
  return STATION_MODELS.find((m) => m.keys.some((k) => k === code || k === name)) ?? null;
}
