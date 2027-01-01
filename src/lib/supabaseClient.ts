import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { logError } from './errorLog';

export interface SupabaseStatus {
  configured: boolean;
  isDemoMode: boolean;
  urlHint: string | null;
  reason: string;
}

function isValidEnvValue(value: string | undefined): value is string {
  if (!value) return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.includes('your-project-id') || trimmed.includes('placeholder')) {
    return false;
  }
  return true;
}

function readEnvVars(): { url?: string; anonKey?: string } {
  try {
    const env = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;
    return {
      url: env?.VITE_SUPABASE_URL,
      anonKey: env?.VITE_SUPABASE_ANON_KEY,
    };
  } catch {
    return {};
  }
}

export function createSafeSupabaseClient(
  overrideUrl?: string,
  overrideAnonKey?: string
): { client: SupabaseClient | null; status: SupabaseStatus } {
  const env = readEnvVars();
  const url = overrideUrl ?? env.url;
  const anonKey = overrideAnonKey ?? env.anonKey;

  if (!isValidEnvValue(url) || !isValidEnvValue(anonKey)) {
    return {
      client: null,
      status: {
        configured: false,
        isDemoMode: true,
        urlHint: null,
        reason: '未配置真实 Supabase 环境变量（VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY），已自动降级为本地演示模式。',
      },
    };
  }

  try {
    const parsed = new URL(url);
    const client = createClient(url, anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      },
    });
    return {
      client,
      status: {
        configured: true,
        isDemoMode: false,
        urlHint: parsed.host,
        reason: '已检测到 Supabase 配置（Phase 1 仍默认提供本地演示模式 fallback）。',
      },
    };
  } catch (err) {
    logError('supabaseClient.init', err);
    return {
      client: null,
      status: {
        configured: false,
        isDemoMode: true,
        urlHint: null,
        reason: 'Supabase URL 格式无效，已安全降级为本地演示模式。',
      },
    };
  }
}

const initialized = createSafeSupabaseClient();
export const supabase: SupabaseClient | null = initialized.client;
export const supabaseStatus: SupabaseStatus = initialized.status;
