// The stage: the renderer, the camera and its controls, the lights, the
// ground grid and the axis lines. It fills in the viewport each frame, keeps
// the session's camera in step with the view, and takes the library picture.
import { Color, DirectionalLight, GridHelper, HemisphereLight, Line, BufferGeometry, LineBasicMaterial, MOUSE, PerspectiveCamera, Scene, TOUCH, Vector3, WebGLRenderer } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// The camera as in the old app: its field of view in degrees and its near
// and far planes in meters.
const FIELD_OF_VIEW = 40;
const NEAR_PLANE = 0.05;
const FAR_PLANE = 200;
const START_ASPECT = 1;

// How fast the camera stops after you let go of a turn, pan or zoom: the
// share of the leftover motion used up each frame. Larger values stop
// sooner. The library default is 0.05.
const CAMERA_DAMPING = 0.15;

const LIGHT_STRENGTH = 1.6;
const SUN_POSITION = Object.freeze([3, 6, 4]);

// The ground grid: its width in meters, and a small drop below y = 0 so
// lines on the ground draw over it.
const GRID_WIDTH = 10;
const GRID_DROP = 0.001;

// The axis lines through the middle of the grid, in meters, and how strong
// their color is.
const AXIS_LINES = Object.freeze([
  { color: 'axisX', from: [-5, 0, 0], to: [5, 0, 0] },
  { color: 'axisY', from: [0, 0, 0], to: [0, 1, 0] },
  { color: 'axisZ', from: [0, 0, -5], to: [0, 0, 5] },
]);
const AXIS_LINE_OPACITY = 0.55;

// A library picture: its width and height in pixels, and its image type and
// quality, as in the old app.
const PICTURE_SIZE = 384;
const PICTURE_TYPE = 'image/jpeg';
const PICTURE_QUALITY = 0.9;

// The camera presets: the direction from the target to the camera. The
// distance stays as it is. Top looks a hair off straight down, so the
// controls keep their up direction.
const PRESET_DIRECTIONS = Object.freeze({
  iso: [0.55, 0.45, 0.7],
  front: [0, 0, 1],
  top: [0, 1, 0.0001],
  side: [1, 0, 0],
});

// Positions that must show end up within this share of the view's width and
// height, clear of its edges.
const SHOWN_SHARE = 0.85;

