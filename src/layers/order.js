export const LAYER_ORDER = ['roads', 'buildings', 'hydrants', 'stations', 'schoolzones'];

function checkLayerIds(ids) {
  const unknown = ids.filter((id) => !LAYER_ORDER.includes(id));
  if (unknown.length) throw new Error(`LAYER_ORDER에 없는 레이어: ${unknown.join(', ')}`);
  const repeated = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (repeated.length) throw new Error(`두 번 있는 레이어: ${repeated.join(', ')}`);
  const missing = LAYER_ORDER.filter((id) => !ids.includes(id));
  if (missing.length) throw new Error(`빠진 레이어: ${missing.join(', ')}`);
}

export function sortLayers(layers) {
  checkLayerIds(layers.map((l) => l.id));
  return [...layers].sort((a, b) => LAYER_ORDER.indexOf(a.id) - LAYER_ORDER.indexOf(b.id));
}
