export const SELECTION_LAYER = 2;

export function drawOverDeveloped(...meshes) {
  for (const mesh of meshes) mesh.layers.set(SELECTION_LAYER);
}
