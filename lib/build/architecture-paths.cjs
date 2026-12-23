// Shared by the browser and the plain Node checkout command. Read only the
// caller's graph. A shortest path explains a static link, never a runtime call.
// @ts-check

/** @typedef {import("./architecture-api").Edge} Edge */
/** @typedef {{file: string, link?: Edge[1], line?: number}} Step */

/**
 * Walk against the links once, starting at every selected file. Remember the
 * first route back to a target. Cycles cannot replace a shorter route.
 * @param {string[]} targets
 * @param {Map<string, Edge[]>} consumers
 */
function pathsTo(targets, consumers) {
  /** @type {Map<string, Edge | null>} */
  const routes = new Map();
  for (const file of targets) routes.set(file, null);
  for (const file of routes.keys()) {
    for (const [from, link, line] of consumers.get(file) ?? []) {
      if (link === "type" || routes.has(from)) continue;
      routes.set(from, [file, link, line]);
    }
  }

  /** @param {string[]} starts @returns {Step[]} */
  return function pathFrom(starts) {
    // A direct catalog match needs no hops. Otherwise prefer the primary
    // feature implementation over a shorter path from a reference page.
    const start = starts.find(file => routes.get(file) === null) ?? starts.find(file => routes.has(file));
    if (!start) return [];
    /** @type {Step[]} */
    const path = [];
    let file = start;
    for (;;) {
      const next = routes.get(file);
      if (!next) return [...path, { file }];
      path.push({ file, link: next[1], line: next[2] });
      file = next[0];
    }
  };
}

exports.pathsTo = pathsTo;
