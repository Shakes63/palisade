/** Which game an instance runs. */
export enum Game {
  /** ARK: Survival Ascended — Windows binary via Proton, CurseForge mods. */
  ASA = "ASA",
  /** ARK: Survival Evolved — native Linux, Steam Workshop mods. */
  ASE = "ASE",
  /** Conan Exiles (Enhanced) — native Linux, Steam Workshop mods. */
  CONAN = "CONAN",
  /** Palworld — native Linux, env-driven; RCON (no Workshop mods). */
  PALWORLD = "PALWORLD",
  PALWORLD_WINE = "PALWORLD_WINE",
  /** Minecraft (Java) — itzg image, downloads the server jar itself; TCP, RCON. */
  MINECRAFT = "MINECRAFT",
  /** Icarus — mornedhels image (SteamCMD under Wine), env-driven; NO network RCON. */
  ICARUS = "ICARUS",
  /** Minecraft (Bedrock) — itzg bedrock image, env-driven; TCP + UDP; NO network RCON. */
  BEDROCK = "BEDROCK",
  /** Valheim — lloesche image (native Linux SteamCMD), env-driven; UDP; NO RCON. */
  VALHEIM = "VALHEIM",
  /** 7 Days to Die — vinanrra/LinuxGSM image; we render sdtdserver.xml; telnet console. */
  SEVEN_DAYS = "SEVEN_DAYS",
  /** Enshrouded — mornedhels image (SteamCMD under Proton), env-driven; UDP; NO RCON. */
  ENSHROUDED = "ENSHROUDED",
  /** Project Zomboid — danixu86 image (native Java server); RCON + Steam Workshop mods. */
  ZOMBOID = "ZOMBOID",
  /** V Rising — trueosiris image (SteamCMD under Wine), env-driven JSON settings; RCON. */
  VRISING = "VRISING",
  /** Sons of the Forest — jammsen image (SteamCMD under Wine); we render dedicatedserver.cfg; NO RCON. */
  SOTF = "SOTF",
  /** Satisfactory — wolveix image (native Linux), env-driven; HTTPS server API (no RCON). */
  SATISFACTORY = "SATISFACTORY",
  /** Life is Feudal: Your Own — ich777 image (Wine + bundled MariaDB); we patch world_1.xml; NO RCON. */
  LIF = "LIF",
  /** American Truck Simulator — ich777 image (native Linux); we patch server_config.sii; NO RCON. */
  ATS = "ATS",
  /** Euro Truck Simulator 2 — ich777 image (native Linux, ATS twin); we patch server_config.sii; NO RCON. */
  ETS2 = "ETS2",
  /** Core Keeper — escaping image (native Linux), env-driven; Steam-relay Game ID joins, NO ports/RCON. */
  CORE_KEEPER = "CORE_KEEPER",
  /** Terraria — ryshe TShock image (native); we render TShock's config.json; REST API for counts. */
  TERRARIA = "TERRARIA",
  /** Factorio — factoriotools image (native); server-settings.json + rconpw; full Source RCON. */
  FACTORIO = "FACTORIO",
  /** Rust — didstopia image (native), env-driven; legacy Source RCON + A2S; Oxide toggle. */
  RUST = "RUST",
  /** BeamNG.drive via BeamMP — rouhim image (native), env-driven; AuthKey required; NO RCON/query. */
  BEAMMP = "BEAMMP",
  /** OpenTTD — ich777 image (downloads OpenTTD itself); we render openttd.cfg/private.cfg/secrets.cfg; NO Source RCON (in-game console). */
  OPENTTD = "OPENTTD",
  CS2 = "CS2",
  DST = "DST",
  /** RuneScape: Dragonwilds — ferment9348 image (SteamCMD, native Linux), DedicatedServer.ini via image env; UDP; NO RCON (owner-only in-game admin). */
  DRAGONWILDS = "DRAGONWILDS",
}

/** Friendly game names for the UI. */
export const GAME_LABELS: Record<Game, string> = {
  [Game.ASA]: "ARK: Survival Ascended",
  [Game.ASE]: "ARK: Survival Evolved",
  [Game.CONAN]: "Conan Exiles",
  [Game.PALWORLD]: "Palworld",
  [Game.PALWORLD_WINE]: "Palworld (Wine — full mods)",
  [Game.MINECRAFT]: "Minecraft (Java)",
  [Game.ICARUS]: "Icarus",
  [Game.BEDROCK]: "Minecraft (Bedrock)",
  [Game.VALHEIM]: "Valheim",
  [Game.SEVEN_DAYS]: "7 Days to Die",
  [Game.ENSHROUDED]: "Enshrouded",
  [Game.ZOMBOID]: "Project Zomboid",
  [Game.VRISING]: "V Rising",
  [Game.SOTF]: "Sons of the Forest",
  [Game.SATISFACTORY]: "Satisfactory",
  [Game.LIF]: "Life is Feudal: Your Own",
  [Game.ATS]: "American Truck Simulator",
  [Game.ETS2]: "Euro Truck Simulator 2",
  [Game.CORE_KEEPER]: "Core Keeper",
  [Game.TERRARIA]: "Terraria",
  [Game.FACTORIO]: "Factorio",
  [Game.RUST]: "Rust",
  [Game.BEAMMP]: "BeamNG.drive (BeamMP)",
  [Game.OPENTTD]: "OpenTTD",
  [Game.CS2]: "Counter-Strike 2",
  [Game.DST]: "Don't Starve Together",
  [Game.DRAGONWILDS]: "RuneScape: Dragonwilds",
};

