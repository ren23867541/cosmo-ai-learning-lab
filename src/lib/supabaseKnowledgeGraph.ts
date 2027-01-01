import type { SupabaseClient } from '@supabase/supabase-js';
import { logError } from './errorLog';
import type {
  KnowledgeRelation,
  ProblemKnowledgeLink,
  UserKnowledgeState,
} from '../types/domain';

export interface SupabaseGraphCapabilities {
  configured: boolean;
  authenticated: boolean;
  canSync: boolean;
  mode: 'local_only' | 'supabase_ready';
  statusLabel: string;
  schemaMigration: '0003_knowledge_graph.sql';
  alignedTables: readonly string[];
}

export interface SupabaseGraphSyncResult<T = unknown> {
  synced: boolean;
  mode: 'local_only' | 'supabase_cloud';
  reason?: string;
  data?: T;
}

export const KNOWLEDGE_GRAPH_CLOUD_TABLES = [
  'public.knowledge_nodes',
  'public.knowledge_relations',
  'public.problem_knowledge_links',
  'public.user_knowledge_states',
  'public.knowledge_graph_node_summary',
] as const;

/**
 * Inspect whether cloud Supabase sync is configured & authenticated.
 * Always degrades gracefully to local_only without throwing in demo/local mode.
 */
export async function inspectSupabaseGraphCapabilities(
  client: SupabaseClient | null
): Promise<SupabaseGraphCapabilities> {
  if (!client) {
    return {
      configured: false,
      authenticated: false,
      canSync: false,
      mode: 'local_only',
      statusLabel: '本地持久化模式（Schema 与 Supabase 0003_knowledge_graph 1:1 对齐）',
      schemaMigration: '0003_knowledge_graph.sql',
      alignedTables: KNOWLEDGE_GRAPH_CLOUD_TABLES,
    };
  }

  try {
    const { data, error } = await client.auth.getSession();
    if (error || !data.session?.user) {
      return {
        configured: true,
        authenticated: false,
        canSync: false,
        mode: 'local_only',
        statusLabel: 'Supabase 已配置（未登录，暂用本地存储）',
        schemaMigration: '0003_knowledge_graph.sql',
        alignedTables: KNOWLEDGE_GRAPH_CLOUD_TABLES,
      };
    }

    return {
      configured: true,
      authenticated: true,
      canSync: true,
      mode: 'supabase_ready',
      statusLabel: 'Supabase 云端同步就绪（FORCE RLS 隔离）',
      schemaMigration: '0003_knowledge_graph.sql',
      alignedTables: KNOWLEDGE_GRAPH_CLOUD_TABLES,
    };
  } catch (err) {
    logError('supabaseKnowledgeGraph.inspect', err);
    return {
      configured: true,
      authenticated: false,
      canSync: false,
      mode: 'local_only',
      statusLabel: 'Supabase 会话检查失败，已自动回退本地存储',
      schemaMigration: '0003_knowledge_graph.sql',
      alignedTables: KNOWLEDGE_GRAPH_CLOUD_TABLES,
    };
  }
}

/**
 * Cloud-ready pull of knowledge_relations + problem_knowledge_links from Supabase.
 * RLS enforces: system relations + own custom relations, and own problem links only.
 */
export async function fetchCloudKnowledgeGraph(
  client: SupabaseClient | null
): Promise<
  SupabaseGraphSyncResult<{
    relations: KnowledgeRelation[];
    links: ProblemKnowledgeLink[];
  }>
> {
  const caps = await inspectSupabaseGraphCapabilities(client);
  if (!client || !caps.canSync) {
    return {
      synced: false,
      mode: 'local_only',
      reason: caps.statusLabel,
    };
  }

  try {
    const [relRes, linkRes] = await Promise.all([
      client
        .from('knowledge_relations')
        .select(
          'id,user_id,source_node_id,target_node_id,relation_type,weight,rationale,is_system,created_at,updated_at'
        ),
      client
        .from('problem_knowledge_links')
        .select('id,user_id,problem_id,knowledge_node_id,link_role,note,created_at'),
    ]);

    if (relRes.error) {
      throw relRes.error;
    }
    if (linkRes.error) {
      throw linkRes.error;
    }

    return {
      synced: true,
      mode: 'supabase_cloud',
      data: {
        relations: (relRes.data ?? []) as KnowledgeRelation[],
        links: (linkRes.data ?? []) as ProblemKnowledgeLink[],
      },
    };
  } catch (err) {
    logError('supabaseKnowledgeGraph.fetch', err);
    return {
      synced: false,
      mode: 'local_only',
      reason: err instanceof Error ? err.message : '云端图谱读取失败，已保留本地数据',
    };
  }
}

