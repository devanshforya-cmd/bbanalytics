/** The distributor, chain, branch and store hierarchy used by the store pickers, as plain data. */
export interface StoreNode {
  id: string;
  name: string;
  sub: string;
  kind: 'chain' | 'outlet' | 'store';
  /** The person assigned to look after it (branches and stores only). */
  officerId?: string;
  officerName?: string;
  children: StoreNode[];
}

export interface StoreTree { chains: StoreNode[]; independent: StoreNode[]; total: number }

interface DistributorLike { id: string; name: string; type?: string; city?: string; parentDistributorId?: string }
interface BranchLike { id: string; name: string; distributorId?: string; area?: string; city?: string; assignedOfficerId?: string; assignedOfficerName?: string }
interface RetailerLike { id: string; name: string; distributorId?: string; area?: string; city?: string; assignedOfficerId?: string; assignedOfficerName?: string }

export function buildStoreTree(distributors: DistributorLike[], branches: BranchLike[], retailers: RetailerLike[]): StoreTree {
  const chains = new Map<string, StoreNode>();
  for (const d of distributors) chains.set(d.id, { id: d.id, name: d.name, sub: [d.type, d.city].filter(Boolean).join(' · '), kind: 'chain', children: [] });
  const roots: StoreNode[] = [];
  for (const d of distributors) {
    const node = chains.get(d.id)!;
    const parent = d.parentDistributorId ? chains.get(d.parentDistributorId) : undefined;
    if (parent && parent !== node) parent.children.push(node); else roots.push(node);
  }
  let total = chains.size;
  for (const b of branches) {
    const parent = b.distributorId ? chains.get(b.distributorId) : undefined;
    const node: StoreNode = { id: b.id, name: b.name, sub: [b.area, b.city].filter(Boolean).join(', '), kind: 'outlet', officerId: b.assignedOfficerId || undefined, officerName: b.assignedOfficerName || undefined, children: [] };
    total += 1;
    if (parent) parent.children.push(node); else roots.push(node);
  }
  const independent: StoreNode[] = [];
  for (const r of retailers) {
    const parent = r.distributorId ? chains.get(r.distributorId) : undefined;
    const node: StoreNode = { id: r.id, name: r.name, sub: [r.area, r.city].filter(Boolean).join(', '), kind: 'store', officerId: r.assignedOfficerId || undefined, officerName: r.assignedOfficerName || undefined, children: [] };
    total += 1;
    if (parent) parent.children.push(node); else independent.push(node);
  }
  const byName = (a: StoreNode, b: StoreNode) => a.name.localeCompare(b.name);
  const sortAll = (nodes: StoreNode[]) => { nodes.sort(byName); nodes.forEach((n) => sortAll(n.children)); };
  sortAll(roots); independent.sort(byName);
  return { chains: roots, independent, total };
}

/** Every node under this one, not counting itself. */
export function descendantIds(node: StoreNode, out: string[] = []): string[] {
  for (const child of node.children) { out.push(child.id); descendantIds(child, out); }
  return out;
}

/**
 * The branches and stores that a pick covers: a chain covers everything under it, a branch or store covers itself.
 * Only branches and stores can have an assigned officer, so chains themselves are left out of the result.
 */
export function officerTargets(ids: string[], tree: StoreTree): { branchIds: string[]; retailerIds: string[] } {
  const wanted = new Set(ids);
  const branchIds: string[] = [];
  const retailerIds: string[] = [];
  const seen = new Set<string>();
  const visit = (node: StoreNode, inherited: boolean) => {
    const on = inherited || wanted.has(node.id);
    if (on && !seen.has(node.id)) {
      seen.add(node.id);
      if (node.kind === 'outlet') branchIds.push(node.id);
      else if (node.kind === 'store') retailerIds.push(node.id);
    }
    node.children.forEach((child) => visit(child, on));
  };
  tree.chains.forEach((node) => visit(node, false));
  tree.independent.forEach((node) => visit(node, false));
  return { branchIds, retailerIds };
}

