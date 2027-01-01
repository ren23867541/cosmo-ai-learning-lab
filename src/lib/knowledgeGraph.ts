import {
  CANONICAL_KNOWLEDGE_RELATIONS,
  KNOWLEDGE_NODE_LAYOUT_COORDS,
} from '../data/knowledgeGraph';
import { DEMO_USER_ID } from '../data/seedData';
import {
  getKnowledgeNodeById,
  KNOWLEDGE_NODE_MAP,
  KNOWLEDGE_NODES,
} from '../data/taxonomy';
import { generateId, updateWrongProblem } from './storage';
import type {
  CosmoStoreData,
  KnowledgeGraphNodeSnapshot,
  KnowledgeGraphSnapshot,
  KnowledgeNode,
  KnowledgeRelation,
  KnowledgeRelationType,
  ProblemKnowledgeLink,
  ProblemLinkRole,
  UserKnowledgeState,
  WrongProblem,
} from '../types/domain';

export interface CreateRelationInput {
  source_node_id: string;
  target_node_id: string;
  relation_type: KnowledgeRelationType;
  weight?: number;
  rationale?: string;
}

export interface LinkProblemInput {
  problem_id: string;
  knowledge_node_id: string;
  link_role: ProblemLinkRole;
  note?: string;
}

export interface LinkedProblemEntry {
  problem: WrongProblem;
  link_id: string;
  link_role: ProblemLinkRole;
  note: string;
  is_derived_primary: boolean;
}

export interface NodeNeighborEntry {
  relation: KnowledgeRelation;
  direction: 'incoming' | 'outgoing';
  otherNode: KnowledgeNode;
}

function isValidNodeId(nodeId: string): boolean {
  return Boolean(KNOWLEDGE_NODE_MAP[nodeId]);
}

function relationSignature(
  sourceId: string,
  targetId: string,
  type: KnowledgeRelationType
): string {
  if (type === 'prerequisite') {
    return `${sourceId}::${targetId}::${type}`;
  }
  const [a, b] = sourceId < targetId ? [sourceId, targetId] : [targetId, sourceId];
  return `${a}::${b}::${type}`;
}

/**
 * Merge canonical system relations with user-defined custom relations.
 * Deduplicates by (source, target, type) while keeping canonical system edges authoritative.
 */
export function mergeKnowledgeRelations(
  customRelations: KnowledgeRelation[] = []
): KnowledgeRelation[] {
  const seen = new Set<string>();
  const merged: KnowledgeRelation[] = [];

  for (const rel of CANONICAL_KNOWLEDGE_RELATIONS) {
    seen.add(relationSignature(rel.source_node_id, rel.target_node_id, rel.relation_type));
    merged.push(rel);
  }

  for (const rel of customRelations) {
    if (!rel || rel.is_system) continue;
    if (!isValidNodeId(rel.source_node_id) || !isValidNodeId(rel.target_node_id)) continue;
    if (rel.source_node_id === rel.target_node_id) continue;
    const sig = relationSignature(rel.source_node_id, rel.target_node_id, rel.relation_type);
    if (seen.has(sig)) continue;
    seen.add(sig);
    merged.push(rel);
  }

  return merged;
}

/**
 * Build complete problem<->knowledge_node link list:
 *  - Every wrong problem automatically produces a derived `primary` link from its `knowledge_node_id`.
 *  - Explicit user links (`secondary` / `prerequisite_gap`) are appended if they reference valid problems/nodes
 *    and do not duplicate the problem's primary node.
 */
export function deriveAllProblemLinks(
  problems: WrongProblem[],
  explicitLinks: ProblemKnowledgeLink[] = []
): ProblemKnowledgeLink[] {
  const problemById = new Map(problems.map((p) => [p.id, p]));
  const result: ProblemKnowledgeLink[] = [];
  const seenPair = new Set<string>();

  for (const p of problems) {
    const node = getKnowledgeNodeById(p.knowledge_node_id);
    const pairKey = `${p.id}::${node.id}`;
    seenPair.add(pairKey);
    result.push({
      id: `primary-${p.id}-${node.id}`,
      user_id: p.user_id,
      problem_id: p.id,
      knowledge_node_id: node.id,
      link_role: 'primary',
      note: '',
      created_at: p.created_at,
      is_derived_primary: true,
    });
  }

  for (const link of explicitLinks) {
    if (!link) continue;
    const problem = problemById.get(link.problem_id);
    if (!problem || !isValidNodeId(link.knowledge_node_id)) continue;
    const pairKey = `${link.problem_id}::${link.knowledge_node_id}`;
    if (seenPair.has(pairKey)) continue;
    seenPair.add(pairKey);
    result.push({
      ...link,
      link_role: link.link_role === 'primary' ? 'secondary' : link.link_role,
      is_derived_primary: false,
    });
  }

  return result;
}

