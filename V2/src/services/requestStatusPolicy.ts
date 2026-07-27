import type { RequestStatus, UserRole } from "../domain/types.js";

const transitions: Record<UserRole, Partial<Record<RequestStatus, RequestStatus[]>>> = {
  admin: {
    draft: ["created", "cancelled"],
    created: ["sent_to_clinic", "cancelled"],
    sent_to_clinic: ["in_progress", "ready", "cancelled"],
    in_progress: ["ready", "cancelled"],
    ready: ["delivered", "cancelled"],
    delivered: [],
    cancelled: [],
  },
  reception: {
    draft: ["created", "cancelled"],
    created: ["sent_to_clinic", "in_progress", "cancelled"],
    sent_to_clinic: ["in_progress", "ready"],
    in_progress: ["ready"],
    ready: ["delivered"],
    delivered: [],
    cancelled: [],
  },
  clinic: {
    draft: [],
    created: [],
    sent_to_clinic: ["in_progress", "ready"],
    in_progress: ["ready"],
    ready: [],
    delivered: [],
    cancelled: [],
  },
};

export function assertStatusTransition(role: UserRole, from: RequestStatus, to: RequestStatus): void {
  const allowed = transitions[role][from] ?? [];
  if (!allowed.includes(to)) {
    throw new Error(`Transition ${from} -> ${to} is not allowed for ${role}`);
  }
}

export function allowedNextStatuses(role: UserRole, from: RequestStatus): RequestStatus[] {
  return transitions[role][from] ?? [];
}
