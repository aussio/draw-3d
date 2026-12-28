// The panel: its sections and where each control sits, closing and opening
// a section and remembering it, how a slider's position maps to its
// setting, and the steps of the Clean up distance slider.
import { describe, expect, it, vi } from 'vitest';
import { CLEAN_UP_DISTANCE_MAX, CLEAN_UP_DISTANCE_MIN, SETTINGS, checkSettings, defaultSettings } from '../../src/core/settings.js';
import { createPrefs } from '../../src/storage/prefs.js';
import { findCommand } from '../../src/ui/commands.js';
import { cleanUpDistanceStops, closedSectionTitles, createPanel, panelSectionTitles, sliderScale } from '../../src/ui/panel.js';
import { blockedStorage, memoryStorage } from '../app/fakes.js';
import { allElements, fakePage } from './fakePage.js';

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
// Where the tests keep the closed sections.
const SECTIONS_KEY = 'test.panelSections';
const SECTION_TITLES = ['Tool', 'Line direction', 'Snapping', 'Shape', 'Objects', 'Clean up', 'Line detail', 'View'];
// A mouse click says how many times the button went down; a click from the
// keyboard says 0.
const MOUSE_CLICK = { detail: 1 };

// A panel on a stand-in page. `stored` is the text already saved for the
// sections, if any; `storage` replaces the whole store.
function panelSetUp({ stored, storage = memoryStorage(stored === undefined ? {} : { [SECTIONS_KEY]: stored }) } = {}) {
  const element = fakePage().createElement('div');
  const session = { settings: defaultSettings() };
  const onCommand = vi.fn();
  const onSetting = vi.fn();
  const prefs = createPrefs({ openStorage: () => storage, key: SECTIONS_KEY });
  const panel = createPanel({ element, page: fakePage(), session, onCommand, onSetting, prefs });
  const sections = new Map(
    element.children
      .filter((child) => child.tagName === 'SECTION' && child.children[0]?.classList.contains('fold'))
      .map((child) => [child.children[0].textContent, { title: child.children[0], body: child.children[1] }]),
  );
  // What each section holds, in order: command and setting names.
  const namesIn = (title) =>
    allElements(sections.get(title).body)
      .map((found) => found.dataset.command ?? found.dataset.setting)
      .filter(Boolean);
  const isOpen = (title) => {
    const { title: button, body } = sections.get(title);
    const expanded = button.getAttribute('aria-expanded');
    // The arrow follows aria-expanded, so it must agree with what shows.
    expect(expanded, title).toBe(String(!body.hidden));
    return expanded === 'true';
  };
  const openTitles = () => [...sections.keys()].filter(isOpen);
  return { element, session, panel, sections, namesIn, isOpen, openTitles, onCommand, storage };
}

