// The viewport: how screen pixels and world positions relate for the current
// camera. Picking, snapping and the tools see the camera only through it.
import { Matrix4, Vector3, Vector4 } from 'three';
import { mix } from '../core/planar.js';

// Normalized device coordinates run from -1 to 1 across the screen. Depth -1
// is the near plane and 1 the far plane.
const NEAR_DEPTH = -1;
const FAR_DEPTH = 1;

// Before the stage fills it in, the viewport has a 1 by 1 pixel screen.
const START_SIZE = 1;

// A viewport with no camera until `setCamera` fills it in. The stage calls
// `setCamera` after every camera move and resize; tests call it with a
// camera of their own.
export function createViewport() {
  const worldToClip = new Matrix4();
  const clipToWorld = new Matrix4();
  let width = START_SIZE;
  let height = START_SIZE;

  // camera: { projectionMatrix, matrixWorld } as Three.js Matrix4 values,
  // such as a PerspectiveCamera's. size: the screen in CSS pixels.
  function setCamera({ projectionMatrix, matrixWorld }, size) {
    worldToClip.copy(projectionMatrix).multiply(matrixWorld.clone().invert());
    clipToWorld.copy(worldToClip).invert();
    width = size.width;
    height = size.height;
  }

  function toDevice(point) {
    return new Vector3(...point).applyMatrix4(worldToClip);
  }

  function fromDevice(x, y, depth) {
    return new Vector3(x, y, depth).applyMatrix4(clipToWorld);
  }

  function deviceToScreen(device) {
    return [((device.x + 1) / 2) * width, ((1 - device.y) / 2) * height];
  }

  function screenToDevice([x, y]) {
    return [(x / width) * 2 - 1, 1 - (y / height) * 2];
  }

  // The screen pixel of a world position, as [x, y] from the top left, or
  // null when the position is behind the camera or past its far plane.
  function toScreen(point) {
    const device = toDevice(point);
    if (device.z < NEAR_DEPTH || device.z > FAR_DEPTH) return null;
    return deviceToScreen(device);
  }

  // The ray from a screen pixel into the scene, as { origin, direction } with
  // a unit direction. The origin sits on the camera's near plane.
  function rayAt(screen) {
    const [x, y] = screenToDevice(screen);
    const near = fromDevice(x, y, NEAR_DEPTH);
    const far = fromDevice(x, y, FAR_DEPTH);
    return { origin: near.toArray(), direction: far.sub(near).normalize().toArray() };
  }

  // The position on the straight line from `start` to `end` that shows
  // `fraction` of the way between them on screen. The half of a line that is
  // farther from the camera looks shorter, so this is not the same fraction
  // of the line itself. Both ends must be in front of the camera.
  function mixOnScreen(start, end, fraction) {
    const startShare = (1 - fraction) / depthScale(start);
    const endShare = fraction / depthScale(end);
    return mix(start, end, endShare / (startShare + endShare));
  }

  // How many times smaller things look at this position, up to one factor
  // that is the same for every position.
  function depthScale(point) {
    return new Vector4(...point, 1).applyMatrix4(worldToClip).w;
  }

  // The world length of one screen pixel at the depth of this position.
  function pixelSizeAt(point) {
    const device = toDevice(point);
    const pixelInDevice = 2 / height;
    const beside = fromDevice(device.x, device.y + pixelInDevice, device.z);
    return beside.distanceTo(new Vector3(...point));
  }

  // The unit direction the camera looks along to see this position.
  function viewDirectionAt(point) {
    const device = toDevice(point);
    const near = fromDevice(device.x, device.y, NEAR_DEPTH);
    return fromDevice(device.x, device.y, FAR_DEPTH).sub(near).normalize().toArray();
  }

  // The unit direction the camera looks along: the ray through the middle
  // of the screen. It is the same for every position.
  function lookDirection() {
    const near = fromDevice(0, 0, NEAR_DEPTH);
    return fromDevice(0, 0, FAR_DEPTH).sub(near).normalize().toArray();
  }

  // How many meters the camera must move straight back for these positions to
  // show within the middle `share` of the screen. It is 0 when they already do.
  function backOffToShow(points, share) {
    const missing = points.map((point) => {
      const clip = new Vector4(...point, 1).applyMatrix4(worldToClip);
      // `w` is the depth, the only part that grows as the camera backs off.
      return Math.max(Math.abs(clip.x), Math.abs(clip.y)) / share - clip.w;
    });
    return Math.max(0, ...missing);
  }

  return {
    get size() {
      return { width, height };
    },
    setCamera,
    backOffToShow,
    toScreen,
    rayAt,
    mixOnScreen,
    pixelSizeAt,
    viewDirectionAt,
    lookDirection,
  };
}

// The distance in pixels between two screen positions.
export function screenDistance(first, second) {
  return Math.hypot(first[0] - second[0], first[1] - second[1]);
}
