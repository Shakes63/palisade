import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from "@nestjs/common";
import type Docker from "dockerode";
import { mkdir, rm, cp, chmod, chown, stat, readFile, readdir } from "node:fs/promises";
import { execFile, spawn } from "node:child_process";
import type { Readable } from "node:stream";
import { join, dirname, relative, sep } from "node:path";
import {
  Game,
  ServerState,
  LIVE_STATES,
  EventType,
  RealtimeTopic,
  DEFAULT_PORTS,
  RAM_ESTIMATE_MB,
  DISK_INSTALL_MB,
  GAME_LABELS,
  ADMIN_PASSWORD_META,
  JOIN_PASSWORD_META,
  MAX_PLAYERS_BY_GAME,
  DEFAULT_MAX_PLAYERS_BY_GAME,
  STEAM_APP_ID,
  clusterJoinError,
  type PasswordFieldMeta,
  type UpdateGameResult,
  type RunningServerRam,
  type InsufficientRamInfo,
  type CreateServerDto,
  type UpdateServerDto,
  type ServerSummary,
  type ServerStats,
  type ServerStatsById,
  type ServerStatsDetail,
  type ServerConfigValues,
  type GameArtwork,
  type EnvVar,
} from "@ark/shared";
import { PrismaService } from "../prisma/prisma.service";
import type { AllowedServers } from "../auth/access.service";
import { CryptoService } from "../crypto/crypto.service";
import { EventsService } from "../events/events.service";
import { RealtimeGateway } from "../realtime/realtime.gateway";
import { DockerService } from "../docker/docker.service";
import { PortForwardsService } from "../portforwards/portforwards.service";
import { CatalogService } from "../catalog/catalog.service";
import { ServerConfigWriter } from "./config-writer.service";
import { ArtworkService } from "../artwork/artwork.service";
import { InstallerService } from "../installer/installer.service";
import { RconService } from "../rcon/rcon.service";
import { StateMachineService } from "./state-machine.service";
import { ManagerSettingsService, SettingKeys } from "../manager-settings/manager-settings.service";
import { LogCaptureService, LOG_CAPTURE_MAX } from "../logs/log-capture.service";
import { BackupsService } from "../backups/backups.service";
import { PlayersService } from "../players/players.service";
import { buildContainerSpec, DRAGONWILDS_OWNER_ID_RE, ONE_SHOT_UPDATE_ENV } from "./runtime-spec";
import { SNAPSHOT_FILE, writeServerSnapshot } from "./server-snapshot";
import { detectPalWineProxyDlls } from "../palmods/palmods.service";
import { GameEndpointService } from "../docker/game-endpoint.service";
import { moveGamePort, palworldWinePortIssue, portsFor, serverPortSet } from "../catalog/ports";
import { conanScheduleError } from "../catalog/conan.catalog";
import { LocalPaths } from "../common/paths";
import { gameUpdateMode } from "../updates/game-update-mode";
import { parseAcfBuildId } from "../updates/updates.service";
import { containerName } from "../common/naming";
import { hostStats } from "../common/host-stats";
import { IMAGES, SERVER_UID, SERVER_GID } from "../common/images";
import { loadEnv } from "../config/env";

type ServerRow = Awaited<ReturnType<PrismaService["server"]["findUnique"]>> & {
  cluster?: { clusterId: string } | null;
};