/**
 * Build complete Knowledge Graph snapshot combining:
 *  - 17 canonical knowledge nodes + deterministic layout coordinates
 *  - real mastery states from `mastery.ts`
 *  - merged canonical + user custom relations
 *  - primary + secondary + prerequisite_gap wrong problem links
 *  - deterministic local weak-root diagnostics (pure local statistics, zero AI hype)
 */
export function buildKnowledgeGraphSnapshot(
  problems: WrongProblem[],
  knowledgeStates: Record<string, UserKnowledgeState>,
  customRelations: KnowledgeRelation[] = [],
  explicitLinks: ProblemKnowledgeLink[] = [],
  now = new Date()
): KnowledgeGraphSnapshot {
  const relations = mergeKnowledgeRelations(customRelations);
  const allLinks = deriveAllProblemLinks(problems, explicitLinks);
  const nowMs = now.getTime();
  const problemById = new Map(problems.map((p) => [p.id, p]));

  const linksByNode = new Map<string, ProblemKnowledgeLink[]>();
  for (const link of allLinks) {
    const arr = linksByNode.get(link.knowledge_node_id) ?? [];
    arr.push(link);
    linksByNode.set(link.knowledge_node_id, arr);
  }

  const incomingByNode = new Map<string, KnowledgeRelation[]>();
  const outgoingByNode = new Map<string, KnowledgeRelation[]>();
  for (const rel of relations) {
    const inArr = incomingByNode.get(rel.target_node_id) ?? [];
    inArr.push(rel);
    incomingByNode.set(rel.target_node_id, inArr);

    const outArr = outgoingByNode.get(rel.source_node_id) ?? [];
    outArr.push(rel);
    outgoingByNode.set(rel.source_node_id, outArr);
  }

  const fallbackState = (nodeId: string): UserKnowledgeState => ({
    knowledge_node_id: nodeId,
    status: 'unassessed',
    reliability: 'insufficient',
    point_estimate: 0.5,
    lower_bound: 0.15,
    effective_sample_count: 0,
    effective_weight_sum: 0,
    distinct_success_days: 0,
    ab_verified_l2_plus_count: 0,
    domain_warning_count: 0,
    capped_by_self_assessment: false,
    updated_at: now.toISOString(),
  });

  const nodes: KnowledgeGraphNodeSnapshot[] = KNOWLEDGE_NODES.map((node) => {
    const state = knowledgeStates[node.id] ?? fallbackState(node.id);
    const nodeLinks = linksByNode.get(node.id) ?? [];

    const primaryProblemIds: string[] = [];
    const secondaryProblemIds: string[] = [];
    const prerequisiteGapProblemIds: string[] = [];
    const linkedSet = new Set<string>();

    for (const l of nodeLinks) {
      linkedSet.add(l.problem_id);
      if (l.link_role === 'primary') {
        primaryProblemIds.push(l.problem_id);
      } else if (l.link_role === 'prerequisite_gap') {
        prerequisiteGapProblemIds.push(l.problem_id);
      } else {
        secondaryProblemIds.push(l.problem_id);
      }
    }

    const linkedProblemIds = Array.from(linkedSet);
    const dueProblemCount = linkedProblemIds.filter((pid) => {
      const p = problemById.get(pid);
      if (!p) return false;
      if (!p.next_review_at) return true;
      return new Date(p.next_review_at).getTime() <= nowMs;
    }).length;

    const incoming = incomingByNode.get(node.id) ?? [];
    const outgoing = outgoingByNode.get(node.id) ?? [];

    const weakPrerequisiteIds = incoming
      .filter((r) => r.relation_type === 'prerequisite')
      .map((r) => r.source_node_id)
      .filter((srcId) => {
        const srcState = knowledgeStates[srcId];
        const srcHasLinks = (linksByNode.get(srcId)?.length ?? 0) > 0;
        return (
          srcState?.status === 'learning' ||
          (srcHasLinks && srcState?.status !== 'mastered')
        );
      });

    const isWeak =
      state.status === 'learning' ||
      (prerequisiteGapProblemIds.length > 0 && state.status !== 'mastered');
    const isWeakRoot = isWeak && weakPrerequisiteIds.length === 0;

    const coords = KNOWLEDGE_NODE_LAYOUT_COORDS[node.id] ?? { x: 420, y: 360 };

    return {
      node,
      state,
      primaryProblemIds,
      secondaryProblemIds,
      prerequisiteGapProblemIds,
      linkedProblemIds,
      linkedProblemCount: linkedProblemIds.length,
      dueProblemCount,
      incomingRelationCount: incoming.length,
      outgoingRelationCount: outgoing.length,
      weakPrerequisiteIds,
      isWeakRoot,
      layoutX: coords.x,
      layoutY: coords.y,
    };
  });

  let masteredCount = 0;
  let consolidatingCount = 0;
  let learningCount = 0;
  let unassessedCount = 0;
  const weakRootNodeIds: string[] = [];

  for (const n of nodes) {
    if (n.state.status === 'mastered') masteredCount += 1;
    else if (n.state.status === 'consolidating') consolidatingCount += 1;
    else if (n.state.status === 'learning') learningCount += 1;
    else unassessedCount += 1;
    if (n.isWeakRoot) weakRootNodeIds.push(n.node.id);
  }

  const secondaryLinkCount = allLinks.filter((l) => !l.is_derived_primary).length;

  return {
    nodes,
    relations,
    links: allLinks,
    summary: {
      totalNodes: nodes.length,
      masteredCount,
      consolidatingCount,
      learningCount,
      unassessedCount,
      totalRelations: relations.length,
      customRelationCount: relations.filter((r) => !r.is_system).length,
      linkedProblemCount: problems.length,
      secondaryLinkCount,
      weakRootNodeIds,
    },
  };
}

