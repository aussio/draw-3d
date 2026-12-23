// The look of the drawing plane: a light grid on the flat plane the line is
// drawn in. It shows only near the line and fades out, so it does not cover
// the shape. A colored stripe (the rail) runs along the line's axis past its
// two ends.
import { Color, DoubleSide, ShaderMaterial, Vector3 } from 'three';

// The grid shows within this many grid steps of the line, but never closer
// than MINIMUM_REACH meters, so a small grid still shows enough.
const REACH_GRID_STEPS = 3;
const MINIMUM_REACH = 1;

// The plane draws over faces it lies on, so it pulls toward the camera.
const POLYGON_OFFSET = -1;

// The shader's tuning, as in the old app. Fades are shares of the reach;
// widths are in screen pixels; alphas run from 0 to 1.
const SHADER_TUNING = Object.freeze({
  // How soft the edge of a grid line is, in pixels.
  GRID_LINE_SOFTNESS: 1.2,
  // The grid starts to fade at this share of the reach.
  GRID_FADE_START: 0.35,
  // The rail fades out between these shares of the reach.
  RAIL_FADE_START: 0.5,
  RAIL_FADE_END: 1.6,
  // How strong the plane and its grid lines are.
  PLANE_ALPHA: 0.05,
  GRID_LINE_ALPHA: 0.4,
  RAIL_ALPHA: 0.5,
  // The rail's solid width and its soft edge, in pixels.
  RAIL_SOLID_WIDTH: 0.6,
  RAIL_EDGE_WIDTH: 1.6,
  // Guards against dividing by zero.
  LENGTH_SQUARED_GUARD: 1e-8,
  PIXEL_GUARD: 1e-6,
});

// GLSL needs a decimal point or an exponent in every float.
function glslFloat(value) {
  return Number.isInteger(value) ? `${value}.0` : String(value);
}

const TUNING_LINES = Object.entries(SHADER_TUNING)
  .map(([name, value]) => `const float ${name} = ${glslFloat(value)};`)
  .join('\n  ');

const VERTEX_SHADER = `
  varying vec3 vWorld;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }`;

const FRAGMENT_SHADER = `
  ${TUNING_LINES}
  uniform vec3 uA, uB, uU, uV, uColor, uRailDir, uRailColor;
  uniform float uGrid, uReach, uRail;
  varying vec3 vWorld;
  // 1 on a grid line, 0 between lines, about 1px wide on screen.
  float gridLine(float c) {
    float d = abs(fract(c + 0.5) - 0.5);
    return 1.0 - smoothstep(0.0, fwidth(c) * GRID_LINE_SOFTNESS, d);
  }
  void main() {
    vec3 ab = uB - uA;
    float t = clamp(dot(vWorld - uA, ab) / max(dot(ab, ab), LENGTH_SQUARED_GUARD), 0.0, 1.0);
    float dist = length(vWorld - (uA + ab * t));
    float fade = 1.0 - smoothstep(uReach * GRID_FADE_START, uReach, dist);
    float railFade = 1.0 - smoothstep(uReach * RAIL_FADE_START, uReach * RAIL_FADE_END, dist);
    if (fade <= 0.0 && (uRail < 0.5 || railFade <= 0.0)) discard;
    vec2 c = vec2(dot(vWorld, uU), dot(vWorld, uV)) / uGrid;
    float line = max(gridLine(c.x), gridLine(c.y));
    vec3 col = uColor;
    float alpha = (PLANE_ALPHA + GRID_LINE_ALPHA * line) * fade;
    if (uRail > 0.5) {
      vec3 d = vWorld - uA;
      float off = length(d - uRailDir * dot(d, uRailDir));
      float rail = (1.0 - smoothstep(RAIL_SOLID_WIDTH, RAIL_EDGE_WIDTH, off / max(fwidth(off), PIXEL_GUARD))) * railFade;
      // Only beyond the two ends, so it does not cover the line itself.
      float along = dot(d, uRailDir);
      float lo = min(0.0, dot(ab, uRailDir));
      float hi = max(0.0, dot(ab, uRailDir));
      rail *= step(hi, along) + step(along, lo);
      col = mix(col, uRailColor, rail);
      alpha = max(alpha, RAIL_ALPHA * rail);
    }
    gl_FragColor = vec4(col, alpha);
  }`;

export function createDrawPlaneMaterial(color) {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: POLYGON_OFFSET,
    polygonOffsetUnits: POLYGON_OFFSET,
    uniforms: {
      // The line being drawn, from uA to uB.
      uA: { value: new Vector3() },
      uB: { value: new Vector3() },
      // The two world axes that lie in the plane.
      uU: { value: new Vector3() },
      uV: { value: new Vector3() },
      uGrid: { value: 1 },
      uReach: { value: MINIMUM_REACH },
      uColor: { value: new Color(color) },
      uRail: { value: 0 },
      uRailDir: { value: new Vector3() },
      uRailColor: { value: new Color() },
    },
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
  });
}

// Puts the tool's plane feedback into the material. `railColor` is the
// color of the rail's axis, or null when the line has no rail.
export function setDrawPlane(material, plane, gridSize, railColor) {
  const uniforms = material.uniforms;
  uniforms.uA.value.fromArray(plane.start);
  uniforms.uB.value.fromArray(plane.end);
  uniforms.uU.value.fromArray(plane.u);
  uniforms.uV.value.fromArray(plane.v);
  uniforms.uGrid.value = gridSize;
  uniforms.uReach.value = Math.max(MINIMUM_REACH, gridSize * REACH_GRID_STEPS);
  uniforms.uRail.value = railColor ? 1 : 0;
  if (railColor) {
    uniforms.uRailDir.value.fromArray(plane.railDirection);
    uniforms.uRailColor.value.set(railColor);
  }
}