/** SteamCMD app IDs for the dedicated server (anonymous login). */
export const STEAM_APP_ID: Record<Game, number> = {
  [Game.ASA]: 2430930,
  [Game.ASE]: 376030,
  [Game.CONAN]: 443030,
  [Game.PALWORLD]: 2394010,
  [Game.PALWORLD_WINE]: 2394010,
  // Minecraft isn't on Steam — the itzg image downloads the server jar from
  // Mojang/its build sources. This is only read by the ASA-only game-file cache,
  // so the value is unused for Minecraft.
  [Game.MINECRAFT]: 0,
  // Icarus dedicated server (the image installs it via SteamCMD under Wine).
  [Game.ICARUS]: 2089300,
  // Bedrock isn't on Steam — the itzg image downloads Mojang's Bedrock server. Unused.
  [Game.BEDROCK]: 0,
  // Valheim dedicated server (the lloesche image installs it via SteamCMD on boot).
  [Game.VALHEIM]: 896660,
  // 7 Days to Die dedicated server (LinuxGSM installs it via SteamCMD on boot).
  [Game.SEVEN_DAYS]: 294420,
  // Enshrouded dedicated server (the mornedhels image installs it via SteamCMD).
  [Game.ENSHROUDED]: 2278520,
  // Project Zomboid dedicated server (baked into the danixu86 image at build time).
  [Game.ZOMBOID]: 380870,
  // V Rising dedicated server (the trueosiris image installs it via SteamCMD).
  [Game.VRISING]: 1829350,
  // Sons of the Forest dedicated server (the jammsen image installs it via SteamCMD).
  [Game.SOTF]: 2465200,
  // Satisfactory dedicated server (the wolveix image installs it via SteamCMD).
  [Game.SATISFACTORY]: 1690800,
  // Life is Feudal: Your Own dedicated server (the ich777 image installs it via SteamCMD).
  [Game.LIF]: 320850,
  // American Truck Simulator dedicated server (the ich777 image installs it via SteamCMD).
  [Game.ATS]: 2239530,
  // Euro Truck Simulator 2 dedicated server (the ich777 image installs it via SteamCMD).
  [Game.ETS2]: 1948160,
  // Core Keeper dedicated server (the escaping image installs it via SteamCMD).
  [Game.CORE_KEEPER]: 1963720,
  // Terraria isn't installed via SteamCMD — the ryshe image bakes TShock in. Unused.
  [Game.TERRARIA]: 0,
  // Factorio isn't on SteamCMD — the factoriotools image bundles the headless server. Unused.
  [Game.FACTORIO]: 0,
  // Rust dedicated server (the didstopia image installs it via SteamCMD on boot).
  [Game.RUST]: 258550,
  // BeamMP isn't on Steam — the rouhim image bundles the BeamMP server. Unused.
  [Game.BEAMMP]: 0,
  [Game.OPENTTD]: 0, // OpenTTD isn't Steam-installed (downloaded from openttd.org)
  [Game.CS2]: 730, // the CS2 dedicated server installs via the game's own app id (anonymous)
  [Game.DST]: 343050, // Don't Starve Together Dedicated Server
  [Game.DRAGONWILDS]: 4019830, // RuneScape: Dragonwilds Dedicated Server
};

/**
 * The STORE (game) Steam app id, distinct from STEAM_APP_ID above which is the
 * DEDICATED-SERVER app id used by SteamCMD. SteamGridDB indexes artwork under
 * the game's store id, not the server id — e.g. ASA art lives on 2399830 (game),
 * not 2430930 (server); Palworld on 1623730, not 2394010. 0 = not on Steam
 * (Minecraft/Bedrock resolve art by name search instead).
 */
export const STORE_APP_ID: Record<Game, number> = {
  [Game.ASA]: 2399830,
  [Game.ASE]: 346110,
  [Game.CONAN]: 440900,
  [Game.PALWORLD]: 1623730,
  [Game.PALWORLD_WINE]: 1623730,
  [Game.MINECRAFT]: 0,
  [Game.ICARUS]: 1149460,
  [Game.BEDROCK]: 0,
  [Game.VALHEIM]: 892970,
  [Game.SEVEN_DAYS]: 251570,
  [Game.ENSHROUDED]: 1203620,
  [Game.ZOMBOID]: 108600,
  [Game.VRISING]: 1604030,
  [Game.SOTF]: 1326470,
  [Game.SATISFACTORY]: 526870,
  [Game.LIF]: 290080,
  [Game.ATS]: 270880,
  [Game.ETS2]: 227300,
  [Game.CORE_KEEPER]: 1621690,
  [Game.TERRARIA]: 105600,
  [Game.FACTORIO]: 427520,
  [Game.RUST]: 252490,
  [Game.BEAMMP]: 284160,
  [Game.OPENTTD]: 1536610, // Steam store page (for SteamGridDB artwork)
  [Game.CS2]: 730,
  [Game.DST]: 322330,
  [Game.DRAGONWILDS]: 1374490,
};

/** Steam Workshop "consumer" app ids for mod downloads (ARK: Survival Evolved /
 *  Conan Exiles). ASA uses CurseForge instead, so it has no Workshop app id. */
export const ASE_WORKSHOP_APP_ID = 346110;
export const ZOMBOID_WORKSHOP_APP_ID = 108600;
export const CONAN_WORKSHOP_APP_ID = 440900;

/** The Steam Workshop app id for a game, or undefined for CurseForge games (ASA).
 *  Doubles as the "is this a Workshop game?" check across the mods code. */
export function workshopAppId(game: Game): number | undefined {
  if (game === Game.ASE) return ASE_WORKSHOP_APP_ID;
  if (game === Game.CONAN) return CONAN_WORKSHOP_APP_ID;
  if (game === Game.ZOMBOID) return ZOMBOID_WORKSHOP_APP_ID;
  return undefined;
}

/**
 * Per-game icons (Steam store headers — stable CDN URLs). Used for the spawned
 * containers' Unraid icon label and anywhere the UI wants a game badge.
 */
