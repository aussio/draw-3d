// The saved preferences in the browser's localStorage. Every call is wrapped,
// so a blocked, full or broken store never stops start-up: the app then runs
// on the defaults and the preferences just do not last.

// The old app used this key too, so a reload keeps the user's choices. Names
// that the settings table does not know are dropped when they load.
const SETTINGS_KEY = 'lineCube.settings';

// needs:
//   openStorage  returns a Storage such as window.localStorage. It is a
//                function because some browsers throw on the mere read of
//                window.localStorage when storage is blocked.
//   key          where the values live; tests may give their own.
export function createPrefs({ openStorage = () => globalThis.localStorage, key = SETTINGS_KEY } = {}) {
  // The saved values as an object, or {} when there are none or they cannot
  // be read. The caller checks each value.
  function load() {
    try {
      const values = JSON.parse(openStorage().getItem(key));
      return values && typeof values === 'object' && !Array.isArray(values) ? values : {};
    } catch {
      return {};
    }
  }

  // Saves the values. Returns false when the store refused them.
  function save(values) {
    try {
      openStorage().setItem(key, JSON.stringify(values));
      return true;
    } catch {
      return false;
    }
  }

  return { load, save };
}
