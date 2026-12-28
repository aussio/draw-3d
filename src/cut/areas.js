// Which areas a cut takes. The cut lines on a face close off areas there, and
// the rules here choose the ones that go. Everything here is flat: points are
// [x, y] on the face's plane.
import { smallestAround, walkedAreas } from '../core/flatAreas.js';
import { loopSides, pathSides } from '../core/paths.js';
import { pointInLoops } from '../core/planar.js';

// The areas that the lines make on a face, as { going, staying }. Each area is
// { loop, inside }: its counterclockwise loop and a spot well inside it. The
// face's outline and the lines form a flat drawing: every line splits where it
// crosses another, then each area is walked.
//   Everything inside a ring goes, however big it is.
//   The other lines split what is left. Of each part that they split, every
//   area goes except the biggest one.
export function cutAreas(loops, lines, rings) {
  const sides = loops.flatMap(loopSides);
  const areasFrom = (drawn) => walkedAreas([...sides, ...drawn]).filter(({ inside }) => pointInLoops(inside, loops));
  const areas = areasFrom(lines.flatMap(pathSides));
  const sorted = (going) => ({ going, staying: areas.filter((area) => !going.includes(area)) });
  if (!rings.length) return sorted(allButBiggest(areas));
  const ringed = ({ inside }) => rings.some((ring) => pointInLoops(inside, [ring]));
  const leftOver = areas.filter((area) => !ringed(area));
  const partsLeft = areasFrom(rings.flatMap(loopSides)).filter((area) => !ringed(area));
  const split = partsLeft.flatMap((part) => allButBiggest(leftOver.filter((area) => smallestAround(area.inside, partsLeft) === part)));
  return sorted([...areas.filter(ringed), ...split]);
}

// The areas inside the rings only.
export function ringAreas(loops, lines, rings) {
  return walkedAreas([...loops.flatMap(loopSides), ...lines.flatMap(pathSides)])
    .filter(({ inside }) => pointInLoops(inside, loops) && rings.some((ring) => pointInLoops(inside, [ring])))
    .map(({ loop }) => loop);
}

function allButBiggest(areas) {
  if (areas.length < 2) return [];
  const biggest = areas.reduce((best, area) => (area.area > best.area ? area : best));
  return areas.filter((area) => area !== biggest);
}