// Readiness marker: when is the server actually joinable? POK/ASA pipes ARK's own
// log to stdout, which escalates through THREE markers as it finishes booting —
// `has successfully started!`, then `Full Startup: N seconds`, then finally
// `Server has completed startup and is now advertising for join`. Only the LAST
// means players can connect; the first two fire ~30s earlier (still finalizing
// world save / GC), so flipping on them shows "Running" before the server takes
// joins. We wait for `advertising for join`. The hermsi/ASE image instead prints
// arkmanager's `server is up` on stdout (ASE's own advertising line goes to a
// file inside the container, not docker logs), so keep that for ASE.
//
// The `(?!')` guard is essential: POK logs a line that QUOTES the marker —
//   Waiting for startup completion markers: 'Full Startup:' or 'Server has
//   completed startup and is now advertising for join'
// — while still booting. The real completion line isn't quoted (it ends with
// `. (NN.NGB Mem)`), so rejecting a trailing single-quote after "join" tells the
// two apart, whether we test one line or a multi-line blob.
//
// Conan (acekorneya/conan_enhanced_server): the game logs a one-shot
// `LogServerStats: Startup report. StartupTime=N ... Region=...` exactly when
// startup completes — after the ~30s world load that follows "Rcon is ready" and
// engine init, right as SourceServerQueries opens the query port. That's the true
// joinable moment (verified against a real Conan boot); the earlier RCON/engine-init
// lines fire ~30s too soon. The `StartupTime=` format is Conan-specific, so it
// won't misfire on ARK.
//
// Palworld (thijsvanloef): logs `Running Palworld dedicated server on :<port>` once,
// when the server starts listening — its joinable marker (verified against a real boot).
//
// Minecraft (itzg): the server logs `Done (12.345s)! For help, type "help"` exactly
// once when the world has finished loading and it accepts joins (and RCON).
//
// Icarus (mornedhels, no RCON): the Unreal server binds its game port and the
// GameMode reaches the lobby ("WaitingToStart") — verified against a real boot.
//
// Readiness is now GAME-SPECIFIC and each regex is tested only against its own
// server's container logs (see attachMonitors), so a marker for one game can never
// flip another. This matters because these are different engines that share generic
// lines — e.g. "Engine is initialized" is Conan's too-EARLY line yet coincides with
// Icarus being up, and both ARK images are Unreal like Icarus.
export const READY_RE_BY_GAME: Record<Game, RegExp> = {
  // POK logs "advertising for join" (ASA); hermsi logs "server is up" (ASE). Both
  // ARK images keep both alternatives (unchanged from the old shared marker).
  [Game.ASA]: /(advertising for join(?!')|server is up)/i,
  [Game.ASE]: /(advertising for join(?!')|server is up)/i,
  [Game.CONAN]: /Startup report\. StartupTime=/i,
  [Game.PALWORLD]: /Running Palworld dedicated server/i,
  // The ripps818 wine image emits NO positive readiness line (it detects the server via
  // its REST/RCON poll, not a log line). Its server-manager prints ">>> Starting the
  // gameserver" right before launching PalServer.exe — the only deterministic marker.
  // The RCON/player polls retry until the server (a couple minutes later under Wine)
  // actually binds, so a slightly-early flip to Running is fine.
  [Game.PALWORLD_WINE]: /Starting the gameserver/i,
  [Game.MINECRAFT]: /Done \([\d.]+s\)! For help/i,
  [Game.ICARUS]: /Match State Changed from EnteringMap to WaitingToStart|SteamNetDriver_\w+ bound to port/i,
  // Bedrock's dedicated server prints "Server started." once it's up (no RCON to
  // lean on). PROVISIONAL — confirm against a real boot.
  [Game.BEDROCK]: /Server started\./i,
  // Valheim logs "Game server connected" when it registers + is joinable (no RCON).
  // PROVISIONAL — confirm against a real boot.
  [Game.VALHEIM]: /Game server connected/i,
  // 7 Days to Die: "StartGame done" (immediately followed by "GameServer.LogOn
  // successful") is the truly-joinable line — CONFIRMED live. NOT "Started Telnet
  // on 8081", which fires ~60 s earlier while the world is still loading.
  [Game.SEVEN_DAYS]: /StartGame done|GameServer\.LogOn successful/i,
  // Enshrouded logs "'HostOnline' (up)!" once the session is registered + joinable
  // (no RCON to lean on). PROVISIONAL — confirm against a real boot.
  [Game.ENSHROUDED]: /'HostOnline' \(up\)/i,
  // Project Zomboid prints "SERVER STARTED" once the world is loaded + joinable.
  // CONFIRMED live: the exact line is "*** SERVER STARTED ****".
  [Game.ZOMBOID]: /SERVER STARTED/i,
  // V Rising logs this once the server registers with Steam and is joinable.
  // CONFIRMED live: "PlatformSystemBase - Server connected to Steam successfully!".
  [Game.VRISING]: /Server connected to Steam successfully/i,
  // Sons of the Forest: "#DSL Dedicated server loaded." fires once the world has
  // loaded and the server idles waiting for players — CONFIRMED live. (The earlier
  // "Starting server..." line fires ~2 min before, mid world-load.)
  [Game.SOTF]: /Dedicated server loaded/i,
  // Satisfactory: Unreal's "Engine is initialized. Leaving FEngineLoop::Init()"
  // fires right as the game port starts listening — CONFIRMED live (the API
  // claim + query follow within seconds).
  [Game.SATISFACTORY]: /Engine is initialized\. Leaving FEngineLoop::Init|Satisfactory Server is now running/i,
  // LiF:YO: the game logs "Server is up and ready to accept connections" after the
  // DB import + world/navmesh generation — CONFIRMED live (the TCP listener line
  // and Steam registration follow within seconds). NOT the wrapper's "---Server
  // ready---", which fires BEFORE the wine launch.
  [Game.LIF]: /Server is up and ready to accept connections/i,
  // ATS: the true ready line ("[MP] Session running.") goes to the game's OWN log
  // file (server.log.txt), not stdout — docker logs end at "[MP] Server init",
  // which the file's timestamps show is <2 s before the session is up (CONFIRMED
  // live). So the stdout init line is the marker; the tiny early window is fine.
  [Game.ATS]: /\[MP\] Server init/i,
  // ETS2: same engine + wrapper as ATS — same stdout marker.
  [Game.ETS2]: /\[MP\] Server init/i,
  // Core Keeper logs "Started session with info: <GameID>" the moment the session
  // is registered on Steam's relay and joinable — CONFIRMED live. (The early
  // "failed to initialize steam." line is a non-fatal first try; the retry
  // succeeds and "Listening on SteamID" precedes this marker.)
  [Game.CORE_KEEPER]: /Started session with info/i,
  // Terraria/TShock prints "Listening on port 7777" (then "Server started") once
  // the world is loaded and joinable — CONFIRMED live (both lines real).
  [Game.TERRARIA]: /Listening on port|Server started/i,
  // Factorio logs a state transition to InGame exactly when the map is loaded and
  // the server takes joins — CONFIRMED live.
  [Game.FACTORIO]: /changing state from\(CreatingGame\) to\(InGame\)/i,
  // Rust prints "Server startup complete" after the (long) map generation, right
  // as it takes joins — CONFIRMED live.
  [Game.RUST]: /Server startup complete/i,
  // BeamMP prints an unmistakable all-caps line once fully up. PROVISIONAL —
  // confirm against a real boot.
  [Game.BEAMMP]: /ALL SYSTEMS STARTED SUCCESSFULLY|Vehicle data network online/i,
  [Game.OPENTTD]: /Starting dedicated server/i,
  // cs2 logs 'Host activate: Loading (de_dust2)' when the map spins up; Steam
  // logon lines appear slightly later depending on token/anonymous mode.
  [Game.CS2]: /Host activate: Loading|Connection to Steam servers successful/i,
  // DST master shard logs "Sim paused" once worldgen finishes and it idles ready.
  [Game.DST]: /Sim paused|Server registered/i,
  // Dragonwilds writes ReadyToJoin=1 into its EOS session once the world is loaded
  // and the session is live — CONFIRMED live (~7 s after launch on an existing world).
  [Game.DRAGONWILDS]: /\["ReadyToJoin"\] written with key\[x0\] value\[1\]/,
};

/** The "server is now joinable" log-marker regex for a game. */
export function readyReFor(game: Game): RegExp {
  return READY_RE_BY_GAME[game];
}
const CRASH_WINDOW_MS = 5 * 60_000;
const CRASH_LIMIT = 3;

/** Crash-reason signatures of TRANSIENT Steam/CDN failures worth waiting out:
 *  SteamCMD's bogus app state after a failed update job, the manifest-request
 *  denial behind it, and anonymous-login flakes. Deliberately tight — a real
 *  config/image problem must still park at Crashed. */
const STEAM_TRANSIENT_RE =
  /state is 0x[0-9a-f]+ after update job|Failed to get manifest request code|Connecting anonymously to Steam Public\.*\s*(FAILED|timed? ?out)/i;
const STEAM_RETRY_DELAY_MS = 10 * 60_000;
const STEAM_RETRY_MAX = 6;

/**
 * How long a server may sit in Starting before we treat the start as failed. A
 * server that never reaches its ready marker — a wrong/renamed marker, a boot that
 * hangs, a download that dies mid-stream — would otherwise stay in Starting FOREVER,
 * silently holding the one-at-a-time slot (RAM + ports) so nothing else can run.
 *
 * It's an ABSOLUTE cap on time-in-Starting, not a log-stall detector: the failure we
 * most want to catch (a healthy server whose marker never matches) keeps logging
 * indefinitely, so "no new logs" would never fire. Sized for the worst case — a cold
 * first boot that downloads the whole game — so a legitimately slow start is never
 * killed; the big-download games get a longer window.
 */
const STARTUP_DEADLINE_MS_DEFAULT = 30 * 60_000;
const STARTUP_DEADLINE_MS_BY_GAME: Partial<Record<Game, number>> = {
  [Game.ASA]: 45 * 60_000, // ~13 GB depot on first boot
  [Game.ASE]: 45 * 60_000,
  [Game.SEVEN_DAYS]: 45 * 60_000, // ~17 GB via LinuxGSM
  [Game.CS2]: 120 * 60_000, // ~70 GB depot on first boot — by far the biggest download in the panel
};
const startupDeadlineMs = (game: Game): number =>
  STARTUP_DEADLINE_MS_BY_GAME[game] ?? STARTUP_DEADLINE_MS_DEFAULT;

/** Free-disk headroom (MB) every start needs beyond the install footprint — room for
 *  the world save, logs, and a backup snapshot so a running server can't wedge the box. */
const DISK_RUNTIME_FLOOR_MB = 2048;

/** ARK: Survival Ascended runs under Proton, which aborts ("create_view: Assertion")
 *  when the game needs more memory mappings than the host's vm.max_map_count allows.
 *  Linux's default is 65530; Dragontopia peaks near 101k. Below this, warn on start. */
export const ASA_MIN_MAX_MAP_COUNT = 262_144;

@Injectable()
export class ServersService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(ServersService.name);
  private readonly logStops = new Map<string, () => void>();
  private readonly crashTimes = new Map<string, number[]>();
  /** Armed while a server is in Starting; fires if it never reaches Running in time.
   *  Cleared on ready / stop / crash so it only ever fires for a genuinely stuck boot. */
  private readonly startTimers = new Map<string, NodeJS.Timeout>();
  /** Serializes lifecycle ops per server (no double-start / start-while-update). */
  private readonly locks = new Map<string, Promise<unknown>>();
  /**
   * Servers being deliberately stopped. The crash watchdog checks this so a
   * container exiting *because we asked it to* is never mistaken for a crash and
   * auto-restarted (belt-and-suspenders over the Stopping-state guard, which can
   * race the exit).
   */
  private readonly stopping = new Set<string>();
  /** On-disk instance size (MB), refreshed in the background — `du` is too slow to
   *  run inline on every stats poll. */
  private readonly diskCache = new Map<string, { mb: number; at: number }>();
  /** When the last teardown finished — lets the RAM guard debounce the window in
   *  which the freed memory isn't yet visible in /proc/meminfo (restart races). */
  private lastStopCompletedAt = 0;
  /**
   * DST caves-shard self-heal. In an ONLINE cluster the master won't accept the
   * caves shard until it registers the cluster with Klei; if Klei's lobby is
   * down at boot (503s on "send server listings"), the caves shard's one-shot
   * announce is dropped and never retried — the server runs caveless until a
   * restart. We watch the log stream: listing failures arm the healer, the
   * "Secondary ... ready!" line disarms it, and once failures stop (Klei back)
   * with no link, we restart ONCE per container run to re-announce the shard.
   */
  private readonly dstHeal = new Map<
    string,
    { lastFail: number; linked: boolean; healed: boolean; timer: NodeJS.Timeout }
  >();
  /**
   * Patient retries for crash loops caused by TRANSIENT Steam/CDN failures
   * (SteamCMD `state is 0x6`, manifest-request "Access Denied", login timeouts —
   * images that run app_update on every boot die on these). The fast crash-loop
   * guard still stops the hammering; when the captured crash reason matches a
   * known-transient signature we schedule another attempt every 10 min instead
   * of parking at Crashed forever. Live pattern: DST during the 2026-08-07
   * Klei/Steam update-night turbulence.
   */
  private readonly steamRetry = new Map<string, { attempts: number; timer?: NodeJS.Timeout }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly events: EventsService,
    private readonly realtime: RealtimeGateway,
    private readonly docker: DockerService,
    private readonly catalog: CatalogService,
    private readonly installer: InstallerService,
    private readonly rcon: RconService,
    private readonly sm: StateMachineService,
    private readonly settings: ManagerSettingsService,
    private readonly logCapture: LogCaptureService,
    private readonly backups: BackupsService,
    private readonly players: PlayersService,
    private readonly endpoints: GameEndpointService,
    private readonly configWriter: ServerConfigWriter,
    private readonly artwork: ArtworkService,
    // Optional so the unit-test harnesses that build this service by hand keep
    // working without a router; production always has it wired.
    @Optional() private readonly portforwards?: PortForwardsService,
  ) {}

  /** The captured log / console for the current run (survives refresh + tab
   *  switches; wiped on Start). */
  runLog(id: string): string {
    return this.logCapture.getLogs(id);
  }
  runConsole(id: string): string {
    return this.logCapture.getConsole(id);
  }

  // ── Startup reconciliation ──────────────────────────────────────────────────
  /** On boot, re-sync DB state + monitors with the Docker reality (see reconcile). */
  async onApplicationBootstrap(): Promise<void> {
    // Join the shared bridge ourselves if we aren't on it, so RCON and player counts
    // work without anyone running `docker network connect` by hand, and let go of the
    // legacy one once nothing needs it (GH #31). No-op when the network doesn't exist
    // yet — a first server start creates it and joins then.
    await Promise.resolve()
      .then(() => this.endpoints.ensureManagerNetworks())
      .catch((e) => this.logger.debug(`network self-attach skipped: ${(e as Error).message}`));
    await this.reconcile().catch((e) =>
      this.logger.error(`Startup reconcile failed: ${(e as Error).message}`),
    );
    // Health-transition notifier: healthNote is computed on read, so nothing
    // would announce a server going Unhealthy (or recovering) unless someone
    // happens to be looking. Sweep every minute and emit Warning events on the
    // transitions — the events bus forwards them to notification targets.
    const healthTimer = setInterval(() => void this.sweepHealthTransitions(), 60_000);
    healthTimer.unref?.();
    // Layer-bloat watchdog: a game image silently writing into the container's
    // writable layer (wrong bind permissions/path) fills docker.img until it
    // ruptures. Sweep sizes every 30 min and warn once per container.
    const bloatTimer = setInterval(() => void this.sweepLayerBloat(), 30 * 60_000);
    bloatTimer.unref?.();
  }

  /** Last announced health note per server (null = healthy) — transition memory. */
  private readonly lastHealthNote = new Map<string, string | null>();

  private async sweepHealthTransitions(): Promise<void> {
    const running = await this.prisma.server
      .findMany({ where: { state: ServerState.Running }, select: { id: true, name: true } })
      .catch(() => []);
    const seen = new Set<string>();
    for (const s of running) {
      seen.add(s.id);
      const note = this.healthNoteFor(s.id);
      const prev = this.lastHealthNote.get(s.id) ?? null;
      if (note && !prev) {
        await this.events.emit({
          type: EventType.Warning,
          message: `Server is UNHEALTHY: ${note}`,
          serverId: s.id,
        });
      } else if (!note && prev) {
        await this.events.emit({
          type: EventType.Warning,
          message: "Server recovered — healthy again.",
          serverId: s.id,
        });
      }
      this.lastHealthNote.set(s.id, note);
    }
    // Servers that left Running: drop their memory so the next run starts clean
    // (a crash/stop already produces its own louder events).
    for (const id of [...this.lastHealthNote.keys()]) {
      if (!seen.has(id)) this.lastHealthNote.delete(id);
    }
  }

  /** Writable-layer size above which we suspect the image is writing game data
   *  inside docker.img instead of its bind mount (the CS2 failure class). */
  private static readonly LAYER_BLOAT_LIMIT_BYTES = 2 * 1024 ** 3;
  /** Containers already warned about this run — one warning per offender. */
  private readonly bloatWarned = new Set<string>();

  private async sweepLayerBloat(): Promise<void> {
    const sizes = await this.docker.listServerContainerSizes().catch(() => []);
    for (const c of sizes) {
      if (!c.sizeRw || c.sizeRw < ServersService.LAYER_BLOAT_LIMIT_BYTES) continue;
      if (this.bloatWarned.has(c.containerId)) continue;
      this.bloatWarned.add(c.containerId);
      const gib = (c.sizeRw / 1024 ** 3).toFixed(1);
      await this.events.emit({
        type: EventType.Warning,
        message: `Container writable layer is ${gib} GiB and growing inside docker.img — the game image may be writing data OUTSIDE its bind mount (permissions/path issue). Check the instance folder ownership; docker.img can fill and take down all containers.`,
        serverId: c.serverId ?? undefined,
      });
    }
  }

  /**
   * Reconcile persisted state with running containers after a manager restart.
   * Game containers keep running while the manager is down (RestartPolicy=no, but
   * we never stopped them) — yet the log-follow monitors, crash watchers and RCON
   * connections live only in memory. So: re-adopt every running container
   * (re-attaching its monitors) and mark vanished ones Stopped/Crashed.
   */
  async reconcile(): Promise<void> {
    const [servers, containers] = await Promise.all([
      this.prisma.server.findMany(),
      this.docker.listManagedServers().catch((e) => {
        this.logger.warn(`reconcile: cannot list containers: ${(e as Error).message}`);
        return [] as Awaited<ReturnType<DockerService["listManagedServers"]>>;
      }),
    ]);
    const byServer = new Map(containers.filter((c) => c.serverId).map((c) => [c.serverId, c]));

    let adopted = 0;
    let reset = 0;
    let resumed = 0;
    for (const server of servers) {
      const c = byServer.get(server.id);
      const dbState = server.state as ServerState;
      if (c?.running) {
        if (dbState === ServerState.Stopping) {
          // We died mid-stop (typically a manager update). Finish the stop the
          // user asked for, rather than re-adopting the container as Running and
          // silently undoing it.
          this.logger.log(`reconcile: resuming interrupted stop for ${server.id}`);
          void this.tearDownStopped(server.id, c.id);
          resumed++;
          continue;
        }
        await this.adoptRunning(server.id, c.id, dbState, server.game as Game);
        adopted++;
      } else {
        // Exited or gone: drop the stale container + link, then settle the DB.
        if (c) await this.docker.remove(c.id).catch(() => undefined);
        if (server.containerId) {
          await this.prisma.server
            .update({ where: { id: server.id }, data: { containerId: null } })
            .catch(() => undefined);
        }
        if (dbState !== ServerState.Stopped && dbState !== ServerState.Crashed) {
          // A Stopping server whose container is now gone IS the stop we wanted —
          // resolve to Stopped even if we died before finishing cleanup. Only an
          // unexpected exit (was Running/Starting) counts as a Crash.
          const stopped = dbState === ServerState.Stopping || !c;
          await this.sm.force(
            server.id,
            stopped ? ServerState.Stopped : ServerState.Crashed,
            dbState === ServerState.Stopping
              ? "stop completed (container exited)"
              : c
                ? "container exited while manager was down"
                : "no container on restart",
          );
          reset++;
        }
      }
    }
    if (adopted || reset || resumed) {
      this.logger.log(
        `Reconcile: adopted ${adopted} running, reset ${reset} stale, resumed ${resumed} stop`,
      );
    }
  }

  /** Re-link a still-running container and re-attach its readiness/crash monitors. */
  private async adoptRunning(
    serverId: string,
    containerId: string,
    dbState: ServerState,
    game: Game,
  ): Promise<void> {
    await this.prisma.server
      .update({ where: { id: serverId }, data: { containerId } })
      .catch(() => undefined);
    // It's alive → it should be Running, unless its logs show it's still booting.
    let target = ServerState.Running;
    if (dbState === ServerState.Starting) {
      const log = await this.docker.tailLogs(containerId, 5000).catch(() => "");
      target = readyReFor(game).test(log) ? ServerState.Running : ServerState.Starting;
    }
    if (target !== dbState) {
      await this.sm.force(serverId, target, "adopted running container on restart");
    }
    await this.attachMonitors(serverId, containerId);
    // A container re-adopted still mid-boot gets a fresh deadline so a start that was
    // already wedged when the manager restarted can't sit in Starting indefinitely.
    if (target === ServerState.Starting) this.armStartDeadline(serverId, game);
  }

  // ── Locking ────────────────────────────────────────────────────────────────
  async withLock<T>(serverId: string, fn: () => Promise<T>): Promise<T> {
    while (this.locks.has(serverId)) await this.locks.get(serverId);
    const p = fn().finally(() => this.locks.delete(serverId));
    this.locks.set(serverId, p);
    return p;
  }

  /** Prisma `where` for a user's visible servers: undefined = no filter, null =
   *  nothing visible (skip the query; Prisma's `in: []` would work but why ask). */
  private static visibleWhere(allowed: AllowedServers): { id: { in: string[] } } | undefined | null {
    if (allowed === "all") return undefined;
    if (allowed.size === 0) return null;
    return { id: { in: [...allowed] } };
  }

  // ── CRUD ─────────────────────────────────────────────────────────────────--
  /** `allowed` narrows the result for a restricted user (GH #73); omit for all. */
  async list(allowed: AllowedServers = "all"): Promise<ServerSummary[]> {
    const where = ServersService.visibleWhere(allowed);
    if (where === null) return [];
    const rows = await this.prisma.server.findMany({ where, include: { cluster: true } });
    // One image-presence check per distinct game (image is shared per game).
    const games = [...new Set(rows.map((r) => r.game as Game))];
    const ready = new Map<Game, boolean>();
    await Promise.all(games.map(async (g) => ready.set(g, await this.docker.imageExists(IMAGES[g]))));
    return rows.map((r) => this.toSummary(r, ready.get(r.game as Game) ?? false));
  }

  async get(id: string): Promise<ServerSummary> {
    const row = await this.prisma.server.findUnique({ where: { id }, include: { cluster: true } });
    if (!row) throw new NotFoundException("Server not found");
    const imageReady = await this.docker.imageExists(IMAGES[row.game as Game]);
    return this.toSummary(row, imageReady);
  }

  /** The last N lines of the server's container log (empty when not running). */
  async tailLog(id: string, tail = 200): Promise<string> {
    const server = await this.prisma.server.findUnique({ where: { id } });
    if (!server) throw new NotFoundException("Server not found");
    if (!server.containerId) return "";
    return this.docker.tailLogs(server.containerId, tail).catch(() => "");
  }

  /** Live resource usage: CPU% + memory from Docker, plus the on-disk instance
   *  size (cached + background-refreshed). */
  async stats(id: string): Promise<ServerStatsDetail> {
    const server = await this.prisma.server.findUnique({ where: { id } });
    if (!server) throw new NotFoundException("Server not found");
    const [serverStats, host] = await Promise.all([
      this.statsFor(server.id, server.containerId),
      hostStats(loadEnv().DATA_DIR),
    ]);
    return { ...serverStats, host };
  }

  /** Whole-machine stats (dashboard disk-space warning). */
  hostStats() {
    return hostStats(loadEnv().DATA_DIR);
  }

  /** Stats for every server, keyed by id (for the servers list). */
  async statsAll(allowed: AllowedServers = "all"): Promise<ServerStatsById[]> {
    const where = ServersService.visibleWhere(allowed);
    if (where === null) return [];
    const servers = await this.prisma.server.findMany({
      where,
      select: { id: true, containerId: true },
    });
    return Promise.all(
      servers.map(async (s) => ({ id: s.id, ...(await this.statsFor(s.id, s.containerId)) })),
    );
  }

  /** Build a stats payload. We query Docker whenever a container is linked — that
   *  covers Starting (boot is the heaviest period), not just Running — and Docker
   *  returns null when the container isn't actually up. */
  private async statsFor(serverId: string, containerId: string | null): Promise<ServerStats> {
    const live = containerId ? await this.docker.stats(containerId) : null;
    // Player counts come from PlayersService's short-TTL cache, so polling every 5 s
    // only actually queries the game server every ~20 s.
    const players = live ? await this.players.count(serverId) : null;
    return {
      live: !!live,
      cpuPercent: live?.cpuPercent ?? null,
      memUsedMb: live?.memUsedMb ?? null,
      memLimitMb: live?.memLimitMb ?? null,
      diskUsedMb: this.diskUsedMb(serverId),
      playersOnline: players?.online ?? null,
      playersMax: players?.max ?? null,
    };
  }

  /** Last-known on-disk instance size (MB), kicking a background refresh when
   *  stale. Null until the first measurement lands — `du` is too slow to await on
   *  every poll. */
  private diskUsedMb(serverId: string): number | null {
    const cached = this.diskCache.get(serverId);
    if (!cached || Date.now() - cached.at > 120_000) {
      void this.computeDiskMb(serverId).then((mb) => {
        if (mb !== null) this.diskCache.set(serverId, { mb, at: Date.now() });
      });
    }
    return cached?.mb ?? null;
  }

  private computeDiskMb(serverId: string): Promise<number | null> {
    return new Promise((resolve) => {
      execFile(
        "du",
        ["-sm", LocalPaths.instanceRoot(serverId)],
        { timeout: 15_000 },
        (err, stdout) => {
          if (err) return resolve(null);
          const mb = parseInt(stdout.trim().split(/\s+/)[0] ?? "", 10);
          resolve(Number.isFinite(mb) ? mb : null);
        },
      );
    });
  }

  /** Per-game join tokens that only exist once the server is up: Core Keeper's
   *  relay Game ID (a file the server writes) and Dragonwilds' invite code (printed
   *  into the log at every session start, regenerated on every restart). */
  async joinInfo(id: string): Promise<{ gameId: string | null; inviteCode: string | null }> {
    const row = await this.prisma.server.findUnique({ where: { id } });
    if (!row) throw new NotFoundException("Server not found");
    const none = { gameId: null, inviteCode: null };
    if ((row.game as Game) === Game.CORE_KEEPER) {
      const file = join(LocalPaths.instanceRoot(id), "files", "GameID.txt");
      const gameId = await readFile(file, "utf8").then((t) => t.trim() || null).catch(() => null);
      return { ...none, gameId };
    }
    if ((row.game as Game) === Game.DRAGONWILDS && row.containerId && row.state === ServerState.Running) {
      const log = await this.docker.tailLogs(row.containerId, LOG_CAPTURE_MAX).catch(() => "");
      return { ...none, inviteCode: dragonwildsInviteCode(log) };
    }
    return none;
  }

  async getConfig(id: string): Promise<ServerConfigValues> {
    const row = await this.prisma.server.findUnique({ where: { id } });
    if (!row) throw new NotFoundException("Server not found");
    return JSON.parse(row.configJson) as ServerConfigValues;
  }

  /** Rejects a `game` server joining cluster `clusterId` (a Cluster row id) that can't use it. */
  async assertClusterFits(game: Game, clusterId: string, serverId?: string): Promise<void> {
    const others = await this.prisma.server.findMany({
      where: { clusterId, ...(serverId ? { NOT: { id: serverId } } : {}) },
      select: { game: true },
    });
    const err = clusterJoinError(game, others.map((o) => o.game));
    if (err) throw new BadRequestException(err);
  }

  /** `opts.id` lets adoption reattach an orphaned container under the id its label carries. */
  async create(dto: CreateServerDto, opts: { id?: string } = {}): Promise<ServerSummary> {
    if (!Object.values(Game).includes(dto.game)) throw new BadRequestException("Invalid game");
    const name = dto.name?.trim();
    if (!name) throw new BadRequestException("Server name is required.");
    if (dto.game === Game.DRAGONWILDS) assertDragonwildsOwnerId(dto.adminPassword);
    assertRequiredField(dto.game, ADMIN_PASSWORD_META[dto.game], dto.adminPassword);
    assertRequiredField(dto.game, JOIN_PASSWORD_META[dto.game], dto.serverPassword);
    const maxPlayers = dto.maxPlayers ?? DEFAULT_MAX_PLAYERS_BY_GAME[dto.game];
    assertMaxPlayers(dto.game, maxPlayers);
    if (dto.clusterId) await this.assertClusterFits(dto.game, dto.clusterId);
    // Every server of a given family shares one fixed port block so a single set of
    // port-forwards covers whichever is running — only one runs at a time, so the
    // shared ports never actually collide. Minecraft uses its own TCP block (25565).
    const ports = portsFor(dto.game);

    const defaults = this.catalog.defaultsFor(dto.game);
    const config: ServerConfigValues = {
      ...defaults,
      ...(dto.config ?? {}),
      values: { ...defaults.values, ...(dto.config?.values ?? {}) },
    };
    assertConanSchedules(dto.game, config.values);

    const server = await this.prisma.$transaction(async (tx) => {
      const created = await tx.server.create({
        data: {
          ...(opts.id ? { id: opts.id } : {}),
          name,
          game: dto.game,
          map: dto.map,
          maxPlayers,
          clusterId: dto.clusterId ?? null,
          gamePort: ports.game,
          rawSocketPort: ports.rawSocket,
          queryPort: ports.query,
          rconPort: ports.rcon,
          adminPasswordEnc: this.crypto.encryptOptional(dto.adminPassword),
          serverPasswordEnc: this.crypto.encryptOptional(dto.serverPassword),
          spectatorPasswordEnc: this.crypto.encryptOptional(dto.spectatorPassword),
          configJson: JSON.stringify(config),
          modIds: JSON.stringify(dto.modIds ?? []),
          ramLimitMb: dto.ramLimitMb ?? null,
          cpuLimit: dto.cpuLimit ?? null,
          imageTag: dto.imageTag && dto.imageTag.trim() ? dto.imageTag.trim() : null,
        },
        include: { cluster: true },
      });
      return created;
    });

    await this.events.emit({
      type: EventType.ServerCreated,
      message: `Created server "${server.name}" (${server.game}, ${server.map})`,
      serverId: server.id,
    });
    return this.toSummary(server);
  }

  /** Adopt an existing server: create the record, then copy in an existing
   *  Saved directory (host path reachable by the manager) if provided. */
  async importExisting(
    dto: CreateServerDto,
    savedSourcePath?: string,
  ): Promise<ServerSummary> {
    const summary = await this.create(dto);
    if (savedSourcePath) {
      const dest = LocalPaths.savedDir(summary.id, summary.game); // game-aware Saved dir
      await mkdir(dirname(dest), { recursive: true });
      await cp(savedSourcePath, dest, { recursive: true }).catch((err) => {
        throw new BadRequestException(`Import copy failed: ${(err as Error).message}`);
      });
      await this.events.emit({
        type: EventType.ServerCreated,
        message: `Imported existing saves from ${savedSourcePath}`,
        serverId: summary.id,
      });
    }
    return summary;
  }

  async update(id: string, dto: UpdateServerDto): Promise<ServerSummary> {
    const existing = await this.prisma.server.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException("Server not found");

    const data: Record<string, unknown> = {};
    // Almost everything here is baked into the launch command / generated INI when
    // the container is created (SessionName from name, ServerPassword, max players,
    // -mods, settings, resource limits...). A running server therefore needs a
    // RESTART to pick the change up. Track that so we can flag configDirty and the
    // UI shows the Restart button — the same affordance settings/mod edits already
    // get. Diff against the current value so re-saving an unchanged field (e.g. the
    // settings form re-sending the name) doesn't spuriously prompt a restart.
    let launchChanged = false;
    if (dto.name !== undefined && dto.name !== existing.name) {
      data.name = dto.name;
      launchChanged = true;
    }
    if (dto.map !== undefined && dto.map !== existing.map) {
      data.map = dto.map;
      launchChanged = true;
    }
    if (dto.maxPlayers !== undefined && dto.maxPlayers !== existing.maxPlayers) {
      assertMaxPlayers(existing.game as Game, dto.maxPlayers);
      data.maxPlayers = dto.maxPlayers;
      launchChanged = true;
    }
    // Advanced: pin/unpin the game image tag. Applied on the next start (pull +
    // recreate), so it counts as a launch change → prompts a Restart when running.
    if (dto.imageTag !== undefined) {
      const tag = dto.imageTag && dto.imageTag.trim() ? dto.imageTag.trim() : null;
      if (tag !== existing.imageTag) {
        data.imageTag = tag;
        launchChanged = true;
      }
    }
    // Ports: editable only while the server is down (they're baked into the container
    // port bindings + rendered configs). Changing the game port also moves the
    // siblings the engine ties to it; independently-set ones stay (moveGamePort).
    {
      const ports: Record<string, number> = {};
      if (dto.gamePort !== undefined && dto.gamePort !== existing.gamePort) {
        const moved = moveGamePort(existing.game as Game, this.portsOf(existing), dto.gamePort);
        ports.gamePort = moved.game;
        if (moved.rawSocket !== existing.rawSocketPort) ports.rawSocketPort = moved.rawSocket;
        if (moved.query !== existing.queryPort) ports.queryPort = moved.query;
      }
      // Explicit query/rcon edits override any derived value above.
      if (dto.queryPort !== undefined && dto.queryPort !== existing.queryPort) ports.queryPort = dto.queryPort;
      if (dto.rconPort !== undefined && dto.rconPort !== existing.rconPort) ports.rconPort = dto.rconPort;
      if (Object.keys(ports).length > 0) {
        if (![ServerState.Stopped, ServerState.Crashed].includes(existing.state as ServerState)) {
          throw new BadRequestException("Stop the server before changing its ports.");
        }
        for (const v of Object.values(ports)) {
          if (v < 1024 || v > 65535) throw new BadRequestException(`Port ${v} is out of range (1024–65535).`);
        }
        Object.assign(data, ports);
        launchChanged = true;
      }
    }
    if (dto.clusterId !== undefined && dto.clusterId !== existing.clusterId) {
      if (dto.clusterId) await this.assertClusterFits(existing.game as Game, dto.clusterId, id);
      data.clusterId = dto.clusterId;
      launchChanged = true;
    }
    if (dto.modIds !== undefined) {
      const next = JSON.stringify(dto.modIds);
      if (next !== existing.modIds) {
        data.modIds = next;
        launchChanged = true;
      }
    }
    // Resource limits: 0 clears the cap (stored as null = unlimited).
    if (dto.ramLimitMb !== undefined) {
      const next = dto.ramLimitMb === 0 ? null : dto.ramLimitMb;
      if (next !== existing.ramLimitMb) {
        data.ramLimitMb = next;
        launchChanged = true;
      }
    }
    if (dto.cpuLimit !== undefined) {
      const next = dto.cpuLimit === 0 ? null : dto.cpuLimit;
      if (next !== existing.cpuLimit) {
        data.cpuLimit = next;
        launchChanged = true;
      }
    }
    // Passwords: diff against the DECRYPTED current value — re-encrypting always
    // produces different ciphertext, so the stored blob can't be compared directly.
    const applyPassword = (enc: string | null, next: string | undefined, field: string) => {
      if (next === undefined || next === "") return; // blank/absent = leave as-is
      let current: string;
      try {
        current = enc ? this.crypto.decrypt(enc) : "";
      } catch {
        current = ""; // undecryptable → treat as a change
      }
      if (next !== current) {
        data[field] = this.crypto.encrypt(next);
        launchChanged = true;
      }
    };
    if ((existing.game as Game) === Game.DRAGONWILDS && dto.adminPassword) {
      assertDragonwildsOwnerId(dto.adminPassword);
    }
    const game = existing.game as Game;
    if (dto.adminPassword) assertRequiredField(game, ADMIN_PASSWORD_META[game], dto.adminPassword);
    applyPassword(existing.adminPasswordEnc, dto.adminPassword, "adminPasswordEnc");
    applyPassword(existing.spectatorPasswordEnc, dto.spectatorPassword, "spectatorPasswordEnc");
    // Join password is shown in the UI and clearable: an explicit "" REMOVES it
    // (unlike the secrets above, where "" means "leave unchanged"). Absent = keep.
    // ARK's Settings tab edits it as the ServerPassword setting, where older servers
    // stored it; a write from either side lands in the column and drops the setting.
    const stored = JSON.parse(existing.configJson) as ServerConfigValues;
    const settingPw = dto.config?.values?.["ServerPassword"];
    const joinPw = dto.serverPassword ?? (typeof settingPw === "string" ? settingPw : undefined);
    if (joinPw !== undefined) {
      assertRequiredField(game, JOIN_PASSWORD_META[game], joinPw);
      let current: string;
      try {
        current = existing.serverPasswordEnc ? this.crypto.decrypt(existing.serverPasswordEnc) : "";
      } catch {
        current = " "; // undecryptable → force a change
      }
      if (joinPw !== current) {
        data.serverPasswordEnc = joinPw ? this.crypto.encrypt(joinPw) : null;
        launchChanged = true;
      }
      const legacy = stored.values?.["ServerPassword"];
      if (legacy !== undefined) {
        if (typeof legacy === "string" && legacy.trim() && legacy !== joinPw) launchChanged = true;
        delete stored.values["ServerPassword"];
        data.configJson = JSON.stringify(stored);
      }
    }
    if (dto.config) {
      const values = { ...stored.values, ...(dto.config.values ?? {}) };
      if (joinPw !== undefined) delete values["ServerPassword"];
      assertConanSchedules(game, values);
      const merged: ServerConfigValues = { ...stored, ...dto.config, values };
      data.configJson = JSON.stringify(merged);
      launchChanged = true; // settings feed the generated INI / command line
    }
    // Retention is not a launch parameter — it changes what the next backup prunes,
    // so no restart is needed.
    if (dto.backupKeep !== undefined) data.backupKeep = dto.backupKeep;
    if (dto.hostNetwork !== undefined && dto.hostNetwork !== existing.hostNetwork) {
      data.hostNetwork = dto.hostNetwork;
      // Unlike retention, this IS a launch parameter: the network is chosen when the
      // container is created, so the running one keeps its old one until a restart.
      launchChanged = true;
    }
    if (launchChanged) data.configDirty = true; // → UI shows the Restart button

    const updated = await this.prisma.server.update({
      where: { id },
      data,
      include: { cluster: true },
    });
    // Renamed a live server → rename its container too, so the Unraid dashboard
    // and bridge RCON host stay in sync without a restart. Best-effort: containers
    // are matched by the ark.serverId label, so a failure here is purely cosmetic.
    if (dto.name !== undefined && dto.name !== existing.name && existing.containerId) {
      await this.docker
        .rename(existing.containerId, containerName(id, existing.game as Game, dto.name))
        .catch((e) => this.logger.warn(`rename container for ${id} failed: ${(e as Error).message}`));
    }
    await this.events.emit({
      type: EventType.ConfigChanged,
      message: `Updated server "${updated.name}"`,
      serverId: id,
      data: { fields: Object.keys(data) },
    });
    return this.toSummary(updated);
  }

  /**
   * Copy this server's settings and/or mods onto other servers (REPLACE, not the
   * merge `update` does — the targets end up matching the source). Same-game only;
   * cross-game targets are skipped since the settings catalogs differ. Like a
   * normal config edit, copied settings take effect on the target's next start.
   */
  async copyTo(
    sourceId: string,
    opts: { targetIds: string[]; settings: boolean; mods: boolean },
  ): Promise<{ copied: number }> {
    if (!opts.settings && !opts.mods) throw new BadRequestException("Nothing selected to copy");
    const source = await this.prisma.server.findUnique({ where: { id: sourceId } });
    if (!source) throw new NotFoundException("Source server not found");

    const targets = await this.prisma.server.findMany({
      where: { id: { in: opts.targetIds ?? [] } },
    });
    const label = [opts.settings && "settings", opts.mods && "mods"].filter(Boolean).join(" + ");
    let copied = 0;
    for (const t of targets) {
      if (t.id === sourceId || t.game !== source.game) continue;
      const data: Record<string, unknown> = {};
      if (opts.settings) {
        data.configJson = source.configJson;
        data.configDirty = true; // copied settings apply on the target's next start
      }
      if (opts.mods) data.modIds = source.modIds;
      await this.prisma.server.update({ where: { id: t.id }, data });
      await this.events.emit({
        type: EventType.ConfigChanged,
        message: `Copied ${label} from "${source.name}" to "${t.name}"`,
        serverId: t.id,
      });
      copied++;
    }
    return { copied };
  }

  async remove(id: string, opts: { wipeFiles?: boolean } = {}): Promise<void> {
    const wipeFiles = opts.wipeFiles ?? true;
    const server = await this.prisma.server.findUnique({ where: { id } });
    if (!server) throw new NotFoundException("Server not found");
    await this.withLock(id, async () => {
      if (server.containerId) await this.docker.remove(server.containerId).catch(() => undefined);
      await this.docker.removeByServerId(id).catch(() => undefined);
      this.logStops.get(id)?.();
      this.logStops.delete(id);
      this.disarmDstHeal(id);
      await this.prisma.portAllocation.deleteMany({ where: { serverId: id } });
      await this.prisma.server.delete({ where: { id } });
    });
    // With wipeFiles (the default), delete the server entirely: the on-disk instance
    // (game files + saves) AND the backups, so nothing is orphaned on the array.
    // Best-effort — the DB row is already gone, so a filesystem hiccup can't strand a
    // half-deleted server. The UI asks before calling here; unchecking the wipe keeps
    // the files on disk for a later manual import.
    if (wipeFiles) {
      const env = loadEnv();
      await rm(LocalPaths.instanceRoot(id), { recursive: true, force: true }).catch((e) =>
        this.logger.warn(`Delete: instance dir cleanup failed for ${id}: ${(e as Error).message}`),
      );
      await rm(join(env.DATA_DIR, "backups", id), { recursive: true, force: true }).catch((e) =>
        this.logger.warn(`Delete: backups cleanup failed for ${id}: ${(e as Error).message}`),
      );
    }
    // Router cleanup (GH #66): drop the WAN forwards Palisade created for this
    // server, unless another server still needs the port. Best-effort.
    const forwardsRemoved = (await this.portforwards?.removeForServer(server)) ?? 0;
    const notes = [
      ...(wipeFiles ? [] : ["files kept on disk"]),
      ...(forwardsRemoved > 0 ? [`${forwardsRemoved} port forward${forwardsRemoved === 1 ? "" : "s"} removed`] : []),
    ];
    await this.events.emit({
      type: EventType.ServerDeleted,
      message: `Deleted server "${server.name}"${notes.length ? ` (${notes.join(", ")})` : ""}`,
      serverId: id,
    });
  }

  /**
   * Stream the server's save data (the per-game saveSubpaths — worlds, configs,
   * prospects…) as a tar.gz, so it can be downloaded through the browser before a
   * delete. Only the save subpaths are archived, NOT the multi-GB game install.
   * Returns the spawned tar's stdout; tar reads the (often root-owned) files fine
   * because the manager runs as root.
   */
  async downloadSaves(id: string): Promise<{ stream: Readable; filename: string }> {
    const server = await this.prisma.server.findUnique({ where: { id } });
    if (!server) throw new NotFoundException("Server not found");
    const root = LocalPaths.instanceRoot(id);
    const existing: string[] = [];
    for (const sub of LocalPaths.saveSubpaths(server.game as Game)) {
      if (await stat(join(root, sub)).catch(() => null)) existing.push(sub);
    }
    if (existing.length === 0) {
      throw new NotFoundException("No save data on disk yet — the server hasn't created a world.");
    }
    const tar = spawn("tar", ["czf", "-", "-C", root, ...existing]);
    tar.on("error", (e) => this.logger.warn(`Save download tar failed for ${id}: ${e.message}`));
    tar.stderr.on("data", (d: Buffer) => this.logger.warn(`tar: ${d.toString().trim()}`));
    const slug = server.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "server";
    return { stream: tar.stdout, filename: `${slug}-saves.tar.gz` };
  }

  // ── Lifecycle ───────────────────────────────────────────────────────────---
  async installGame(id: string): Promise<{ jobId: string }> {
    const server = await this.prisma.server.findUnique({ where: { id } });
    if (!server) throw new NotFoundException("Server not found");
    const jobId = await this.installer.install(server.game as Game, { serverId: id });
    // Games whose image updater the manager disables (Palworld both variants, Conan)
    // get no game-file update from an image pull or a plain restart — flag a one-shot
    // update so the NEXT start runs the image's SteamCMD update (GH #8/#12/#14).
    if (ONE_SHOT_UPDATE_ENV[server.game as Game]) {
      await this.prisma.server.update({ where: { id }, data: { updateRequested: true } });
      await this.events.emit({
        type: EventType.InstallFinished,
        message: `"${server.name}": game files will update on the next start (restart to apply)`,
        serverId: id,
      });
    }
    return { jobId };
  }

  /**
   * "Update game" — the action that actually moves a server onto a newer build.
   *
   * Palisade never runs SteamCMD itself: every game image installs/updates its own
   * files when the container boots. So an update is always "arm it, then boot":
   * arm whatever this image needs, restart if the server is up, and let a stopped
   * server pick it up on its next start. doStart pulls the image on every launch,
   * so an image-baked game (Zomboid, Factorio…) updates by exactly the same path.
   */
  async updateGame(id: string): Promise<UpdateGameResult> {
    const server = await this.prisma.server.findUnique({ where: { id } });
    if (!server) throw new NotFoundException("Server not found");
    const game = server.game as Game;
    const state = server.state as ServerState;
    const label = GAME_LABELS[game];

    // Arm the SAME one-shot flag installGame uses: runtime-spec forces the image's
    // update env for exactly this boot (ONE_SHOT_UPDATE_ENV) and doStart clears the
    // flag once the container is created. Games whose image already updates on every
    // boot need nothing armed — the restart below is the whole update.
    if (ONE_SHOT_UPDATE_ENV[game]) {
      await this.prisma.server.update({ where: { id }, data: { updateRequested: true } });
    }

    if (state === ServerState.Running || state === ServerState.Starting) {
      await this.events.emit({
        type: EventType.InstallStarted,
        message: `Updating ${label} — restarting so the image fetches the latest build`,
        serverId: id,
      });
      // Detached, for the reason start/restart are (#46/#49/#50): this relaunch
      // pulls an image AND runs the image's SteamCMD update, the longest boot the
      // manager ever waits on. Blocking here would outlive the request timeout and
      // report a failure for an update that is running fine. restartDetached still
      // validates up front, so a bad port config is still answered to the caller.
      await this.restartDetached(id);
      return {
        applied: "restarted",
        message: `Restarting to update ${label}. The image downloads the new build during boot, so this start takes longer than usual.`,
      };
    }
    // Say so even though nothing happens yet: a SCHEDULED update lands here whenever
    // the server is down, and without an event the schedule fires and leaves no trace
    // for the user who set it.
    await this.events.emit({
      type: EventType.ConfigChanged,
      message: `${label} is set to update on the next start of "${server.name}"`,
      serverId: id,
    });
    return {
      applied: "next-start",
      message: `${label} will update on the next start — the image downloads the new build during boot.`,
    };
  }

  async start(
    id: string,
    opts: { force?: boolean; stopFirst?: string; onAdmitted?: () => void } = {},
  ): Promise<void> {
    if (opts.stopFirst && opts.stopFirst !== id) {
      // Swap: back up the outgoing server, then stop it (freeing RAM), then start
      // this one. The backup is best-effort — the graceful stop also saves the world
      // — so a backup hiccup can't strand the swap. stop() returns once teardown
      // begins but holds the server's lock until it completes; await that so the RAM
      // is actually reclaimed before we launch.
      await this.backups
        .create(opts.stopFirst, "auto-stop")
        .catch((e) => this.logger.warn(`auto-stop backup of ${opts.stopFirst} failed: ${(e as Error).message}`));
      await this.stop(opts.stopFirst).catch(() => undefined);
      await this.locks.get(opts.stopFirst)?.catch(() => undefined);
    } else if (!opts.force) {
      await this.assertRamAvailable(id);
    }
    // Disk applies to every real start (including a swap's target and an auto-restart)
    // but not a restart-in-place, which re-uses files already on disk. A near-full
    // volume corrupts a fresh install and starves a running server's saves.
    if (!opts.force) await this.assertDiskAvailable(id);
    if (!opts.force) await this.warnIfLowMaxMapCount(id);
    return this.withLock(id, () => this.doStart(id, opts.onAdmitted));
  }

  /**
   * Start for the HTTP layer: resolves once the server is committed to Starting,
   * while the launch itself finishes in the background under the same lock.
   *
   * A first start pulls a game image — 3.3 GB for Palworld's Wine variant — far
   * longer than the web app's rewrite proxy will hold a connection. It severs at
   * ~30s (measured; Next 15 exposes no timeout to raise), the API sees ECONNRESET,
   * and the UI reports "Internal Server Error" for a start that was working fine and
   * did reach Running. Treat ~30s as the hard ceiling for anything the UI calls.
   *
   * Validation still answers synchronously, so a bad request is still a 400. Only
   * the slow half is detached, and its failures are already recorded on the server
   * (Crashed + crashReason) where the UI reads them. Internal callers keep using
   * start(): the cluster launcher relies on it awaiting completion so members come
   * up one at a time rather than all at once.
   */
  async startDetached(id: string, opts: { force?: boolean; stopFirst?: string } = {}): Promise<void> {
    let admit!: () => void;
    let reject!: (e: unknown) => void;
    const admitted = new Promise<void>((res, rej) => {
      admit = res;
      reject = rej;
    });
    // Anything thrown before admission is the caller's answer; anything after it has
    // already been turned into a crashReason, so it must not become an unhandled
    // rejection here.
    // then(admit) as well as the callback: a start that finishes outright still has to
    // settle this promise, or the request would hang waiting for an admission that
    // already went by.
    void this.start(id, { ...opts, onAdmitted: admit }).then(admit, reject);
    return admitted;
  }

  /** Throw a 409 (with the running servers + RAM) if starting `id` would exceed the
   *  host's free RAM. A server's ramLimitMb overrides the per-game estimate.
   *
   *  Debounce: right after a container stops (a restart, or a start racing a
   *  manual stop), the freed memory takes a few seconds to show up in
   *  /proc/meminfo — a naive single sample rejects a 12 GB game on a box that's
   *  about to have 18 GB free (seen live with Sons of the Forest). So when the
   *  first sample fails INSIDE that post-stop window, re-sample for up to ~15 s
   *  before giving up. A failure with no recent stop still rejects instantly,
   *  keeping the swap dialog snappy in the genuine-shortage case. */
  private async assertRamAvailable(id: string): Promise<void> {
    const server = await this.prisma.server.findUnique({ where: { id } });
    if (!server) throw new NotFoundException("Server not found");
    const needMb = server.ramLimitMb ?? RAM_ESTIMATE_MB[server.game as Game];

    const RECENT_STOP_WINDOW_MS = 30_000;
    const RETRY_DELAY_MS = 3_000;
    const MAX_RETRIES = 5;

    let sample = await this.sampleAvailableRam();
    let retries = 0;
    while (
      needMb > sample.availableMb &&
      retries < MAX_RETRIES &&
      (this.stopping.size > 0 || Date.now() - this.lastStopCompletedAt < RECENT_STOP_WINDOW_MS)
    ) {
      retries += 1;
      this.logger.log(
        `RAM guard: ${needMb}MB needed, ${sample.availableMb}MB free just after a stop — re-sampling (${retries}/${MAX_RETRIES})`,
      );
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      sample = await this.sampleAvailableRam();
    }
    if (needMb <= sample.availableMb) return;
    throw new ConflictException({
      code: "INSUFFICIENT_RAM",
      needMb,
      availableMb: sample.availableMb,
      totalMb: sample.totalMb,
      running: sample.running,
      autoStop: await this.settings.getAutoStopOnStart(),
    } satisfies InsufficientRamInfo);
  }

  /** One free-RAM measurement: host free memory minus each running server's
   *  remaining headroom up to its peak estimate — so a not-yet-peaked server
   *  (e.g. an empty one that fills up) can't OOM the box after we start another.
   *  Headroom is 0 when we can't read a server's usage. */
  private async sampleAvailableRam(): Promise<{
    availableMb: number;
    totalMb: number;
    running: RunningServerRam[];
  }> {
    const host = await hostStats(loadEnv().DATA_DIR);
    const running = await this.runningServersRam();
    const reservedMb = running.reduce((sum, r) => {
      const est = RAM_ESTIMATE_MB[r.game];
      return sum + Math.max(0, est - (r.ramUsedMb ?? est));
    }, 0);
    return {
      availableMb: Math.max(0, host.memTotalMb - host.memUsedMb - reservedMb),
      totalMb: host.memTotalMb,
      running,
    };
  }

  /** Currently-running servers with their live RAM + players, for the start-guard
   *  dialog (so stopping one shows who'd be interrupted). */
  private async runningServersRam(): Promise<RunningServerRam[]> {
    const rows = await this.prisma.server.findMany({ where: { state: { in: LIVE_STATES } } });
    return Promise.all(
      rows.map(async (r) => {
        const st = r.containerId ? await this.docker.stats(r.containerId).catch(() => null) : null;
        const players = await this.players.count(r.id).catch(() => null);
        return {
          id: r.id,
          name: r.name,
          game: r.game as Game,
          ramUsedMb: st?.memUsedMb ?? null,
          playersOnline: players?.online ?? null,
        };
      }),
    );
  }

  /**
   * Throw a 409 if the data volume doesn't have room to safely start this server. A
   * COLD start (nothing installed yet) needs the game's whole install footprint plus a
   * runtime floor — starting onto a near-full disk corrupts a half-downloaded install;
   * a warm restart just needs the floor for saves/logs. Fails fast with a clear "free
   * up disk" message instead of letting a container die mid-write.
   */
  private async assertDiskAvailable(id: string): Promise<void> {
    const server = await this.prisma.server.findUnique({ where: { id } });
    if (!server) throw new NotFoundException("Server not found");
    const game = server.game as Game;
    const cold = await this.isColdInstall(id);
    const needMb = DISK_RUNTIME_FLOOR_MB + (cold ? DISK_INSTALL_MB[game] : 0);
    const freeMb = await this.sampleFreeDiskMb();
    if (freeMb >= needMb) return;
    const gb = (mb: number) => (mb / 1024).toFixed(1);
    throw new ConflictException(
      `Not enough disk to ${cold ? "install" : "start"} ${GAME_LABELS[game]}: ` +
        `need ~${gb(needMb)} GB free, only ${gb(freeMb)} GB available. Free up space and try again.`,
    );
  }

  /**
   * Warn (without blocking) before an ASA start when the host's vm.max_map_count is
   * too low: the server loads, then Proton aborts a few minutes in and the container
   * restarts in a loop with no hint why. vm.* sysctls aren't namespaced, so the
   * container reads the host's value.
   */
  private async warnIfLowMaxMapCount(id: string): Promise<void> {
    const server = await this.prisma.server.findUnique({ where: { id }, select: { game: true } });
    if (server?.game !== Game.ASA) return;
    const count = await this.sampleMaxMapCount();
    if (count === null || count >= ASA_MIN_MAX_MAP_COUNT) return;
    await this.events.emit({
      type: EventType.Warning,
      message:
        `vm.max_map_count is ${count} on this host. Large ARK maps such as Dragontopia need more, ` +
        `and the server will crash and restart a few minutes after loading. On the host run ` +
        `"sysctl -w vm.max_map_count=262144" (on Unraid, also add that line to /boot/config/go).`,
      serverId: id,
    });
  }

  /** The host's vm.max_map_count, or null if it can't be read. Split out so tests can stub it. */
  private async sampleMaxMapCount(): Promise<number | null> {
    const raw = await readFile("/proc/sys/vm/max_map_count", "utf8").catch(() => null);
    const n = raw === null ? NaN : Number(raw.trim());
    return Number.isFinite(n) ? n : null;
  }

  /** Free space (MB) on the data volume. Split out so tests can stub it. */
  private async sampleFreeDiskMb(): Promise<number> {
    return (await hostStats(loadEnv().DATA_DIR)).diskFreeMb;
  }

  /** True when this server's game files aren't on disk yet (fresh instance dir) — so
   *  the next start will download the whole game. Missing dir counts as cold. */
  private async isColdInstall(id: string): Promise<boolean> {
    try {
      return (await readdir(LocalPaths.instanceRoot(id))).every((f) => f === SNAPSHOT_FILE);
    } catch {
      return true;
    }
  }

  /**
   * Throw a 409 if any of this server's host ports are already bound by another
   * live server (Running/Starting/Stopping — its ports are still held until the
   * teardown finishes). Compares full port sets, so it catches same-game servers
   * sharing the fixed block AND cross-game collisions from manual port edits.
   */
  private async assertPortsFree(server: ServerRow): Promise<void> {
    const mine = serverPortSet(server.game as Game, this.portsOf(server) ?? DEFAULT_PORTS);
    const live = await this.prisma.server.findMany({
      where: { state: { in: LIVE_STATES }, id: { not: server.id } },
    });
    for (const other of live) {
      const theirs = serverPortSet(other.game as Game, this.portsOf(other) ?? DEFAULT_PORTS);
      const clash = [...mine].filter((p) => theirs.has(p));
      if (clash.length > 0) {
        throw new ConflictException(
          `Port conflict: ${clash.join(", ")} ${clash.length === 1 ? "is" : "are"} already in use by ` +
            `running server "${other.name}". Stop it first, or change one server's ports (Overview → Ports).`,
        );
      }
    }
  }

  /** assembleSpec by server id (fetches the row + cluster). */
  async specForServer(id: string): Promise<Docker.ContainerCreateOptions> {
    const server = (await this.prisma.server.findUnique({
      where: { id },
      include: { cluster: true },
    })) as ServerRow;
    if (!server) throw new NotFoundException("Server not found");
    return this.assembleSpec(server);
  }

  private async writeSnapshot(server: ServerRow): Promise<void> {
    const installs = await this.prisma.modInstall.findMany({
      where: { serverId: server.id },
      include: { mod: true },
    });
    await writeServerSnapshot(server.id, {
      version: 1,
      id: server.id,
      game: server.game,
      name: server.name,
      map: server.map,
      maxPlayers: server.maxPlayers,
      gamePort: server.gamePort,
      rawSocketPort: server.rawSocketPort,
      queryPort: server.queryPort,
      rconPort: server.rconPort,
      adminPasswordEnc: server.adminPasswordEnc,
      serverPasswordEnc: server.serverPasswordEnc,
      spectatorPasswordEnc: server.spectatorPasswordEnc,
      extraEnvEnc: server.extraEnvEnc,
      configJson: server.configJson,
      modIds: server.modIds,
      artworkJson: server.artworkJson,
      imageTag: server.imageTag,
      ramLimitMb: server.ramLimitMb,
      cpuLimit: server.cpuLimit,
      backupKeep: server.backupKeep,
      hostNetwork: server.hostNetwork,
      mods: installs.map((i) => ({
        source: i.mod.source,
        remoteId: i.mod.remoteId,
        name: i.mod.name,
        thumbnailUrl: i.mod.thumbnailUrl,
        extra: i.mod.extra,
        loadOrder: i.loadOrder,
        pinnedVersion: i.pinnedVersion,
        enabled: i.enabled,
      })),
    });
  }

  /** Assemble the full Docker create spec for a server row — decrypted
   *  passwords, catalog, mods, timezone. Shared by start() and by container
   *  adoption (which needs the spec's Binds to map foreign volume data in). */
  async assembleSpec(server: ServerRow): Promise<Docker.ContainerCreateOptions> {
    const game = server.game as Game;
    // Both ARK images install their own mods on first boot (POK via MOD_IDS,
    // hermsi via `arkmanager installmod`), so nothing to pre-download here.
    const modIds = JSON.parse(server.modIds) as number[];

    // Project Zomboid activates mods by their in-game "Mod ID" names (Mods=),
    // parsed from each Workshop description at install and stored on Mod.extra.
    let pzModNames: string[] | undefined;
    if (game === Game.ZOMBOID) {
      const installs = await this.prisma.modInstall.findMany({
        where: { serverId: server.id, enabled: true },
        include: { mod: true },
        orderBy: { loadOrder: "asc" },
      });
      pzModNames = installs.flatMap((i) => {
        try {
          return (JSON.parse(i.mod.extra ?? "{}") as { pzModIds?: string[] }).pzModIds ?? [];
        } catch {
          return [];
        }
      });
    }

    // Palworld Wine: proxy-loader mods (PalDefender's d3d9.dll) only load if Wine is
    // told to prefer them — scan Win64 now so this start's WINEDLLOVERRIDES covers
    // whatever is installed (GH #20).
    const palWineProxyDlls =
      game === Game.PALWORLD_WINE ? await detectPalWineProxyDlls(server.id) : undefined;

    // Unraid dashboard icon: per-server pick, else the game's SGDB default.
    const override = server.artworkJson ? (JSON.parse(server.artworkJson) as GameArtwork) : null;
    const gameArt = (await this.artwork.getAll().catch(() => ({}) as Partial<Record<Game, GameArtwork>>))[game];
    const iconUrl = override?.icon ?? gameArt?.icon ?? null;

    return buildContainerSpec({
      serverId: server.id,
      game,
      map: server.map,
      sessionName: server.name,
      ports: this.portsOf(server),
      maxPlayers: server.maxPlayers,
      adminPassword: server.adminPasswordEnc
        ? this.crypto.decrypt(server.adminPasswordEnc)
        : "changeme",
      serverPassword: server.serverPasswordEnc
        ? this.crypto.decrypt(server.serverPasswordEnc)
        : null,
      spectatorPassword: server.spectatorPasswordEnc
        ? this.crypto.decrypt(server.spectatorPasswordEnc)
        : null,
      modIds,
      cluster: server.cluster ? { clusterId: server.cluster.clusterId } : null,
      config: JSON.parse(server.configJson) as ServerConfigValues,
      catalog: this.catalog.getCatalog(game),
      ramLimitMb: server.ramLimitMb,
      cpuLimit: server.cpuLimit,
      timezone: await this.settings.getTimezone(),
      // Resolved here, not in the spec builder: the per-server column outranks the
      // manager setting, which outranks the env var (runtime-spec applies that last
      // step). Baked into the container, so a change lands on the next start.
      hostNetwork: server.hostNetwork ?? (await this.settings.getGameHostNetwork()),
      baseUrl: await this.settings.getPublicBaseUrl(),
      // Minecraft only: lets itzg auto-install a selected CurseForge modpack.
      curseForgeApiKey:
        game === Game.MINECRAFT ? await this.settings.get(SettingKeys.CurseForgeApiKey) : null,
      pzModNames,
      palWineProxyDlls,
      iconUrl,
      imageTag: server.imageTag,
      updateRequested: server.updateRequested,
      extraEnv: this.readExtraEnv(server.extraEnvEnc),
    });
  }

  private async doStart(id: string, onAdmitted?: () => void): Promise<void> {
    const server = (await this.prisma.server.findUnique({
      where: { id },
      include: { cluster: true },
    })) as ServerRow;
    if (!server) throw new NotFoundException("Server not found");
    const state = server.state as ServerState;
    if (![ServerState.Stopped, ServerState.Crashed].includes(state)) {
      throw new BadRequestException(`Cannot start from state ${state}`);
    }
    // Same-family servers share one fixed port block by design ("one at a time"),
    // so starting a second one while the first is up would fail with a cryptic
    // Docker bind error (bridge) or clash on the host (host networking). Catch it
    // up front with a clear message instead. Not bypassed by force — that flag is
    // for the RAM guard; a port clash can never work.
    await this.assertPortsFree(server);
    // The Wine image can't move its game port, so refuse rather than start a server
    // reachable somewhere other than where the panel says it is (GH #39). Must run
    // BEFORE the commit to Starting: past that point the HTTP caller has already been
    // released, and this would surface as a crash instead of a rejected request.
    const portIssue = palworldWinePortIssue(
      server.game as Game,
      this.portsOf(server),
      server.hostNetwork ?? (await this.settings.getGameHostNetwork()) ?? loadEnv().GAME_HOST_NETWORK,
    );
    if (portIssue) throw new BadRequestException(portIssue);

    await this.sm.transition(id, ServerState.Starting);
    // Fresh attempt → drop any stale crash reason from a previous failed boot.
    await this.prisma.server.update({ where: { id }, data: { crashReason: null } }).catch(() => undefined);
    // Committed: every check that can answer the caller has passed, so an HTTP start
    // can return here rather than hold the request open through the image pull.
    onAdmitted?.();
    try {
      const game = server.game as Game;
      // Clone game files from the warmed cache if available, so POK boots
      // straight to launch instead of re-downloading ~13 GB (no-op for ASE,
      // for the first server, or if this instance is already installed).
      await this.installer.prepareGameFiles(id, game);
      // Cluster members share one transfer dir (mounted into each); ensure it
      // exists and is writable by the server's runtime user before launch.
      if (server.cluster) {
        const clusterDir = LocalPaths.cluster(server.cluster.clusterId);
        await mkdir(clusterDir, { recursive: true });
        await this.makeServerWritable(game, clusterDir);
      }
      await this.configWriter.writeInis(server);

      // Bedrock's itzg image drops to UID/GID (env.PUID/PGID) and writes throughout
      // /data (starting with /data/.tmp) — but a freshly bind-mounted instance dir is
      // root-owned, so it can't, and the server exits. (The Java image chowns /data
      // itself; the Bedrock one doesn't.) Own the instance root as the runtime user
      // before launch so the first boot can write.
      if (game === Game.BEDROCK) {
        const env = loadEnv();
        const root = LocalPaths.instanceRoot(id);
        await mkdir(root, { recursive: true });
        await chown(root, Number(env.PUID), Number(env.PGID)).catch(() => undefined);
      }

      // CS2's joedwards32 image runs as its fixed "steam" user (1000) and SteamCMD
      // must write the ~70 GB depot into the bind — but Docker creates a missing
      // bind dir root-owned, so steamcmd silently falls back to the CONTAINER LAYER
      // (bloating docker.img until it bursts). Pre-own the root for uid 1000.
      if (game === Game.CS2) {
        const root = LocalPaths.instanceRoot(id);
        await mkdir(root, { recursive: true });
        await chown(root, SERVER_UID[game], SERVER_GID[game]).catch(() => undefined);
      }

      // Same failure mode for Zomboid: the danixu86 image runs as its fixed "steam"
      // user (1000) and writes throughout the Zomboid data bind, but Docker creates a
      // missing bind dir root-owned. Pre-create + own it as the runtime user.
      if (game === Game.ZOMBOID) {
        // Both binds: the Zomboid data dir, and the Workshop cache that lives under
        // the install dir and would otherwise be re-downloaded every restart (GH #57).
        await chown(LocalPaths.instanceRoot(id), SERVER_UID[game], SERVER_GID[game]).catch(() => undefined);
        for (const sub of ["data", "workshop"]) {
          const dir = join(LocalPaths.instanceRoot(id), sub);
          await mkdir(dir, { recursive: true });
          await chown(dir, SERVER_UID[game], SERVER_GID[game]).catch(() => undefined);
        }
      }

      if (game === Game.ENSHROUDED && (await clearStaleEnshroudedMarker(join(LocalPaths.instanceRoot(id), "gamefiles")))) {
        await this.events.emit({
          type: EventType.InstallStarted,
          message: `"${server.name}": the installed build doesn't match the image's update record — re-checking the game files on this start`,
          serverId: id,
        });
      }

      const spec = await this.assembleSpec(server);

      // Fresh run → wipe the captured log/console so it starts clean.
      this.logCapture.clear(id);
      // Remove any stale container with the same name, then create+start.
      await this.docker.removeByServerId(id).catch(() => undefined);
      let pullError: string | null = null;
      await this.docker
        .pullImage(spec.Image as string)
        .catch((e) => {
          pullError = (e as Error).message;
          this.logger.warn(`pull skipped: ${pullError}`);
        });
      // A pull can fail transiently (registry hiccup) and still be fine if the image is
      // already cached — but if it's NOT on disk either, createContainer would throw a
      // cryptic "No such image". Fail fast with a clear, actionable reason instead.
      if (!(await this.docker.imageExists(spec.Image as string))) {
        throw new Error(
          `game image ${spec.Image} isn't available` +
            (pullError ? ` (pull failed: ${pullError})` : "") +
            " — check the image name and your network/registry access.",
        );
      }
      await this.ensureSpecNetwork(spec);
      const containerId = await this.docker.createContainer(spec);
      // Container now reflects the current config → clear the restart-needed flag.
      // A pending one-shot update was baked into this spec's env — consume it so the
      // NEXT start goes back to the no-update default (GH #8/#12/#14).
      await this.prisma.server.update({
        where: { id },
        data: {
          containerId,
          configDirty: false,
          launchAdminPasswordEnc: server.adminPasswordEnc,
          ...(server.updateRequested ? { updateRequested: false } : {}),
        },
      });
      await this.writeSnapshot(server).catch((e) =>
        this.logger.warn(`server snapshot for ${id} not written: ${(e as Error).message}`),
      );
      await this.docker.start(containerId);

      await this.attachMonitors(id, containerId);
      // Bound time-in-Starting so a boot that never signals ready can't hold the slot.
      this.armStartDeadline(id, game);
    } catch (err) {
      // The launch itself failed (bad image, config/preflight error) — the thrown
      // message IS the reason; surface it in the UI alongside the Crashed state.
      await this.prisma.server
        .update({ where: { id }, data: { crashReason: `Start failed: ${(err as Error).message}` } })
        .catch(() => undefined);
      await this.sm.transition(id, ServerState.Crashed, { error: (err as Error).message });
      throw new BadRequestException(`Start failed: ${(err as Error).message}`);
    }
  }

  /**
   * Validate + move to Stopping synchronously (so the caller gets a fast 200 or a
   * 400), then run the actual save + graceful shutdown in the BACKGROUND under the
   * lock. The shutdown can take a while (the world save on exit), and the realtime
   * badge tracks Stopping -> Stopped — so the HTTP request must not block on it,
   * which is what caused the request to hang/500.
   */
  async stop(id: string, _opts: { snapshot?: boolean } = {}): Promise<void> {
    // Serialize with any in-flight lifecycle op on this server (same as withLock).
    while (this.locks.has(id)) await this.locks.get(id);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    this.locks.set(id, held);
    void held.finally(() => this.locks.delete(id));
    try {
      const server = await this.prisma.server.findUnique({ where: { id } });
      if (!server) throw new NotFoundException("Server not found");
      const state = server.state as ServerState;
      if (![ServerState.Running, ServerState.Starting].includes(state)) {
        throw new BadRequestException(`Cannot stop from state ${state}`);
      }
      await this.sm.transition(id, ServerState.Stopping);
      // Background teardown; holds the lock (so a follow-on start/restart waits for
      // it) and releases on completion.
      void this.tearDownStopped(id, server.containerId).finally(() => release());
    } catch (err) {
      release();
      throw err;
    }
  }

  /**
   * The actual shutdown, run detached from the HTTP request.
   *
   * Order matters and every step is bounded so a stop can never hang for minutes:
   *  1. Save the world and WAIT for ARK's "World Save Complete" (capped) so no
   *     progress is lost — we do this OURSELVES rather than trusting POK's
   *     SIGTERM handler, which doesn't reliably save.
   *  2. SIGTERM with a SHORT grace, then force-remove. We don't give POK a long
   *     graceful window: on SIGTERM it often relaunches ARK instead of exiting,
   *     so a 180s grace just meant the container lingered for minutes. Since the
   *     save is already on disk, a brief SIGTERM-then-SIGKILL is safe.
   *  3. force-remove by label GUARANTEES the container is gone even if `stop`
   *     misbehaved or the containerId was stale — so the server can never get
   *     wedged in "Stopping" with a live container.
   */
  private async tearDownStopped(id: string, containerId: string | null): Promise<void> {
    this.stopping.add(id); // suppress the crash watchdog for this deliberate exit
    this.disarmStartDeadline(id); // stopping during boot cancels the startup failsafe
    this.disarmSteamRetry(id); // an explicit stop/restart takes over from patient retries
    try {
      await this.saveAndWaitForSave(id, containerId);
      await this.rcon.disconnect(id).catch(() => undefined);

      this.logStops.get(id)?.();
      this.logStops.delete(id);
      this.disarmDstHeal(id);

      if (containerId) {
        // 20s SIGTERM courtesy, then the daemon SIGKILLs — bounded at ~20s.
        // Wrapped so even a hung docker API call can't block the force-remove.
        await this.withTimeout(this.docker.stop(containerId, 20), 30_000).catch((e) =>
          this.logger.warn(`stop(${id}): docker stop failed/slow: ${(e as Error).message}`),
        );
      }
      // The guarantee: kill + remove anything still labelled for this server.
      await this.docker.removeByServerId(id).catch((e) =>
        this.logger.warn(`stop(${id}): force-remove failed: ${(e as Error).message}`),
      );
      await this.prisma.server
        .update({ where: { id }, data: { containerId: null } })
        .catch(() => undefined);
      await this.sm.transition(id, ServerState.Stopped).catch(() => undefined);
      this.logger.log(`stop(${id}): teardown complete → Stopped`);
    } finally {
      this.stopping.delete(id);
      // The kernel takes a few seconds to reflect the freed memory in /proc/meminfo
      // after a container dies — the RAM guard debounces against this timestamp.
      this.lastStopCompletedAt = Date.now();
    }
  }

  /** Resolve `p`, or resolve to undefined after `ms` — so a slow/hung step can't
   *  block the rest of a teardown. */
  private withTimeout<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
    return Promise.race([
      p,
      new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), ms)),
    ]);
  }

  /**
   * Issue SaveWorld and resolve only once ARK logs "World Save Complete" — the
   * definitive signal that the save is on disk. (The SaveWorld RCON reply is
   * unreliable, which is why we watch the log instead.) Falls back after a
   * timeout so a missing line can't hang the shutdown forever.
   */
  private async saveAndWaitForSave(
    id: string,
    containerId: string | null,
    timeoutMs = 30_000,
  ): Promise<void> {
    // Conan persists to a SQLite DB and never logs "World Save Complete" — issue its
    // save (DoServerSaveAll, via the game-aware wrapper) and return; SIGTERM flushes
    // the DB on shutdown. Waiting for the ARK log here would just burn the timeout.
    const row = await this.prisma.server.findUnique({ where: { id }, select: { game: true } });
    const game = row?.game as Game;
    // Conan persists to SQLite and Minecraft never logs ARK's "World Save Complete"
    // — issue their save (save-all for Minecraft, via the game-aware wrapper) and
    // return; the container's SIGTERM handler flushes the rest on shutdown. Waiting
    // for the ARK log here would just burn the timeout. Icarus/Bedrock/Valheim have NO
    // RCON at all, and 7DTD's console is telnet (not wired here) — they autosave and
    // flush on the container's graceful shutdown, so there's nothing to issue; just
    // return and let SIGTERM handle it.
    // V Rising's RCON has no save command either — it autosaves and flushes on the
    // container's graceful shutdown.
    if (
      game === Game.ICARUS ||
      game === Game.BEDROCK ||
      game === Game.VALHEIM ||
      game === Game.SEVEN_DAYS ||
      game === Game.ENSHROUDED ||
      game === Game.VRISING ||
      game === Game.SOTF ||
      game === Game.SATISFACTORY ||
      game === Game.LIF ||
      game === Game.ATS ||
      game === Game.ETS2 ||
      game === Game.CORE_KEEPER ||
      game === Game.TERRARIA ||
      game === Game.BEAMMP
    )
      return;
    if (
      !containerId ||
      game === Game.CONAN ||
      game === Game.MINECRAFT ||
      game === Game.ZOMBOID ||
      game === Game.FACTORIO ||
      game === Game.RUST
    ) {
      await this.rcon.saveWorld(id).catch(() => undefined);
      return;
    }
    await new Promise<void>((resolve) => {
      let settled = false;
      let stop = () => {};
      const finish = (saved: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        stop();
        if (saved) {
          this.logger.log(`stop(${id}): world saved`);
        } else {
          this.logger.warn(`No "World Save Complete" for ${id} within ${timeoutMs}ms — stopping anyway`);
        }
        resolve();
      };
      const timer = setTimeout(() => finish(false), timeoutMs);
      // tail:0 → only lines from now on, so we catch THIS save's completion, not an
      // old autosave already in the history.
      void this.docker
        .followLogs(
          containerId,
          (line) => {
            if (/World Save Complete/i.test(line)) finish(true);
          },
          0,
        )
        .then((s) => {
          stop = s;
          void this.rcon.saveWorld(id).catch(() => undefined); // trigger the save now we're listening
        })
        .catch(() => finish(false)); // can't follow logs → don't block the stop
    });
  }

  /** Stop + start. The RAM guard is bypassed on the way back up: the server was
   *  already running, so the host has demonstrably tolerated it, and the memory it
   *  needs is the memory the stop just freed. Guarding here compares ramLimitMb (a
   *  CAP, often far above real usage) against free RAM and can refuse the start —
   *  stopping the server and leaving it down, which is the opposite of a restart.
   *  Port conflicts are still checked (doStart), so this only skips the RAM check. */
  async restart(id: string): Promise<void> {
    await this.stop(id).catch(() => undefined);
    await this.start(id, { force: true });
  }

  /**
   * Restart for the HTTP layer. Detaches the WHOLE restart, stop included.
   *
   * Measured rather than assumed: the API answers a restart correctly in ~43s, but
   * the web app's rewrite proxy severs the connection at ~30s and the browser gets a
   * 500 for a restart that worked. Next 15 exposes no timeout to raise, so anything
   * held open past ~30s is unreportable through the UI — and a restart cannot fit,
   * because the stop alone waits up to 30s for the world save before Docker's stop
   * grace even starts.
   *
   * The cheap checks still answer the caller: a bad id is a 404, and a Wine server
   * on an impossible port is a 400 (GH #39). Everything after that is reported the
   * way the UI already follows a restart — Stopping, Starting, then Running or
   * Crashed with a reason.
   *
   * restart() itself is unchanged: the scheduler, the cluster restart and the
   * crash-recovery path all rely on it awaiting completion.
   */
  async restartDetached(id: string): Promise<void> {
    const server = await this.prisma.server.findUnique({ where: { id } });
    if (!server) throw new NotFoundException("Server not found");
    const portIssue = palworldWinePortIssue(
      server.game as Game,
      this.portsOf(server),
      server.hostNetwork ?? (await this.settings.getGameHostNetwork()) ?? loadEnv().GAME_HOST_NETWORK,
    );
    if (portIssue) throw new BadRequestException(portIssue);

    // Failures land on the server as Crashed + crashReason; nothing is waiting here.
    void this.restart(id).catch((e) =>
      this.logger.warn(`restart of ${id} failed: ${(e as Error).message}`),
    );
  }

  /**
   * The manager is going down (docker stop, deploy, array shutdown). Fire a
   * best-effort world-save at every RUNNING server so a host reboot costs at
   * most a few seconds of progress instead of everything since the last
   * autosave. Bounded to ~6 s total — fits even Docker's default 10 s stop
   * grace (our own container asks for 30), because an expired grace means
   * SIGKILL for us AND no save at all.
   */
  async onApplicationShutdown(signal?: string): Promise<void> {
    const running = await this.prisma.server
      .findMany({ where: { state: ServerState.Running }, select: { id: true, name: true } })
      .catch(() => []);
    if (running.length === 0) return;
    this.logger.log(
      `${signal ?? "shutdown"}: issuing world-save to ${running.length} running server(s)…`,
    );
    await Promise.race([
      Promise.allSettled(
        running.map((s) =>
          this.rcon.saveWorld(s.id).then(
            () => this.logger.log(`shutdown save ok: ${s.name}`),
            () => undefined, // no RCON / no save command — the game's own autosave covers it
          ),
        ),
      ),
      new Promise((resolve) => setTimeout(resolve, 6_000).unref?.()),
    ]);
  }

  // ── Monitors: readiness + crash watchdog ────────────────────────────────────
  private async attachMonitors(id: string, containerId: string): Promise<void> {
    // Seed the per-run capture with the current container log (full, capped), then
    // follow only NEW lines so nothing duplicates. On a fresh start the log is
    // ~empty (wiping the run); on adopt-after-restart it restores the run's log.
    const seed = await this.docker.tailLogs(containerId, LOG_CAPTURE_MAX).catch(() => "");
    this.logCapture.seed(id, seed ? seed.split("\n").filter((l) => l.length > 0) : []);

    // Resolve the readiness marker once (per-game) — it's tested against this
    // server's own log lines only.
    const row = await this.prisma.server.findUnique({ where: { id }, select: { game: true } });
    const readyRe = readyReFor(row?.game as Game);
    if (row?.game === Game.DST) this.armDstHeal(id);

    const stop = await this.docker.followLogs(
      containerId,
      (line) => {
        this.logCapture.recordLog(id, line);
        this.realtime.broadcast({
          topic: RealtimeTopic.ServerLog,
          serverId: id,
          payload: { line },
          at: new Date().toISOString(),
        });
        if (readyRe.test(line)) void this.onReady(id);
        this.observeDstLine(id, line);
      },
      0, // only new lines — the seed holds the backlog
    );
    this.logStops.set(id, stop);

    // Crash detection: wait for the container to exit unexpectedly.
    void this.docker.client
      .getContainer(containerId)
      .wait()
      .then(() => this.onContainerExit(id))
      .catch(() => undefined);
  }

  /** One more patient attempt at a transient-Steam crash loop, 10 min out. */
  private async scheduleSteamRetry(id: string): Promise<void> {
    const entry = this.steamRetry.get(id) ?? { attempts: 0 };
    if (entry.attempts >= STEAM_RETRY_MAX) {
      await this.events.emit({
        type: EventType.Warning,
        message: `Steam kept failing after ${STEAM_RETRY_MAX} patient retries — giving up (start it manually once Steam recovers)`,
        serverId: id,
      });
      return;
    }
    entry.attempts += 1;
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      void this.start(id).catch((e) =>
        this.logger.warn(`steam-retry start failed for ${id}: ${(e as Error).message}`),
      );
    }, STEAM_RETRY_DELAY_MS);
    entry.timer.unref?.();
    this.steamRetry.set(id, entry);
    await this.events.emit({
      type: EventType.Warning,
      message: `Crash looks like a transient Steam/CDN failure — retrying in 10 min (patient attempt ${entry.attempts}/${STEAM_RETRY_MAX})`,
      serverId: id,
    });
  }

  /** Steam recovered (server reached ready) or the user took over — stop waiting. */
  private disarmSteamRetry(id: string): void {
    const entry = this.steamRetry.get(id);
    if (entry?.timer) clearTimeout(entry.timer);
    this.steamRetry.delete(id);
  }

  /** Start (or reset) the DST shard-heal tracker for a fresh container run. */
  private armDstHeal(id: string): void {
    this.disarmDstHeal(id);
    const timer = setInterval(() => void this.evaluateDstHeal(id), 60_000);
    timer.unref?.();
    this.dstHeal.set(id, { lastFail: 0, linked: false, healed: false, timer });
  }

  private disarmDstHeal(id: string): void {
    const entry = this.dstHeal.get(id);
    if (entry) clearInterval(entry.timer);
    this.dstHeal.delete(id);
  }

  private observeDstLine(id: string, line: string): void {
    const entry = this.dstHeal.get(id);
    if (!entry) return;
    if (/\[Shard\] Secondary .*ready!/i.test(line)) entry.linked = true;
    else if (line.includes("Failed to send server listings")) entry.lastFail = Date.now();
  }

  /**
   * Fires when Klei listing failures STOP (their lobby recovered) but the caves
   * shard never linked: the master only accepts secondaries once its cluster is
   * registered, and the caves announce is one-shot. One restart re-runs the
   * whole handshake against the now-healthy backend.
   */
  private async evaluateDstHeal(id: string): Promise<void> {
    const entry = this.dstHeal.get(id);
    if (!entry || entry.linked || entry.healed || entry.lastFail === 0) return;
    if (Date.now() - entry.lastFail < 150_000) return; // failures still fresh → Klei still down
    const state = await this.sm.current(id).catch(() => null);
    if (state !== ServerState.Running) return;
    entry.healed = true; // once per container run — the fresh run re-arms
    await this.events.emit({
      type: EventType.Warning,
      message:
        "DST: Klei's lobby recovered but the caves shard never linked (it announces only once) — restarting to reconnect it",
      serverId: id,
    });
    await this.restart(id).catch((e) =>
      this.logger.error(`DST shard-heal restart failed: ${(e as Error).message}`),
    );
  }

  private async onReady(id: string): Promise<void> {
    const state = await this.sm.current(id).catch(() => null);
    if (state !== ServerState.Starting) return; // already Running → fires once
    // Several ready lines can land together in the same ms and
    // all pass the check above; only the call that actually moved the state goes on.
    if (!(await this.sm.transition(id, ServerState.Running))) return;
    this.disarmStartDeadline(id); // reached ready in time — cancel the failsafe
    this.disarmSteamRetry(id); // a healthy boot ends the patient-retry cycle
    // First successful install seeds the golden cache for future servers.
    const server = await this.prisma.server.findUnique({ where: { id } });
    if (server) {
      void this.installer
        .seedGameFilesCache(id, server.game as Game)
        .catch((e) => this.logger.warn(`cache seed failed: ${(e as Error).message}`));
    }
  }

  private async onContainerExit(id: string): Promise<void> {
    // Deliberate stop in progress → the teardown owns this exit, never a crash.
    if (this.stopping.has(id)) return;
    const state = await this.sm.current(id).catch(() => null);
    // Expected stop → ignore; we already drive Stopping/Stopped explicitly.
    if (!state || ![ServerState.Running, ServerState.Starting].includes(state)) return;

    // It exited on its own → the startup failsafe is moot; the crash path owns it now.
    this.disarmStartDeadline(id);

    // Capture WHY the container died (exit code + log tail) so the UI can show it
    // instead of a bare "Crashed" — invaluable when a pinned/bad image won't boot.
    const server = await this.prisma.server.findUnique({ where: { id } });
    if (server?.containerId) await this.recordCrashReason(id, server.containerId);

    const now = Date.now();
    const recent = (this.crashTimes.get(id) ?? []).filter((t) => now - t < CRASH_WINDOW_MS);
    recent.push(now);
    this.crashTimes.set(id, recent);

    await this.sm.transition(id, ServerState.Crashed);
    if (recent.length >= CRASH_LIMIT) {
      // Fast loop exhausted. If the captured reason is a known-transient
      // Steam/CDN failure, keep trying patiently instead of giving up — these
      // clear on their own (rate limits, update-push turbulence).
      const row = await this.prisma.server
        .findUnique({ where: { id }, select: { crashReason: true } })
        .catch(() => null);
      if (row?.crashReason && STEAM_TRANSIENT_RE.test(row.crashReason)) {
        await this.scheduleSteamRetry(id);
        return;
      }
      await this.events.emit({
        type: EventType.Warning,
        message: `Server crashed ${recent.length}x in 5 min — auto-restart paused (loop guard)`,
        serverId: id,
      });
      return;
    }
    await this.events.emit({
      type: EventType.Warning,
      message: `Server crashed — auto-restarting (${recent.length}/${CRASH_LIMIT})`,
      serverId: id,
    });
    await this.start(id).catch((e) =>
      this.logger.error(`auto-restart failed: ${(e as Error).message}`),
    );
  }

  /**
   * Persist a human-readable reason a container died: its exit code (or OOM) plus
   * the tail of its own logs. Best-effort — a failure here never blocks the crash
   * path. Cleared to null on the next clean start.
   */
  private async recordCrashReason(id: string, containerId: string): Promise<void> {
    try {
      const reason = await this.buildCrashReason(containerId);
      if (reason) await this.prisma.server.update({ where: { id }, data: { crashReason: reason } });
    } catch (e) {
      this.logger.warn(`crash-reason capture failed for ${id}: ${(e as Error).message}`);
    }
  }

  /** Inspect a dead container + tail its logs into a compact reason string. */
  private async buildCrashReason(containerId: string): Promise<string | null> {
    const info = await this.docker.inspect(containerId).catch(() => null);
    const oom = info?.State?.OOMKilled;
    const code = info?.State?.ExitCode;
    const header = oom
      ? "The container ran out of memory and was killed (OOM)."
      : `The container exited with code ${code ?? "?"}.`;
    const raw = await this.docker.tailLogs(containerId, 40).catch(() => "");
    const tail = raw
      .split("\n")
      .map((l) => l.replace(/\s+$/, ""))
      .filter((l) => l.trim().length > 0)
      .slice(-16)
      .join("\n")
      .slice(-1800); // keep the DB column + payload small
    return tail ? `${header}\n\n${tail}` : header;
  }

  // ── Startup deadline ─────────────────────────────────────────────────────────
  /** Start the clock on a Starting server: if it hasn't reached Running by its
   *  per-game deadline, {@link onStartDeadline} tears it down and frees the slot. */
  private armStartDeadline(id: string, game: Game): void {
    this.disarmStartDeadline(id);
    const ms = startupDeadlineMs(game);
    const timer = setTimeout(() => void this.onStartDeadline(id, ms), ms);
    // Don't let a pending deadline keep the process alive (e.g. tests, shutdown).
    timer.unref?.();
    this.startTimers.set(id, timer);
  }

  private disarmStartDeadline(id: string): void {
    const timer = this.startTimers.get(id);
    if (timer) clearTimeout(timer);
    this.startTimers.delete(id);
  }

  /** The start took too long. If it's still Starting (never reached its marker),
   *  fail it: tear the container down so the slot is freed and tell the user — a
   *  wedged boot must never hold the box hostage. Deliberately does NOT auto-restart
   *  (unlike a crash): a start that hangs once will almost certainly hang again, and
   *  looping 30-minute timeouts would just keep the slot occupied. */
  private async onStartDeadline(id: string, ms: number): Promise<void> {
    this.startTimers.delete(id);
    const state = await this.sm.current(id).catch(() => null);
    if (state !== ServerState.Starting) return; // reached Running, or already torn down
    const mins = Math.round(ms / 60_000);
    this.logger.warn(`start(${id}): no ready marker within ${mins}m — treating the start as failed`);
    await this.events.emit({
      type: EventType.Warning,
      message: `Server never became ready within ${mins} min — stopping it. Check the log (its readiness marker may not be matching).`,
      serverId: id,
    });
    await this.failStuckStart(id);
  }

  /** Tear down a server wedged in Starting and settle it to Crashed. Like a stop but
   *  with no graceful save (a boot that never finished has nothing to persist) and no
   *  transition to Stopped — Crashed reflects that the start did not succeed. */
  private async failStuckStart(id: string): Promise<void> {
    this.stopping.add(id); // our own teardown exit isn't a crash — suppress the watchdog
    try {
      this.disarmStartDeadline(id);
      this.logStops.get(id)?.();
      this.logStops.delete(id);
      this.disarmDstHeal(id);
      await this.rcon.disconnect(id).catch(() => undefined);
      // Capture the reason (log tail) BEFORE removing the container — a stuck start's
      // log is often the only clue the readiness marker never matched.
      const stuck = await this.prisma.server.findUnique({ where: { id } });
      if (stuck?.containerId) await this.recordCrashReason(id, stuck.containerId);
      await this.docker
        .removeByServerId(id)
        .catch((e) => this.logger.warn(`failStuckStart(${id}): force-remove failed: ${(e as Error).message}`));
      await this.prisma.server
        .update({ where: { id }, data: { containerId: null } })
        .catch(() => undefined);
      await this.sm.transition(id, ServerState.Crashed).catch(() => undefined);
    } finally {
      this.stopping.delete(id);
      // Mirror tearDownStopped: the freed RAM lags in /proc, so the RAM guard debounces.
      this.lastStopCompletedAt = Date.now();
    }
  }

  // ── Helpers ─────────────────────────────────────────────────────────────---
  private portsOf(server: { gamePort: number; rawSocketPort: number; queryPort: number; rconPort: number }) {
    return {
      game: server.gamePort,
      rawSocket: server.rawSocketPort,
      query: server.queryPort,
      rcon: server.rconPort,
    };
  }

  /**
   * Make paths writable by a game image's fixed runtime uid/gid (POK=7777,
   * hermsi=1000) — neither fully chowns the dirs the manager injects. Best-effort:
   * chown needs the manager to run as root (true in the deployed container, a
   * harmless no-op in local dev).
   */
  private async makeServerWritable(game: Game, ...paths: string[]): Promise<void> {
    for (const p of paths) {
      await chmod(p, 0o775).catch(() => undefined);
      await chown(p, SERVER_UID[game], SERVER_GID[game]).catch(() => undefined);
    }
  }

  /**
   * Decrypt a server's extra env vars. Best-effort: a value written under a
   * different SECRETS_KEY (restored backup, rotated key) must not take the whole
   * server down — it degrades to "none set", which the user can see and re-enter.
   */
  private readExtraEnv(enc: string | null | undefined): EnvVar[] {
    if (!enc) return [];
    try {
      const parsed = JSON.parse(this.crypto.decrypt(enc)) as unknown;
      return Array.isArray(parsed) ? (parsed as EnvVar[]) : [];
    } catch {
      this.logger.warn("extra env vars could not be decrypted (wrong SECRETS_KEY?) — treating as unset");
      return [];
    }
  }

  /** A server's extra env vars in the clear. Admin-only — the controller gates it. */
  async getExtraEnv(id: string): Promise<EnvVar[]> {
    const server = await this.prisma.server.findUnique({ where: { id } });
    if (!server) throw new NotFoundException("Server not found");
    return this.readExtraEnv(server.extraEnvEnc);
  }

  /**
   * Replace a server's extra env vars (the whole list, every save). Stored
   * encrypted; flags configDirty so the UI offers the Restart that applies them,
   * since env is only read when the container is created.
   */
  async setExtraEnv(id: string, vars: EnvVar[]): Promise<ServerSummary> {
    const server = await this.prisma.server.findUnique({ where: { id } });
    if (!server) throw new NotFoundException("Server not found");
    const changed = JSON.stringify(this.readExtraEnv(server.extraEnvEnc)) !== JSON.stringify(vars);
    const updated = await this.prisma.server.update({
      where: { id },
      data: {
        extraEnvEnc: vars.length ? this.crypto.encrypt(JSON.stringify(vars)) : null,
        ...(changed ? { configDirty: true } : {}),
      },
    });
    if (changed) {
      await this.events.emit({
        type: EventType.ConfigChanged,
        // Names only — the values are the secret part.
        message: `Custom environment variables updated (${vars.length ? vars.map((v) => v.key).join(", ") : "none"}) — restart to apply`,
        serverId: id,
      });
    }
    return this.toSummary(updated as ServerRow);
  }

  /**
   * Make sure the bridge network this spec attaches to actually exists. Docker's own
   * failure here is "(HTTP code 404) no such container - network palisade-net not found",
   * which reads like a container problem and sent a user hunting (GH #31). Host-network
   * specs have no EndpointsConfig, so this is a no-op for them.
   */
  /** The manager setting if one is stored, else the AUTO_CREATE_NETWORK env var. */
  private async autoCreateNetwork(): Promise<boolean> {
    return (await this.settings.getAutoCreateNetwork()) ?? loadEnv().AUTO_CREATE_NETWORK;
  }

  private async ensureSpecNetwork(spec: Docker.ContainerCreateOptions): Promise<void> {
    for (const name of Object.keys(spec.NetworkingConfig?.EndpointsConfig ?? {})) {
      // null = we couldn't ask (socket-proxy denies network APIs). Only a CONFIRMED
      // absence is acted on, so a locked-down install keeps working exactly as before
      // and Docker's own error stays the backstop.
      const exists = await Promise.resolve()
        .then(() => this.docker.networkExists(name))
        .catch(() => null);
      if (exists !== false) continue;
      const created =
        (await this.autoCreateNetwork()) &&
        (await this.docker.createBridgeNetwork(name).catch(() => false));
      if (created && name === this.endpoints.sharedNetworkName()) {
        // We just made the bridge this server will sit on — join it ourselves too,
        // or the manager still couldn't reach the server it is about to start.
        await Promise.resolve()
          .then(() => this.endpoints.ensureManagerNetworks())
          .catch(() => undefined);
      }
      if (!created) {
        throw new Error(
          `the Docker network "${name}" does not exist and could not be created ` +
            `automatically. Create it once on the host with: docker network create ${name} ` +
            `(or set GAME_HOST_NETWORK=true to run game servers on the host network instead).`,
        );
      }
    }
  }

  /**
   * Degraded-health note for a RUNNING server — the game process is up but a
   * service it depends on isn't. Derived live from the DST shard tracker (in-
   * memory; re-populates within ~25s of adoption from the log stream), so it
   * clears itself the moment the condition does. Null = healthy.
   */
  private healthNoteFor(id: string): string | null {
    const dst = this.dstHeal.get(id);
    if (dst) {
      // Failures arrive every ~25s while unregistered; "fresh" = still failing.
      if (dst.lastFail && Date.now() - dst.lastFail < 90_000) {
        return "Not registered with Klei — their lobby is answering 503. The server won't appear in Browse Games and the caves shard can't link until it recovers (auto-restarts then). Direct console joins still work.";
      }
      if (dst.lastFail && !dst.linked) {
        return "Caves shard not linked — waiting for the automatic relink restart after the Klei outage.";
      }
    }
    // Unreachable by any good path (manager off ark-net, ports unpublished): the
    // game is fine, but Palisade can't talk to it, so this is exactly the
    // "running but degraded" case — and it names the fix (GH #21).
    const addressing = this.endpoints.addressingNote(id);
    if (addressing) return addressing;
    // Generic (all queryable games): the player-count probe was answering this
    // run and has gone silent — the game process is likely hung even though its
    // container is up. Only fires after a successful probe, so games with no
    // usable query/credentials never alarm.
    const probe = this.players.probeFailingSince(id);
    if (probe) {
      const min = Math.max(1, Math.round(probe.failingForMs / 60_000));
      return `Not answering status queries for ~${min} min — the game process may be hung even though its container is running. A restart usually clears it.`;
    }
    return null;
  }

  private toSummary(row: ServerRow, imageReady = false): ServerSummary {
    if (!row) throw new NotFoundException("Server not found");
    // Join password is shown so it can be copied for the in-game prompt. It lives in
    // the encrypted field; an ARK server not saved since then may still carry it as
    // the ServerPassword setting, which wins because the runtime launches with it.
    const catalogPw = (JSON.parse(row.configJson) as ServerConfigValues).values?.["ServerPassword"];
    let joinPassword: string | null =
      typeof catalogPw === "string" && catalogPw.trim() ? catalogPw : null;
    if (!joinPassword && row.serverPasswordEnc) {
      try {
        joinPassword = this.crypto.decrypt(row.serverPasswordEnc) || null;
      } catch {
        /* undecryptable — treat as unset */
      }
    }
    return {
      id: row.id,
      name: row.name,
      game: row.game as Game,
      map: row.map,
      state: row.state as ServerState,
      clusterId: row.clusterId,
      ports: this.portsOf(row) ?? DEFAULT_PORTS,
      installedBuildId: row.installedBuildId,
      updateAvailable: row.updateAvailable,
      modUpdateAvailable: row.modUpdateAvailable,
      imageTag: row.imageTag,
      updateMode: gameUpdateMode(row.game as Game),
      crashReason: row.state === ServerState.Crashed ? row.crashReason : null,
      healthNote: row.state === ServerState.Running ? this.healthNoteFor(row.id) : null,
      imageReady,
      configDirty: row.configDirty,
      joinPassword,
      hasAdminPassword: Boolean(row.adminPasswordEnc),
      // Cached only — summaries are hot; the stats poll keeps the cache warm.
      playersOnline: this.players.cached(row.id)?.online ?? null,
      maxPlayers: row.maxPlayers,
      modIds: JSON.parse(row.modIds) as number[],
      ramLimitMb: row.ramLimitMb,
      cpuLimit: row.cpuLimit,
      backupKeep: row.backupKeep,
      hostNetwork: row.hostNetwork,
      // Names only. Values are secrets (Steam credentials, API keys) and are
      // readable solely through the admin-gated extra-env endpoint.
      extraEnvKeys: this.readExtraEnv(row.extraEnvEnc).map((e) => e.key),
      artwork: row.artworkJson ? (JSON.parse(row.artworkJson) as GameArtwork) : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  /** Merge a per-server artwork override (each kind: a URL to pin, or null to
   *  clear back to the game default). Returns the updated summary. */
  async setArtwork(id: string, patch: Partial<GameArtwork>): Promise<ServerSummary> {
    const server = await this.prisma.server.findUnique({ where: { id } });
    if (!server) throw new NotFoundException("Server not found");
    const current = (server.artworkJson ? JSON.parse(server.artworkJson) : {}) as Partial<GameArtwork>;
    // Only keys PRESENT in the request may change: the validated DTO instance
    // materializes every declared field, so absent kinds arrive as own
    // `undefined` properties — a naive spread would clobber previously-pinned
    // kinds with undefined (picking a banner used to wipe the cover).
    const sent = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
    const merged = { ...current, ...sent };
    // Drop null/empty keys so an all-default override stores as NULL, not "{}".
    const clean = Object.fromEntries(Object.entries(merged).filter(([, v]) => v));
    const updated = await this.prisma.server.update({
      where: { id },
      data: { artworkJson: Object.keys(clean).length ? JSON.stringify(clean) : null },
    });
    return this.toSummary(updated as ServerRow, await this.docker.imageExists(IMAGES[server.game as Game]).catch(() => false));
  }
}

function assertRequiredField(game: Game, meta: PasswordFieldMeta, value: string | undefined): void {
  const min = meta.minLength ?? 1;
  if (meta.required && (value ?? "").length < min) {
    const field = meta.label.replace(/\s*\(required\)$/, "");
    throw new BadRequestException(
      `${field} is required for ${GAME_LABELS[game]}${min > 1 ? ` (at least ${min} characters)` : ""}.`,
    );
  }
}

function assertMaxPlayers(game: Game, maxPlayers: number): void {
  const cap = MAX_PLAYERS_BY_GAME[game];
  if (maxPlayers > cap) {
    throw new BadRequestException(`${GAME_LABELS[game]} allows at most ${cap} players.`);
  }
}

function assertConanSchedules(game: Game, values: Record<string, unknown>): void {
  const err = game === Game.CONAN ? conanScheduleError(values) : null;
  if (err) throw new BadRequestException(err);
}

function assertDragonwildsOwnerId(ownerId: string | undefined): void {
  if (!DRAGONWILDS_OWNER_ID_RE.test(ownerId ?? "")) {
    throw new BadRequestException(
      "Dragonwilds needs your 32-character Player ID (bottom of the in-game Settings menu) as the owner.",
    );
  }
}

/** Pre-1.8.0 mornedhels images could record a build SteamCMD never installed, then skip
 *  every later update (GH #173). This is the image's own enshrouded-force-update. */
export async function clearStaleEnshroudedMarker(gamefiles: string): Promise<boolean> {
  const marker = await readFile(join(gamefiles, "current_version"), "utf8").catch(() => null);
  if (marker === null) return false;
  const steamapps = join(gamefiles, "server", "steamapps");
  const acf = await readFile(join(steamapps, `appmanifest_${STEAM_APP_ID[Game.ENSHROUDED]}.acf`), "utf8").catch(() => "");
  if (String(parseAcfBuildId(acf)) === marker.trim()) return false;
  await rm(join(gamefiles, "current_version"), { force: true });
  await rm(steamapps, { recursive: true, force: true });
  return true;
}

/** The last invite code the server wrote into its EOS session settings. */
export function dragonwildsInviteCode(log: string): string | null {
  const codes = log.match(/\["JoinCode"\] written with key\[xz\] value\[([A-Z0-9]{4}-[A-Z0-9]{4})\]/g);
  const last = codes?.[codes.length - 1]?.match(/value\[([A-Z0-9-]+)\]/);
  return last?.[1] ?? null;
}