export const GAME_ICONS: Record<Game, string> = {
  [Game.ASA]: "https://cdn.cloudflare.steamstatic.com/steam/apps/2399830/header.jpg",
  [Game.ASE]: "https://cdn.cloudflare.steamstatic.com/steam/apps/346110/header.jpg",
  [Game.CONAN]: "https://cdn.cloudflare.steamstatic.com/steam/apps/440900/header.jpg",
  [Game.PALWORLD]: "https://cdn.cloudflare.steamstatic.com/steam/apps/1623730/header.jpg",
  [Game.PALWORLD_WINE]: "https://cdn.cloudflare.steamstatic.com/steam/apps/1623730/header.jpg",
  // Minecraft has no Steam page; use the Wikimedia logo thumbnail (cosmetic — a
  // 404 just falls back to Unraid's default container icon).
  [Game.MINECRAFT]:
    "https://upload.wikimedia.org/wikipedia/commons/thumb/8/85/Minecraft_2024_logo.svg/512px-Minecraft_2024_logo.svg.png",
  [Game.ICARUS]: "https://cdn.cloudflare.steamstatic.com/steam/apps/1149460/header.jpg",
  // Same Minecraft logo as the Java edition (cosmetic; a 404 just falls back).
  [Game.BEDROCK]:
    "https://upload.wikimedia.org/wikipedia/commons/thumb/8/85/Minecraft_2024_logo.svg/512px-Minecraft_2024_logo.svg.png",
  [Game.VALHEIM]: "https://cdn.cloudflare.steamstatic.com/steam/apps/892970/header.jpg",
  [Game.SEVEN_DAYS]: "https://cdn.cloudflare.steamstatic.com/steam/apps/251570/header.jpg",
  [Game.ENSHROUDED]: "https://cdn.cloudflare.steamstatic.com/steam/apps/1203620/header.jpg",
  [Game.ZOMBOID]: "https://cdn.cloudflare.steamstatic.com/steam/apps/108600/header.jpg",
  [Game.VRISING]: "https://cdn.cloudflare.steamstatic.com/steam/apps/1604030/header.jpg",
  [Game.SOTF]: "https://cdn.cloudflare.steamstatic.com/steam/apps/1326470/header.jpg",
  [Game.SATISFACTORY]: "https://cdn.cloudflare.steamstatic.com/steam/apps/526870/header.jpg",
  [Game.LIF]: "https://cdn.cloudflare.steamstatic.com/steam/apps/290080/header.jpg",
  [Game.ATS]: "https://cdn.cloudflare.steamstatic.com/steam/apps/270880/header.jpg",
  [Game.ETS2]: "https://cdn.cloudflare.steamstatic.com/steam/apps/227300/header.jpg",
  [Game.CORE_KEEPER]: "https://cdn.cloudflare.steamstatic.com/steam/apps/1621690/header.jpg",
  [Game.TERRARIA]: "https://cdn.cloudflare.steamstatic.com/steam/apps/105600/header.jpg",
  [Game.FACTORIO]: "https://cdn.cloudflare.steamstatic.com/steam/apps/427520/header.jpg",
  [Game.RUST]: "https://cdn.cloudflare.steamstatic.com/steam/apps/252490/header.jpg",
  [Game.BEAMMP]: "https://cdn.cloudflare.steamstatic.com/steam/apps/284160/header.jpg",
  [Game.OPENTTD]: "https://cdn.cloudflare.steamstatic.com/steam/apps/1536610/header.jpg",
  [Game.CS2]: "https://cdn.cloudflare.steamstatic.com/steam/apps/730/header.jpg",
  [Game.DST]: "https://cdn.cloudflare.steamstatic.com/steam/apps/322330/header.jpg",
  [Game.DRAGONWILDS]: "https://cdn.cloudflare.steamstatic.com/steam/apps/1374490/header.jpg",
};

/** CurseForge numeric game id for ASA (used by the mod browser). */
export const ASA_CURSEFORGE_GAME_ID = 83374;

/** CurseForge numeric game id for Minecraft, and the "Modpacks" class id — the
 *  Minecraft mods tab browses modpacks (itzg installs them via AUTO_CURSEFORGE). */
export const MINECRAFT_CURSEFORGE_GAME_ID = 432;
export const MINECRAFT_CURSEFORGE_MODPACK_CLASS_ID = 4471;

/** CurseForge game id + (optional) class id for a game's mod browser, or undefined
 *  for non-CurseForge games. ASA browses all classes; Minecraft browses modpacks. */
export function curseforgeBrowse(game: Game): { gameId: number; classId?: number } | undefined {
  if (game === Game.ASA) return { gameId: ASA_CURSEFORGE_GAME_ID };
  if (game === Game.MINECRAFT)
    return { gameId: MINECRAFT_CURSEFORGE_GAME_ID, classId: MINECRAFT_CURSEFORGE_MODPACK_CLASS_ID };
  return undefined;
}

/**
 * Rough expected RAM (MB) for a populated server of each game — used by the start
 * guard to warn before a start would exceed free host RAM. Grounded in real usage
 * (ASA is by far the heaviest; two of them OOM'd a 32 GB box). A server's own
 * ramLimitMb, when set, overrides this estimate.
 */
