export function compileFor(renderer, scene, camera, target) {
  const previous = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  try {
    return renderer.compileAsync(scene, camera);
  } finally {
    renderer.setRenderTarget(previous);
  }
}
