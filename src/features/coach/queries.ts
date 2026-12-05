import { queryOptions } from "@tanstack/react-query";

import type { CoachApi } from "@/lib/coach";

export const coachKeys = {
  all: ["coach"] as const,
  config: ["coach", "config"] as const,
  conversations: ["coach", "conversations"] as const,
  conversation: (conversationId: string) =>
    ["coach", "conversation", conversationId] as const,
};

export function coachConfigQuery(api: CoachApi) {
  return queryOptions({
    queryKey: coachKeys.config,
    queryFn: () => api.config(),
  });
}

export function coachConversationsQuery(api: CoachApi) {
  return queryOptions({
    queryKey: coachKeys.conversations,
    queryFn: () => api.listConversations(),
  });
}

export function coachConversationQuery(api: CoachApi, conversationId: string) {
  return queryOptions({
    queryKey: coachKeys.conversation(conversationId),
    queryFn: () => api.conversationDetail(conversationId),
  });
}
