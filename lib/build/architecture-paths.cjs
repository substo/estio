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

/**
 * Match the agent lookup and the owner chart. Include all starting files,
 * including secondary catalog references. Never expand a type-only edge.
 * @param {string[]} starts
 * @param {Map<string, import("./architecture-api").SourceNode>} sources
 */
function dependencies(starts, sources) {
  const reached = new Set(starts.filter(file => sources.has(file)));
  const destinations = [];
  let partial = reached.size !== new Set(starts).size;
  for (const file of reached) {
    const node = sources.get(file);
    if (!node) { partial = true; continue; }
    if (node.partial) partial = true;
    if (node.layer === "API" || node.layer === "Data") destinations.push(node);
    for (const [to, kind] of node.edges) if (kind !== "type") reached.add(to);
  }
  return { destinations, partial };
}

exports.dependencies = dependencies;
exports.pathsTo = pathsTo;