/** Branch and store ids that are assigned to this person right now. */
export function assignedTo(personId: string, tree: StoreTree): string[] {
  const ids: string[] = [];
  const visit = (node: StoreNode) => {
    if (node.officerId === personId && node.kind !== 'chain') ids.push(node.id);
    node.children.forEach(visit);
  };
  tree.chains.forEach(visit);
  tree.independent.forEach(visit);
  return ids;
}

/**
 * What changing a person's stores would do: who gets assigned, who is released, and how many stores are
 * taken over from someone else. Pure, so the form can show it before anything is saved.
 */
export function planOfficerChange(personId: string, pickedIds: string[], tree: StoreTree): {
  assignBranchIds: string[]; assignRetailerIds: string[]; releaseIds: string[]; takenFromOthers: number;
} {
  const targets = officerTargets(pickedIds, tree);
  const nodes = new Map<string, StoreNode>();
  const index = (node: StoreNode) => { nodes.set(node.id, node); node.children.forEach(index); };
  tree.chains.forEach(index); tree.independent.forEach(index);
  const keep = new Set([...targets.branchIds, ...targets.retailerIds]);
  const assignBranchIds = targets.branchIds.filter((id) => nodes.get(id)?.officerId !== personId);
  const assignRetailerIds = targets.retailerIds.filter((id) => nodes.get(id)?.officerId !== personId);
  const takenFromOthers = [...assignBranchIds, ...assignRetailerIds].filter((id) => { const owner = nodes.get(id)?.officerId; return !!owner && owner !== personId; }).length;
  const releaseIds = assignedTo(personId, tree).filter((id) => !keep.has(id));
  return { assignBranchIds, assignRetailerIds, releaseIds, takenFromOthers };
}

export interface CoveredStore { id: string; name: string; kind: 'outlet' | 'store'; parentId?: string; parentName?: string; place: string; officerName?: string }

/**
 * Every branch and store a pick covers, with the chain it sits under. `'ALL'` covers everything.
 * A chain covers everything under it, including branches added to it later; a branch or store covers itself.
 */
export function coveredStores(tree: StoreTree, ids: string[] | 'ALL'): CoveredStore[] {
  const wanted = ids === 'ALL' ? null : new Set(ids);
  const result: CoveredStore[] = [];
  const seen = new Set<string>();
  const visit = (node: StoreNode, inherited: boolean, parent?: StoreNode) => {
    const on = inherited || wanted === null || wanted.has(node.id);
    if (on && node.kind !== 'chain' && !seen.has(node.id)) {
      seen.add(node.id);
      result.push({ id: node.id, name: node.name, kind: node.kind, parentId: parent?.id, parentName: parent?.name, place: node.sub, officerName: node.officerName });
    }
    node.children.forEach((child) => visit(child, on, node.kind === 'chain' ? node : parent));
  };
  tree.chains.forEach((node) => visit(node, false));
  tree.independent.forEach((node) => visit(node, false));
  return result;
}

/**
 * The part of the tree a pick covers, and nothing else: a picked chain with everything under it, and each picked
 * branch or store on its own. Chains above a picked branch are left out, so their names do not leak.
 */
export function pruneTree(tree: StoreTree, ids: string[] | 'ALL'): StoreTree {
  if (ids === 'ALL') return tree;
  const wanted = new Set(ids);
  const top: StoreNode[] = [];
  const visit = (node: StoreNode) => {
    if (wanted.has(node.id)) { top.push(node); return; }
    node.children.forEach(visit);
  };
  tree.chains.forEach(visit);
  tree.independent.forEach(visit);
  const chains = top.filter((node) => node.kind === 'chain');
  const independent = top.filter((node) => node.kind !== 'chain');
  const count = (node: StoreNode): number => 1 + node.children.reduce((sum, child) => sum + count(child), 0);
  return { chains, independent, total: top.reduce((sum, node) => sum + count(node), 0) };
}
