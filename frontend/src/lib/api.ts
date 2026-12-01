import type { ApiQuery, ApiRequestMethod, CurrentSession, DashboardSnapshot, InvoiceVerificationInbox, SessionUser } from "./types";

export class ApiError extends Error {
  status: number;
  payload: unknown;

  constructor(message: string, status: number, payload: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.payload = payload;
  }
}

export class ApiContractError extends Error {
  endpoint: string;
  payload: unknown;

  constructor(endpoint: string, payload: unknown) {
    super(`API ${endpoint} zwrocilo dane niezgodne z kontraktem.`);
    this.name = "ApiContractError";
    this.endpoint = endpoint;
    this.payload = payload;
  }
}

export type ApiRequestOptions = {
  method?: ApiRequestMethod;
  body?: unknown;
  query?: ApiQuery;
};

export type OrganizationOwnershipStatus = {
  owner_user_id: number | null;
  organization_active: boolean;
  assignment_required: boolean;
  can_assign: boolean;
  can_activate: boolean;
  can_offer: boolean;
  candidates: { user_id: number; display_name: string; role: string }[];
  pending: {
    transfer_id: string; recipient_user_id: number; can_accept: boolean; can_cancel: boolean;
  } | null;
};

export type ChargeGenerationModel = {
  billing_model_id: number;
  name: string;
  school_year: string;
  settlement_mode: string;
};

export type ChargeGenerationInput = {
  billing_model_id: number;
  period_label: string;
  due_date: string;
  lesson_count: number;
};

export type ChargeGenerationResult = Omit<ChargeGenerationInput, "billing_model_id"> & {
  charge_count: number;
  total_amount: number;
  charges: { student_full_name: string; base_amount: number; total_amount: number }[];
};

export type ChargeGenerationPreview = ChargeGenerationResult & { preview_token: string };

export type BillingEditableModel = ChargeGenerationModel & {
  lesson_day: string | null;
  notes: string | null;
  contract_required: number;
  monthly_rate_amount: number | null;
  semester_rate_amount: number | null;
  sibling_discount_amount: number;
  large_family_discount_amount: number;
  intro_free_lessons_count: number;
  is_active: number;
};

