# Hosted service, credits, subscriptions and economics

## Commercial design

Open community core: $0 software, local AI and BYOK/authorized local agents, native projects, local workflows. Optional hosted subscription: convenience, sync, collaboration, premium templates, support and managed gateway access. Proposed pricing hypotheses (not market-validated): Creator $19/mo, Professional $49/mo, Studio $99+/mo; credits separate or explicit included allotment. Do not promise unlimited expensive generations. No charge for local jobs by default. Providers directly bill BYOK; platform should not double-charge.

## Backend

Next.js web, one control-plane backend (FastAPI or NestJS), PostgreSQL, optional S3-compatible storage, queue/durable workflow, managed provider gateway. Identity via chosen provider (Supabase Auth or Keycloak candidate), MFA, scoped service accounts. Local daemon pairs via short-lived code and device key, outbound encrypted channel, heartbeat/revocation. Web metadata only by default; source project/large outputs remain local. Optional upload/sync explicit, resumable and hash-verified; quota and deletion controls.

Tables: users, tenants, memberships, projects, nodes, device_keys, tasks, approvals, provider_accounts (secret handles), SKU_prices (version), quotes, reservations, immutable ledger_entries, usage_events, provider_jobs, invoices, payments, refunds, webhook_events, audit_events. RLS or equivalent enforced per tenant. Use provider-managed checkout (e.g. Stripe/Paddle/Lemon Squeezy candidates; Türkiye incorporation, availability and tax/payment constraints require separate verification). Do not store raw card data. Treat merchant of record, VAT, refunds, chargebacks, currency and regional consumer rules as launch prerequisites.

## Credits accounting

Credits are a product usage unit with explicit USD or local-currency conversion and expiration/refund rules; never imply investment or cash account. Use integer micro-units/fixed decimals. Quote = provider rate * quantity + approved markup/service component + applicable fees; expose maximum and estimate. At submit, atomic reservation based on maximum worst-case including retries; reject insufficient balance. Provider job ID and idempotency key persisted before retry. On completion, settle actual usage and release rest. Failed job charges depend on provider bill and disclosed policy; reconcile uncertainty, do not double-charge. Cancel and refund are explicit states.

Ledger entries immutable and balanced; adjustments compensating entries. Webhook uniqueness and signature verification, payment settlement before credit grant, chargeback freeze/review. Reconcile provider invoices and job IDs; alert on mismatches. Budget caps per job/project/day/month; explicit approval for quote changes. Version prices and validate currency. Prevent negative balance, integer overflow, race conditions, replay and cross-tenant credit use.

## Unit economics (illustrative)

1000 customers * ($19 subscription + $30 credit sales) = $49,000 monthly revenue. Assuming 30% gross margin on credit sales, provider cost $21,000. Other expense example $3,000 -> $25,000 contribution before any excluded salaries, taxes, payment fees, refunds, acquisition/support. Not net profit forecast. At scale model support/storage/monitoring and free users. Stress test provider price rise, failed jobs, churn, chargebacks, promo abuse and low usage. Managed credits require explicit provider contracts allowing onward commercial service. Do not arbitrage consumer subscription quotas.

## Operational controls

Feature flags and adapter kill switch, user-visible provider status, circuit breakers, budget and abuse limits, cost reconciliation, invoice exports. Verify region and currency before selling. No card, bank or API credentials committed to Git. Start with sandbox checkout, test duplicate webhook, concurrent spend, failed generation, partial settlement, chargeback and export/delete.
