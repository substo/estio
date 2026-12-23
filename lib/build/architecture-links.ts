import { dependencies, pathsTo } from "./architecture-paths.cjs";
import type { Architecture, Edge, SourceNode } from "./architecture-api";

export function sourceLinks(graph: Architecture) {
  const sources = new Map(graph.nodes.map(n => [n.file, n]));
  const consumers = new Map<string, Edge[]>();
  for (const node of graph.nodes) for (const [file, kind, line] of node.edges) {
    if (!consumers.has(file)) consumers.set(file, []);
    consumers.get(file)!.push([node.file, kind, line]);
  }

  function linkedFeatures(file: string) {
    const pathFrom = pathsTo([file], consumers);
    return graph.entries.flatMap(entry => {
      const steps = pathFrom(entry.files);
      return steps.length ? [{entry, steps}] : [];
    });
  }

  function related(file: string) {
    return linkedFeatures(file).map(({entry}) => entry);
  }

  // Show one short, real path. Prefer an explicit HTTP boundary, then a data
  // reference. Keep every other direct edge accessible in both directions.
  function trail(file: string) {
    type Step = { source: SourceNode; via?: Edge };
    const queue: Step[][] = [[{source: sources.get(file)!}]];
    const seen = new Set([file]);
    let best = queue[0], score = 0;
    const terms = new Set(file.split(/[^a-z0-9]+/i).filter(word => word.length > 3));
    const affinity = (name:string) => name.split(/[^a-z0-9]+/i).filter(term => terms.has(term)).length;
    for (const path of queue) {
      if (path.length >= 5) continue;
      const edges = path[path.length - 1].source.edges;
      for (const edge of [...edges].sort((a,b) => affinity(b[0]) - affinity(a[0]))) {
        const [to, kind] = edge;
        if (kind === "type" || seen.has(to)) continue;
        seen.add(to);
        const source = sources.get(to)!;
        const next = [...path, {source, via:edge}];
        const weight = (next.some(step => step.via?.[1] === "fetch") ? 50 : 0) +
          ({ Data:40, Server:20, API:20, UI:10, Worker:10, Module:6, Screen:5 })[source.layer] - next.length;
        if (weight > score) { best = next; score = weight; }
        queue.push(next);
      }
    }
    return best;
  }
  function downstream(files: string[]) {
    const starts = files.filter(file => sources.has(file));
    return {
      ...dependencies(files, sources),
      pathTo: (file: string) => sources.has(file) ? pathsTo([file], consumers)(starts) : [],
    };
  }
  return { sources, consumers, linkedFeatures, related, trail, downstream };
}
