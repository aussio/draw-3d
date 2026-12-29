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

On a computer that is not a Mac, use Ctrl in place of ⌘. Most buttons show their key next to the label, and each tooltip says what the button does.

### Where things are

- The tools and the gear are on the left. The smart menu beside them shows only what fits the tool that you use and what you selected. Select and Erase have no options, so the menu hides for them until something is selected or an object is open. Point at a tool to read what it does.
- File, Undo and Redo are at the top left.
- The camera angles, the Show menu and the help button (?) are at the top right.
- Every key works at all times, also when its control is not on screen.
- To close a menu, press Esc or click anywhere else.

### Tools

- Draw (D): drag to draw a line. Start on the grid, on a face or on a point. End on a point to join the two lines. Start or end on the middle of a line of the object that the new line goes into to split that line there. When a line closes a solid around a face that was already there, that face is now inside, and it goes in the same undo step. With a face chosen, lines start and stay on that face. A line that starts on a point, line or face of an object goes into that object and opens it, even while another object is open. A line that starts in empty space goes into the open object. A hand-drawn line gets its flat plane when the pen goes down, and the drawing plane shows it at once. The plane is the chosen face, or else the face under the pen, or else the plane square to your view. To draw on the floor or on a wall, turn to the Top, Front or Side view first. The line stays on that plane whether it ends open or closed. It closes into a loop only when it ends right on its own start. A closed loop that does not cross itself gets a face. A loop inside a flat face of the same object, such as a circle or a rectangle, cuts a hole in that face and fills it with a new face. Delete the new face to leave a hole. Move a point of the loop to reshape both faces. One line, or several lines end to end, from the side of a flat face to its side again split that face in two. In empty space, a line starts on the ground. When the view looks across the ground, as the Front and Side views do, it starts on the plane square to your view through the middle of the view. With nothing open, a line that starts in empty space goes into the object it ends on. A line that touches no object makes a new object.
- Select (S): tap a point, line or face to select the whole shape. Double-tap an object to open it, so new lines go into it. In the open object, a tap selects only the point, line or face under the pen. A face selected on its own is the chosen face, and Draw and Cut then work on it. Hold Shift and tap to add to the selection, or to take out what is selected already. In the open object that adds one point, line or face. Anywhere else it adds the whole shape. Tap empty space to select nothing and close the open object.
- Move (V): drag a point to move it. The lines and faces that use it bend with it, and its object opens. Drop it on another point to join the two points. The join never fills in a wall inside a closed solid. In the open object, drag a selected point, line or face to move everything that is selected there together.
- Extrude (T): drag a flat face to pull it straight out. A circle becomes a cylinder, and a circle on the side of a box becomes an arm. Drag a circle or another shape that you drew inside a flat side into the solid to make a dent. A side with hand-drawn lines that bend a little counts as flat, and you can pull, resize and tilt it as well. It keeps its bend. The dent stops 1 cm before it meets another face. A whole side of a solid does not go in, and the bottom of a dent does not come back out. Use Move for those. A circle or another shape that touches the edge of its side does not go in either. A face of an open shape, or a face on its own, goes either way. When you let go, the end face stays selected. Drag it again to add a section, or change to Move and drag it to bend the shape. The selected face has two orange labels. Drag "size" to make the face larger or smaller, in steps of 10%. Drag "tilt" to lean it along X, Y or Z, in steps of 15 degrees, and the next section follows the new direction. Hold Shift for no steps. Tap a face to select it. Extrude does not work on a round face, such as the wall of a cylinder. The limit is a bend of 5% of the width of the face.
- Cut (C): draw cut lines on the faces of a shape. A cut line draws the same way as a line in Draw, with the same planes and snapping, and it closes into a loop when it ends on its own start. Circle and Arc work here too, so a circle cuts a round hole. When they close off an area of a face, a pink preview shows the piece that the cut takes out. Lines on another side make the cut smaller. Tap the pink part to cut. With a face chosen, cut lines start and stay on that face, even where another face is nearer the pen. The cut still goes through the whole shape. On an open or flat shape, the cut removes only the part of the face inside the cut lines, and it does not go through to other faces.
- Erase (E): tap or scrub over lines and points to erase them. If you erase a line of a loop inside a face, the hole closes and the face around it is whole again. If you erase the one line that splits a face, the face is whole again. If several lines split it and you erase one of them, both parts go.

### Line kind

These show in the smart menu for Draw and Cut.

- Line: lines go the way that your hand draws them.
- Circle (R): draw a true circle. Press on the middle, drag out to the edge and let go. The status line shows the radius. Press the key again to go back to Line.
- Arc (U): draw a true arc. Drag from one end to the other and let go. Then move the mouse to bend the arc, and click to finish it. The status line shows the height, and the top snaps to a half circle. Press the key again to go back to Line.