export const RAM_ESTIMATE_MB: Record<Game, number> = {
  [Game.ASA]: 16000,
  [Game.ASE]: 7000,
  [Game.CONAN]: 7000,
  [Game.PALWORLD]: 8000,
  [Game.PALWORLD_WINE]: 10000,
  // Vanilla Java is light (~2-3 GB); modpacks run heavier. 4 GB is a safe headroom
  // estimate for the start guard — a server's own ramLimitMb overrides it.
  [Game.MINECRAFT]: 4000,
  // Icarus is heavy (RocketWerkz recommend 16 GB); 12 GB is a realistic populated
  // estimate for the start guard.
  [Game.ICARUS]: 12000,
  // Bedrock is a lightweight native server (~1-2 GB even populated).
  [Game.BEDROCK]: 2000,
  // Valheim is light — ~2-4 GB for a populated world.
  [Game.VALHEIM]: 3000,
  // 7 Days to Die is fairly heavy (Unity + RWG) — ~5-8 GB populated.
  [Game.SEVEN_DAYS]: 6000,
  // Enshrouded is heavy (mornedhels recommend 16 GB) — 8 GB is a realistic estimate.
  [Game.ENSHROUDED]: 8000,
  // Project Zomboid runs a JVM — ~2-4 GB vanilla, more with mods.
  [Game.ZOMBOID]: 4000,
  // V Rising under Wine — Stunlock recommend ~6 GB for a populated server.
  [Game.VRISING]: 6000,
  // Sons of the Forest under Wine is heavy — jammsen recommend 8-16 GB.
  [Game.SOTF]: 12000,
  // Satisfactory: 8-16 GB recommended; grows with factory size/late game.
  [Game.SATISFACTORY]: 8000,
  // LiF:YO under Wine PLUS the bundled MariaDB — ~6-8 GB populated.
  [Game.LIF]: 8000,
  // ATS's dedicated server is tiny — well under 2 GB even with 8 players.
  [Game.ATS]: 2000,
  [Game.ETS2]: 2000,
  // Core Keeper's server is lightweight (~1-2 GB even populated).
  [Game.CORE_KEEPER]: 2000,
  // Terraria/TShock is tiny — ~1-1.5 GB even on a large world.
  [Game.TERRARIA]: 1500,
  // Factorio's headless server: ~2-4 GB on a megabase, far less early on.
  [Game.FACTORIO]: 3000,
  // Rust is HUNGRY — ~6 GB on a small map, 10+ on default 3500 worlds.
  [Game.RUST]: 8000,
  // The BeamMP server is a featherweight relay (physics run on clients) — well under 1 GB.
  [Game.BEAMMP]: 1000,
  [Game.OPENTTD]: 1000, // OpenTTD is tiny (a few hundred MB even on a big map)
  [Game.CS2]: 4000, // the CS2 server sits around 2-4 GB in play
  [Game.DST]: 1500, // DST is featherweight (a few hundred MB per shard)
  [Game.DRAGONWILDS]: 8000, // Jagex: 2 GB + 1 GB per player, 6 players
};

/**
 * Approximate on-disk INSTALL footprint per game (MB), used by the start-time disk
 * preflight to refuse a first boot that would fill the data volume and corrupt a
 * half-downloaded install. Deliberately GENEROUS (real download + unpack + margin) —
 * over-estimating only costs a rare, clearly-explained "free up disk" prompt, while
 * under-estimating risks the corruption we're guarding against. Only consulted for a
 * COLD start (nothing installed yet); a warm restart just needs the runtime floor.
 */
export const DISK_INSTALL_MB: Record<Game, number> = {
  [Game.ASA]: 15000, // ~13 GB depot
  [Game.ASE]: 12000,
  [Game.CONAN]: 45000, // Conan's install is famously ~40 GB
  [Game.PALWORLD]: 8000,
  [Game.PALWORLD_WINE]: 12000, // Windows depot under Wine
  [Game.MINECRAFT]: 3000, // vanilla is tiny; modpacks pull much more
  [Game.ICARUS]: 15000,
  [Game.BEDROCK]: 2000,
  [Game.VALHEIM]: 3000,
  [Game.SEVEN_DAYS]: 18000, // ~17 GB via LinuxGSM
  [Game.ENSHROUDED]: 12000,
  [Game.ZOMBOID]: 5000,
  [Game.VRISING]: 6000,
  [Game.SOTF]: 12000,
  [Game.SATISFACTORY]: 15000,
  [Game.LIF]: 8000,
  [Game.ATS]: 10000, // base + the map DLC most servers run
  [Game.ETS2]: 12000, // ETS2 base + map DLC is large
  [Game.CORE_KEEPER]: 3000,
  [Game.TERRARIA]: 2000,
  [Game.FACTORIO]: 3000,
  [Game.RUST]: 25000, // Rust's server files are ~20-25 GB
  [Game.BEAMMP]: 3000,
  [Game.OPENTTD]: 1000, // ~25 MB download + saves
  [Game.CS2]: 62000, // Valve says 60 GB for the CS2 dedicated server
  [Game.DST]: 3000, // ~1.3 GB install + saves
  [Game.DRAGONWILDS]: 6000, // ~5 GB install + SteamCMD + saves
};

/**
 * The largest player count each game actually supports, so the create form can cap
 * the field instead of accepting a nonsensical value (e.g. 70 for Icarus, which tops
 * out at 20). Some are hard engine limits (Valheim 10, Enshrouded 16, Icarus 20 after
 * RocketWerkz raised it from 8); the rest are sane practical ceilings.
 */
export const MAX_PLAYERS_BY_GAME: Record<Game, number> = {
  [Game.ASA]: 127,
  [Game.ASE]: 127,
  [Game.CONAN]: 40, // Conan Exiles server hard cap
  [Game.PALWORLD]: 32, // Palworld dedicated hard cap
  [Game.PALWORLD_WINE]: 32,
  [Game.MINECRAFT]: 100, // no hard cap; a sane ceiling
  [Game.ICARUS]: 20, // was 8, RocketWerkz raised the ceiling to 20 slots
  [Game.BEDROCK]: 30,
  [Game.VALHEIM]: 10, // Iron Gate design cap (P2P networking)
  [Game.SEVEN_DAYS]: 64,
  [Game.ENSHROUDED]: 16, // SERVER_SLOT_COUNT hard range 1–16
  [Game.ZOMBOID]: 64, // no hard cap; 32+ needs serious JVM memory
  [Game.VRISING]: 40, // Stunlock's supported ceiling (MaxConnectedUsers)
  [Game.SOTF]: 8, // Endnight's design cap for multiplayer
  [Game.SATISFACTORY]: 16, // no hard cap; >8 needs serious hardware (default is 4)
  [Game.LIF]: 64, // world_1.xml maxPlayers hard range 1-64
  [Game.ATS]: 8, // SCS's hard cap for Convoy sessions
  [Game.ETS2]: 8, // same SCS Convoy cap
  [Game.CORE_KEEPER]: 20, // no hard cap; the game is designed for 1-8
  [Game.TERRARIA]: 255, // Terraria's protocol cap
  [Game.FACTORIO]: 100, // no hard cap (0 = unlimited); a sane ceiling
  [Game.RUST]: 200, // no hard cap; a sane ceiling for self-hosting
  [Game.BEAMMP]: 64, // no hard cap; practical ceiling (physics load is client-side)
  [Game.OPENTTD]: 255, // OpenTTD max_clients hard cap
  [Game.CS2]: 64, // engine ceiling; community servers usually run 10-32
  [Game.DST]: 64, // engine max_players cap
  [Game.DRAGONWILDS]: 6, // "Maximum allowed player number by this build is 6"
};

