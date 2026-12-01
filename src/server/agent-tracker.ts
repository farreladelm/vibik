import type { AgentRunState } from '../shared/types.js';
import type { ConversationRunState, ConversationServiceClient } from './conversation-service.js';

export interface AgentHookEvent {
  conversationId?: string;
  hookEventName?: string;
  event?: string;
  fullyIdle?: boolean;
}

export interface AgentStateSnapshot {
  agentRunState: AgentRunState;
  trackedConversationId: string | null;
}

export interface AgentStateTrackerOptions {
  conversationService?: ConversationServiceClient | null;
  now?: () => number;
}

export type AgentStateListener = (snapshot: AgentStateSnapshot) => void;

function isRunningState(runState: ConversationRunState | undefined): boolean {
  return runState === 'RUN_STATE_RUNNING';
}

function isIdleOrCancellingState(runState: ConversationRunState | undefined): boolean {
  return runState === 'RUN_STATE_IDLE' || runState === 'RUN_STATE_CANCELLING';
}

/**
 * Tracks the Agent Run State (`Busy` | `Idle`) for the triggering Antigravity conversation,
 * combining immediate lifecycle hook events with ConversationService fallback reconciliation.
 */
export class AgentStateTracker {
  private agentRunState: AgentRunState = 'Idle';
  private trackedConversationId: string | null = null;
  private preferredConversationId: string | null = null;
  private lastHookAt: number | null = null;
  private inFlightReconcile: Promise<AgentStateSnapshot> | null = null;
  private readonly listeners = new Set<AgentStateListener>();
  private readonly conversationService: ConversationServiceClient | null;
  private readonly now: () => number;

  constructor(options: AgentStateTrackerOptions = {}) {
    this.conversationService = options.conversationService ?? null;
    this.now = options.now ?? Date.now;
  }

  getSnapshot(): AgentStateSnapshot {
    return {
      agentRunState: this.agentRunState,
      trackedConversationId: this.trackedConversationId,
    };
  }

  subscribe(listener: AgentStateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  shouldReconcileOnQuery(graceMs: number): boolean {
    if (!this.conversationService) return false;
    if (this.lastHookAt === null) return true;
    return this.now() - this.lastHookAt >= graceMs;
  }

  handleHookEvent(raw: AgentHookEvent): AgentStateSnapshot {
    const eventName = raw.hookEventName ?? raw.event;
    const conversationId =
      typeof raw.conversationId === 'string' && raw.conversationId.trim().length > 0
        ? raw.conversationId.trim()
        : null;

    if (eventName === 'PreInvocation') {
      this.lastHookAt = this.now();
      if (this.agentRunState === 'Idle') {
        this.transition('Busy', conversationId);
      }
      return this.getSnapshot();
    }

    if (eventName === 'Stop') {
      this.lastHookAt = this.now();
      if (
        this.agentRunState === 'Busy' &&
        raw.fullyIdle === true &&
        (this.trackedConversationId === null || conversationId === this.trackedConversationId)
      ) {
        this.transition('Idle', this.trackedConversationId);
      }
      return this.getSnapshot();
    }

    return this.getSnapshot();
  }

  async reconcile(preferredConversationId?: string | null): Promise<AgentStateSnapshot> {
    if (!this.conversationService) {
      return this.getSnapshot();
    }
    if (this.inFlightReconcile) {
      return this.inFlightReconcile;
    }

    const normalizedPreferred =
      typeof preferredConversationId === 'string' && preferredConversationId.trim().length > 0
        ? preferredConversationId.trim()
        : null;
    if (normalizedPreferred) {
      this.preferredConversationId = normalizedPreferred;
    }
    const effectivePreferred = normalizedPreferred ?? this.preferredConversationId;

    this.inFlightReconcile = this.performReconcile(effectivePreferred).finally(() => {
      this.inFlightReconcile = null;
    });
    return this.inFlightReconcile;
  }

  private transition(nextState: AgentRunState, nextConversationId: string | null): void {
    const changed =
      this.agentRunState !== nextState || this.trackedConversationId !== nextConversationId;
    this.agentRunState = nextState;
    this.trackedConversationId = nextConversationId;
    if (changed) {
      const snapshot = this.getSnapshot();
      for (const listener of this.listeners) {
        listener(snapshot);
      }
    }
  }

  private async performReconcile(preferredConversationId: string | null): Promise<AgentStateSnapshot> {
    const service = this.conversationService;
    if (!service) return this.getSnapshot();

    try {
      const candidateIds: string[] = [];
      if (preferredConversationId) {
        candidateIds.push(preferredConversationId);
      }
      if (this.trackedConversationId && this.trackedConversationId !== preferredConversationId) {
        candidateIds.push(this.trackedConversationId);
      }

      if (service.getConversation) {
        for (const candidateId of candidateIds) {
          const conversation = await service.getConversation(candidateId);
          if (!conversation) continue;
          if (isRunningState(conversation.runState)) {
            this.transition('Busy', candidateId);
            return this.getSnapshot();
          }
          if (
            isIdleOrCancellingState(conversation.runState) &&
            this.agentRunState === 'Busy' &&
            this.trackedConversationId === candidateId
          ) {
            this.transition('Idle', candidateId);
            return this.getSnapshot();
          }
        }
      }

      if (service.listConversations) {
        const conversations = await service.listConversations();
        const running = conversations.find((c) => isRunningState(c.runState));
        if (running) {
          this.transition('Busy', running.id);
          return this.getSnapshot();
        }
        if (this.agentRunState === 'Busy') {
          this.transition('Idle', this.trackedConversationId);
        }
      }
    } catch {
      // Fail open when ConversationService is unreachable or errors transiently.
    }

    return this.getSnapshot();
  }
}