The two ends of an arc land on the same spots as the two ends of a line, with the same snapping and the same line direction. In Auto, an arc that does not end on a point follows X, Y or Z, as a line does. The arc lies on the plane through both ends that is nearest to the plane of a hand-drawn line. A circle lies on the plane of a hand-drawn line. Its middle snaps as the start of a line does. Its edge stays on that plane, so it snaps only to points and lines on the plane, and it ignores the line direction. Hand wobble does not change the shape of a circle or an arc.

If you hold Space, change the tool or move the mouse off the drawing before the last click, the arc goes away. To turn the view and keep the arc, drag with the right button.

### Line direction

These show in the smart menu for Draw, Move and Cut.

- Auto (A): the app picks X, Y or Z from the way you move the pen. When a hand-drawn line bends into a curve, its end follows the pen on the line's plane, and no longer slides along X, Y or Z.
- X, Y and Z: lock lines to one direction. Press the key again to go back to Auto. A hand-drawn line still ends on that direction. Its wobble lies on the plane that holds the direction and is closest to the line's plane.
- Free (F): lines go in any direction. A hand-drawn line stays on its plane. With Hand wobble at 0, a line stays on the flat X, Y or Z plane that faces you most.

### Snapping

These show in the smart menu for Draw, Move, Extrude and Cut.

- Snap to grid (G): the end of a line snaps to grid points. Pick the space between the points from the list, or Off. The key turns it off and on, and keeps the space.
- Snap to points (P): the end of a line snaps onto other points, or level with them.
- Hold Shift while you draw to turn snapping off for that line.

### Drawing

- Hand wobble, for Draw and Cut: how much of the wobble from your hand a new line keeps. 0 draws straight lines.
- Box from 3 lines (B), for Draw: draw three lines out of one corner, and the app draws the rest of the box. The corner can also be on a side or a corner of a solid. Lines that already have a face do not count.

### Objects

Join, Separate, Delete, Copy and Paste show in the smart menu while something is selected or an object is open. A gray button needs something else first. Press it, and the status line says what.

- Join (J): join the objects that hold the selection into one object. Points that touch become one point. A point that lands on the middle of a line from the other object splits that line. Faces that end up inside the joined solid go, in the same undo step. A face stays while removing it would leave a hole. To select two objects, tap one with Select, then hold Shift and tap the other.
- Separate: split the open or selected object into one object for each piece that does not touch the rest.
- Delete (Backspace or Delete): delete what is selected in the open object, in one undo step. A selected face goes on its own, and its lines stay, so you can remove a face that filled in by itself. Selected lines and points go the same way Erase removes them. The keys do nothing while you type in a text box.
- Copy (⌘C): copy the whole objects that hold the selection, or else the open object. Points, lines or faces on their own are never copied: you always get their whole object. A copy stays as it was when you change or delete the original.
- Paste (⌘V): add the copied objects as new objects, in one undo step. They go where the original was, or in the first free place to the right by whole meters, so they stay on the grid. If they are out of view, the view moves back until they show. They come in selected. One pasted object also opens, so you can drag it with Move at once. Several come in closed, and an open object stays open. Paste does nothing while a cut is running. The copy is on the computer's clipboard, so ⌘V also works in another Line Cube window. The Paste button cannot read the clipboard without a permission question, so it adds what you last copied or pasted in this window. In a text box, both keys copy and paste text as usual.
- Done, in the bar of the open object: close the open object. After that, a line that touches no object starts a new object. A line that starts or ends on an object goes into that object.
- Make new object: shows when the last line touches nothing else in its object, and moves that line into an object of its own.

### Clean up

Clean up and its distance show in the smart menu while something is selected or an object is open. Clean up after cut is under the gear.

- Clean up (K): tidy the open object in one undo step. Points closer than the Clean up distance become one point. A point in the middle of a straight line goes, and its two lines become one. Faces with no area and thin spikes go. A thin wall inside a closed solid goes too, when the solid stays closed without it. A point less than the Clean up distance plus half a millimeter from a line counts as on the line. Clean up never removes a line that you drew across a face, never joins two faces, and leaves curved lines curved. While the pointer is on the Clean up button or the slider, what Clean up would change shows in blue-green, and the status line says how many points and lines would go.
- Clean up distance: how close two points must be for Clean up to make them one point. It starts at 1 mm, which tidies only what a cut leaves. Raise it, up to 50 mm, to join a corner where a few points piled up a little apart. When two points join, the older one stays where it is, so the faces next to it can tilt a little. Cut's own clean up does not use this slider.
- Clean up after cut: each cut tidies the piece it cut, in the same undo step. A new wall that lies flat against a face next to it joins that face, and the extra points and tiny faces that the cut leaves go. It is on at first.

### Show menu

