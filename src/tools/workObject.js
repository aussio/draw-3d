// Which object a press works on, for the tools that change an object. A
// press that starts on a point, line or face of an object works on that
// object, also while another object is open, and the tool then opens it. A
// press in empty space works on the open object. With nothing open, it
// works on the object that the line ends on, or else on a new object. A line
// that only ends on another object stays in the object of its start.

// Returns the object's id, or null for a new object. `start` and `end` are
// the two ends of the drag so far, or null. Each is
// { point, edge, faceTag, chosen }, with what the end is on:
//   point    the tag of a point, or null
//   edge     { tag } of a line, or null
//   faceTag  the tag of a face, or null
//   chosen   whether the end is on the plane of the chosen face. That face
//            belongs to the open object, so the open object wins.
export function workObjectId(session, start, end = null) {
  if (start?.chosen) return session.openObjectId;
  return objectIdAt(start) ?? session.openObjectId ?? objectIdAt(end);
}

// A snap moves the end onto a point or a line, so those come before the face
// under the pen.
function objectIdAt(end) {
  const tag = end?.point ?? end?.edge?.tag ?? end?.faceTag;
  return tag?.objectId ?? null;
}
