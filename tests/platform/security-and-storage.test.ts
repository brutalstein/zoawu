import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import {
  BudgetLedger,
  ContentAddressableStore,
  MIGRATIONS,
  PolicyBroker,
  PolicyViolationError,
  redactSecrets,
  SafePathBroker,
  SecurityPathError,
  WindowsDpapiVault,
  ZoawuDatabase,
  ZoawuEngine,
} from "@zoawu/core";
import { FakeProvider } from "../support/doubles.js";

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("C03 & C05: Storage, SafePathBroker (A08), DPAPI Vault, Policy (A09), Budget Ledger", () => {
  it("opens SQLite in WAL mode and runs idempotent versioned migrations", () => {
    const dir = makeTempDir("zoawu-db-");
    const dbPath = path.join(dir, "state.db");
    const zdb = new ZoawuDatabase(dbPath);
    try {
      const latest = MIGRATIONS.at(-1)!.version;
      expect(zdb.getJournalMode().toLowerCase()).toBe("wal");
      expect(zdb.migrate()).toBe(latest);
      // Re-running migrate is a safe no-op
      expect(zdb.migrate()).toBe(latest);
    } finally {
      zdb.close();
    }
  });

  it("refuses the database of a newer Zoawu, and keeps a copy before it changes an older one", () => {
    const dir = makeTempDir("zoawu-db-"), dbPath = path.join(dir, "state.db"), latest = MIGRATIONS.at(-1)!.version;
    const old = new DatabaseSync(dbPath);
    old.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)");
    old.exec(MIGRATIONS[0]!.sql);
    old.exec("INSERT INTO schema_migrations VALUES (1, 'first', 'then')");
    old.close();

    new ZoawuDatabase(dbPath).close();
    const kept = new DatabaseSync(`${dbPath}.before-${latest}.bak`);
    expect(kept.prepare("SELECT MAX(version) AS version FROM schema_migrations").get()).toEqual({ version: 1 });
    kept.close();

    const newer = new DatabaseSync(dbPath);
    newer.exec(`INSERT INTO schema_migrations VALUES (${latest + 1}, 'later', 'then')`);
    newer.close();
    expect(() => new ZoawuDatabase(dbPath)).toThrow(/newer version of Zoawu/);
    // Nothing holds the file after the refusal.
    rmSync(dbPath);

    new ZoawuDatabase(path.join(dir, "new.db")).close();
    expect(readdirSync(dir).filter((file) => file.startsWith("new.db.before"))).toEqual([]);
  });

  it("stores and verifies SHA-256 artifacts and detects corruption", () => {
    const dir = makeTempDir("zoawu-cas-");
    const store = new ContentAddressableStore(dir);
    const stored = store.put("hello zoawu");
    expect(store.has(stored.sha256)).toBe(true);
    expect(store.get(stored.sha256).toString("utf8")).toBe("hello zoawu");

    // Tamper on disk and ensure checksum mismatch throws
    writeFileSync(stored.path, "tampered bytes");
    expect(() => store.get(stored.sha256)).toThrow(/checksum mismatch/i);
    expect(store.delete(stored.sha256)).toBe(true);
    expect(store.has(stored.sha256)).toBe(false);
  });

  it("blocks path traversal, absolute escapes, reserved secrets, symlinks/junctions, and zip-bombs (A08)", () => {
    const root = makeTempDir("zoawu-root-");
    const outside = makeTempDir("zoawu-outside-");
    const broker = new SafePathBroker(root);

    // Valid relative path succeeds
    const ok = broker.resolveRelative("Assets/Props/door.glb");
    expect(ok.startsWith(broker.canonicalRoot)).toBe(true);

    // Negative traversal cases
    expect(() => broker.resolveRelative("../escape.txt")).toThrow(SecurityPathError);
    expect(() => broker.resolveRelative("Assets/../../escape.txt")).toThrow(SecurityPathError);
    expect(() => broker.resolveRelative("C:\\Windows\\System32\\cmd.exe")).toThrow(SecurityPathError);
    expect(() => broker.resolveRelative("/etc/passwd")).toThrow(SecurityPathError);
    expect(() => broker.resolveRelative("\\\\server\\share\\file")).toThrow(SecurityPathError);
    expect(() => broker.resolveRelative("Assets/door\0.glb")).toThrow(SecurityPathError);
    expect(() => broker.resolveRelative(".zoawu-secrets/key.json")).toThrow(SecurityPathError);
    expect(() => broker.resolveRelative("sub/.env")).toThrow(SecurityPathError);
    if (process.platform === "win32") {
      expect(() => broker.resolveRelative("sub/has-space.txt ")).toThrow(SecurityPathError);
      expect(() => broker.resolveRelative("sub/file:stream")).toThrow(SecurityPathError);
    }

    // Junction/symlink escape test (Windows supports directory junctions without admin!)
    const linkPath = path.join(root, "escape-link");
    symlinkSync(outside, linkPath, process.platform === "win32" ? "junction" : "dir");
    expect(() => broker.resolveRelative("escape-link/secret.txt")).toThrow(/escapes project root/i);

    // Archive zip-slip & zip-bomb rejection
    expect(() =>
      broker.validateArchiveEntries([{ entryPath: "../../evil.dll", uncompressedBytes: 100 }]),
    ).toThrow(SecurityPathError);
    expect(() =>
      broker.validateArchiveEntries([
        { entryPath: "ok.glb", uncompressedBytes: 100, isSymlink: true },
      ]),
    ).toThrow(SecurityPathError);
    expect(() =>
      broker.validateArchiveEntries([
        { entryPath: "huge.glb", uncompressedBytes: 500 * 1024 * 1024 },
      ]),
    ).toThrow(SecurityPathError);
  });

  it("protects secrets via real Windows DPAPI CurrentUser vault and redacts leaks", () => {
    if (process.platform === "win32") {
      const dir = makeTempDir("zoawu-dpapi-");
      const vault = new WindowsDpapiVault(dir);
      const secretVal = "sk-zoawu-live-test-secret-987654321";
      vault.set("provider.test_api_key", secretVal);
      expect(vault.get("provider.test_api_key")).toBe(secretVal);
      expect(vault.listKeys()).toContain("provider.test_api_key");
      expect(vault.delete("provider.test_api_key")).toBe(true);
      expect(vault.get("provider.test_api_key")).toBeUndefined();
    }

    const rawLog =
      "Authorization: Bearer abcdef1234567890 key=sk-abcdef1234567890 url=https://x.test?sig=secretSig123 custom=myPrivateToken";
    const safe = redactSecrets(rawLog, ["myPrivateToken"]);
    expect(safe).not.toContain("abcdef1234567890");
    expect(safe).not.toContain("secretSig123");
    expect(safe).not.toContain("myPrivateToken");
  });

  it.each([NaN, 0.5])("rejects invalid archive entry sizes (%s)", (uncompressedBytes) => {
    const broker = new SafePathBroker(makeTempDir("zoawu-archive-"));
    expect(() => broker.validateArchiveEntries([{ entryPath: "item.bin", uncompressedBytes }])).toThrow(SecurityPathError);
  });

  it.runIf(process.platform === "win32")("uses the on-disk spelling of existing Windows path segments", () => {
    const broker = new SafePathBroker(makeTempDir("zoawu-canonical-"));
    mkdirSync(path.join(broker.canonicalRoot, "Assets"));
    expect(broker.resolveRelative("assets/new.glb")).toBe(path.join(broker.canonicalRoot, "Assets", "new.glb"));
  });

  it("enforces deny-by-default rights, offline isolation, and no silent paid fallback (A09)", () => {
    const policy = new PolicyBroker();
    const localMock = new FakeProvider({ id: "local.ok", accessModes: ["LOCAL"] });
    const remoteByok = new FakeProvider({
      id: "remote.byok",
      accessModes: ["BYOK"],
      unitCostMicros: 500_000,
    });
    const polyformProvider = new FakeProvider({
      id: "bad.polyform",
      accessModes: ["LOCAL"],
      manifestOverrides: {
        rights: {
          code_license: "polyform_shield",
          output_license: "cc0",
          commercial_use: "allowed",
          attribution_required: false,
          managed_resale: "disallowed",
        },
      },
    });
    const nonCommercial = new FakeProvider({
      id: "bad.noncomm",
      accessModes: ["LOCAL"],
      manifestOverrides: {
        rights: {
          code_license: "mit",
          output_license: "non_commercial",
          commercial_use: "disallowed",
          attribution_required: true,
          managed_resale: "disallowed",
        },
      },
    });

    // Local allowed in offline local-only mode
    expect(
      policy.evaluateProvider(
        localMock.manifest,
        {
          projectPrivacy: "local-only",
          offlineMode: true,
          requestedAccessMode: "LOCAL",
          requireCommercialRights: true,
          cloudConsentGranted: false,
          allowPaidFallback: false,
          maxCostMicros: 0,
        },
        0,
      ).allowed,
    ).toBe(true);

    // Remote BYOK rejected in offline local-only mode
    expect(() =>
      policy.evaluateProvider(
        remoteByok.manifest,
        {
          projectPrivacy: "local-only",
          offlineMode: true,
          requestedAccessMode: "BYOK",
          requireCommercialRights: true,
          cloudConsentGranted: true,
          allowPaidFallback: false,
          maxCostMicros: 1_000_000,
        },
        500_000,
      ),
    ).toThrow(PolicyViolationError);

    // PolyForm Shield component blocked unconditionally
    expect(() =>
      policy.evaluateProvider(
        polyformProvider.manifest,
        {
          projectPrivacy: "local-only",
          offlineMode: true,
          requestedAccessMode: "LOCAL",
          requireCommercialRights: true,
          cloudConsentGranted: false,
          allowPaidFallback: false,
          maxCostMicros: 0,
        },
        0,
      ),
    ).toThrow(/excluded by policy/i);

    // Non-commercial output blocked for commercial release
    expect(() =>
      policy.evaluateProvider(
        nonCommercial.manifest,
        {
          projectPrivacy: "local-only",
          offlineMode: true,
          requestedAccessMode: "LOCAL",
          requireCommercialRights: true,
          cloudConsentGranted: false,
          allowPaidFallback: false,
          maxCostMicros: 0,
        },
        0,
      ),
    ).toThrow(/blocks commercial release/i);

    // Silent fallback from LOCAL to BYOK rejected
    expect(() =>
      policy.evaluateProvider(
        remoteByok.manifest,
        {
          projectPrivacy: "hybrid-consent",
          offlineMode: false,
          requestedAccessMode: "LOCAL",
          requireCommercialRights: true,
          cloudConsentGranted: true,
          allowPaidFallback: false,
          maxCostMicros: 1_000_000,
        },
        500_000,
      ),
    ).toThrow(/silent fallback denied/i);
  });

  it("enforces idempotent integer-micros reservations and settlements without double-charging", () => {
    const dir = makeTempDir("zoawu-ledger-");
    const projRoot = path.join(dir, "game");
    mkdirSync(projRoot, { recursive: true });
    const engine = new ZoawuEngine({
      dbPath: path.join(dir, "zoawu.db"),
      artifactsDir: path.join(dir, "artifacts"),
    });
    try {
      const proj = engine.createProject({
        name: "Budget Test",
        root_path: projRoot,
        engine: { id: "unreal", version: "5.6" },
        target: { platform: "windows-x64", resolution: [1920, 1080], fps_goal: 60 },
        privacy: "local-only",
        budget: { currency: "USD", max_micros: 1_000_000 }, // $1.00
      });

      const ledger: BudgetLedger = engine.ledger;
      const r1 = ledger.reserve({
        projectId: proj.project_id,
        taskId: "t1",
        idempotencyKey: "k-t1",
        amountMicros: 600_000,
      });
      // Duplicate reserve with same idempotencyKey returns existing, does NOT reserve twice!
      const r1Dup = ledger.reserve({
        projectId: proj.project_id,
        taskId: "t1",
        idempotencyKey: "k-t1",
        amountMicros: 600_000,
      });
      expect(r1Dup.reservation_id).toBe(r1.reservation_id);
      for (const [taskId, amountMicros] of [["t2", 600_000], ["t1", 600_001]] as const) {
        expect.soft(() => ledger.reserve({ projectId: proj.project_id, taskId, idempotencyKey: "k-t1", amountMicros })).toThrow(PolicyViolationError);
      }
      expect(ledger.getSummary(proj.project_id).available_micros).toBe(400_000);

      // Exceeding remaining budget fails
      expect(() =>
        ledger.reserve({
          projectId: proj.project_id,
          taskId: "t2",
          idempotencyKey: "k-t2",
          amountMicros: 500_000,
        }),
      ).toThrow(PolicyViolationError);

      // Partial settlement releases unused excess
      const settled = ledger.settle(r1.reservation_id, 350_000);
      expect(settled.settled_micros).toBe(350_000);
      expect(settled.refunded_micros).toBe(250_000);
      // Duplicate settle is idempotent (no double-charge)
      const settledAgain = ledger.settle(r1.reservation_id, 350_000);
      expect(settledAgain.settled_micros).toBe(350_000);

      const summary = ledger.getSummary(proj.project_id);
      expect(summary.settled_micros).toBe(350_000);
      expect(summary.reserved_micros).toBe(0);
      expect(summary.available_micros).toBe(650_000);
    } finally {
      engine.close();
    }
  });
});
