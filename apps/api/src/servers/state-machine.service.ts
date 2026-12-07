import { BadRequestException, Injectable, Logger, Optional } from "@nestjs/common";
import { ServerState, canTransition, EventType, RealtimeTopic } from "@ark/shared";
import { PrismaService } from "../prisma/prisma.service";
import { EventsService } from "../events/events.service";
import { RealtimeGateway } from "../realtime/realtime.gateway";
import { PortForwardsService } from "../portforwards/portforwards.service";

const stateData = (to: ServerState) => ({
  state: to,
  runningSince: to === ServerState.Running ? new Date() : null,
});

/**
 * The ONLY way a server's state changes. Rejects illegal transitions and writes
 * an EventLog entry + realtime broadcast for every legal one (PLANNING.md).
 */
@Injectable()
export class StateMachineService {
  private readonly logger = new Logger(StateMachineService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
    private readonly realtime: RealtimeGateway,
    @Optional() private readonly portforwards?: PortForwardsService,
  ) {}

  /** Per-server queue: state changes for one server run one at a time. Without it,
   *  calls that land together (several ready lines in the same ms) all
   *  read the old state before any write, and each logs its own transition. */
  private readonly queues = new Map<string, Promise<unknown>>();

  private serialize<T>(serverId: string, fn: () => Promise<T>): Promise<T> {
    const next = (this.queues.get(serverId) ?? Promise.resolve()).catch(() => undefined).then(fn);
    this.queues.set(serverId, next);
    void next
      .finally(() => {
        if (this.queues.get(serverId) === next) this.queues.delete(serverId);
      })
      .catch(() => undefined);
    return next;
  }

  /** Move a server to `to`. Resolves true when the state changed, false when it
   *  was already there (e.g. a second ready line for a server now Running). */
  transition(serverId: string, to: ServerState, data?: Record<string, unknown>): Promise<boolean> {
    return this.serialize(serverId, () => this.doTransition(serverId, to, data));
  }

  private async doTransition(
    serverId: string,
    to: ServerState,
    data?: Record<string, unknown>,
  ): Promise<boolean> {
    const server = await this.prisma.server.findUnique({ where: { id: serverId } });
    if (!server) throw new BadRequestException("Server not found");
    const from = server.state as ServerState;
    if (from === to) return false;
    if (!canTransition(from, to)) {
      throw new BadRequestException(`Illegal transition ${from} → ${to}`);
    }

    await this.prisma.server.update({ where: { id: serverId }, data: stateData(to) });
    this.realtime.broadcast({
      topic: RealtimeTopic.ServerState,
      serverId,
      payload: { state: to, from },
      at: new Date().toISOString(),
    });
    await this.events.emit({
      type: EventType.StateTransition,
      message: `${server.name}: ${from} → ${to}`,
      serverId,
      data: { from, to, ...data },
    });
    this.logger.log(`${serverId}: ${from} → ${to}`);
    this.portforwards?.followState(serverId);
    return true;
  }

  /**
   * Reconciliation only: snap the persisted state to observed reality, bypassing
   * the transition rules. Used on manager restart to adopt a still-running
   * container (e.g. Stopped→Running) or to mark a vanished one Stopped/Crashed —
   * neither of which is a legal lifecycle transition. Still logs an event.
   */
  force(serverId: string, to: ServerState, reason: string): Promise<void> {
    return this.serialize(serverId, () => this.doForce(serverId, to, reason));
  }

  private async doForce(serverId: string, to: ServerState, reason: string): Promise<void> {
    const server = await this.prisma.server.findUnique({ where: { id: serverId } });
    if (!server) return;
    const from = server.state as ServerState;
    if (from === to) return;
    await this.prisma.server.update({ where: { id: serverId }, data: stateData(to) });
    this.realtime.broadcast({
      topic: RealtimeTopic.ServerState,
      serverId,
      payload: { state: to, from },
      at: new Date().toISOString(),
    });
    await this.events.emit({
      type: EventType.StateTransition,
      message: `${server.name}: ${from} → ${to} (reconcile: ${reason})`,
      serverId,
      data: { from, to, reconcile: true },
    });
    this.logger.log(`${serverId}: ${from} → ${to} (reconcile: ${reason})`);
    this.portforwards?.followState(serverId);
  }

  async current(serverId: string): Promise<ServerState> {
    const s = await this.prisma.server.findUnique({ where: { id: serverId } });
    if (!s) throw new BadRequestException("Server not found");
    return s.state as ServerState;
  }
}
