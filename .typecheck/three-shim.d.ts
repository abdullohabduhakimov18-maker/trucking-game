// Local stand-in for @types/three (this sandbox has no network). Real builds use @types/three.
declare module 'three' {
  class Base { constructor(...args: any[]); [k: string]: any }
  export class Object3D extends Base {} export class Group extends Object3D {} export class Mesh extends Object3D {}
  export class InstancedMesh extends Mesh {} export class Scene extends Object3D {} export class Camera extends Object3D {}
  export class Sprite extends Object3D {} export class Points extends Object3D {} export class LineSegments extends Object3D {} export class SpotLight extends Object3D {} export class OrthographicCamera extends Camera {} export class WebGLRenderTarget extends Base {}
  export class PerspectiveCamera extends Camera {} export class HemisphereLight extends Object3D {} export class DirectionalLight extends Object3D {}
  export class WebGLRenderer extends Base {} export class PMREMGenerator extends Base {}
  export class Vector2 extends Base {} export class Vector3 extends Base {} export class Matrix4 extends Base {} export class Euler extends Base {}
  export class Quaternion extends Base {} export class Color extends Base {} export class Fog extends Base {}
  export class Texture extends Base {} export class CanvasTexture extends Texture {}
  export class BufferGeometry extends Base {} export class BufferAttribute extends Base {} export class Float32BufferAttribute extends BufferAttribute {}
  export class BoxGeometry extends BufferGeometry {} export class CylinderGeometry extends BufferGeometry {} export class LatheGeometry extends BufferGeometry {}
  export class ConeGeometry extends BufferGeometry {} export class PlaneGeometry extends BufferGeometry {} export class CircleGeometry extends BufferGeometry {}
  export class IcosahedronGeometry extends BufferGeometry {} export class SphereGeometry extends BufferGeometry {} export class TorusGeometry extends BufferGeometry {} export class ExtrudeGeometry extends BufferGeometry {} export class Shape extends Base {}
  export class Material extends Base {} export class MeshLambertMaterial extends Material {} export class MeshPhongMaterial extends Material {} export class MeshBasicMaterial extends Material {}
  export class MeshStandardMaterial extends Material {} export class MeshPhysicalMaterial extends MeshStandardMaterial {} export class SpriteMaterial extends Material {} export class PointsMaterial extends Material {} export class LineBasicMaterial extends Material {}
  export const MathUtils: any;
  export const SRGBColorSpace: any, PCFSoftShadowMap: any, PCFShadowMap: any, RepeatWrapping: any, ClampToEdgeWrapping: any, DoubleSide: any, ACESFilmicToneMapping: any, HalfFloatType: any, AdditiveBlending: any;
}
declare module 'three/addons/objects/Sky.js' { import { Mesh } from 'three'; export class Sky extends Mesh {} }
declare module 'three/addons/utils/BufferGeometryUtils.js' { import { BufferGeometry } from 'three'; export function mergeGeometries(g: BufferGeometry[], groups?: boolean): BufferGeometry | null; }
declare module 'three/addons/geometries/RoundedBoxGeometry.js' { import { BufferGeometry } from 'three'; export class RoundedBoxGeometry extends BufferGeometry {} }