// needs:
//   container  the element the canvas goes into
//   view       the window, for its size and pixel ratio
//   palette    from view/palette.js
//   session    from app/session.js, for the camera
//   viewport   from query/viewport.js, filled in here
//   onCameraChange  called after the camera moves
export function createStage({ container, view, palette, session, viewport, onCameraChange }) {
  const renderer = new WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(view.devicePixelRatio);
  container.appendChild(renderer.domElement);

  const scene = new Scene();
  scene.background = new Color(palette.background);
  const camera = new PerspectiveCamera(FIELD_OF_VIEW, START_ASPECT, NEAR_PLANE, FAR_PLANE);
  const controls = createControls(camera, renderer.domElement);
  addLights(scene, palette);
  const axisLines = addAxisLines(scene, palette);
  let grid = null;
  let gridSize = null;
  // The grid and the axis lines hide while the library save frame is up, so
  // the view looks like the picture.
  let helpersVisible = true;
  let width = 0;
  let height = 0;
  const frameListeners = [];
  // The camera matrix last given to the viewport, to tell when it moved.
  const lastCameraMatrix = camera.matrixWorld.clone();
  // The camera moved since it was last written to the session.
  let cameraUnsaved = false;

  function setGridSize(size) {
    if (size === gridSize) return;
    gridSize = size;
    if (grid) {
      scene.remove(grid);
      grid.geometry.dispose();
    }
    grid = new GridHelper(GRID_WIDTH, Math.round(GRID_WIDTH / size), new Color(palette.gridMajor), new Color(palette.gridMinor));
    grid.position.y = -GRID_DROP;
    grid.visible = helpersVisible;
    scene.add(grid);
  }

  function setHelpersVisible(visible) {
    helpersVisible = visible;
    grid.visible = visible;
    for (const line of axisLines) line.visible = visible;
  }

  function resize() {
    width = view.innerWidth;
    height = view.innerHeight;
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    fillViewport();
  }

  function fillViewport() {
    camera.updateMatrixWorld();
    viewport.setCamera(camera, { width, height });
  }

  // Puts the camera where the session says: at start-up and after Open.
  function applySessionCamera() {
    camera.position.fromArray(session.camera.position);
    controls.target.fromArray(session.camera.target);
    camera.lookAt(controls.target);
    controls.update();
    fillViewport();
  }

  function setPreset(name) {
    const distance = camera.position.distanceTo(controls.target);
    const direction = new Vector3(...PRESET_DIRECTIONS[name]).normalize();
    camera.position.copy(controls.target).addScaledVector(direction, distance);
    camera.lookAt(controls.target);
  }

  // Moves the camera straight back, only as far as it takes to show these
  // positions, so what was in view stays in view.
  function showPositions(positions) {
    camera.position.addScaledVector(new Vector3(...viewport.lookDirection()), -viewport.backOffToShow(positions, SHOWN_SHARE));
  }

  // While Space is held, the left button turns the view.
  function setOrbitEnabled(on) {
    controls.mouseButtons.LEFT = on ? MOUSE.ROTATE : null;
  }

  // Each frame: move the camera by the controls, tell the others if it
  // moved, write it to the session once it stops, then draw.
  function frame() {
    controls.update();
    camera.updateMatrixWorld();
    const moved = !camera.matrixWorld.equals(lastCameraMatrix);
    if (moved) {
      lastCameraMatrix.copy(camera.matrixWorld);
      fillViewport();
      cameraUnsaved = true;
      onCameraChange();
    } else if (cameraUnsaved) {
      cameraUnsaved = false;
      session.setCamera({ position: camera.position.toArray(), target: controls.target.toArray() });
    }
    for (const listener of frameListeners) listener();
    renderer.render(scene, camera);
  }

  // The library picture: draws the view once more and copies the square
  // { x, y, size }, in CSS pixels from the view's top left. Reading the
  // canvas right after drawing works without keeping old frames.
  function takePicture({ x, y, size }) {
    renderer.render(scene, camera);
    const canvas = renderer.domElement;
    const ratio = canvas.width / width;
    const picture = canvas.ownerDocument.createElement('canvas');
    picture.width = PICTURE_SIZE;
    picture.height = PICTURE_SIZE;
    picture.getContext('2d').drawImage(canvas, x * ratio, y * ratio, size * ratio, size * ratio, 0, 0, PICTURE_SIZE, PICTURE_SIZE);
    return picture.toDataURL(PICTURE_TYPE, PICTURE_QUALITY);
  }

  // Calls `listener` each frame, before the scene draws.
  function onFrame(listener) {
    frameListeners.push(listener);
  }

  view.addEventListener('resize', resize);
  setGridSize(session.settings.gridSize);
  resize();
  applySessionCamera();
  lastCameraMatrix.copy(camera.matrixWorld);
  renderer.setAnimationLoop(frame);

  return {
    scene,
    canvas: renderer.domElement,
    get size() {
      return { width, height };
    },
    setGridSize,
    setHelpersVisible,
    applySessionCamera,
    setPreset,
    showPositions,
    setOrbitEnabled,
    takePicture,
    onFrame,
  };
}

// The pen (left button) draws. Turning the view is Space-drag or
// right-drag; fingers turn and zoom.
function createControls(camera, canvas) {
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = CAMERA_DAMPING;
  controls.mouseButtons = { LEFT: null, MIDDLE: MOUSE.PAN, RIGHT: MOUSE.ROTATE };
  controls.touches = { ONE: TOUCH.ROTATE, TWO: TOUCH.DOLLY_PAN };
  return controls;
}

function addLights(scene, palette) {
  scene.add(new HemisphereLight(new Color(palette.skyLight), new Color(palette.groundLight), LIGHT_STRENGTH));
  const sun = new DirectionalLight(new Color(palette.sunLight), LIGHT_STRENGTH);
  sun.position.fromArray(SUN_POSITION);
  scene.add(sun);
}

function addAxisLines(scene, palette) {
  return AXIS_LINES.map(({ color, from, to }) => {
    const geometry = new BufferGeometry().setFromPoints([new Vector3(...from), new Vector3(...to)]);
    const material = new LineBasicMaterial({ color: new Color(palette[color]), transparent: true, opacity: AXIS_LINE_OPACITY });
    const line = new Line(geometry, material);
    scene.add(line);
    return line;
  });
}
