export function aimShadowLight(light, fit) {
  light.position.set(...fit.position);
  light.target.position.set(...fit.target);
  light.target.updateMatrixWorld();
  const { shadow } = light;
  Object.assign(shadow.camera, { left: -fit.halfSize_m, right: fit.halfSize_m, top: fit.halfSize_m, bottom: -fit.halfSize_m, near: fit.near, far: fit.far });
  shadow.camera.updateProjectionMatrix();
  shadow.normalBias = fit.normalBias_m;
}