export async function syncCustomRelationToCloud(
  client: SupabaseClient | null,
  relation: KnowledgeRelation
): Promise<SupabaseGraphSyncResult<KnowledgeRelation>> {
  const caps = await inspectSupabaseGraphCapabilities(client);
  if (!client || !caps.canSync) {
    return { synced: false, mode: 'local_only', reason: caps.statusLabel };
  }
  if (relation.is_system) {
    return { synced: false, mode: 'local_only', reason: '系统内置关系不可由客户端写入' };
  }

  try {
    const { data: sessionData } = await client.auth.getSession();
    const uid = sessionData.session?.user?.id;
    if (!uid) {
      return { synced: false, mode: 'local_only', reason: '缺少有效登录态' };
    }

    const { error } = await client.from('knowledge_relations').upsert({
      id: relation.id,
      user_id: uid,
      source_node_id: relation.source_node_id,
      target_node_id: relation.target_node_id,
      relation_type: relation.relation_type,
      weight: relation.weight,
      rationale: relation.rationale,
      is_system: false,
    });
    if (error) throw error;
    return { synced: true, mode: 'supabase_cloud', data: relation };
  } catch (err) {
    logError('supabaseKnowledgeGraph.upsertRelation', err);
    return {
      synced: false,
      mode: 'local_only',
      reason: err instanceof Error ? err.message : '自定义关系云端同步失败',
    };
  }
}

export async function deleteCustomRelationFromCloud(
  client: SupabaseClient | null,
  relationId: string
): Promise<SupabaseGraphSyncResult> {
  const caps = await inspectSupabaseGraphCapabilities(client);
  if (!client || !caps.canSync) {
    return { synced: false, mode: 'local_only', reason: caps.statusLabel };
  }

  try {
    const { error } = await client
      .from('knowledge_relations')
      .delete()
      .eq('id', relationId)
      .eq('is_system', false);
    if (error) throw error;
    return { synced: true, mode: 'supabase_cloud' };
  } catch (err) {
    logError('supabaseKnowledgeGraph.deleteRelation', err);
    return {
      synced: false,
      mode: 'local_only',
      reason: err instanceof Error ? err.message : '自定义关系云端删除失败',
    };
  }
}

export async function syncProblemLinkToCloud(
  client: SupabaseClient | null,
  link: ProblemKnowledgeLink
): Promise<SupabaseGraphSyncResult<ProblemKnowledgeLink>> {
  const caps = await inspectSupabaseGraphCapabilities(client);
  if (!client || !caps.canSync) {
    return { synced: false, mode: 'local_only', reason: caps.statusLabel };
  }

  try {
    const { data: sessionData } = await client.auth.getSession();
    const uid = sessionData.session?.user?.id;
    if (!uid) {
      return { synced: false, mode: 'local_only', reason: '缺少有效登录态' };
    }

    const { error } = await client.from('problem_knowledge_links').upsert(
      {
        user_id: uid,
        problem_id: link.problem_id,
        knowledge_node_id: link.knowledge_node_id,
        link_role: link.link_role,
        note: link.note,
      },
      { onConflict: 'user_id,problem_id,knowledge_node_id' }
    );
    if (error) throw error;
    return { synced: true, mode: 'supabase_cloud', data: link };
  } catch (err) {
    logError('supabaseKnowledgeGraph.upsertProblemLink', err);
    return {
      synced: false,
      mode: 'local_only',
      reason: err instanceof Error ? err.message : '错题关联云端同步失败',
    };
  }
}

export async function deleteProblemLinkFromCloud(
  client: SupabaseClient | null,
  problemId: string,
  knowledgeNodeId: string
): Promise<SupabaseGraphSyncResult> {
  const caps = await inspectSupabaseGraphCapabilities(client);
  if (!client || !caps.canSync) {
    return { synced: false, mode: 'local_only', reason: caps.statusLabel };
  }

  try {
    const { error } = await client
      .from('problem_knowledge_links')
      .delete()
      .eq('problem_id', problemId)
      .eq('knowledge_node_id', knowledgeNodeId);
    if (error) throw error;
    return { synced: true, mode: 'supabase_cloud' };
  } catch (err) {
    logError('supabaseKnowledgeGraph.deleteProblemLink', err);
    return {
      synced: false,
      mode: 'local_only',
      reason: err instanceof Error ? err.message : '错题关联云端移除失败',
    };
  }
}

export async function syncKnowledgeStatesToCloud(
  client: SupabaseClient | null,
  states: Record<string, UserKnowledgeState>
): Promise<SupabaseGraphSyncResult<number>> {
  const caps = await inspectSupabaseGraphCapabilities(client);
  if (!client || !caps.canSync) {
    return { synced: false, mode: 'local_only', reason: caps.statusLabel };
  }

  try {
    const { data: sessionData } = await client.auth.getSession();
    const uid = sessionData.session?.user?.id;
    if (!uid) {
      return { synced: false, mode: 'local_only', reason: '缺少有效登录态' };
    }

    const rows = Object.values(states).map((s) => ({
      user_id: uid,
      knowledge_node_id: s.knowledge_node_id,
      status: s.status,
      reliability: s.reliability,
      point_estimate: s.point_estimate,
      lower_bound: s.lower_bound,
      effective_sample_count: s.effective_sample_count,
      effective_weight_sum: s.effective_weight_sum,
      distinct_success_days: s.distinct_success_days,
      ab_verified_l2_plus_count: s.ab_verified_l2_plus_count,
      capped_by_self_assessment: s.capped_by_self_assessment,
    }));

    const { error } = await client
      .from('user_knowledge_states')
      .upsert(rows, { onConflict: 'user_id,knowledge_node_id' });
    if (error) throw error;
    return { synced: true, mode: 'supabase_cloud', data: rows.length };
  } catch (err) {
    logError('supabaseKnowledgeGraph.syncStates', err);
    return {
      synced: false,
      mode: 'local_only',
      reason: err instanceof Error ? err.message : '掌握度状态云端同步失败',
    };
  }
}
