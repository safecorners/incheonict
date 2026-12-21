import { BufferGeometry, Mesh } from './fake-three.mjs';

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
    this.pixelRatio = renderer.getPixelRatio();
    this.width = renderTarget.width;
    this.height = renderTarget.height;
    composers.push(this);
  }
  addPass(pass) {
    this.passes.push(pass);
    pass.setSize(this.width * this.pixelRatio, this.height * this.pixelRatio);
  }
  setSize(width, height) {
    this.sizes.push([width, height]);
    this.width = width;
    this.height = height;
    for (const pass of this.passes) pass.setSize(width * this.pixelRatio, height * this.pixelRatio);
  }
  setPixelRatio(ratio) {
    this.pixelRatios.push(ratio);
    this.pixelRatio = ratio;
    this.setSize(this.width, this.height);
  }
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
  setSize() {}
}

export class GTAOPass {
  constructor(scene, camera, width, height) {
    this.scene = scene;
    this.camera = camera;
    this.width = width;
    this.height = height;
    this.normalMaterial = { flatShading: false, needsUpdate: false };
    this.gtaoMaterial = { defines: { PERSPECTIVE_CAMERA: camera.isPerspectiveCamera ? 1 : 0 }, needsUpdate: false };
    this.blendIntensity = 1;
    this.materialUpdates = [];
  }
  updateGtaoMaterial(parameters) { this.materialUpdates.push(parameters); }
  setSize(width, height) { this.width = width; this.height = height; }
}

export class OutputPass {
  setSize() {}
}

export class FullScreenQuad {
  constructor(material) { this.material = material; }
  render(renderer) { renderer.render(this, null); }
}

export class LineSegmentsGeometry extends BufferGeometry {
  setPositions(array) { this.positions = array; return this; }
}

export class LineMaterial {
  constructor(params = {}) { Object.assign(this, params); }
}

export class LineSegments2 extends Mesh {
  constructor(geometry, material) { super(geometry, material); this.isLineSegments2 = true; }
}