/** The default player count the create form pre-fills per game (a sensible starting
 *  point, always <= MAX_PLAYERS_BY_GAME). */
export const DEFAULT_MAX_PLAYERS_BY_GAME: Record<Game, number> = {
  [Game.ASA]: 70,
  [Game.ASE]: 70,
  [Game.CONAN]: 40,
  [Game.PALWORLD]: 16,
  [Game.PALWORLD_WINE]: 16,
  [Game.MINECRAFT]: 20,
  [Game.ICARUS]: 8,
  [Game.BEDROCK]: 10,
  [Game.VALHEIM]: 10,
  [Game.SEVEN_DAYS]: 8,
  [Game.ENSHROUDED]: 16,
  [Game.ZOMBOID]: 16,
  [Game.VRISING]: 10,
  [Game.SOTF]: 8,
  [Game.SATISFACTORY]: 4,
  [Game.LIF]: 16,
  [Game.ATS]: 8,
  [Game.ETS2]: 8,
  [Game.CORE_KEEPER]: 8,
  [Game.TERRARIA]: 8,
  [Game.FACTORIO]: 10,
  [Game.RUST]: 50,
  [Game.BEAMMP]: 10,
  [Game.OPENTTD]: 25, // OpenTTD default max_clients
  [Game.CS2]: 10, // the image's CS2_MAXPLAYERS default
  [Game.DST]: 6, // Klei's default
  [Game.DRAGONWILDS]: 6,
};

/** A password field on the create form: whether to show it at all, its label, an
 *  optional help line, and whether it's required (with a minimum length). */
export interface PasswordFieldMeta {
  show: boolean;
  label: string;
  help?: string;
  required?: boolean;
  minLength?: number;
}

/**
 * The admin/console password field, per game. Only games with a password-based admin
 * path show it — ARK-family + Conan + Palworld + Minecraft gate RCON with it, Icarus
 * uses it for the in-game /AdminLogin, and 7DTD uses it as the telnet console
 * password. Bedrock has no such password; Valheim admins are a Steam-ID allowlist;
 * Enshrouded derives its admin role from the join password — so those hide the field.
 */
export const ADMIN_PASSWORD_META: Record<Game, PasswordFieldMeta> = {
  [Game.ASA]: { show: true, label: "Admin password (enables RCON)" },
  [Game.ASE]: { show: true, label: "Admin password (enables RCON)" },
  [Game.CONAN]: { show: true, label: "Admin password (enables RCON)" },
  [Game.PALWORLD]: { show: true, label: "Admin password (enables RCON)" },
  [Game.PALWORLD_WINE]: { show: true, label: "Admin password (enables RCON)" },
  [Game.MINECRAFT]: { show: true, label: "RCON password (enables the console)" },
  [Game.ICARUS]: { show: true, label: "Admin password (in-game /AdminLogin)" },
  [Game.BEDROCK]: { show: false, label: "" },
  [Game.VALHEIM]: { show: false, label: "" },
  [Game.SEVEN_DAYS]: {
    show: true,
    label: "Telnet / admin password",
    help: "Gates the in-app 7 Days to Die console (telnet).",
  },
  [Game.ENSHROUDED]: { show: false, label: "" },
  [Game.ZOMBOID]: {
    show: true,
    label: "Admin + RCON password (required)",
    help: "Project Zomboid requires an admin password on first boot; it also gates RCON.",
    required: true,
    minLength: 5,
  },
  [Game.VRISING]: { show: true, label: "RCON password (enables the console)" },
  [Game.SOTF]: { show: false, label: "" }, // no RCON/console; admins via ownerswhitelist
  [Game.SATISFACTORY]: {
    show: true,
    label: "Admin password (claims the server)",
    help: "Palisade claims the server through its API on first boot with this password — no in-game claim needed. It also unlocks the in-game Server Manager.",
  },
  [Game.LIF]: {
    show: true,
    label: "GM / admin password",
    help: "Unlocks in-game GM mode. NOTE: the game files (and config) install on the FIRST start, so name + passwords apply from the second start — restart once after the first boot.",
  },
  [Game.ATS]: { show: false, label: "" }, // no admin/console concept — session host moderates
  [Game.ETS2]: { show: false, label: "" },
  [Game.CORE_KEEPER]: { show: false, label: "" }, // no admin/console concept
  [Game.TERRARIA]: {
    show: true,
    label: "Admin / REST token (enables live player counts)",
    help: "Palisade talks to TShock's REST API with this token for player counts. Leave empty to disable the REST API.",
  },
  [Game.FACTORIO]: { show: true, label: "RCON password (enables the console)" },
  [Game.RUST]: { show: true, label: "RCON password (enables the console)" },
  [Game.BEAMMP]: {
    show: true,
    label: "BeamMP AuthKey (required)",
    help: "Free key from beammp.com/k/dashboard — required even for private servers (it authenticates the server, not players).",
    required: true,
    minLength: 10,
  },
  [Game.OPENTTD]: {
    show: true,
    label: "Admin console password (rcon)",
    help: "Sets rcon_password — lets an admin run server commands from the in-game multiplayer console.",
  },
  [Game.CS2]: { show: true, label: "RCON password (enables the console)" },
  [Game.DST]: {
    show: true,
    label: "Klei cluster token (required)",
    help: "Free token from accounts.klei.com → Games → Don't Starve Together → Game Servers. The server refuses to start without one.",
    required: true,
    minLength: 10,
  },
  // 1.0 dropped the AdminPassword key (verified live); admin is owner-only, so the
  // slot carries the mandatory OwnerId — the DST cluster-token precedent.
  [Game.DRAGONWILDS]: {
    show: true,
    label: "Owner Player ID (required)",
    help: "Your 32-character Player ID from the bottom of the in-game Settings menu. The server rejects every join without it, and only this player can ban and unban.",
    required: true,
    minLength: 32,
  },
};

