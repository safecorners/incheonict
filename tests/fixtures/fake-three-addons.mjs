export const composers = [];

export class EffectComposer {
  constructor(renderer, renderTarget) {
    this.renderer = renderer;
    this.renderTarget1 = renderTarget;
    this.renderTarget2 = renderTarget.clone();
    this.writeBuffer = this.renderTarget1;
    this.readBuffer = this.renderTarget2;
    this.passes = [];
    this.sizes = [];
    this.pixelRatios = [];
    this.frames = [];
    composers.push(this);
  }
  addPass(pass) { this.passes.push(pass); }
  setSize(width, height) { this.sizes.push([width, height]); }
  setPixelRatio(ratio) { this.pixelRatios.push(ratio); }
  render() {
    const gtao = this.passes.find((p) => p instanceof GTAOPass);
    this.frames.push({
      shadowMap: { ...this.renderer.shadowMap },
      aoCameraMask: gtao?.camera.layers.mask,
    });
  }
}

export class RenderPass {
  constructor(scene, camera) { this.scene = scene; this.camera = camera; }
}

export class GTAOPass {
  constructor(scene, camera, width, height) {
    this.scene = scene;
    this.camera = camera;
    this.size = [width, height];
    this.normalMaterial = { flatShading: false, needsUpdate: false };
    this.blendIntensity = 1;
    this.materialUpdates = [];
  }
  updateGtaoMaterial(parameters) { this.materialUpdates.push(parameters); }
}

export class OutputPass {}
