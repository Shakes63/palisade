import { describe, it, expect } from "vitest";
import { ManagerSettingsController } from "./manager-settings.controller";
import { SettingKeys } from "./manager-settings.service";

/** A settings PATCH against an in-memory store, recording what the port-forward
 *  service was asked to do and which router host was saved at that moment. */
function harness(initial: Record<string, string> = {}) {
  const stored = new Map(Object.entries(initial));
  const calls: string[] = [];
  const settings = {
    get: async (key: string) => stored.get(key) ?? null,
    set: async (key: string, value: string) => void stored.set(key, value),
    publicView: async () => ({}),
  };
  const forwards = {
    followAll: async () => void calls.push(`followAll with host ${stored.get(SettingKeys.MikrotikHost)}`),
    restoreAll: async () => void calls.push(`restoreAll with host ${stored.get(SettingKeys.MikrotikHost)}`),
  };
  const controller = new ManagerSettingsController(settings as never, { get: () => forwards } as never);
  return { controller, calls, stored };
}

describe("PATCH settings: open forwards only while a server runs", () => {
  it("acts after the router settings in the same save are stored", async () => {
    const { controller, calls } = harness({ [SettingKeys.MikrotikHost]: "10.0.0.1" });
    await controller.update({ portForwardFollowState: true, mikrotikHost: "10.0.0.2" } as never);
    expect(calls).toEqual(["followAll with host 10.0.0.2"]);
  });

  it("does nothing when a save repeats the current value", async () => {
    const { controller, calls } = harness({ [SettingKeys.PortForwardFollowState]: "true" });
    await controller.update({ portForwardFollowState: true } as never);
    const off = harness();
    await off.controller.update({ portForwardFollowState: false } as never);
    expect([...calls, ...off.calls]).toEqual([]);
  });

  it("puts the forwards back when it is turned off", async () => {
    const { controller, calls, stored } = harness({ [SettingKeys.PortForwardFollowState]: "true" });
    await controller.update({ portForwardFollowState: false } as never);
    expect(calls).toEqual(["restoreAll with host undefined"]);
    expect(stored.get(SettingKeys.PortForwardFollowState)).toBe("false");
  });
});