export function getProblemsLinkedToNode(
  nodeId: string,
  problems: WrongProblem[],
  allLinks: ProblemKnowledgeLink[]
): LinkedProblemEntry[] {
  const problemById = new Map(problems.map((p) => [p.id, p]));
  const roleOrder: Record<ProblemLinkRole, number> = {
    primary: 0,
    prerequisite_gap: 1,
    secondary: 2,
  };

  const entries: LinkedProblemEntry[] = [];
  for (const link of allLinks) {
    if (link.knowledge_node_id !== nodeId) continue;
    const problem = problemById.get(link.problem_id);
    if (!problem) continue;
    entries.push({
      problem,
      link_id: link.id,
      link_role: link.link_role,
      note: link.note,
      is_derived_primary: Boolean(link.is_derived_primary),
    });
  }

  return entries.sort((a, b) => {
    const diff = roleOrder[a.link_role] - roleOrder[b.link_role];
    if (diff !== 0) return diff;
    return new Date(b.problem.updated_at).getTime() - new Date(a.problem.updated_at).getTime();
  });
}

export function getNodeNeighbors(
  nodeId: string,
  relations: KnowledgeRelation[]
): NodeNeighborEntry[] {
  const entries: NodeNeighborEntry[] = [];
  for (const relation of relations) {
    if (relation.target_node_id === nodeId) {
      entries.push({
        relation,
        direction: 'incoming',
        otherNode: getKnowledgeNodeById(relation.source_node_id),
      });
    } else if (relation.source_node_id === nodeId) {
      entries.push({
        relation,
        direction: 'outgoing',
        otherNode: getKnowledgeNodeById(relation.target_node_id),
      });
    }
  }
  return entries;
}

export function getExtraLinksForProblem(
  problemId: string,
  explicitLinks: ProblemKnowledgeLink[] = [],
  primaryNodeId?: string
): ProblemKnowledgeLink[] {
  return explicitLinks.filter(
    (l) => l.problem_id === problemId && (!primaryNodeId || l.knowledge_node_id !== primaryNodeId)
  );
}

/**
 * Pure store mutation: add a user custom relation between two distinct knowledge nodes.
 */
export function addCustomRelation(
  data: CosmoStoreData,
  input: CreateRelationInput,
  now = new Date()
): { next: CosmoStoreData; created: KnowledgeRelation } {
  if (!isValidNodeId(input.source_node_id) || !isValidNodeId(input.target_node_id)) {
    throw new Error('请选择有效的源考点与目标考点。');
  }
  if (input.source_node_id === input.target_node_id) {
    throw new Error('不能在同一个考点节点上建立自环关联。');
  }

  const allExisting = mergeKnowledgeRelations(data.custom_relations ?? []);
  const sig = relationSignature(input.source_node_id, input.target_node_id, input.relation_type);
  if (
    allExisting.some(
      (r) => relationSignature(r.source_node_id, r.target_node_id, r.relation_type) === sig
    )
  ) {
    throw new Error('这两个考点之间已存在同类型的图谱关联。');
  }

  const nowIso = now.toISOString();
  const weightRaw = typeof input.weight === 'number' && Number.isFinite(input.weight) ? input.weight : 0.8;
  const clampedWeight = Number(Math.max(0.1, Math.min(1, weightRaw)).toFixed(3));

  const created: KnowledgeRelation = {
    id: generateId('rel'),
    user_id: data.profile.user_id || DEMO_USER_ID,
    source_node_id: input.source_node_id,
    target_node_id: input.target_node_id,
    relation_type: input.relation_type,
    weight: clampedWeight,
    rationale: (input.rationale ?? '').trim() || '用户自定义知识点关联',
    is_system: false,
    created_at: nowIso,
    updated_at: nowIso,
  };

  return {
    created,
    next: {
      ...data,
      custom_relations: [created, ...(data.custom_relations ?? [])],
      updated_at: nowIso,
    },
  };
}

