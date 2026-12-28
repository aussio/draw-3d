// Item tags, `{ objectId, kind, id }`, as the tools compare them.

// One text for a tag, to use as a key in a set. Ids never come back after an
// erase, so a tag names one item for good.
export function tagKey({ objectId, kind, id }) {
  return `${objectId}/${kind}/${id}`;
}
