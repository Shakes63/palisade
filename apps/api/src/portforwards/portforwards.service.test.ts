import { describe, expect, it, vi } from "vitest";
import { PortForwardsService } from "./portforwards.service";
import type { RouterClient, RouterRule } from "./router";
import { MikrotikClient } from "./mikrotik.client";

/** An in-memory router: rules live in an array and every write is recorded. */
function fakeRouter(initial: RouterRule[], targetIp = "10.0.0.5", kind: RouterClient["kind"] = "unifi") {
  const rules = [...initial];
  const calls: string[] = [];
  let seq = 100;
  const client: RouterClient = {
    kind,
    host: "10.0.0.1",
    targetIp,
    cacheKey: `${kind}:10.0.0.1`,
    list: async () => rules.map((r) => ({ ...r })),
    wanIp: async () => "203.0.113.9",
    describe: async () => `${rules.length} rules`,
    create: async (f, description) => {
      calls.push(`create ${f.port}/${f.proto}`);
      rules.push({
        id: String(seq++),
        name: description,
        proto: f.proto,
        ports: String(f.port),
        target: targetIp,
        enabled: true,
      });
    },
    retarget: async (rule) => {
      calls.push(`retarget ${rule.id}`);
      rules.find((r) => r.id === rule.id)!.target = targetIp;
    },
    setEnabled: async (rule, enabled) => {
      calls.push(`setEnabled ${rule.id} ${enabled}`);
      rules.find((r) => r.id === rule.id)!.enabled = enabled;
    },
    remove: async (doomed) => {
      for (const d of doomed) {
        calls.push(`remove ${d.id}`);
        rules.splice(rules.findIndex((r) => r.id === d.id), 1);
      }
    },
    commit: async () => {
      calls.push("commit");
    },
    probeWrite: async () => {
      calls.push("probeWrite");
    },
  };
  return { client, calls, rules };
}

/** Valheim: 2456/udp game, 2457/udp query, 2458/udp crossplay. */
const valheim = {
  id: "srv1",
  name: "Vikings",
  game: "VALHEIM",
  gamePort: 2456,
  rawSocketPort: 2458,
  queryPort: 2457,
  rconPort: 0,
};

function service(router: ReturnType<typeof fakeRouter> | null, others: (typeof valheim)[] = []) {
  const prisma = { server: { findUnique: vi.fn(async () => valheim), findMany: vi.fn(async () => others) } };
  const settings = { get: vi.fn(async (key: string) => (key === "port_forward_router" ? "unifi" : null)) };
  const svc = new PortForwardsService(prisma as never, settings as never);
  // Bypass settings → client construction; the fake stands in for a real router.
  (svc as unknown as { client: () => Promise<RouterClient | null> }).client = async () => router?.client ?? null;
  return svc;
}