/**
 * Pure store mutation: delete a user custom relation (canonical system relations cannot be removed).
 */
export function removeCustomRelation(
  data: CosmoStoreData,
  relationId: string,
  now = new Date()
): { next: CosmoStoreData; removed: boolean } {
  const existing = data.custom_relations ?? [];
  const target = existing.find((r) => r.id === relationId && !r.is_system);
  if (!target) {
    return { next: data, removed: false };
  }
  return {
    removed: true,
    next: {
      ...data,
      custom_relations: existing.filter((r) => r.id !== relationId),
      updated_at: now.toISOString(),
    },
  };
}

/**
 * Pure store mutation: link a wrong problem to a knowledge node.
 *  - If link_role === 'primary', updates wrong_problems.knowledge_node_id (and removes any redundant extra link on that node).
 *  - If link_role is 'secondary' or 'prerequisite_gap', upserts into problem_knowledge_links.
 */
export function linkProblemToKnowledgeNode(
  data: CosmoStoreData,
  input: LinkProblemInput,
  now = new Date()
): { next: CosmoStoreData; link: ProblemKnowledgeLink } {
  const problem = data.wrong_problems.find((p) => p.id === input.problem_id);
  if (!problem) {
    throw new Error(`未找到错题记录：${input.problem_id}`);
  }
  if (!isValidNodeId(input.knowledge_node_id)) {
    throw new Error(`无效的知识节点：${input.knowledge_node_id}`);
  }

  const nowIso = now.toISOString();
  const note = (input.note ?? '').trim();

  if (input.link_role === 'primary') {
    const updatedStore = updateWrongProblem(
      data,
      problem.id,
      { knowledge_node_id: input.knowledge_node_id },
      now
    );
    const cleanedLinks = (updatedStore.problem_knowledge_links ?? []).filter(
      (l) => !(l.problem_id === problem.id && l.knowledge_node_id === input.knowledge_node_id)
    );
    const derivedLink: ProblemKnowledgeLink = {
      id: `primary-${problem.id}-${input.knowledge_node_id}`,
      user_id: problem.user_id,
      problem_id: problem.id,
      knowledge_node_id: input.knowledge_node_id,
      link_role: 'primary',
      note: '',
      created_at: problem.created_at,
      is_derived_primary: true,
    };
    return {
      link: derivedLink,
      next: {
        ...updatedStore,
        problem_knowledge_links: cleanedLinks,
        updated_at: nowIso,
      },
    };
  }

  if (problem.knowledge_node_id === input.knowledge_node_id) {
    throw new Error('该错题的主考点已是当前节点，无需重复添加辅助关联。');
  }

  const existingLinks = data.problem_knowledge_links ?? [];
  const existingIdx = existingLinks.findIndex(
    (l) => l.problem_id === problem.id && l.knowledge_node_id === input.knowledge_node_id
  );

  if (existingIdx >= 0) {
    const updatedLink: ProblemKnowledgeLink = {
      ...existingLinks[existingIdx],
      link_role: input.link_role,
      note,
    };
    const nextLinks = [...existingLinks];
    nextLinks[existingIdx] = updatedLink;
    return {
      link: updatedLink,
      next: {
        ...data,
        problem_knowledge_links: nextLinks,
        updated_at: nowIso,
      },
    };
  }

  const createdLink: ProblemKnowledgeLink = {
    id: generateId('pkl'),
    user_id: data.profile.user_id || DEMO_USER_ID,
    problem_id: problem.id,
    knowledge_node_id: input.knowledge_node_id,
    link_role: input.link_role,
    note,
    created_at: nowIso,
    is_derived_primary: false,
  };

  return {
    link: createdLink,
    next: {
      ...data,
      problem_knowledge_links: [createdLink, ...existingLinks],
      updated_at: nowIso,
    },
  };
}

/**
 * Pure store mutation: unlink an explicit secondary/prerequisite_gap link.
 * Derived primary links cannot be unlinked directly (reassign the problem's primary node instead).
 */
export function unlinkProblemFromKnowledgeNode(
  data: CosmoStoreData,
  linkId: string,
  now = new Date()
): { next: CosmoStoreData; removed: boolean } {
  if (linkId.startsWith('primary-')) {
    return { next: data, removed: false };
  }
  const existing = data.problem_knowledge_links ?? [];
  if (!existing.some((l) => l.id === linkId)) {
    return { next: data, removed: false };
  }
  return {
    removed: true,
    next: {
      ...data,
      problem_knowledge_links: existing.filter((l) => l.id !== linkId),
      updated_at: now.toISOString(),
    },
  };
}
