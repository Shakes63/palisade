import { describe, it, expect, vi } from "vitest";
import { ServerState, canTransition } from "@ark/shared";
import { StateMachineService } from "./state-machine.service";

describe("server state machine", () => {
  it("allows Stopped → Starting → Running", () => {
    expect(canTransition(ServerState.Stopped, ServerState.Starting)).toBe(true);
    expect(canTransition(ServerState.Starting, ServerState.Running)).toBe(true);
  });

  it("rejects Stopped → Running (must go through Starting)", () => {
    expect(canTransition(ServerState.Stopped, ServerState.Running)).toBe(false);
  });

  it("allows recovery from Crashed", () => {
    expect(canTransition(ServerState.Crashed, ServerState.Starting)).toBe(true);
    expect(canTransition(ServerState.Crashed, ServerState.Stopped)).toBe(true);
  });

  it("rejects Running → Updating (must stop first)", () => {
    expect(canTransition(ServerState.Running, ServerState.Updating)).toBe(false);
  });
});

describe("concurrent transitions", () => {
  it("logs one Starting → Running when three ready lines land at once", async () => {
    let state: ServerState = ServerState.Starting;
    // A slow read, so all three calls would read "Starting" before any write.
    const findUnique = vi.fn(async () => {
      const snapshot = state;
      await new Promise((r) => setTimeout(r, 5));
      return { name: "Test server", state: snapshot };
    });
    const update = vi.fn(async (args: { data: { state: ServerState } }) => {
      state = args.data.state;
    });
    const emit = vi.fn(async () => undefined);
    const sm = new StateMachineService(
      { server: { findUnique, update } } as never,
      { emit } as never,
      { broadcast: vi.fn() } as never,
    );

    const results = await Promise.all([
      sm.transition("srv-1", ServerState.Running),
      sm.transition("srv-1", ServerState.Running),
      sm.transition("srv-1", ServerState.Running),
    ]);

    expect(results.filter(Boolean)).toHaveLength(1);
    expect(update).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it("keeps the queue going after a rejected transition", async () => {
    const sm = new StateMachineService(
      {
        server: {
          findUnique: vi.fn(async () => ({ name: "s", state: ServerState.Stopped })),
          update: vi.fn(async () => undefined),
        },
      } as never,
      { emit: vi.fn(async () => undefined) } as never,
      { broadcast: vi.fn() } as never,
    );
    await expect(sm.transition("srv-1", ServerState.Running)).rejects.toThrow(/Illegal/);
    await expect(sm.transition("srv-1", ServerState.Starting)).resolves.toBe(true);
  });
});

describe("runningSince", () => {
  function makeMachine(state: ServerState) {
    const update = vi.fn(async (_args: { data: { state: string; runningSince: Date | null } }) => undefined);
    const prisma = { server: { findUnique: vi.fn(async () => ({ name: "s", state })), update } };
    const sm = new StateMachineService(
      prisma as never,
      { emit: vi.fn(async () => undefined) } as never,
      { broadcast: vi.fn() } as never,
    );
    return { sm, written: () => update.mock.calls[0]?.[0].data };
  }

  it("stamps the moment a server enters Running, by transition or reconcile", async () => {
    const started = makeMachine(ServerState.Starting);
    await started.sm.transition("srv-1", ServerState.Running);
    expect(started.written()?.runningSince).toBeInstanceOf(Date);

    const adopted = makeMachine(ServerState.Stopped);
    await adopted.sm.force("srv-1", ServerState.Running, "container found running");
    expect(adopted.written()?.runningSince).toBeInstanceOf(Date);
  });

  it("clears it on leaving Running", async () => {
    const { sm, written } = makeMachine(ServerState.Running);
    await sm.transition("srv-1", ServerState.Stopping);
    expect(written()).toEqual({ state: ServerState.Stopping, runningSince: null });
  });
});
