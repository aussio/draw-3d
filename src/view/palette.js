// The palette: every color the 3D view and the overlay use, read from CSS
// variables in style.css, so a color is tuned in one place.

// Palette name to CSS variable. A new color adds one row here and one
// variable in the :root block of style.css.
const COLOR_VARIABLES = Object.freeze({
  background: '--view-background',
  line: '--line',
  axisX: '--axis-x',
  axisY: '--axis-y',
  axisZ: '--axis-z',
  free: '--free-line',
  snap: '--snap',
  face: '--face',
  gridMajor: '--grid-major',
  gridMinor: '--grid-minor',
  skyLight: '--sky-light',
  groundLight: '--ground-light',
  sunLight: '--sun-light',
  drawingPlane: '--drawing-plane',
  ink: '--ink',
  markerOutline: '--marker-outline',
  freeMarkerFill: '--free-marker-fill',
  nearRing: '--near-ring',
  nearDot: '--near-dot',
  labelText: '--label-text',
  selected: '--selected',
  selectedFace: '--selected-face',
  lineUp: '--line-up',
  openBox: '--open-box',
  fadedLine: '--faded-line',
  fadedFace: '--faded-face',
  cut: '--cut',
  cleanUpPreview: '--clean-up-preview',
  cleanUpPreviewFace: '--clean-up-preview-face',
  opening: '--opening',
  extraFaces: '--extra-faces',
});

// Every color as a CSS color string, such as "#23211d". `root` is the element
// whose styles hold the variables, normally the page's <html>.
export function readPalette(root) {
  const styles = root.ownerDocument.defaultView.getComputedStyle(root);
  const palette = {};
  for (const [name, variable] of Object.entries(COLOR_VARIABLES)) {
    const value = styles.getPropertyValue(variable).trim();
    if (!value) throw new Error(`style.css has no color ${variable}`);
    palette[name] = value;
  }
  return Object.freeze(palette);
}