describe('the panel sections', () => {
  it('has the titled sections in order, with Clean up right after Objects', () => {
    const { sections } = panelSetUp();
    expect([...sections.keys()]).toEqual(SECTION_TITLES);
    expect(panelSectionTitles()).toEqual(SECTION_TITLES);
  });

  it('holds Clean up, Clean up distance, Show openings and Clean up after cut in the Clean up section, and only there', () => {
    const { namesIn } = panelSetUp();
    expect(namesIn('Clean up')).toEqual(['cleanUp', 'cleanUpDistance', 'showOpenings', 'cleanUpAfterCut']);
    expect(namesIn('Objects')).toEqual(['join', 'separate', 'deleteSelection']);
    expect(namesIn('Shape')).toEqual(['showFaces', 'showPoints', 'boxFromThreeLines', 'handWobble']);
    const everywhere = SECTION_TITLES.flatMap(namesIn);
    for (const name of ['cleanUp', 'cleanUpDistance', 'showOpenings', 'cleanUpAfterCut']) expect(everywhere.filter((found) => found === name)).toEqual([name]);
  });

  it('marks the Clean up button and the Clean up distance slider for the Clean up preview', () => {
    const { sections } = panelSetUp();
    const previews = allElements(sections.get('Clean up').body).filter((found) => found.dataset.preview);
    expect(previews.map((found) => found.dataset.preview)).toEqual(['cleanUp', 'cleanUp']);
    expect(previews[0].dataset.command).toBe('cleanUp');
    expect(allElements(previews[1]).some((found) => found.dataset.setting === 'cleanUpDistance')).toBe(true);
  });

  it('starts with every section open, and the title controls its contents', () => {
    const { sections, openTitles } = panelSetUp();
    expect(openTitles()).toEqual(SECTION_TITLES);
    for (const { title, body } of sections.values()) {
      expect(title.tagName).toBe('BUTTON');
      expect(title.type).toBe('button');
      expect(title.getAttribute('aria-controls')).toBe(body.id);
    }
    expect(new Set([...sections.values()].map(({ body }) => body.id)).size).toBe(SECTION_TITLES.length);
  });

  it('closes and opens a section when its title is clicked, and keeps the rest open', () => {
    const { sections, isOpen, openTitles } = panelSetUp();
    const { title } = sections.get('Snapping');
    title.focus();
    title.dispatch('click', MOUSE_CLICK);
    expect(isOpen('Snapping')).toBe(false);
    expect(openTitles()).toEqual(SECTION_TITLES.filter((name) => name !== 'Snapping'));
    expect(title.focused).toBe(false);
    title.dispatch('click', MOUSE_CLICK);
    expect(isOpen('Snapping')).toBe(true);
  });

  it('closes and opens a section with Enter or Space on its title, and the app keys never see them', () => {
    const { sections, isOpen } = panelSetUp();
    const { title } = sections.get('Clean up');
    title.focus();
    const enter = title.dispatch('keydown', { key: 'Enter' });
    expect(isOpen('Clean up')).toBe(false);
    expect(enter.defaultPrevented && enter.propagationStopped).toBe(true);
    expect(title.focused).toBe(true);
    title.dispatch('keydown', { key: ' ' });
    expect(isOpen('Clean up')).toBe(true);
    // A key held down closes it once, not over and over.
    title.dispatch('keydown', { key: ' ', repeat: true });
    expect(isOpen('Clean up')).toBe(true);
    const other = title.dispatch('keydown', { key: 'k' });
    expect(other.propagationStopped).toBe(false);
    expect(isOpen('Clean up')).toBe(true);
  });

  it('remembers the closed sections, so a new panel starts with them closed', () => {
    const first = panelSetUp();
    first.sections.get('Snapping').title.dispatch('click', MOUSE_CLICK);
    first.sections.get('Clean up').title.dispatch('click', MOUSE_CLICK);
    expect(JSON.parse(first.storage.getItem(SECTIONS_KEY))).toEqual({ closed: ['Snapping', 'Clean up'] });
    first.sections.get('Snapping').title.dispatch('click', MOUSE_CLICK);
    expect(JSON.parse(first.storage.getItem(SECTIONS_KEY))).toEqual({ closed: ['Clean up'] });
    const second = panelSetUp({ storage: first.storage });
    expect(second.openTitles()).toEqual(SECTION_TITLES.filter((name) => name !== 'Clean up'));
  });

  it('opens every section when the saved text is broken or not a list of titles', () => {
    for (const stored of ['{not json', '[1, 2]', 'null', '"Snapping"', '{"closed":"Snapping"}', '{"closed":{"0":"Snapping"}}', '{"open":["Snapping"]}']) {
      expect(panelSetUp({ stored }).openTitles(), stored).toEqual(SECTION_TITLES);
    }
    // Names that are not titles, or not text, are left out.
    const mixed = panelSetUp({ stored: JSON.stringify({ closed: [1, null, 'No such section', 'View'] }) });
    expect(mixed.openTitles()).toEqual(SECTION_TITLES.filter((name) => name !== 'View'));
  });

  it('still opens and closes sections when the store throws', () => {
    const { sections, isOpen, openTitles } = panelSetUp({ storage: blockedStorage() });
    expect(openTitles()).toEqual(SECTION_TITLES);
    sections.get('View').title.dispatch('click', MOUSE_CLICK);
    expect(isOpen('View')).toBe(false);
  });

  it('starts every section open and keeps nothing without preferences', () => {
    const element = fakePage().createElement('div');
    createPanel({ element, page: fakePage(), session: { settings: defaultSettings() }, onCommand: () => {}, onSetting: () => {} });
    const titles = allElements(element).filter((found) => found.classList.contains('fold'));
    expect(titles.map((title) => title.getAttribute('aria-expanded'))).toEqual(SECTION_TITLES.map(() => 'true'));
    titles[0].dispatch('click', MOUSE_CLICK);
    expect(titles[0].getAttribute('aria-expanded')).toBe('false');
  });

  it('keeps the controls of a closed section in step with the settings, and its buttons still work', () => {
    const { sections, session, panel, onCommand } = panelSetUp();
    sections.get('Clean up').title.dispatch('click', MOUSE_CLICK);
    const controls = allElements(sections.get('Clean up').body);
    const afterCut = controls.find((found) => found.dataset.command === 'cleanUpAfterCut');
    const openings = controls.find((found) => found.dataset.command === 'showOpenings');
    const distance = controls.find((found) => found.dataset.setting === 'cleanUpDistance');
    expect(afterCut.checked).toBe(defaultSettings().cleanUpAfterCut);
    expect(openings.checked).toBe(false);
    session.settings = { ...session.settings, cleanUpAfterCut: !session.settings.cleanUpAfterCut, cleanUpDistance: CORNER_DISTANCE, showOpenings: true };
    panel.sync();
    expect(afterCut.checked).toBe(session.settings.cleanUpAfterCut);
    expect(openings.checked).toBe(true);
    expect(distance.value).toBe(String(cleanUpDistanceStops().indexOf(CORNER_DISTANCE)));
    controls.find((found) => found.dataset.command === 'cleanUp').dispatch('click', MOUSE_CLICK);
    expect(onCommand).toHaveBeenCalledWith('cleanUp');
    // The key runs Clean up whether its section is open or not.
    expect(findCommand({ key: 'k', shiftKey: false, metaKey: false, ctrlKey: false, altKey: false }).name).toBe('cleanUp');
  });
});

describe('closedSectionTitles', () => {
  it('reads a list of titles, and anything else as none', () => {
    expect([...closedSectionTitles({ closed: ['Shape', 'View'] })]).toEqual(['Shape', 'View']);
    expect([...closedSectionTitles({ closed: ['Shape', 'Old section', 7] })]).toEqual(['Shape']);
    for (const saved of [undefined, null, {}, { closed: 'Shape' }, { closed: null }]) expect(closedSectionTitles(saved).size).toBe(0);
  });
});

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