/** The join (server) password field, per game. Every game can have one, but Valheim
 *  and Enshrouded REQUIRE one of >= 5 chars, so their fields are marked required. */
export const JOIN_PASSWORD_META: Record<Game, PasswordFieldMeta> = {
  [Game.ASA]: { show: true, label: "Server password (players need it to join)" },
  [Game.ASE]: { show: true, label: "Server password (players need it to join)" },
  [Game.CONAN]: { show: true, label: "Server password (players need it to join)" },
  [Game.PALWORLD]: { show: true, label: "Server password (players need it to join)" },
  [Game.PALWORLD_WINE]: { show: true, label: "Server password (players need it to join)" },
  [Game.MINECRAFT]: { show: true, label: "Server password (players need it to join)" },
  [Game.ICARUS]: { show: true, label: "Server password (players need it to join)" },
  [Game.BEDROCK]: { show: true, label: "Server password (players need it to join)" },
  [Game.VALHEIM]: {
    show: true,
    label: "Server password (required)",
    help: "Valheim requires a join password of at least 5 characters.",
    required: true,
    minLength: 5,
  },
  [Game.SEVEN_DAYS]: { show: true, label: "Server password (players need it to join)" },
  [Game.ENSHROUDED]: {
    show: true,
    label: "Server password (required)",
    help: "Enshrouded requires a password of at least 5 characters. Players join as Guest with it; append -admin for admin.",
    required: true,
    minLength: 5,
  },
  [Game.ZOMBOID]: { show: true, label: "Server password (players need it to join)" },
  [Game.VRISING]: { show: true, label: "Server password (players need it to join)" },
  [Game.SOTF]: { show: true, label: "Server password (players need it to join)" },
  [Game.SATISFACTORY]: { show: true, label: "Server password (players need it to join)" },
  [Game.LIF]: { show: true, label: "Server password (players need it to join)" },
  [Game.ATS]: {
    show: true,
    label: "Session password (players need it to join)",
    help: "Applies from the second start — the config file is seeded on the first boot.",
  },
  [Game.ETS2]: {
    show: true,
    label: "Session password (players need it to join)",
    help: "Applies from the second start — the config file is seeded on the first boot.",
  },
  // Core Keeper joins are gated by the secret Game ID itself (relay mode has no
  // password support), so there's no join-password field.
  [Game.CORE_KEEPER]: { show: false, label: "" },
  [Game.TERRARIA]: { show: true, label: "Server password (players need it to join)" },
  [Game.FACTORIO]: { show: true, label: "Game password (players need it to join)" },
  // Vanilla Rust has NO join-password concept — access control is via bans/whitelist plugins.
  [Game.RUST]: { show: false, label: "" },
  // The rouhim image doesn't expose BeamMP's join password; keep the server Private instead.
  [Game.BEAMMP]: { show: false, label: "" },
  [Game.OPENTTD]: { show: true, label: "Server password (players need it to join)" },
  [Game.CS2]: { show: true, label: "Server password (players need it to join)" },
  [Game.DST]: { show: true, label: "Server password (players need it to join)" },
  [Game.DRAGONWILDS]: { show: true, label: "World password (players need it to join)" },
};

/** Default port offsets within a per-server allocation block. */
export interface PortSet {
  game: number; // UDP, players connect here
  rawSocket: number; // UDP, game + 1 (only used with ?bRawSockets)
  query: number; // UDP, Steam query (vestigial on ASA — verify, see PLANNING.md)
  rcon: number; // TCP, internal management
}

export const DEFAULT_PORTS: PortSet = {
  game: 7777,
  rawSocket: 7778,
  query: 27015,
  rcon: 27020,
};

/** Official ASA maps known at build time (mod maps are added dynamically). */
export const ASA_OFFICIAL_MAPS = [
  "TheIsland_WP",
  "ScorchedEarth_WP",
  "TheCenter_WP",
  "Ragnarok_WP",
  "Aberration_WP",
  "Extinction_WP",
  "Valguero_WP",
  "Astraeos_WP",
  "LostColony_WP",
  "Genesis_WP",
  "BobsMissions_WP",
] as const;

export const ASE_OFFICIAL_MAPS = [
  "TheIsland",
  "TheCenter",
  "ScorchedEarth_P",
  "Aberration_P",
  "Extinction",
  "Valguero_P",
  "Genesis",
  "CrystalIsles",
  "Gen2",
  "LostIsland",
  "Fjordur",
  "Ragnarok",
] as const;

/** Conan Exiles maps. Exiled Lands is the base game; Isle of Siptah is a DLC map. */
export const CONAN_OFFICIAL_MAPS = ["ConanSandbox"] as const;

/** Palworld has a single world (no map selection). */
export const PALWORLD_OFFICIAL_MAPS = ["Palworld"] as const;

/**
 * Minecraft has no "map" — we repurpose the map field as the world generation type
 * (itzg's LEVEL_TYPE). These are the vanilla generators players actually pick.
 */
export const MINECRAFT_OFFICIAL_MAPS = [
  "minecraft:normal",
  "minecraft:flat",
  "minecraft:large_biomes",
  "minecraft:amplified",
] as const;

/** Icarus has no map at launch — the world is a "prospect" players create/select
 *  in-game across the game's maps. Single placeholder for the create form. */
export const ICARUS_OFFICIAL_MAPS = ["Prospect"] as const;

/** Bedrock, like Java, repurposes the map field as the world-generation type
 *  (itzg's LEVEL_TYPE — Bedrock uses these bare keywords, not the namespaced ids). */