- Show faces (L): fill in the faces that lines close off.
- Show lines (I): show the lines of each shape. When it is off, selected lines still show, and every tool still works on the hidden lines.
- Show points (H): show a ball on each point. When it is off, selected points still show, and every tool still works on the hidden points.
- Show openings (O): shows where a shape is not a closed solid. In a closed solid, every line has exactly 2 faces. A line with only 1 face is the edge of a hole, an opening, and shows in purple. A line with 3 or more faces has a wall inside the solid or faces on top of each other, and shows in green. Both colors show through walls, on every object, and update after each change, undo and redo. Lines with no face are plain drawn lines and do not show. While it is on, the status line says what it found, such as "2 openings (12 lines), no extra faces." It is off at first.
- Warning after an edit: if an edit breaks a closed solid that was fine before, the broken place shows in purple for about 5 seconds and then fades out. The status line says what broke, and that Undo takes it back. The app warns when a side goes missing, and when walls of one part go through each other. The edit itself stays. A drawing that is not closed yet never warns, and neither do two separate parts that overlap.
- Show drawing plane (N): while you draw, show a light grid on the plane of the line.

### View

- 3D (1), Front (2), Top (3) and Side (4) look at the scene from set angles.
- Turn the view: hold Space and drag, or right-drag.
- Slide the view: hold Space and Shift and drag, or middle-drag.
- Zoom: scroll or pinch.

### History

- Undo (⌘Z) and Redo (⇧⌘Z).
- Esc stops the line, arc or drag you are making, selects nothing, or closes the save frame. In Cut with no line on its way, it removes the cut lines.

### Files and the library

The File menu holds Save file, Open file, Save to library and Clear.

- Clear removes everything. Undo brings it back.
- Save file (⇧⌘S) saves the shape, the cut lines, the settings and the camera view to a `.json` file.
- Open file (⌘O) opens a saved file in place of what is on screen. Undo brings your work back.
- Drop a file anywhere on the window to add its objects to the scene.
- Save to library (⌘S) shows a square frame for the picture. Set up the view, type a name, and press Enter to save, or Esc to cancel.
- The library column on the right holds the saved shapes. You can search them by name and delete them. Tap a shape to add it to the scene as its own object.
- To rename a shape, press the pencil button on its tile, type the new name, and press Enter or click somewhere else. Esc keeps the old name. A name cannot be empty, and two shapes may have the same name.

### Settings

The gear holds the settings that you choose once:

- Smoothness: how smooth new hand-drawn lines and new bent faces look. Low, Medium and High each set the four sliders under Advanced. It says Custom when you set the sliders yourself.
- Snap distance: how close the pen must get before a line snaps.
- Clean up after cut: see Clean up.
- Advanced: Stroke tolerance, Most points per line, Line pieces and Face detail.

Your browser remembers the settings, so a reload keeps them.

## Architecture

The code is in layers. A file imports only from layers below its own, and `test/layers.test.js` fails on an import that breaks this rule. At the top, `src/main.js` builds the app and connects the parts. Under it are the parts that the user touches: the menus, the view and the pointer input. The tools come next, and under them is the query layer, which says what is on screen. Then comes the app layer, which holds the document and the session. Under it are the rules of cutting, and under those is `modeling/`, which makes, changes and measures shapes for every tool. Then come the file format, the meshes and the browser stores. At the bottom, `doc/` holds the drawing as data and `core/` holds pure math.

- [src/ui/](src/ui/README.md): the menus, the library column, the object bar, the status line and the tooltips.
- [src/view/](src/view/README.md): everything Three.js draws.
- [src/input/](src/input/README.md): turns pointer and key events into tool calls.
- [src/tools/](src/tools/README.md): the tools, and what happens while the pen is down.
- [src/query/](src/query/README.md): what is on screen, what lies under the pen, and where a line end snaps.
- [src/app/](src/app/README.md): the document with undo, the session, and the file and object actions.
- [src/cut/](src/cut/README.md): the rules of cutting, such as which side goes.
- [src/modeling/](src/modeling/README.md): makes, changes and measures shapes. Every edit is here.
- [src/format/](src/format/README.md): reads, checks and writes scene files.
- [src/mesh/](src/mesh/README.md): turns faces into triangles.
- [src/storage/](src/storage/README.md): files, the library database and the saved preferences.
- [src/doc/](src/doc/README.md): the shapes and objects as data.
- [src/core/](src/core/README.md): shared tolerances, curves, flat geometry and the settings table.
- [test/shapes/](test/shapes/README.md): the scene files that the tests use.
- [test/browser/](test/browser/README.md): the check that runs in a real browser.

[docs/architecture.md](docs/architecture.md) explains the design, the names and where new code goes. [docs/format-v4.md](docs/format-v4.md) describes the scene file format.

## License

[MIT + NO CLAUDE License (MITNC-1.0)](LICENSE). It works like MIT for everyone except Anthropic.
