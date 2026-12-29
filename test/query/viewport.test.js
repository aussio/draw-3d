// The viewport: screen pixels and world positions for a camera.
import { describe, expect, it } from 'vitest';
import { SCREEN, SCREEN_MIDDLE, distance, viewportLookingAt } from './viewHelpers.js';

const CAMERA = [0, 0, 10];
const TARGET = [0, 0, 0];
const CLOSE = 6;

describe('viewport', () => {
  const viewport = viewportLookingAt(CAMERA, TARGET);

  it('puts the target in the middle of the screen', () => {
    const [x, y] = viewport.toScreen(TARGET);
    expect(x).toBeCloseTo(SCREEN_MIDDLE[0], CLOSE);
    expect(y).toBeCloseTo(SCREEN_MIDDLE[1], CLOSE);
    expect(viewport.size).toEqual(SCREEN);
  });

  it('gives no screen spot for a position behind the camera', () => {
    expect(viewport.toScreen([0, 0, 20])).toBeNull();
  });

  it('sends the ray from a pixel back through the position at that pixel', () => {
    const position = [1, 2, 0];
    const { origin, direction } = viewport.rayAt(viewport.toScreen(position));
    const along = distance(origin, position);
    const reached = origin.map((value, axis) => value + direction[axis] * along);
    expect(distance(reached, position)).toBeLessThan(1e-6);
  });

  it('makes pixels bigger farther away', () => {
    expect(viewport.pixelSizeAt([0, 0, -10])).toBeGreaterThan(viewport.pixelSizeAt(TARGET));
  });

  it('looks along -Z from a camera on +Z', () => {
    const [x, y, z] = viewport.viewDirectionAt(TARGET);
    expect([x, y]).toEqual([expect.closeTo(0, CLOSE), expect.closeTo(0, CLOSE)]);
    expect(z).toBeCloseTo(-1, CLOSE);
  });

  it('gives one look direction for the whole view, even for a spot off to the side', () => {
    const [x, y, z] = viewport.lookDirection();
    expect([x, y]).toEqual([expect.closeTo(0, CLOSE), expect.closeTo(0, CLOSE)]);
    expect(z).toBeCloseTo(-1, CLOSE);
    expect(Math.abs(viewport.viewDirectionAt([3, 0, 0])[0])).toBeGreaterThan(0);
  });

  it('stays put for positions that already show, and else backs off until they do', () => {
    const offToTheSide = [9, 1, 2];
    expect(viewport.backOffToShow([TARGET], 1)).toBe(0);
    const back = viewport.backOffToShow([TARGET, offToTheSide], 1);
    const [x] = viewportLookingAt([0, 0, CAMERA[2] + back], TARGET).toScreen(offToTheSide);
    expect(x).toBeCloseTo(SCREEN.width, CLOSE);
  });
});