export const BEDROCK_OFFICIAL_MAPS = ["DEFAULT", "FLAT", "LEGACY"] as const;

/** Valheim has a single procedurally-generated world (from a seed) — no map choice. */
export const VALHEIM_OFFICIAL_MAPS = ["Valheim"] as const;

/** 7 Days to Die: the handcrafted Navezgane map or a Random World Generation seed. */
export const SEVEN_DAYS_OFFICIAL_MAPS = ["Navezgane", "RWG"] as const;

/** Enshrouded has a single procedurally-generated world — no map choice. */
export const ENSHROUDED_OFFICIAL_MAPS = ["Enshrouded"] as const;

/** Project Zomboid: one huge fixed world (Knox Country). */
export const ZOMBOID_OFFICIAL_MAPS = ["Muldraugh, KY"] as const;

/** V Rising has a single fixed world (Vardoran) — no map choice. */
export const VRISING_OFFICIAL_MAPS = ["Vardoran"] as const;

/** Sons of the Forest has one island — we repurpose the map field as the GameMode
 *  the save is created with (like Minecraft's world type). */
export const SOTF_OFFICIAL_MAPS = ["Normal", "Hard", "Peaceful", "Creative"] as const;

/** Satisfactory has a single fixed planet — no map choice. */
export const SATISFACTORY_OFFICIAL_MAPS = ["Satisfactory"] as const;

/** LiF:YO has a single fixed 3x3 km island — no map choice. */
export const LIF_OFFICIAL_MAPS = ["Abella"] as const;

/** ATS's world is fixed by the server_packages export — no map choice here. */
export const ATS_OFFICIAL_MAPS = ["ATSWorld"] as const;

/** ETS2's world is fixed by the server_packages export — no map choice here. */
export const ETS2_OFFICIAL_MAPS = ["ETS2World"] as const;

/** Core Keeper worlds are procedural — we repurpose the map field as the world
 *  MODE the world is created with (like Minecraft's world type). */
export const CORE_KEEPER_OFFICIAL_MAPS = ["CKNormal", "CKHard", "CKCreative", "CKCasual"] as const;

/** Terraria worlds are procedural — we repurpose the map field as the world SIZE
 *  a NEW world is created with (autocreate 1/2/3). */
export const TERRARIA_OFFICIAL_MAPS = ["TerrariaSmall", "TerrariaMedium", "TerrariaLarge"] as const;

/** Factorio maps are procedural — we repurpose the map field as the map-gen PRESET
 *  a NEW save is generated with (the image's PRESET env). */
export const FACTORIO_OFFICIAL_MAPS = [
  "FactorioDefault",
  "rich-resources",
  "rail-world",
  "death-world",
  "death-world-marathon",
  "ribbon-world",
  "island",
] as const;

/** Rust maps are procedural — we repurpose the map field as the WORLD SIZE the map
 *  is generated with (RUST_SERVER_WORLDSIZE; bigger = much more RAM). */
export const RUST_OFFICIAL_MAPS = ["RustSmall", "RustMedium", "RustLarge"] as const;

/** BeamNG.drive's vanilla levels (BeamMP maps to /levels/<name>/info.json). */
export const BEAMMP_OFFICIAL_MAPS = [
  "gridmap_v2",
  "west_coast_usa",
  "east_coast_usa",
  "italy",
  "utah",
  "hirochi_raceway",
  "jungle_rock_island",
  "small_island",
  "industrial",
  "automation_test_track",
  "derby",
] as const;

/** OpenTTD has no named maps — the world is generated. We repurpose the map field as the
 *  LANDSCAPE (climate), written to openttd.cfg [game_creation] landscape. */
export const OPENTTD_OFFICIAL_MAPS = ["temperate", "arctic", "tropic", "toyland"] as const;

/** CS2 start maps: the Active Duty pool + classic hostage maps (CS2_STARTMAP). */
export const CS2_OFFICIAL_MAPS = [
  "de_dust2",
  "de_mirage",
  "de_inferno",
  "de_nuke",
  "de_ancient",
  "de_anubis",
  "de_train",
  "de_overpass",
  "de_vertigo",
  "cs_office",
  "cs_italy",
] as const;

/** DST has no map picker — worldgen comes from presets/in-game; one nominal entry. */
export const DST_OFFICIAL_MAPS = ["Together"] as const;
/** Dragonwilds has one map; world type (Standard/Custom/Creative) is picked in-client when a world is created. */
export const DRAGONWILDS_OFFICIAL_MAPS = ["Dragonwilds"] as const;

