// The panel's sliders: how a slider's position maps to its setting, and the
// steps of the Clean up distance slider.
import { describe, expect, it } from 'vitest';
import { CLEAN_UP_DISTANCE_MAX, CLEAN_UP_DISTANCE_MIN, SETTINGS, checkSettings } from '../../src/core/settings.js';
import { cleanUpDistanceStops, sliderScale } from '../../src/ui/panel.js';

const MILLIMETER = 0.001;
// The Clean up distance in the user's corners test.
const CORNER_DISTANCE = 0.026;
// A distance between two stops, closer to CORNER_DISTANCE than to the next.
const NEAR_CORNER = 0.0262;
// Float rounding when one step is compared with the next, in meters.
const STEP_SLACK = 1e-9;
// Any position on a plain slider.
const SNAP_POSITION = 7;
const CLEAN_UP_SETTING = SETTINGS.find((setting) => setting.name === 'cleanUpDistance');

describe('the Clean up distance slider', () => {
  const stops = cleanUpDistanceStops();

  it('runs from the least to the most distance the setting allows, always rising', () => {
    expect(stops[0]).toBe(CLEAN_UP_DISTANCE_MIN);
    expect(stops[stops.length - 1]).toBe(CLEAN_UP_DISTANCE_MAX);
    stops.slice(1).forEach((stop, index) => expect(stop).toBeGreaterThan(stops[index]));
    for (const stop of stops) expect(checkSettings({ cleanUpDistance: stop })).toEqual({ cleanUpDistance: stop });
  });

  it('takes small steps at small distances and larger steps at large ones', () => {
    const steps = stops.slice(1).map((stop, index) => stop - stops[index]);
    expect(steps[0]).toBeCloseTo(MILLIMETER / 2);
    expect(steps[steps.length - 1]).toBeCloseTo(MILLIMETER * 2);
    steps.slice(1).forEach((step, index) => expect(step).toBeGreaterThanOrEqual(steps[index] - STEP_SLACK));
    expect(stops).toContain(CORNER_DISTANCE);
  });

  it('maps each slider position to its stop and back, and shows a value between stops at the closer one', () => {
    const scale = sliderScale(CLEAN_UP_SETTING, { stops });
    expect(scale.range).toEqual([0, stops.length - 1]);
    expect(scale.step).toBe(1);
    stops.forEach((stop, position) => {
      expect(scale.valueAt(position)).toBe(stop);
      expect(scale.positionOf(stop)).toBe(position);
    });
    expect(scale.valueAt(scale.positionOf(NEAR_CORNER))).toBe(CORNER_DISTANCE);
  });

  it('leaves a plain slider position as the value', () => {
    const setting = SETTINGS.find((row) => row.name === 'snapDistance');
    const scale = sliderScale(setting, { step: 1 });
    expect(scale.range).toEqual(setting.range);
    expect(scale.valueAt(SNAP_POSITION)).toBe(SNAP_POSITION);
    expect(scale.positionOf(SNAP_POSITION)).toBe(SNAP_POSITION);
  });
});
