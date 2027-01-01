import { describe, expect, it } from 'vitest';
import { CANONICAL_KNOWLEDGE_RELATIONS } from '../../data/knowledgeGraph';
import { KNOWLEDGE_NODE_MAP, KNOWLEDGE_NODES } from '../../data/taxonomy';
import { createLocalDataLayer } from '../dataLayer';
import {
  getNodeNeighbors,
  getProblemsLinkedToNode,
} from '../knowledgeGraph';
import { evaluateAllKnowledgeStates } from '../mastery';
import {
  exportStoreToJson,
  filterProblems,
  mergeImportedData,
  parseImportJson,
  type StorageLike,
} from '../storage';
import {
  fetchCloudKnowledgeGraph,
  inspectSupabaseGraphCapabilities,
  syncCustomRelationToCloud,
  syncKnowledgeStatesToCloud,
  syncProblemLinkToCloud,
} from '../supabaseKnowledgeGraph';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

describe('Knowledge Graph (Nodes, Relations, Mastery, Wrong Problem Linking & Cloud Adapter)', () => {
  it('1. validates 24 canonical relations against 17 taxonomy nodes with zero self-loops or duplicates', () => {
    expect(KNOWLEDGE_NODES).toHaveLength(17);
    expect(CANONICAL_KNOWLEDGE_RELATIONS).toHaveLength(24);

    const seen = new Set<string>();
    for (const rel of CANONICAL_KNOWLEDGE_RELATIONS) {
      expect(KNOWLEDGE_NODE_MAP[rel.source_node_id]).toBeDefined();
      expect(KNOWLEDGE_NODE_MAP[rel.target_node_id]).toBeDefined();
      expect(rel.source_node_id).not.toBe(rel.target_node_id);
      expect(rel.is_system).toBe(true);
      expect(rel.user_id).toBeNull();
      expect(rel.weight).toBeGreaterThan(0);
      expect(rel.weight).toBeLessThanOrEqual(1);

      const sig = `${rel.source_node_id}::${rel.target_node_id}::${rel.relation_type}`;
      expect(seen.has(sig)).toBe(false);
      seen.add(sig);
    }
  });

  it('2. builds KnowledgeGraphSnapshot with mastery states, seed links, and weak prerequisite detection', () => {
    const mem = createMemoryStorage();
    const now = new Date('2026-12-20T08:00:00Z');
    const dl = createLocalDataLayer(mem, now);
    const store = dl.getSnapshot();
    const states = evaluateAllKnowledgeStates(store.wrong_problems, store.attempts, now);

    const snapshot = dl.graph.buildSnapshot(states, now);
    expect(snapshot.nodes).toHaveLength(17);
    expect(snapshot.relations).toHaveLength(24);
    expect(snapshot.summary.totalRelations).toBe(24);
    expect(snapshot.summary.customRelationCount).toBe(0);
    expect(snapshot.summary.secondaryLinkCount).toBe(2);

    const deriv03 = snapshot.nodes.find((n) => n.node.id === 'math-deriv-03');
    const deriv01 = snapshot.nodes.find((n) => n.node.id === 'math-deriv-01');
    expect(deriv03?.state.status).toBe('learning');
    expect(deriv03?.primaryProblemIds).toContain('seed-problem-deriv-001');
    expect(deriv01?.prerequisiteGapProblemIds).toContain('seed-problem-deriv-001');

    // Because deriv-01 has a prerequisite_gap linked problem and is not mastered, deriv-03 sees deriv-01 as weak prerequisite
    expect(deriv03?.weakPrerequisiteIds).toContain('math-deriv-01');
    expect(deriv01?.isWeakRoot).toBe(true);
  });

  it('3. supports custom relation CRUD with validation and persistence across reload', () => {
    const mem = createMemoryStorage();
    const now = new Date('2026-12-20T08:00:00Z');
    const dl = createLocalDataLayer(mem, now);

    // Self-loop rejected
    expect(() =>
      dl.graph.addRelation({
        source_node_id: 'math-deriv-01',
        target_node_id: 'math-deriv-01',
        relation_type: 'related',
      })
    ).toThrow(/自环/);

    // Duplicate of canonical system relation rejected
    expect(() =>
      dl.graph.addRelation({
        source_node_id: 'math-deriv-01',
        target_node_id: 'math-deriv-02',
        relation_type: 'prerequisite',
      })
    ).toThrow(/已存在/);

    const created = dl.graph.addRelation(
      {
        source_node_id: 'math-trig-01',
        target_node_id: 'math-deriv-01',
        relation_type: 'related',
        rationale: '三角函数求导前常需先用同角关系化简',
      },
      now
    );

    expect(created.is_system).toBe(false);
    expect(dl.graph.listRelations()).toHaveLength(25);

    // System relation cannot be removed
    expect(dl.graph.removeRelation('rel-sys-deriv-01-02')).toBe(false);

    // Reload from same storage verifies persistence
    const reloaded = createLocalDataLayer(mem, now);
    expect(reloaded.graph.listRelations()).toHaveLength(25);
    const neighbors = getNodeNeighbors('math-trig-01', reloaded.graph.listRelations());
    expect(neighbors.some((n) => n.relation.id === created.id && n.direction === 'outgoing')).toBe(
      true
    );

    // Delete custom relation
    expect(reloaded.graph.removeRelation(created.id)).toBe(true);
    expect(reloaded.graph.listRelations()).toHaveLength(24);
  });

  it('4. supports multi-node wrong problem linking, role updates, primary reassignment, and cascade delete', () => {
    const mem = createMemoryStorage();
    const now = new Date('2026-12-20T08:00:00Z');
    const dl = createLocalDataLayer(mem, now);

    const prob = dl.problems.create(
      {
        knowledge_node_id: 'math-conic-03',
        stem: '直线与椭圆联立求弦长综合题',
        my_answer: '漏写 Δ>0',
        correct_answer: '需先验证 Δ>0 再用韦达定理',
        error_reason_category: '审题漏看定义域或约束',
        error_reason_detail: '未检验判别式',
        difficulty: 'L3',
      },
      now
    );

    // Add secondary link to math-conic-04
    const secLink = dl.graph.linkProblem(
      {
        problem_id: prob.id,
        knowledge_node_id: 'math-conic-04',
        link_role: 'secondary',
        note: '联立后衔接弦长公式',
      },
      now
    );
    expect(secLink.link_role).toBe('secondary');

    // Update same link to prerequisite_gap
    const updatedLink = dl.graph.linkProblem(
      {
        problem_id: prob.id,
        knowledge_node_id: 'math-conic-04',
        link_role: 'prerequisite_gap',
        note: '弦长公式系数记错',
      },
      now
    );
    expect(updatedLink.id).toBe(secLink.id);
    expect(updatedLink.link_role).toBe('prerequisite_gap');

    const linkedToConic04 = getProblemsLinkedToNode(
      'math-conic-04',
      dl.problems.list(),
      dl.graph.listProblemLinks()
    );
    expect(linkedToConic04.some((e) => e.problem.id === prob.id)).toBe(true);

    // Derived primary link cannot be directly unlinked
    expect(dl.graph.unlinkProblem(`primary-${prob.id}-math-conic-03`)).toBe(false);

    // Reassign primary node to math-conic-04 removes redundant secondary link
    dl.graph.linkProblem({
      problem_id: prob.id,
      knowledge_node_id: 'math-conic-04',
      link_role: 'primary',
    });
    expect(dl.problems.getById(prob.id)?.knowledge_node_id).toBe('math-conic-04');
    expect(
      (dl.getSnapshot().problem_knowledge_links ?? []).some(
        (l) => l.problem_id === prob.id && l.knowledge_node_id === 'math-conic-04'
      )
    ).toBe(false);

    // Add another link and verify problem deletion cascades
    dl.graph.linkProblem({
      problem_id: prob.id,
      knowledge_node_id: 'math-conic-01',
      link_role: 'prerequisite_gap',
      note: '漏讨论斜率不存在',
    });
    expect(dl.problems.remove(prob.id)).toBe(true);
    expect(
      (dl.getSnapshot().problem_knowledge_links ?? []).some((l) => l.problem_id === prob.id)
    ).toBe(false);
  });

  it('5. preserves custom_relations and problem_knowledge_links across JSON export/import roundtrip', () => {
    const mem1 = createMemoryStorage();
    const now = new Date('2026-12-20T08:00:00Z');
    const dl1 = createLocalDataLayer(mem1, now);

    const prob = dl1.problems.create({
      knowledge_node_id: 'math-trig-02',
      stem: '三角恒等变换求值题',
      my_answer: '1/2',
      correct_answer: 'sqrt(3)/2',
      error_reason_category: '公式/定理记错或漏条件',
      error_reason_detail: '二倍角符号反了',
      difficulty: 'L2',
    });
    dl1.graph.addRelation({
      source_node_id: 'math-trig-02',
      target_node_id: 'math-deriv-01',
      relation_type: 'related',
      rationale: '先恒等变换再求导',
    });
    dl1.graph.linkProblem({
      problem_id: prob.id,
      knowledge_node_id: 'math-trig-01',
      link_role: 'prerequisite_gap',
      note: '象限符号判断失误',
    });

    const exported = exportStoreToJson(dl1.getSnapshot());

    const mem2 = createMemoryStorage();
    const dl2 = createLocalDataLayer(mem2, now);
    const preview = parseImportJson(exported, dl2.getSnapshot(), now);
    expect(preview.valid).toBe(true);
    expect(preview.incomingCustomRelations).toHaveLength(1);
    expect(preview.incomingProblemLinks?.length).toBeGreaterThanOrEqual(1);

    const merged = mergeImportedData(dl2.getSnapshot(), preview, now);
    expect(merged.custom_relations).toHaveLength(1);
    expect(merged.problem_knowledge_links?.some((l) => l.problem_id === prob.id)).toBe(true);
  });

  it('6. degrades honestly to local_only in Supabase Knowledge Graph adapter when unconfigured', async () => {
    const caps = await inspectSupabaseGraphCapabilities(null);
    expect(caps.configured).toBe(false);
    expect(caps.canSync).toBe(false);
    expect(caps.mode).toBe('local_only');
    expect(caps.schemaMigration).toBe('0003_knowledge_graph.sql');

    const fetched = await fetchCloudKnowledgeGraph(null);
    expect(fetched.synced).toBe(false);
    expect(fetched.mode).toBe('local_only');

    const relSync = await syncCustomRelationToCloud(null, {
      id: 'rel-1',
      user_id: 'u1',
      source_node_id: 'math-deriv-01',
      target_node_id: 'math-seq-01',
      relation_type: 'related',
      weight: 0.7,
      rationale: 'test',
      is_system: false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    expect(relSync.synced).toBe(false);

    const linkSync = await syncProblemLinkToCloud(null, {
      id: 'pkl-1',
      user_id: 'u1',
      problem_id: 'p1',
      knowledge_node_id: 'math-deriv-01',
      link_role: 'secondary',
      note: 'test',
      created_at: new Date().toISOString(),
    });
    expect(linkSync.synced).toBe(false);

    const stateSync = await syncKnowledgeStatesToCloud(null, {});
    expect(stateSync.synced).toBe(false);
  });

  it('7. rejects reverse duplicate undirected relations, prunes redundant links on primary update, and filters archive by linked nodes', () => {
    const mem = createMemoryStorage();
    const now = new Date('2026-12-20T08:00:00Z');
    const dl = createLocalDataLayer(mem, now);

    // Canonical undirected edge: math-seq-01 <-> math-seq-02 (confusable)
    expect(() =>
      dl.graph.addRelation({
        source_node_id: 'math-seq-02',
        target_node_id: 'math-seq-01',
        relation_type: 'confusable',
      })
    ).toThrow(/已存在/);

    // Canonical undirected edge: math-deriv-02 <-> math-deriv-04 (related)
    expect(() =>
      dl.graph.addRelation({
        source_node_id: 'math-deriv-04',
        target_node_id: 'math-deriv-02',
        relation_type: 'related',
      })
    ).toThrow(/已存在/);

    // Cross-chapter secondary link is discovered by filterProblems when problemLinks are supplied
    dl.graph.linkProblem(
      {
        problem_id: 'seed-problem-deriv-001',
        knowledge_node_id: 'math-trig-02',
        link_role: 'secondary',
        note: '跨章节三角化简关联',
      },
      now
    );

    const snap = dl.getSnapshot();
    const states = evaluateAllKnowledgeStates(snap.wrong_problems, snap.attempts, now);
    const matchedBySecondaryNode = filterProblems(
      snap.wrong_problems,
      states,
      {
        query: '',
        chapterId: 'ch-trig',
        knowledgeNodeId: 'math-trig-02',
        masteryStatus: 'all',
      },
      snap.problem_knowledge_links ?? []
    );
    expect(matchedBySecondaryNode.map((p) => p.id)).toContain('seed-problem-deriv-001');

    // Editing a problem's primary node via repository prunes the redundant explicit link on that node
    dl.problems.update('seed-problem-deriv-001', { knowledge_node_id: 'math-trig-02' }, now);
    expect(
      (dl.getSnapshot().problem_knowledge_links ?? []).some(
        (l) => l.problem_id === 'seed-problem-deriv-001' && l.knowledge_node_id === 'math-trig-02'
      )
    ).toBe(false);
  });
});
