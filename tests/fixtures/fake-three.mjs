import { readFileSync } from 'node:fs';

let nextAttributeId = 1;

export const { ShaderLib } = JSON.parse(readFileSync(new URL('./three-shaders.json', import.meta.url), 'utf8'));

export const releasedByDispose = [];

export class Vector2 {
  constructor(x = 0, y = 0) { this.x = x; this.y = y; }
  set(x, y) { this.x = x; this.y = y; return this; }
}

export class Vector3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  project() { return this.set(this.x, this.z, 0); }
  normalize() { const l = Math.hypot(this.x, this.y, this.z); return this.set(this.x / l, this.y / l, this.z / l); }
  toArray() { return [this.x, this.y, this.z]; }
  setScalar(v) { return this.set(v, v, v); }
  distanceTo(v) { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); }
}

export class Sphere {}

export class Box3 {
  constructor(min, max) { this.min = min; this.max = max; }
  getBoundingSphere(target) { return target; }
}

export class BufferAttribute {
  constructor(array, itemSize, normalized = false) {
    this.id = nextAttributeId++;
    this.array = array;
    this.itemSize = itemSize;
    this.normalized = normalized;
  }
}

export class InterleavedBuffer {
  constructor(array, stride) {
    this.array = array;
    this.stride = stride;
  }
}

export class InterleavedBufferAttribute {
  constructor(data, itemSize, offset, normalized = false) {
    this.id = nextAttributeId++;
    this.data = data;
    this.itemSize = itemSize;
    this.offset = offset;
    this.normalized = normalized;
  }
}

export class BufferGeometry {
  constructor() {
    this.attributes = {};
    this.index = null;
    this.disposed = false;
  }
  setAttribute(name, attribute) { this.attributes[name] = attribute; return this; }
  getAttribute(name) { return this.attributes[name]; }
  deleteAttribute(name) { delete this.attributes[name]; return this; }
  setIndex(index) { this.index = index; return this; }
  setDrawRange(start, count) { this.drawRange = { start, count }; }
  computeBoundingBox() {}
  computeBoundingSphere() {}
  dispose() {
    this.disposed = true;
    releasedByDispose.push(...Object.values(this.attributes), ...(this.index ? [this.index] : []));
  }
}

export class EdgesGeometry extends BufferGeometry {
  constructor(source) { super(); this.source = source; }
}

export class PlaneGeometry extends BufferGeometry {
  constructor(width, height) { super(); this.width = width; this.height = height; }
  rotateX() { return this; }
}

class ShapedGeometry extends BufferGeometry {
  constructor(...parameters) { super(); this.parameters = parameters; this.offset = [0, 0, 0]; }
  translate(x, y, z) { this.offset = [x, y, z]; return this; }
  rotateX() { return this; }
}

export class BoxGeometry extends ShapedGeometry {}
export class CircleGeometry extends ShapedGeometry {}
export class ConeGeometry extends ShapedGeometry {}
export class CylinderGeometry extends ShapedGeometry {}
export class RingGeometry extends ShapedGeometry {}
export class SphereGeometry extends ShapedGeometry {}

export class Quaternion {
  setFromUnitVectors(from, to) { this.turnedFrom = from; this.turnedTo = to; return this; }
}

export class Matrix4 {
  constructor() { this.position = null; this.scale = null; }
  compose(position, quaternion, scale) {
    this.position = [position.x, position.y, position.z];
    this.scale = [scale.x, scale.y, scale.z];
    return this;
  }
  copy(m) { this.position = m.position; this.scale = m.scale; this.version = m.version; return this; }
  equals(m) { return this.version === m.version; }
}

export class Path {
  constructor(points = []) { this.points = points; }
}

export class Shape extends Path {
  constructor(points = []) { super(points); this.holes = []; }
}

export class ShapeGeometry extends BufferGeometry {
  constructor(shapes) { super(); this.shapes = shapes; }
  rotateX() { return this; }
}

export const HalfFloatType = 'HalfFloatType';
export const UnsignedByteType = 'UnsignedByteType';
export const RGBAFormat = 'RGBAFormat';
export const SRGBColorSpace = 'srgb';
export const LinearFilter = 'LinearFilter';
export const LinearMipmapLinearFilter = 'LinearMipmapLinearFilter';
export const NormalBlending = 'NormalBlending';
export const MultiplyBlending = 'MultiplyBlending';
export const CustomBlending = 'CustomBlending';
export const MinEquation = 'MinEquation';
export const OneFactor = 'OneFactor';
export const OneMinusSrcAlphaFactor = 'OneMinusSrcAlphaFactor';
export const ConstantAlphaFactor = 'ConstantAlphaFactor';
export const OneMinusConstantAlphaFactor = 'OneMinusConstantAlphaFactor';
export const NoBlending = 'NoBlending';

export class DataTexture {
  constructor(data, width, height, format, type) {
    this.image = { data, width, height };
    this.format = format;
    this.type = type;
    this.colorSpace = '';
    this.magFilter = 'NearestFilter';
    this.minFilter = 'NearestFilter';
    this.generateMipmaps = false;
    this.anisotropy = 1;
    this.needsUpdate = false;
  }
}
export const MOUSE = { LEFT: 0, MIDDLE: 1, RIGHT: 2, ROTATE: 0, DOLLY: 1, PAN: 2 };
export const TOUCH = { ROTATE: 0, PAN: 1, DOLLY_PAN: 2, DOLLY_ROTATE: 3 };