/** Friendly display names for known level names (raw level → label). */
export const MAP_LABELS: Record<string, string> = {
  // Conan Exiles
  ConanSandbox: "Exiled Lands",
  // Palworld
  Palworld: "Palpagos Islands",
  // Minecraft world-generation types (used in place of a map)
  "minecraft:normal": "Default",
  "minecraft:flat": "Superflat",
  "minecraft:large_biomes": "Large Biomes",
  "minecraft:amplified": "Amplified",
  // Icarus (world is a prospect chosen in-game)
  Prospect: "Prospect (chosen in-game)",
  // Bedrock world-generation types (LEVEL_TYPE)
  DEFAULT: "Default",
  FLAT: "Flat",
  LEGACY: "Legacy (small finite world)",
  // Valheim (single procedural world)
  Valheim: "Procedural world",
  // 7 Days to Die
  Navezgane: "Navezgane (handcrafted)",
  RWG: "Random world (RWG)",
  // Enshrouded (single procedural world)
  Enshrouded: "Procedural world",
  // Project Zomboid
  "Muldraugh, KY": "Knox Country (full map)",
  // V Rising
  Vardoran: "Vardoran",
  // Satisfactory (single planet)
  Satisfactory: "MASSAGE-2 (A-B) b",
  // Life is Feudal: Your Own (single island)
  Abella: "The island (3\u00d73 km)",
  // American Truck Simulator (world defined by server_packages)
  ATSWorld: "The West (base map + exported DLCs)",
  // Euro Truck Simulator 2 (world defined by server_packages)
  ETS2World: "Europe (base map + exported DLCs)",
  // Core Keeper world modes (repurposed map field)
  CKNormal: "Normal",
  CKHard: "Hard",
  CKCreative: "Creative",
  CKCasual: "Casual",
  // Terraria world sizes (repurposed map field; applies to NEW worlds)
  TerrariaSmall: "Small world",
  TerrariaMedium: "Medium world",
  TerrariaLarge: "Large world",
  // Factorio map-gen presets (repurposed map field; applies to NEW saves)
  FactorioDefault: "Default",
  "rich-resources": "Rich resources",
  "rail-world": "Rail world",
  "death-world": "Death world",
  "death-world-marathon": "Death world marathon",
  "ribbon-world": "Ribbon world",
  island: "Island",
  // Rust world sizes (repurposed map field; ~RAM: 6/8/12 GB)
  RustSmall: "Small map (2000)",
  RustMedium: "Medium map (3000)",
  RustLarge: "Large map (4500)",
  // BeamNG.drive levels
  gridmap_v2: "Gridmap v2",
  west_coast_usa: "West Coast USA",
  east_coast_usa: "East Coast USA",
  italy: "Italy",
  utah: "Utah",
  hirochi_raceway: "Hirochi Raceway",
  jungle_rock_island: "Jungle Rock Island",
  small_island: "Small Island",
  industrial: "Industrial Site",
  automation_test_track: "Automation Test Track",
  derby: "Derby Arenas",
  // Sons of the Forest game modes (repurposed map field)
  Normal: "Normal (survival)",
  Hard: "Hard (survival)",
  Peaceful: "Peaceful",
  Creative: "Creative",
  // ASA (World Partition — *_WP)
  TheIsland_WP: "The Island",
  TheCenter_WP: "The Center",
  ScorchedEarth_WP: "Scorched Earth",
  Aberration_WP: "Aberration",
  Extinction_WP: "Extinction",
  Ragnarok_WP: "Ragnarok",
  Valguero_WP: "Valguero",
  Astraeos_WP: "Astraeos",
  LostColony_WP: "Lost Colony",
  Genesis_WP: "Genesis: Part 1",
  BobsMissions_WP: "Club ARK",
  // ASE
  TheIsland: "The Island",
  TheCenter: "The Center",
  ScorchedEarth_P: "Scorched Earth",
  Aberration_P: "Aberration",
  Extinction: "Extinction",
  Valguero_P: "Valguero",
  Genesis: "Genesis: Part 1",
  CrystalIsles: "Crystal Isles",
  Gen2: "Genesis: Part 2",
  LostIsland: "Lost Island",
  Fjordur: "Fjordur",
  Ragnarok: "Ragnarok",
  Aquatica: "Aquatica",
  PGARK: "Procedurally Generated",
};

/**
 * Human-readable label for a map level name. Falls back gracefully for unknown
 * or modded maps by dropping the _WP/_P suffix, spacing out CamelCase and
 * capitalising, so e.g. "MyCoolMap_WP" → "My Cool Map" and "arctic" → "Arctic".
 * Ids with underscores ("de_dust2") are kept as they are: players know them by that name.
 */
export function mapLabel(raw: string | null | undefined): string {
  if (!raw) return "";
  if (MAP_LABELS[raw]) return MAP_LABELS[raw];
  const base = raw.replace(/_WP$|_P$/i, "");
  if (base.includes("_")) return base;
  const spaced = base.replace(/([a-z0-9])([A-Z])/g, "$1 $2").trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** Official/selectable maps per game (single source for web pickers and the
 *  API's defaults — e.g. container adoption uses the first entry). */
export const MAPS_BY_GAME: Record<Game, readonly string[]> = {
  [Game.ASA]: ASA_OFFICIAL_MAPS,
  [Game.ASE]: ASE_OFFICIAL_MAPS,
  [Game.CONAN]: CONAN_OFFICIAL_MAPS,
  [Game.PALWORLD]: PALWORLD_OFFICIAL_MAPS,
  [Game.PALWORLD_WINE]: PALWORLD_OFFICIAL_MAPS,
  [Game.MINECRAFT]: MINECRAFT_OFFICIAL_MAPS,
  [Game.ICARUS]: ICARUS_OFFICIAL_MAPS,
  [Game.BEDROCK]: BEDROCK_OFFICIAL_MAPS,
  [Game.VALHEIM]: VALHEIM_OFFICIAL_MAPS,
  [Game.SEVEN_DAYS]: SEVEN_DAYS_OFFICIAL_MAPS,
  [Game.ENSHROUDED]: ENSHROUDED_OFFICIAL_MAPS,
  [Game.ZOMBOID]: ZOMBOID_OFFICIAL_MAPS,
  [Game.VRISING]: VRISING_OFFICIAL_MAPS,
  [Game.SOTF]: SOTF_OFFICIAL_MAPS,
  [Game.SATISFACTORY]: SATISFACTORY_OFFICIAL_MAPS,
  [Game.LIF]: LIF_OFFICIAL_MAPS,
  [Game.ATS]: ATS_OFFICIAL_MAPS,
  [Game.ETS2]: ETS2_OFFICIAL_MAPS,
  [Game.CORE_KEEPER]: CORE_KEEPER_OFFICIAL_MAPS,
  [Game.TERRARIA]: TERRARIA_OFFICIAL_MAPS,
  [Game.FACTORIO]: FACTORIO_OFFICIAL_MAPS,
  [Game.RUST]: RUST_OFFICIAL_MAPS,
  [Game.BEAMMP]: BEAMMP_OFFICIAL_MAPS,
  [Game.OPENTTD]: OPENTTD_OFFICIAL_MAPS,
  [Game.CS2]: CS2_OFFICIAL_MAPS,
  [Game.DST]: DST_OFFICIAL_MAPS,
  [Game.DRAGONWILDS]: DRAGONWILDS_OFFICIAL_MAPS,
};
