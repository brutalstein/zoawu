import {
  ProviderManifestSchema,
  type AccessMode,
  type ProviderManifest,
  type Quote,
} from "@zoawu/contracts";
import { PolicyBroker, type RoutePolicyContext } from "@zoawu/core";

export type ProviderErrorKind =
  | "auth"
  | "quota"
  | "rate_limit"
  | "unsupported_input"
  | "transient"
  | "timeout_unknown"
  | "rights"
  | "invalid_output"
  | "permanent";

export class ProviderAdapterError extends Error {
  readonly kind: ProviderErrorKind;
  readonly retryable: boolean;

  constructor(kind: ProviderErrorKind, message: string, retryable = false) {
    super(message);
    this.name = "ProviderAdapterError";
    this.kind = kind;
    this.retryable = retryable;
  }
}

export interface ProviderSubmitRequest {
  projectId: string;
  taskId: string;
  idempotencyKey: string;
  capability: string;
  accessMode: AccessMode;
  params: Record<string, unknown>;
  /** JPEG pictures that the question is about. */
  pictures?: readonly Buffer[] | undefined;
  /** Hears the answer while it is still being written, as far as it is. Not every provider can. */
  heard?: (soFar: string) => void;
  /** Somebody watches it being written: rather soon than thought through to the end. */
  quick?: boolean | undefined;
  /** Hears what the question took, also when no good answer came of it. Not every provider can tell. */
  used?: ((tokens: { input: number; cached: number; output: number }) => void) | undefined;
  /** Nobody waits for the answer any more. */
  signal?: AbortSignal | undefined;
}

export interface ProviderJobHandle {
  providerJobId: string;
  status: "queued" | "running" | "succeeded" | "failed" | "canceled" | "unknown";
  actualMicros?: number;
}

export interface ProviderDownloadResult {
  bytes: Buffer;
  sha256: string;
  mimeType: string;
  extension: string;
}

export interface ProviderAdapter {
  readonly manifest: ProviderManifest;
  probe(): Promise<{ healthy: boolean; detail: string }>;
  quote(req: {
    projectId: string;
    capability: string;
    accessMode: AccessMode;
    params: Record<string, unknown>;
  }): Promise<Quote>;
  submit(req: ProviderSubmitRequest): Promise<ProviderJobHandle>;
  status(providerJobId: string): Promise<ProviderJobHandle>;
  cancel(providerJobId: string): Promise<ProviderJobHandle>;
  download(providerJobId: string): Promise<ProviderDownloadResult>;
}

/**
 * Validates provider manifests on registration and enforces policy-broker gates on routing.
 */
export class ProviderRegistry {
  private readonly adapters = new Map<string, ProviderAdapter>();
  private readonly policy: PolicyBroker;

  constructor(policy = new PolicyBroker()) {
    this.policy = policy;
  }

  register(adapter: ProviderAdapter): void {
    const validated = ProviderManifestSchema.parse(adapter.manifest);
    this.adapters.set(validated.id, adapter);
  }

  get(providerId: string): ProviderAdapter | undefined {
    return this.adapters.get(providerId);
  }

  listManifests(): ProviderManifest[] {
    return [...this.adapters.values()].map((a) => a.manifest);
  }

  async route(
    capability: string,
    ctx: RoutePolicyContext,
    projectId: string,
    params: Record<string, unknown> = {},
  ): Promise<{ adapter: ProviderAdapter; quote: Quote }> {
    const rejections: string[] = [];

    for (const adapter of this.adapters.values()) {
      if (!adapter.manifest.capabilities.includes(capability)) continue;
      try {
        const quote = await adapter.quote({
          projectId,
          capability,
          accessMode: ctx.requestedAccessMode,
          params,
        });
        this.policy.evaluateProvider(adapter.manifest, ctx, quote.max_micros);
        return { adapter, quote };
      } catch (err) {
        rejections.push(
          `${adapter.manifest.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    throw new ProviderAdapterError(
      "rights",
      `No eligible provider for capability '${capability}'. Rejections: ${rejections.join(" | ") || "none registered"}`,
      false,
    );
  }
}