export class Layers {
  constructor() { this.mask = 1; }
  set(n) { this.mask = 1 << n; }
  enable(n) { this.mask |= 1 << n; }
  disable(n) { this.mask &= ~(1 << n); }
  test(other) { return (this.mask & other.mask) !== 0; }
}

export class WebGLRenderTarget {
  constructor(width, height, options = {}) { this.width = width; this.height = height; this.options = options; this.texture = { ofTarget: this }; }
  clone() { return new WebGLRenderTarget(this.width, this.height, this.options); }
  setSize(width, height) { this.width = width; this.height = height; this.resized = (this.resized ?? 0) + 1; }
}

export class FramebufferTexture {
  constructor(width, height) { this.image = { width, height }; this.disposed = false; }
  dispose() { this.disposed = true; }
}

const viewOffsets = {
  setViewOffset(fullWidth, fullHeight, x, y, width, height) {
    if (this.isPerspectiveCamera) this.aspect = fullWidth / fullHeight;
    this.view = { enabled: true, fullWidth, fullHeight, offsetX: x, offsetY: y, width, height };
  },
  clearViewOffset() {
    if (this.view) this.view.enabled = false;
    this.aspectAtClear = this.aspect;
  },
};

class Object3D {
  constructor() {
    this.children = [];
    this.parent = null;
    this.visible = true;
    this.name = '';
    this.castShadow = false;
    this.receiveShadow = false;
    this.position = new Vector3();
    this.scale = new Vector3(1, 1, 1);
    this.quaternion = new Quaternion();
    this.layers = new Layers();
    this.matrixWorldUpdates = 0;
  }
  traverse(visit) {
    visit(this);
    for (const child of this.children) child.traverse(visit);
  }
  updateMatrixWorld() { this.matrixWorldUpdates++; }
  add(...added) {
    for (const child of added) {
      child.parent?.remove(child);
      child.parent = this;
      this.children.push(child);
    }
    return this;
  }
  remove(child) {
    const at = this.children.indexOf(child);
    if (at >= 0) {
      this.children.splice(at, 1);
      child.parent = null;
    }
    return this;
  }
}

export class Group extends Object3D {}

export class Mesh extends Object3D {
  constructor(geometry, material) { super(); this.geometry = geometry; this.material = material; }
}

export class LineSegments extends Mesh {}

export class InstancedMesh extends Mesh {
  constructor(geometry, material, count) {
    super(geometry, material);
    this.isInstancedMesh = true;
    this.count = count;
    this.instanceMatrix = { needsUpdate: false, matrices: new Array(count).fill(null) };
  }
  setMatrixAt(i, matrix) { this.instanceMatrix.matrices[i] = { position: matrix.position, scale: matrix.scale }; }
  computeBoundingSphere() {}
  computeBoundingBox() {}
  raycast(raycaster, intersects) { intersects.push({ object: this, instanceId: 0 }); }
}

export class Scene extends Object3D {}

export class PerspectiveCamera extends Object3D {
  constructor() { super(); this.copiedFrom = null; this.isPerspectiveCamera = true; }
  copy(source) {
    this.copiedFrom = source;
    this.layers.mask = source.layers.mask;
    return this;
  }
}

export class OrthographicCamera extends Object3D {
  static created = 0;
  constructor(left = -1, right = 1, top = 1, bottom = -1, near = 0.1, far = 2000) {
    super();
    OrthographicCamera.created++;
    Object.assign(this, { left, right, top, bottom, near, far, zoom: 1 });
    this.isOrthographicCamera = true;
    this.copiedFrom = null;
    this.projectionUpdates = 0;
    this.lookedAt = null;
  }
  updateProjectionMatrix() { this.projectionUpdates++; }
  lookAt(x, y, z) { this.lookedAt = [x, y, z]; }
  copy(source) {
    this.copiedFrom = source;
    this.layers.mask = source.layers.mask;
    return this;
  }
}

Object.assign(PerspectiveCamera.prototype, viewOffsets);
Object.assign(OrthographicCamera.prototype, viewOffsets);

export class DirectionalLight extends Object3D {
  constructor(color = undefined, intensity = 1) {
    super();
    this.color = toColor(color);
    this.intensity = intensity;
    this.target = new Object3D();
    this.shadow = { mapSize: new Vector2(512, 512), camera: new OrthographicCamera(), normalBias: 0, intensity: 1 };
  }
}

const toColor = (color) => (color instanceof Color ? color.clone() : new Color());

export class HemisphereLight extends Object3D {
  constructor(sky, ground, intensity = 1) {
    super();
    this.color = toColor(sky);
    this.groundColor = toColor(ground);
    this.intensity = intensity;
  }
}

export class Color {
  constructor(r = 1, g = r, b = r) { this.r = r; this.g = g; this.b = b; }
  clone() { return new Color(this.r, this.g, this.b); }
  copy(c) { return this.setRGB(c.r, c.g, c.b); }
  setScalar(value) { this.r = value; this.g = value; this.b = value; return this; }
  setRGB(r, g, b) { this.r = r; this.g = g; this.b = b; return this; }
}

class Material {
  constructor(params = {}) { Object.assign(this, params); }
}

export class MeshLambertMaterial extends Material {}
export class MeshDepthMaterial extends Material {}
export class MeshBasicMaterial extends Material {
  constructor(params = {}) {
    super({ color: new Color(), opacity: 1, ...params });
  }
}
export class LineBasicMaterial extends Material {}
export class ShaderMaterial extends Material {}

export const ShapeUtils = {
  triangulateShape: (contour) => contour.slice(2).map((_, i) => [0, i + 1, i + 2]),
};
