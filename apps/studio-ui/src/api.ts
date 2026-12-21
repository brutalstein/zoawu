declare global {
  interface Window {
    __ZOAWU_BOOTSTRAP__?: { token?: string };
  }
}

export interface ProjectSummary {
  project_id: string;
  name: string;
  revision: number;
  engine: { id: string; version: string };
  privacy: string;
  budget: { currency: string; max_micros: number };
  gdd_revision: number;
}

export interface BudgetSummary {
  currency: string;
  max_micros: number;
  reserved_micros: number;
  settled_micros: number;
  available_micros: number;
}

export interface TaskItem {
  task_id: string;
  capability: string;
  state: string;
  attempt: number;
  stale: boolean;
  depends_on: string[];
  payload: Record<string, unknown>;
  error_message: string | null;
}

export interface AssetItem {
  asset_id: string;
  revision: number;
  semantic_role: string;
  processed_hash: string;
  local_relative_path: string;
  native_reference?: string;
  provenance: {
    provider_id: string;
    access_mode: string;
    license_classification: string;
    commercial_use: string;
  };
  quality_metrics: {
    triangle_count: number;
    mesh_count: number;
    material_count: number;
  };
}

export interface ProviderItem {
  id: string;
  provider: string;
  status: string;
  capabilities: string[];
  access_modes: string[];
  rights: {
    code_license: string;
    output_license: string;
    commercial_use: string;
  };
}

export interface DoctorCheck {
  id: string;
  category: string;
  status: "ok" | "warn" | "missing" | "blocked";
  summary: string;
  detail?: string;
}

export interface DoctorData {
  platform: string;
  arch: string;
  node_version: string;
  offline_ready: boolean;
  checks: DoctorCheck[];
}

export interface JobEventItem {
  cursor: number;
  project_id: string;
  task_id: string | null;
  event_type: string;
  payload: Record<string, unknown>;
  created_at: string;
}

function getToken(): string {
  return window.__ZOAWU_BOOTSTRAP__?.token ?? "";
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      authorization: `Bearer ${getToken()}`,
      "content-type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const data = (await res.json()) as T & { error?: { message?: string } };
  if (!res.ok) {
    throw new Error(data.error?.message ?? `Request failed (${res.status})`);
  }
  return data;
}

export const studioApi = {
  doctor: () => request<DoctorData>("/v1/doctor"),
  listProjects: () => request<{ projects: ProjectSummary[] }>("/v1/projects"),
  getProject: (id: string) =>
    request<{ project: ProjectSummary; budget: BudgetSummary; gdd: Record<string, unknown> | null }>(
      `/v1/projects/${encodeURIComponent(id)}`,
    ),
  createProject: (input: { name: string; root_path: string; engine_id: string; max_micros: number }) =>
    request<{ project: ProjectSummary }>("/v1/projects/create", {
      method: "POST",
      body: JSON.stringify({
        name: input.name,
        root_path: input.root_path,
        engine: { id: input.engine_id, version: "probe-required" },
        privacy: "local-only",
        budget: { currency: "USD", max_micros: input.max_micros },
      }),
    }),
  listTasks: (projectId: string) =>
    request<{ tasks: TaskItem[] }>(`/v1/projects/${encodeURIComponent(projectId)}/tasks`),
  planSignalBelow: (projectId: string) =>
    request<{ gdd_revision: number; tasks: TaskItem[] }>(
      `/v1/projects/${encodeURIComponent(projectId)}/plan-signal-below`,
      { method: "POST" },
    ),
  runOnce: (projectId: string) =>
    request<{ executed: boolean; task: TaskItem | null }>(
      `/v1/projects/${encodeURIComponent(projectId)}/run-once`,
      { method: "POST" },
    ),
  runAll: (projectId: string) =>
    request<{ executed: Array<{ task_id: string; state: string }> }>(
      `/v1/projects/${encodeURIComponent(projectId)}/run-all`,
      { method: "POST" },
    ),
  approveTask: (projectId: string, taskId: string) =>
    request<{ approval: Record<string, unknown> }>("/v1/approvals", {
      method: "POST",
      body: JSON.stringify({
        project_id: projectId,
        task_id: taskId,
        scope: "publish",
        max_cost_micros: 0,
        decision: "APPROVED",
        actor: "local-operator",
        reason: "Approved via Zoawu Studio UI",
      }),
    }),
  cancelTask: (taskId: string) =>
    request<{ task: TaskItem }>(`/v1/tasks/${encodeURIComponent(taskId)}/cancel`, {
      method: "POST",
    }),
  recoverLeases: () => request<{ recovered: TaskItem[] }>("/v1/recover", { method: "POST" }),
  listAssets: (projectId: string) =>
    request<{ assets: AssetItem[] }>(`/v1/assets/${encodeURIComponent(projectId)}/revisions`),
  listProviders: () => request<{ providers: ProviderItem[] }>("/v1/providers/capabilities"),
  listEvents: (after: number, projectId?: string) =>
    request<{ events: JobEventItem[] }>(
      `/v1/events?after=${after}${projectId ? `&project_id=${encodeURIComponent(projectId)}` : ""}`,
    ),
  exportAudit: (projectId: string) =>
    request<{ release_rights_passed: boolean; rights_blockers: string[]; assets: unknown[]; evidence: unknown[] }>(
      `/v1/projects/${encodeURIComponent(projectId)}/export`,
      { method: "POST" },
    ),
};

export function formatMicros(micros: number): string {
  return `$${(micros / 1_000_000).toFixed(2)}`;
}
