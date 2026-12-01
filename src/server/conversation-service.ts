export type ConversationRunState =
  | 'RUN_STATE_UNSPECIFIED'
  | 'RUN_STATE_IDLE'
  | 'RUN_STATE_RUNNING'
  | 'RUN_STATE_CANCELLING';

export interface ConversationSummary {
  id: string;
  runState: ConversationRunState;
}

export interface ConversationServiceClient {
  getConversation?: (conversationId: string) => Promise<ConversationSummary | null>;
  listConversations?: () => Promise<ConversationSummary[]>;
}

const VALID_RUN_STATES = new Set<ConversationRunState>([
  'RUN_STATE_UNSPECIFIED',
  'RUN_STATE_IDLE',
  'RUN_STATE_RUNNING',
  'RUN_STATE_CANCELLING',
]);

function normalizeBaseUrl(address: string): string {
  const trimmed = address.trim().replace(/\/+$/, '');
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  return `http://${trimmed}`;
}

function parseConversationSummary(raw: unknown): ConversationSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const id = record.id ?? record.conversationId ?? record.conversation_id;
  const stateRecord =
    record.state && typeof record.state === 'object' ? (record.state as Record<string, unknown>) : null;
  const rawRunState =
    record.runState ?? record.run_state ?? stateRecord?.runState ?? stateRecord?.run_state;
  if (typeof id !== 'string' || id.length === 0) return null;
  const runState: ConversationRunState =
    typeof rawRunState === 'string' && VALID_RUN_STATES.has(rawRunState as ConversationRunState)
      ? (rawRunState as ConversationRunState)
      : 'RUN_STATE_UNSPECIFIED';
  return { id, runState };
}

/**
 * Creates a Connect HTTP+JSON ConversationService client using Antigravity's
 * `ANTIGRAVITY_LS_ADDRESS` and `ANTIGRAVITY_CSRF_TOKEN` environment variables.
 * Returns `null` if `ANTIGRAVITY_LS_ADDRESS` is not configured.
 */
export function createConversationServiceFromEnv(
  env: Record<string, string | undefined> = process.env,
  fetchFn: typeof fetch = fetch,
): ConversationServiceClient | null {
  const lsAddress = env.ANTIGRAVITY_LS_ADDRESS?.trim();
  if (!lsAddress) return null;

  const baseUrl = normalizeBaseUrl(lsAddress);
  const csrfToken = env.ANTIGRAVITY_CSRF_TOKEN?.trim();

  async function callConnect(method: string, body: unknown): Promise<Record<string, unknown>> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'Connect-Protocol-Version': '1',
    };
    if (csrfToken) {
      headers['x-antigravity-csrf-token'] = csrfToken;
    }

    const res = await fetchFn(`${baseUrl}/product.v1.ConversationService/${method}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(1000),
    });

    if (!res.ok) {
      throw new Error(`ConversationService.${method} failed (${res.status})`);
    }
    return (await res.json()) as Record<string, unknown>;
  }

  return {
    async getConversation(conversationId: string): Promise<ConversationSummary | null> {
      const data = await callConnect('GetConversation', { conversationId });
      return parseConversationSummary(data.conversation ?? data);
    },

    async listConversations(): Promise<ConversationSummary[]> {
      const data = await callConnect('ListConversations', {});
      const list = Array.isArray(data.conversations) ? data.conversations : [];
      return list
        .map((item) => parseConversationSummary(item))
        .filter((item): item is ConversationSummary => item !== null);
    },
  };
}