describe("PortForwardsService", () => {
  it("reports unconfigured without touching the router", async () => {
    const view = await service(null).status("srv1");
    expect(view.configured).toBe(false);
    expect(view.router).toBe("unifi");
    expect(view.forwards.map((f) => f.state)).toEqual(["missing", "missing", "missing"]);
  });

  it("classifies ok / disabled / mismatched / conflict / missing, seeing through tcp+udp and range rules", async () => {
    const router = fakeRouter([
      { id: "a", name: "Palisade - x", proto: "both", ports: "2456", target: "10.0.0.5", enabled: true }, // ok via tcp_udp
      { id: "b", name: "Palisade - x", proto: "udp", ports: "2457-2460", target: "10.0.0.9", enabled: true }, // conflict via range
    ]);
    const view = await service(router).status("srv1");
    expect(view.wanIp).toBe("203.0.113.9");
    expect(view.forwards.map((f) => [f.port, f.state, f.ruleId, f.actualTarget ?? null])).toEqual([
      [2456, "ok", "a", null],
      [2457, "conflict", "b", "10.0.0.9"],
      [2458, "conflict", "b", "10.0.0.9"],
    ]);
  });

  it("prefers a rule already pointing at the target, then a dedicated single-port rule", async () => {
    const router = fakeRouter([
      { id: "shared", name: "Palisade - x", proto: "udp", ports: "2456,2457,2458", target: "10.0.0.9", enabled: true },
      { id: "mine", name: "Palisade - x", proto: "udp", ports: "2456", target: "10.0.0.5", enabled: false },
      { id: "single", name: "Palisade - x", proto: "udp", ports: "2457", target: "10.0.0.7", enabled: true },
    ]);
    const view = await service(router).status("srv1");
    expect(view.forwards.map((f) => [f.port, f.state, f.ruleId])).toEqual([
      [2456, "disabled", "mine"],
      [2457, "mismatched", "single"],
      [2458, "conflict", "shared"],
    ]);
  });

  it("flags a hand-made rule occupying a port as a conflict and never re-points it", async () => {
    const router = fakeRouter([
      { id: "h", name: "Plex", proto: "udp", ports: "2457", target: "10.0.0.9", enabled: true },
    ]);
    const svc = service(router);
    const view = await svc.status("srv1");
    const f = view.forwards.find((x) => x.port === 2457)!;
    expect(f).toMatchObject({ state: "conflict", actualName: "Plex", actualTarget: "10.0.0.9", actualSpec: "2457" });
    // Fix creates the genuinely-missing ports and leaves the conflict for a Replace.
    await svc.apply("srv1");
    expect(router.calls).toEqual(["create 2456/udp", "create 2458/udp", "commit"]);
    expect(router.rules.find((r) => r.id === "h")?.target).toBe("10.0.0.9");
  });

  it("replace disables the occupying rule and creates a dedicated Palisade one", async () => {
    const router = fakeRouter([
      { id: "h", name: "Plex", proto: "udp", ports: "2457", target: "10.0.0.9", enabled: true },
    ]);
    const view = await service(router).replace("srv1", 2457, "udp");
    expect(router.calls).toEqual(["setEnabled h false", "create 2457/udp", "commit"]);
    expect(router.rules.find((r) => r.id === "h")?.enabled).toBe(false);
    const f = view.forwards.find((x) => x.port === 2457);
    expect(f).toMatchObject({ state: "ok", actualTarget: undefined, actualName: undefined });
    expect(router.rules.find((r) => r.ports === "2457" && r.name.startsWith("Palisade"))!.target).toBe("10.0.0.5");
  });

  it("replace re-enables the old rule if creating the replacement fails", async () => {
    const router = fakeRouter([
      { id: "h", name: "Plex", proto: "udp", ports: "2457", target: "10.0.0.9", enabled: true },
    ]);
    router.client.create = async () => {
      throw new Error("400 input does not match any value of interface");
    };
    await expect(service(router).replace("srv1", 2457, "udp")).rejects.toThrow(/input does not match/);
    expect(router.calls).toEqual(["setEnabled h false", "setEnabled h true"]);
    expect(router.rules.find((r) => r.id === "h")?.enabled).toBe(true);
    expect(router.rules.some((r) => r.name.startsWith("Palisade") && r.ports === "2457")).toBe(false);
  });

  it("replace rejects a port that isn't conflicting, or isn't ours", async () => {
    const router = fakeRouter([
      { id: "ok", name: "Palisade - x", proto: "udp", ports: "2457", target: "10.0.0.5", enabled: true },
    ]);
    await expect(service(router).replace("srv1", 2457, "udp")).rejects.toThrow(/no conflicting rule/);
    await expect(service(router).replace("srv1", 9999, "udp")).rejects.toThrow(/isn't one of this server's forwards/);
  });

  it("treats a disabled rule it didn't create as missing, so Fix creates a dedicated one", async () => {
    const router = fakeRouter([
      { id: "h", name: "Plex", proto: "udp", ports: "2457", target: "10.0.0.9", enabled: false },
    ]);
    const svc = service(router);
    const f = (await svc.status("srv1")).forwards.find((x) => x.port === 2457)!;
    expect(f).toMatchObject({ state: "missing", ruleId: null });
    await svc.apply("srv1");
    expect(router.calls).toEqual(["create 2456/udp", "create 2457/udp", "create 2458/udp", "commit"]);
  });

  it("replace on one port of a shared range leaves the rest fixable, not stranded", async () => {
    const router = fakeRouter([
      { id: "r", name: "Old range", proto: "udp", ports: "2456-2458", target: "10.0.0.9", enabled: true },
    ]);
    const svc = service(router);
    const after = await svc.replace("srv1", 2456, "udp");
    expect(after.forwards.map((f) => [f.port, f.state])).toEqual([
      [2456, "ok"],
      [2457, "missing"],
      [2458, "missing"],
    ]);
    await svc.apply("srv1");
    expect(router.calls).toEqual([
      "setEnabled r false",
      "create 2456/udp",
      "commit",
      "create 2457/udp",
      "create 2458/udp",
      "commit",
    ]);
  });

  it("doesn't create duplicates behind a disabled rule that points at the target", async () => {
    const router = fakeRouter([
      { id: "old", name: "old manual", proto: "udp", ports: "2456", target: "10.0.0.5", enabled: false },
    ]);
    const svc = service(router);
    await svc.apply("srv1");
    const afterFirst = [...router.calls];
    await svc.apply("srv1"); // nothing left to do, and no duplicate
    expect(router.calls).toEqual(afterFirst);
    expect(router.rules.filter((r) => r.ports === "2456" && r.name.startsWith("Palisade"))).toHaveLength(1);
    expect((await svc.status("srv1")).forwards.find((f) => f.port === 2456)?.state).toBe("ok");
  });

  it("apply creates missing rules, re-targets mismatched ones, leaves disabled alone, commits once", async () => {
    const router = fakeRouter([
      { id: "b", name: "Palisade - x", proto: "udp", ports: "2457", target: "10.0.0.9", enabled: true },
      { id: "c", name: "Palisade - x", proto: "udp", ports: "2458", target: "10.0.0.5", enabled: false },
    ]);
    const view = await service(router).apply("srv1");
    expect(router.calls).toEqual(["create 2456/udp", "retarget b", "commit"]);
    expect(view.forwards.map((f) => f.state)).toEqual(["ok", "ok", "disabled"]);
  });

  it("apply rejects when the router accepts a write but the forward still isn't there", async () => {
    const router = fakeRouter([
      { id: "b", name: "Palisade - x", proto: "udp", ports: "2457", target: "10.0.0.9", enabled: true },
    ]);
    router.client.create = async () => {}; // 200 OK, nothing created — a read-only key
    router.client.retarget = async () => {};
    await expect(service(router).apply("srv1")).rejects.toThrow(
      /UniFi accepted the change but 2456\/udp, 2457\/udp, 2458\/udp still aren't forwarded/,
    );
  });

  it("preview reports the creates and retargets apply would make, without writing", async () => {
    const router = fakeRouter([
      { id: "b", name: "Palisade - x", proto: "udp", ports: "2457", target: "10.0.0.9", enabled: true },
      { id: "c", name: "Palisade - x", proto: "udp", ports: "2458", target: "10.0.0.5", enabled: false },
    ]);
    const plan = await service(router).preview("srv1");
    expect(router.calls).toEqual([]); // read-only: nothing written
    expect(plan.changes).toEqual([
      {
        port: 2456,
        proto: "udp",
        label: "game",
        action: "create",
        from: null,
        to: "10.0.0.5",
        name: "Palisade - Valheim - Vikings - game",
      },
      {
        port: 2457,
        proto: "udp",
        label: "query (server browser)",
        action: "retarget",
        from: "10.0.0.9",
        to: "10.0.0.5",
        name: "Palisade - Valheim - Vikings - query (server browser)",
      },
    ]);
  });

  it("preview is empty and read-only without a configured router", async () => {
    expect(await service(null).preview("srv1")).toMatchObject({ configured: false, changes: [] });
  });

  it("apply is a no-op (no commit) when everything is already forwarded", async () => {
    const router = fakeRouter([
      { id: "a", name: "Palisade - x", proto: "udp", ports: "2456", target: "10.0.0.5", enabled: true },
      { id: "b", name: "Palisade - x", proto: "udp", ports: "2457", target: "10.0.0.5", enabled: true },
      { id: "c", name: "Palisade - x", proto: "udp", ports: "2458", target: "10.0.0.5", enabled: true },
    ]);
    await service(router).apply("srv1");
    expect(router.calls).toEqual([]);
  });

  it("testConnection probes writes on pfSense and reports a probe failure", async () => {
    const router = fakeRouter([], "10.0.0.5", "pfsense");
    const ok = await service(router).testConnection();
    expect(ok.ok).toBe(true);
    expect(ok.message).toMatch(/Read and write access OK/);
    expect(router.calls).toEqual(["probeWrite"]);
    router.client.probeWrite = async () => {
      throw new Error("403 forbidden");
    };
    const bad = await service(router).testConnection();
    expect(bad.ok).toBe(false);
    expect(bad.message).toMatch(/Connected to 10.0.0.1.*cannot write rules: 403 forbidden/);
  });

  it("builds a MikroTik client from saved settings and reads it read-only", async () => {
    const saved: Record<string, string> = {
      port_forward_router: "mikrotik",
      mikrotik_host: "10.0.0.1",
      mikrotik_user: "palisade",
      mikrotik_password: "secret",
      mikrotik_target_ip: "10.0.0.5",
      mikrotik_wan_interface: "ether1",
    };
    const settings = { get: vi.fn(async (key: string) => saved[key] ?? null) };
    const svc = new PortForwardsService({ server: {} } as never, settings as never);
    let seen: { host?: string; targetIp?: string } = {};
    const describe = vi.spyOn(MikrotikClient.prototype, "describe").mockImplementation(function (
      this: MikrotikClient,
    ) {
      seen = { host: this.host, targetIp: this.targetIp };
      return Promise.resolve("2 dstnat rules (RouterOS 7.15)");
    });
    const wanIp = vi.spyOn(MikrotikClient.prototype, "wanIp").mockResolvedValue("203.0.113.9");
    try {
      const res = await svc.testConnection();
      expect(res.ok).toBe(true);
      expect(res.message).toMatch(/RouterOS 7\.15/);
      expect(res.message).toMatch(/Read access only/);
      expect(seen).toEqual({ host: "10.0.0.1", targetIp: "10.0.0.5" });
    } finally {
      describe.mockRestore();
      wanIp.mockRestore();
    }
  });

  it("treats a missing MikroTik password as unconfigured", async () => {
    const saved: Record<string, string> = {
      port_forward_router: "mikrotik",
      mikrotik_host: "10.0.0.1",
      mikrotik_user: "palisade",
      mikrotik_target_ip: "10.0.0.5",
    };
    const settings = { get: vi.fn(async (key: string) => saved[key] ?? null) };
    const svc = new PortForwardsService({ server: {} } as never, settings as never);
    const res = await svc.testConnection();
    expect(res.ok).toBe(false);
    expect(res.message).toMatch(/Fill in the MikroTik RouterOS host, user and password, and target IP/);
  });

  it("testConnection on UniFi never writes; testWriteAccess does", async () => {
    const router = fakeRouter([]);
    const res = await service(router).testConnection();
    expect(res.ok).toBe(true);
    expect(res.message).toMatch(/Read access only/);
    expect(router.calls).toEqual([]);
    const write = await service(router).testWriteAccess();
    expect(write.ok).toBe(true);
    expect(router.calls).toEqual(["probeWrite"]);
    router.client.probeWrite = async () => {
      throw new Error("returned no id");
    };
    const bad = await service(router).testWriteAccess();
    expect(bad).toEqual({ ok: false, message: "UniFi write test failed: returned no id" });
  });

  it("setEnabled toggles the matched rule and rejects ports outside the spec", async () => {
    const router = fakeRouter([{ id: "a", name: "Palisade - x", proto: "udp", ports: "2456", target: "10.0.0.5", enabled: true }]);
    const svc = service(router);
    const view = await svc.setEnabled("srv1", 2456, "udp", false);
    expect(router.calls).toEqual(["setEnabled a false", "commit"]);
    expect(view.forwards[0]?.state).toBe("disabled");
    await expect(svc.setEnabled("srv1", 9999, "udp", true)).rejects.toThrow(/isn't one of this server's forwards/);
    await expect(svc.setEnabled("srv1", 2457, "udp", true)).rejects.toThrow(/No rule exists/);
  });

  it("remove deletes one forward, or every rule behind the server — a shared rule only once", async () => {
    const router = fakeRouter([
      { id: "a", name: "Palisade - x", proto: "udp", ports: "2456", target: "10.0.0.5", enabled: true },
      { id: "shared", name: "Palisade - x", proto: "udp", ports: "2457,2458", target: "10.0.0.5", enabled: true },
    ]);
    const svc = service(router);
    await svc.remove("srv1", 2456, "udp");
    expect(router.calls).toEqual(["remove a", "commit"]);
    router.calls.length = 0;
    await svc.remove("srv1");
    expect(router.calls).toEqual(["remove shared", "commit"]);
    expect(router.rules).toEqual([]);
    await expect(svc.remove("srv1", 2456, "udp")).rejects.toThrow(/No rule exists/);
  });

  it("names new rules Palisade - <Game> - <server> - <port label>", async () => {
    const router = fakeRouter([]);
    await service(router).apply("srv1");
    expect(router.rules.map((r) => r.name)).toEqual([
      "Palisade - Valheim - Vikings - game",
      "Palisade - Valheim - Vikings - query (server browser)",
      "Palisade - Valheim - Vikings - crossplay",
    ]);
  });

  describe("removeForServer", () => {
    it("removes the Palisade-made rules pointing at the target and commits once", async () => {
      const router = fakeRouter([
        { id: "a", name: "Palisade - Valheim - Vikings - game", proto: "udp", ports: "2456", target: "10.0.0.5", enabled: true },
        { id: "b", name: "ASM Vikings — query", proto: "udp", ports: "2457", target: "10.0.0.5", enabled: false },
        { id: "c", name: "Palisade - Valheim - Vikings - crossplay", proto: "udp", ports: "2458", target: "10.0.0.5", enabled: true },
      ]);
      expect(await service(router).removeForServer(valheim)).toBe(3);
      expect(router.calls).toEqual(["remove a", "remove b", "remove c", "commit"]);
      expect(router.rules).toEqual([]);
    });

    it("leaves hand-made rules, rules aimed elsewhere, and ports another server still needs", async () => {
      const router = fakeRouter([
        { id: "hand", name: "My own rule", proto: "udp", ports: "2456", target: "10.0.0.5", enabled: true },
        { id: "else", name: "Palisade - Valheim - Old - query", proto: "udp", ports: "2457", target: "10.0.0.9", enabled: true },
        { id: "shared", name: "Palisade - Valheim - Vikings - crossplay", proto: "udp", ports: "2458", target: "10.0.0.5", enabled: true },
      ]);
      const sibling = { ...valheim, id: "srv2", name: "Second" }; // same Valheim block → still needs 2458
      expect(await service(router, [sibling]).removeForServer(valheim)).toBe(0);
      expect(router.calls).toEqual([]);
    });

    it("is a silent no-op without a router, and swallows router errors", async () => {
      expect(await service(null).removeForServer(valheim)).toBe(0);
      const router = fakeRouter([{ id: "a", name: "Palisade - x", proto: "udp", ports: "2456", target: "10.0.0.5", enabled: true }]);
      router.client.remove = async () => {
        throw new Error("boom");
      };
      expect(await service(router).removeForServer(valheim)).toBe(0);
    });
  });

  describe("followState", () => {
    /** A service whose servers carry a state, with the follow setting on unless `follow` is false. */
    function following(router: ReturnType<typeof fakeRouter>, servers: (typeof valheim & { state: string })[], follow = true) {
      const prisma = {
        server: {
          findUnique: vi.fn(async ({ where }: { where: { id: string } }) => servers.find((s) => s.id === where.id) ?? null),
          findMany: vi.fn(async ({ where }: { where?: { id?: { not: string }; state?: { in: string[] } } } = {}) =>
            servers.filter((s) => s.id !== where?.id?.not && (!where?.state || where.state.in.includes(s.state))),
          ),
        },
      };
      const stored = new Map<string, string>([
        ["port_forward_router", "unifi"],
        ["port_forward_follow_state", String(follow)],
      ]);
      const settings = {
        get: vi.fn(async (key: string) => stored.get(key) ?? null),
        set: vi.fn(async (key: string, value: string) => void stored.set(key, value)),
      };
      const svc = new PortForwardsService(prisma as never, settings as never);
      (svc as unknown as { client: () => Promise<RouterClient | null> }).client = async () => router.client;
      const settle = () => (svc as unknown as { followQueue: Promise<void> }).followQueue;
      return { svc, settle, stored };
    }

    const rule = (id: string, port: number, label: string, enabled = true) => ({
      id,
      name: `Palisade - Valheim - Vikings - ${label}`,
      proto: "udp" as const,
      ports: String(port),
      target: "10.0.0.5",
      enabled,
    });

    it("does nothing while the setting is off", async () => {
      const router = fakeRouter([]);
      const { svc, settle } = following(router, [{ ...valheim, state: "Running" }], false);
      svc.followState("srv1");
      await settle();
      expect(router.calls).toEqual([]);
    });

    it("never opens forwards for a server that had none (a LAN-only server stays closed)", async () => {
      const router = fakeRouter([]);
      const { svc, settle } = following(router, [{ ...valheim, state: "Starting" }]);
      svc.followState("srv1");
      await settle();
      await svc.followAll();
      await settle();
      expect(router.calls).toEqual([]);
    });

    it("puts back exactly the rules it took down, under their old names, when the server starts again", async () => {
      // Only game + query were forwarded; crossplay never was, so it must not appear.
      const router = fakeRouter([rule("a", 2456, "game"), rule("b", 2457, "query")]);
      const srv = { ...valheim, state: "Stopped" };
      const { svc, settle } = following(router, [srv]);
      svc.followState("srv1");
      await settle();
      expect(router.rules).toEqual([]);
      srv.state = "Starting";
      svc.followState("srv1");
      await settle();
      expect(router.rules.map((r) => [r.ports, r.name, r.enabled])).toEqual([
        ["2456", "Palisade - Valheim - Vikings - game", true],
        ["2457", "Palisade - Valheim - Vikings - query", true],
      ]);
    });

    it("leaves a disabled rule alone, so stopping and starting never re-enables it", async () => {
      const router = fakeRouter([rule("a", 2456, "game"), rule("b", 2457, "query", false)]);
      const srv = { ...valheim, state: "Stopped" };
      const { svc, settle } = following(router, [srv]);
      svc.followState("srv1");
      await settle();
      expect(router.rules.map((r) => [r.id, r.enabled])).toEqual([["b", false]]);
      srv.state = "Running";
      svc.followState("srv1");
      await settle();
      expect(router.rules.filter((r) => r.ports === "2457").map((r) => [r.id, r.enabled])).toEqual([["b", false]]);
      expect(router.rules.filter((r) => r.enabled).map((r) => r.ports)).toEqual(["2456"]);
    });

    it("forgets a deleted server's forwards, so the next server on its port doesn't get them", async () => {
      const router = fakeRouter([rule("a", 2456, "game")]);
      const servers = [{ ...valheim, state: "Stopped" }];
      const { svc, settle, stored } = following(router, servers);
      svc.followState("srv1");
      await settle();
      expect(router.rules).toEqual([]);
      // Delete it (its row is gone first), then start a new server on the same ports.
      const deleted = servers.pop()!;
      await svc.removeForServer(deleted);
      servers.push({ ...valheim, id: "srv3", name: "Fresh", state: "Starting" });
      svc.followState("srv3");
      await settle();
      expect(router.rules).toEqual([]);
      expect(JSON.parse(stored.get("port_forward_parked")!)).toEqual([]);
      // Turning the setting off must not open it either.
      await svc.restoreAll();
      expect(router.rules).toEqual([]);
    });

    it("keeps a deleted server's parked port that another server still uses", async () => {
      const router = fakeRouter([rule("a", 2456, "game")]);
      const twin = { ...valheim, id: "srv2", name: "Twin", state: "Stopped" };
      const servers = [{ ...valheim, state: "Stopped" }, twin];
      const { svc, settle } = following(router, servers);
      svc.followState("srv1");
      await settle();
      await svc.removeForServer(servers.shift()!);
      twin.state = "Starting";
      svc.followState("srv2");
      await settle();
      expect(router.rules.map((r) => r.ports)).toEqual(["2456"]);
    });

    it("remembers the rules even when the router fails partway through a stop", async () => {
      const router = fakeRouter([rule("a", 2456, "game"), rule("b", 2457, "query")]);
      const commit = router.client.commit;
      router.client.commit = async () => {
        throw new Error("router went away");
      };
      const srv = { ...valheim, state: "Stopped" };
      const { svc, settle } = following(router, [srv]);
      svc.followState("srv1");
      await settle();
      expect(router.rules).toEqual([]); // deleted, but the commit failed
      router.client.commit = commit;
      srv.state = "Starting";
      svc.followState("srv1");
      await settle();
      expect(router.rules.map((r) => r.ports)).toEqual(["2456", "2457"]);
    });

    it("puts every forward back when the setting is turned off", async () => {
      const router = fakeRouter([rule("a", 2456, "game")]);
      const { svc, settle, stored } = following(router, [{ ...valheim, state: "Stopped" }]);
      svc.followState("srv1");
      await settle();
      expect(router.rules).toEqual([]);
      stored.set("port_forward_follow_state", "false");
      await svc.restoreAll();
      expect(router.rules.map((r) => r.ports)).toEqual(["2456"]);
      expect(JSON.parse(stored.get("port_forward_parked")!)).toEqual([]);
    });

    it("deletes a stopped server's own rules, sparing hand-made ones and ports a running server uses", async () => {
      const router = fakeRouter([
        { id: "a", name: "Palisade - Valheim - Vikings - game", proto: "udp", ports: "2456", target: "10.0.0.5", enabled: true },
        { id: "hand", name: "My own rule", proto: "udp", ports: "2457", target: "10.0.0.5", enabled: true },
        { id: "c", name: "Palisade - Valheim - Vikings - crossplay", proto: "udp", ports: "2458", target: "10.0.0.5", enabled: true },
      ]);
      const running = { ...valheim, id: "srv2", name: "Second", gamePort: 2556, queryPort: 2557, state: "Running" };
      const { svc, settle } = following(router, [{ ...valheim, state: "Crashed" }, running]);
      svc.followState("srv1");
      await settle();
      expect(router.rules.map((r) => r.id)).toEqual(["hand", "c"]);
    });

    it("removes a port shared with another server once that one is stopped too", async () => {
      const router = fakeRouter([
        { id: "c", name: "Palisade - Valheim - Vikings - crossplay", proto: "udp", ports: "2458", target: "10.0.0.5", enabled: true },
      ]);
      const sibling = { ...valheim, id: "srv2", name: "Second", state: "Stopped" };
      const { svc, settle } = following(router, [{ ...valheim, state: "Stopped" }, sibling]);
      svc.followState("srv1");
      await settle();
      expect(router.rules).toEqual([]);
    });

    it("acts on the state at run time, so a quick start then stop leaves nothing open", async () => {
      const router = fakeRouter([]);
      const srv = { ...valheim, state: "Starting" };
      const { svc, settle } = following(router, [srv]);
      svc.followState("srv1");
      srv.state = "Stopped";
      svc.followState("srv1");
      await settle();
      expect(router.rules).toEqual([]);
    });
  });
});
