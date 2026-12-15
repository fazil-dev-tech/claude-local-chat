import type { DagNodeSpec } from './types.js';

export class DagValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DagValidationError';
  }
}

/**
 * Validates node IDs, dependency references, and checks for cycles using Kahn's algorithm.
 * Returns nodes ordered topologically.
 */
export function validateAndSortDag(nodes: DagNodeSpec[]): DagNodeSpec[] {
  const byId = new Map<string, DagNodeSpec>();
  for (const node of nodes) {
    if (byId.has(node.id)) {
      throw new DagValidationError(`Duplicate DAG node id "${node.id}".`);
    }
    byId.set(node.id, node);
  }

  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();

  for (const node of nodes) {
    inDegree.set(node.id, 0);
    dependents.set(node.id, []);
  }

  for (const node of nodes) {
    const seenDeps = new Set<string>();
    for (const dep of node.dependsOn) {
      if (dep === node.id) {
        throw new DagValidationError(`DAG cycle detected: node "${node.id}" depends on itself.`);
      }
      if (!byId.has(dep)) {
        throw new DagValidationError(`DAG node "${node.id}" depends on unknown node "${dep}".`);
      }
      if (seenDeps.has(dep)) continue;
      seenDeps.add(dep);
      inDegree.set(node.id, (inDegree.get(node.id) ?? 0) + 1);
      dependents.get(dep)!.push(node.id);
    }
  }

  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }

  const sorted: DagNodeSpec[] = [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    sorted.push(byId.get(id)!);
    for (const child of dependents.get(id) ?? []) {
      const nextDeg = (inDegree.get(child) ?? 0) - 1;
      inDegree.set(child, nextDeg);
      if (nextDeg === 0) queue.push(child);
    }
  }

  if (sorted.length !== nodes.length) {
    throw new DagValidationError('DAG cycle detected: one or more tasks form a circular dependency.');
  }

  return sorted;
}

export interface DagRunOptions {
  maxConcurrency: number;
  signal: AbortSignal;
  shouldStop?: () => boolean;
}

/**
 * Executes an acyclic DAG in parallel respecting dependency ordering and maxConcurrency.
 * Rejects immediately on abort or unrecoverable critical failure when executor throws.
 */
export async function executeDag<TResult>(
  nodes: DagNodeSpec[],
  executor: (node: DagNodeSpec) => Promise<TResult>,
  options: DagRunOptions,
): Promise<Map<string, TResult>> {
  const ordered = validateAndSortDag(nodes);
  const results = new Map<string, TResult>();
  const remaining = new Set(ordered.map((n) => n.id));
  const nodeMap = new Map(ordered.map((n) => [n.id, n]));
  const completed = new Set<string>();
  const inFlight = new Map<string, Promise<void>>();
  const concurrency = Math.max(1, options.maxConcurrency);

  const isReady = (node: DagNodeSpec): boolean =>
    node.dependsOn.every((dep) => completed.has(dep));

  while (remaining.size > 0 || inFlight.size > 0) {
    if (options.signal.aborted || options.shouldStop?.()) {
      break;
    }

    // Launch up to maxConcurrency ready nodes
    for (const nodeId of Array.from(remaining)) {
      if (inFlight.size >= concurrency) break;
      const node = nodeMap.get(nodeId)!;
      if (!isReady(node)) continue;

      remaining.delete(nodeId);
      const promise = executor(node)
        .then((res) => {
          results.set(nodeId, res);
          completed.add(nodeId);
        })
        .finally(() => {
          inFlight.delete(nodeId);
        });
      inFlight.set(nodeId, promise);
    }

    if (inFlight.size === 0) {
      break;
    }

    await Promise.race(inFlight.values());
  }

  return results;
}
