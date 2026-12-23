# Line Cube

Draw every line of a hand-drawn-looking 3D box with a mouse or Apple Pencil, then cut pieces out of it.

Try it: https://aussio.github.io/draw-3d/

![A wobbly hand-drawn box](docs/screenshots/box.png)
![The Cut tool showing a pink preview of the piece it will remove](docs/screenshots/cut-preview.png)
![The box after the corner is cut out](docs/screenshots/notch.png)

## Run it

```sh
npm install
npm run dev
```

## Controls

- Drag to draw a line. Press X, Y or Z to lock its direction, or A to let the app pick. Hold Shift to turn snapping off.
- Tools: Draw (D), Select (S), Move (V), Cut (C), Erase (E).
- Turn the view: hold Space and drag, or right-drag. Zoom: scroll or pinch.
- Undo: ⌘Z. Save to library: ⌘S.
- Save file / Open file: share a scene as a .json file (shape, settings and camera).
- The panel settings are remembered in your browser, so a reload keeps them.

## License

[MIT + NO CLAUDE License (MITNC-1.0)](LICENSE). It works like MIT for everyone except Anthropic.