const API_BASE_PATH = "/api";
export const AUTH_REQUIRED_EVENT = "casi:auth-required";
const DASHBOARD_CARD_KEYS = [
  "nowe_faktury",
  "do_weryfikacji",
  "podejrzenia_duplikatow",
  "pewne_duplikaty",
  "nowi_kontrahenci",
  "aktywne_przypomnienia",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function notifyAuthRequired(): void {
  if (typeof window === "undefined") {
    return;
  }

  window.dispatchEvent(new CustomEvent(AUTH_REQUIRED_EVENT));
}

function isDashboardSnapshot(payload: unknown): payload is DashboardSnapshot {
  if (!isRecord(payload) || !isRecord(payload.cards)) {
    return false;
  }

  const cards = payload.cards;
  const hasNumericCards = DASHBOARD_CARD_KEYS.every((key) => typeof cards[key] === "number");

  return (
    hasNumericCards &&
    Array.isArray(payload.operational_alerts) &&
    Array.isArray(payload.active_reminders) &&
    Array.isArray(payload.knowledge_queue) &&
    Array.isArray(payload.recent_events)
  );
}

export function readDashboardSnapshot(payload: unknown): DashboardSnapshot {
  if (!isDashboardSnapshot(payload)) {
    throw new ApiContractError("/dashboard", payload);
  }

  return payload;
}

function isInvoiceVerificationItem(payload: unknown): payload is InvoiceVerificationInbox["sections"][string]["items"][number] {
  return isRecord(payload) && typeof payload.invoice_id === "number";
}

function isInvoiceVerificationSection(payload: unknown): payload is InvoiceVerificationInbox["sections"][string] {
  return (
    isRecord(payload) &&
    typeof payload.title === "string" &&
    typeof payload.count === "number" &&
    Array.isArray(payload.items) &&
    payload.items.every(isInvoiceVerificationItem)
  );
}

function isInvoiceVerificationInbox(payload: unknown): payload is InvoiceVerificationInbox {
  if (!isRecord(payload) || !isRecord(payload.summary) || !isRecord(payload.sections)) {
    return false;
  }

  return (
    typeof payload.summary.total_open_count === "number" &&
    Object.values(payload.sections).every(isInvoiceVerificationSection)
  );
}

export function readInvoiceVerificationInbox(payload: unknown): InvoiceVerificationInbox {
  if (!isInvoiceVerificationInbox(payload)) {
    throw new ApiContractError("/invoices/verification-inbox", payload);
  }

  return payload;
}

function toQueryString(query?: ApiQuery): string {
  const params = new URLSearchParams();

  Object.entries(query ?? {}).forEach(([key, value]) => {
    if (value === undefined || value === null || value === "") {
      return;
    }

    params.set(key, String(value));
  });

  const serialized = params.toString();
  return serialized ? `?${serialized}` : "";
}

export function withOrganizationQuery(
  organizationId: string | null | undefined,
  query: ApiQuery = {},
): ApiQuery {
  return organizationId ? { ...query, organization_id: organizationId } : query;
}

export function workItemClosePath(workItemId: number | string): string {
  return `/work-items/${workItemId}/close`;
}

export function workItemAssignPath(workItemId: number | string): string {
  return `/work-items/${workItemId}/assign`;
}

export function workItemSnoozePath(workItemId: number | string): string {
  return `/work-items/${workItemId}/snooze`;
}

export function workItemDetailPath(workItemId: number | string): string {
  return `/work-items/${workItemId}`;
}

export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = `${API_BASE_PATH}${normalizedPath}${toQueryString(options.query)}`;

  const response = await fetch(url, {
    method: options.method ?? "GET",
    credentials: "include",
    headers: options.body ? { "Content-Type": "application/json" } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  const contentType = response.headers.get("content-type") ?? "";
  const payload = contentType.includes("application/json") ? await response.json() : await response.text();

  if (!response.ok) {
    const message =
      typeof payload === "object" && payload && "error" in payload
        ? String((payload as { error?: string }).error)
        : `Blad API (${response.status})`;

    if (response.status === 401) {
      notifyAuthRequired();
    }

    throw new ApiError(message, response.status, payload);
  }

  return payload as T;
}

export type WorkspaceOrganization = {
  id: number;
  name: string;
  role: string;
  capabilities: string[];
  legacy_writes: boolean;
};

export const api = {
  workspaceOrganizations: () => apiRequest<WorkspaceOrganization[]>("/workspace/organizations"),
  organizationOwnership: (id: string) =>
    apiRequest<OrganizationOwnershipStatus>(`/organizations/${id}/ownership`),
  changeOrganizationOwnership: (
    id: string, action: "assign" | "offer" | "accept" | "cancel",
    body: { recipient_user_id: number } | { transfer_id: string },
  ) => apiRequest<OrganizationOwnershipStatus>(`/organizations/${id}/ownership/${action}`, { method: "POST", body }),
  provisionOrganization: (body: { name: string; initial_admin: { login: string; display_name: string; password: string } }) =>
    apiRequest<{ organization_id: number; owner_user_id: number }>("/organizations", { method: "POST", body }),
  activateOwnedOrganization: (id: string) =>
    apiRequest<unknown>(`/organizations/${id}`, { method: "PATCH", body: { is_active: true } }),
  meta: () => apiRequest<Record<string, unknown>>("/meta"),
  currentSession: () => apiRequest<CurrentSession>("/session/current"),
  login: (login: string, password: string) =>
    apiRequest<SessionUser>("/session/login", {
      method: "POST",
      body: { login, password },
    }),
  dashboard: async (query?: ApiQuery) => readDashboardSnapshot(await apiRequest<unknown>("/dashboard", { query })),
  search: (query: ApiQuery) => apiRequest<Record<string, unknown>>("/search", { query }),
  invoices: (query?: ApiQuery) => apiRequest<Record<string, unknown>>("/invoices", { query }),
  invoiceVerificationInbox: async (query?: ApiQuery) =>
    readInvoiceVerificationInbox(await apiRequest<unknown>("/invoices/verification-inbox", { query })),
  tasks: (query?: ApiQuery) => apiRequest<Record<string, unknown>>("/tasks", { query }),
  taskFocus: (query?: ApiQuery) => apiRequest<Record<string, unknown>>("/tasks/focus", { query }),
  todayTasks: (query?: ApiQuery) => apiRequest<Record<string, unknown>>("/dashboard/today/tasks", { query }),
  workItems: (query?: ApiQuery) => apiRequest<Record<string, unknown>>("/work-items", { query }),
  workItemDetail: (workItemId: number | string, query?: ApiQuery) =>
    apiRequest<Record<string, unknown>>(workItemDetailPath(workItemId), { query }),
  closeWorkItem: (workItemId: number | string, reason: string, organizationId?: string | null) =>
    apiRequest<Record<string, unknown>>(workItemClosePath(workItemId), {
      method: "POST",
      body: { reason },
      query: withOrganizationQuery(organizationId),
    }),
  assignWorkItem: (workItemId: number | string, assignedUserId: number | string, organizationId?: string | null) =>
    apiRequest<Record<string, unknown>>(workItemAssignPath(workItemId), {
      method: "POST",
      body: { assigned_user_id: Number(assignedUserId) },
      query: withOrganizationQuery(organizationId),
    }),
  snoozeWorkItem: (workItemId: number | string, mode: string, organizationId?: string | null) =>
    apiRequest<Record<string, unknown>>(workItemSnoozePath(workItemId), {
      method: "POST",
      body: { mode },
      query: withOrganizationQuery(organizationId),
    }),
  knowledgeDocuments: (query?: ApiQuery) => apiRequest<Record<string, unknown>>("/knowledge/documents", { query }),
  knowledgeDocumentDetail: (documentId: number | string, query?: ApiQuery) =>
    apiRequest<Record<string, unknown>>(`/knowledge/documents/${documentId}`, { query }),
  contractors: (query?: ApiQuery) => apiRequest<Record<string, unknown>>("/contractors", { query }),
  contractorDetail: (contractorId: number | string, query?: ApiQuery) =>
    apiRequest<Record<string, unknown>>(`/contractors/${contractorId}`, { query }),
  addContractorNote: (
    contractorId: number | string,
    noteText: string,
    organizationId?: string | null,
  ) =>
    apiRequest<Record<string, unknown>>(`/contractors/${contractorId}/notes`, {
      method: "POST",
      body: { note_text: noteText },
      query: withOrganizationQuery(organizationId),
    }),
  ledgerBalances: (query?: ApiQuery) => apiRequest<Record<string, unknown>>("/billing/ledger/balances", { query }),
  billingLedgerMatches: (query?: ApiQuery) => apiRequest<Record<string, unknown>>("/billing/ledger/matches", { query }),
  billingTransactions: (query?: ApiQuery) => apiRequest<Record<string, unknown>>("/billing/transactions", { query }),
  billingPaymentReviewStatuses: (query?: ApiQuery) =>
    apiRequest<Record<string, unknown>>("/billing/payment-review-statuses", { query }),
  billingWorkQueueEvents: (query?: ApiQuery) =>
    apiRequest<Record<string, unknown>>("/billing/work-queue/events", { query }),
  billingContactEvents: (query?: ApiQuery) =>
    apiRequest<Record<string, unknown>>("/billing/contact-events", { query }),
  billingNextStepEvents: (query?: ApiQuery) =>
    apiRequest<Record<string, unknown>>("/billing/next-step-events", { query }),
  billingActiveNextStepEvents: (query?: ApiQuery) =>
    apiRequest<Record<string, unknown>>("/billing/next-step-events/active", { query }),
  todayBilling: (query?: ApiQuery) => apiRequest<Record<string, unknown>>("/dashboard/today/billing", { query }),
  billingNextStepAttention: (query?: ApiQuery) =>
    apiRequest<Record<string, unknown>>("/billing/next-step-attention", { query }),
  internalNotifications: (query?: ApiQuery) =>
    apiRequest<Record<string, unknown>>("/internal-notifications", { query }),
  internalNotificationUnreadCount: (query?: ApiQuery) =>
    apiRequest<Record<string, unknown>>("/internal-notifications/unread-count", { query }),
  internalNotificationSchedule: (query?: ApiQuery) =>
    apiRequest<Record<string, unknown>>("/internal-notifications/schedule", { query }),
  internalNotificationScheduleRuns: (query?: ApiQuery) =>
    apiRequest<Record<string, unknown>>("/internal-notifications/schedule/runs", { query }),
  automationOperations: (query?: ApiQuery) =>
    apiRequest<Record<string, unknown>>("/automations/operations", { query }),
  automationOperationsActivity: (query?: ApiQuery) =>
    apiRequest<Record<string, unknown>>("/automations/operations/activity", { query }),
  automationOperationDetail: (automationKey: string, query?: ApiQuery) =>
    apiRequest<Record<string, unknown>>(`/automations/operations/${encodeURIComponent(automationKey)}`, { query }),
  automationCatalog: () => apiRequest<unknown>("/automations/catalog"),
  automationRules: (query?: ApiQuery) => apiRequest<unknown>("/automation/rules", { query }),
  createAutomationRule: (payload: Record<string, unknown>, organizationId?: string | null) =>
    apiRequest<unknown>("/automation/rules", {
      method: "POST",
      body: payload,
      query: withOrganizationQuery(organizationId),
    }),
  updateAutomationRule: (
    automationRuleId: number | string,
    payload: Record<string, unknown>,
    organizationId?: string | null,
  ) =>
    apiRequest<unknown>(`/automation/rules/${automationRuleId}`, {
      method: "PATCH",
      body: payload,
      query: withOrganizationQuery(organizationId),
    }),
  saveInternalNotificationSchedule: (
    payload: { enabled: boolean; local_time: string; timezone_name: string; cadence: "daily" },
    organizationId?: string | null,
  ) =>
    apiRequest<Record<string, unknown>>("/internal-notifications/schedule", {
      method: "POST",
      body: payload,
      query: withOrganizationQuery(organizationId),
    }),
  materializeInternalNotifications: (organizationId?: string | null) =>
    apiRequest<Record<string, unknown>>("/internal-notifications/materialize-attention", {
      method: "POST",
      query: withOrganizationQuery(organizationId),
    }),
  updateInternalNotificationState: (
    notificationId: number | string,
    action: "read" | "unread" | "archived",
    organizationId?: string | null,
  ) =>
    apiRequest<Record<string, unknown>>(`/internal-notifications/${notificationId}/state`, {
      method: "POST",
      body: { action },
      query: withOrganizationQuery(organizationId),
    }),
  billingPayers: (query?: ApiQuery) => apiRequest<Record<string, unknown>>("/billing/payers", { query }),
  billingPayerNotes: (payerId: number | string, query?: ApiQuery) =>
    apiRequest<Record<string, unknown>>(`/billing/payers/${payerId}/notes`, { query }),
  billingPaymentReviewStatus: (paymentId: number | string, query?: ApiQuery) =>
    apiRequest<Record<string, unknown>>(`/billing/payments/${paymentId}/review-status`, { query }),
  updateBillingPaymentReviewStatus: (
    paymentId: number | string,
    payload: { status: string; note_text?: string },
    organizationId?: string | null,
  ) =>
    apiRequest<Record<string, unknown>>(`/billing/payments/${paymentId}/review-status`, {
      method: "POST",
      body: payload,
      query: withOrganizationQuery(organizationId),
    }),
  addBillingWorkQueueEvent: (
    payload: {
      issue_key: string;
      issue_type: string;
      target_type: string;
      target_id?: number;
      action: string;
      note_text?: string;
    },
    organizationId?: string | null,
  ) =>
    apiRequest<Record<string, unknown>>("/billing/work-queue/events", {
      method: "POST",
      body: payload,
      query: withOrganizationQuery(organizationId),
    }),
  addBillingContactEvent: (
    payload: {
      payer_id: number;
      related_payment_id?: number;
      related_issue_key?: string;
      channel: string;
      contact_action: string;
      message_text?: string;
      note_text?: string;
    },
    organizationId?: string | null,
  ) =>
    apiRequest<Record<string, unknown>>("/billing/contact-events", {
      method: "POST",
      body: payload,
      query: withOrganizationQuery(organizationId),
    }),
  addBillingNextStepEvent: (
    payload: {
      parent_event_id?: number;
      target_type?: string;
      target_id?: number;
      related_issue_key?: string;
      step_type?: string;
      event_action: string;
      title?: string;
      note_text?: string;
      planned_for?: string;
    },
    organizationId?: string | null,
  ) =>
    apiRequest<Record<string, unknown>>("/billing/next-step-events", {
      method: "POST",
      body: payload,
      query: withOrganizationQuery(organizationId),
    }),
  addBillingPayerNote: (
    payerId: number | string,
    noteText: string,
    organizationId?: string | null,
  ) =>
    apiRequest<Record<string, unknown>>(`/billing/payers/${payerId}/notes`, {
      method: "POST",
      body: { note_text: noteText },
      query: withOrganizationQuery(organizationId),
    }),
  billingStudents: (query?: ApiQuery) => apiRequest<Record<string, unknown>>("/billing/students", { query }),
  billingCharges: (query?: ApiQuery) => apiRequest<Record<string, unknown>>("/billing/charges", { query }),
  chargeGenerationModels: (query: ApiQuery) => apiRequest<ChargeGenerationModel[]>("/billing/charge-generation/models", { query }),
  chargeGenerationPeriods: (query: ApiQuery) => apiRequest<string[]>("/billing/charge-generation/periods", { query }),
  chargeGenerationResult: (query: ApiQuery) => apiRequest<ChargeGenerationResult>("/billing/charge-generation/result", { query }),
  previewChargeGeneration: (body: ChargeGenerationInput, query: ApiQuery) =>
    apiRequest<ChargeGenerationPreview>("/billing/charge-generation/preview", { method: "POST", body, query }),
  confirmChargeGeneration: (body: ChargeGenerationInput & { preview_token: string }, query: ApiQuery) =>
    apiRequest<ChargeGenerationResult>("/billing/charge-generation/confirm", { method: "POST", body, query }),
  billingModelsForAdministration: (query: ApiQuery) => apiRequest<BillingEditableModel[]>("/billing/models", { query }),
  saveBillingModel: (id: number | null, body: Record<string, unknown>, query: ApiQuery) =>
    apiRequest<BillingEditableModel>(id ? `/billing/models/${id}` : "/billing/models", {
      method: id ? "PATCH" : "POST", body, query,
    }),
  organizations: () => apiRequest<Record<string, unknown>>("/organizations"),
  users: () => apiRequest<Record<string, unknown>>("/users"),
};
