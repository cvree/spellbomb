/**
 * Ambient declarations for SpellBomb's global surface.
 *
 * The client has no bundler and no imports: every library arrives as a
 * <script> tag and lands on `window`. This file is what lets `tsc --checkJs`
 * understand that, and it doubles as the only written-down inventory of what
 * the app actually expects to exist at runtime.
 *
 * Deliberately loose. These are third-party globals we do not control and are
 * only ever called through guarded wrappers in fx.js (`if (!G || REDUCED)
 * return;`), so precise signatures would be false precision — the real
 * contract is "might be missing entirely", which `?` expresses.
 */

/** Rarity tiers, in ascending order. Mirrors lib/economy.js RARITIES. */
type Rarity = "common" | "uncommon" | "rare" | "epic" | "legendary";

/** Every cosmetic category a player can own. Mirrors lib/economy.js. */
type CosmeticType = "avatar" | "frame" | "bomb" | "arrow" | "background" | "emote";

/** One entry in the avatar registry (public/js/avatars.js). */
interface AvatarEntry {
  /** Persisted id and ownership key, e.g. "av_bomb_bob". */
  id: string;
  /** <symbol> id inside the sprite sheet, e.g. "avatar-bomb-bob". */
  symbol: string;
  name: string;
  flavor?: string;
  /** Free for everyone; not in any chest or shop pool. */
  starter?: boolean;
  /** The pre-SVG emoji this id used to render as, if it had one. */
  legacy?: string;
}

/** Options accepted by every SBAvatars render call. */
interface AvatarRenderOpts {
  avatarId?: string;
  /** Draw the "eliminated" ghost instead of the player's own avatar. */
  ghost?: boolean;
  size?: "xs" | "sm" | "md" | "lg" | "xl";
  /** Host class to keep (e.g. "lobby-avatar") — see .sb-av in style.css. */
  className?: string;
  /** An existing .frame-* cosmetic ring class. */
  frameClass?: string;
  selected?: boolean;
  locked?: boolean;
  /** Suppress the accessible name when surrounding UI already names the player. */
  decorative?: boolean;
  /** Appended to the accessible name, e.g. "locked" / "selected". */
  state?: string;
  /** Overrides the generated accessible name entirely. */
  label?: string;
  style?: string;
}

/** The avatar registry + renderer (public/js/avatars.js). */
interface SBAvatarsApi {
  SPRITE_URL: string;
  FALLBACK_SYMBOL: string;
  GHOST_SYMBOL: string;
  REGISTRY: AvatarEntry[];
  LEGACY_AVATAR_MAP: Record<string, string>;
  STARTER_IDS: string[];
  DEFAULT_AVATAR_ID: string;
  get(id: string): AvatarEntry | null;
  isAvatarId(v: unknown): boolean;
  isStarter(id: string): boolean;
  /** Migrate any persisted avatar value to a valid catalog id. Idempotent. */
  resolveAvatarId(value: unknown): string;
  symbolFor(id: string): string;
  nameFor(id: string): string;
  labelFor(id: string, state?: string | null): string;
  ensureSprite(): Promise<boolean>;
  createAvatarEl(opts: AvatarRenderOpts): HTMLSpanElement;
  updateAvatarEl(el: Element | null, opts: AvatarRenderOpts): Element | null;
  avatarMarkup(opts: AvatarRenderOpts): string;
}

/** A single catalog entry as shipped to the client. */
interface ShopItem {
  id: string;
  type: CosmeticType;
  name: string;
  rarity: Rarity;
  /** null means "not for sale at any price" — chest/daily/ultra/secret pools. */
  price: number | null;
  pool: "core" | "chest" | "daily" | "ultra" | "shop" | "secret";
  /** Non-avatar cosmetics carry a CSS key; avatars carry a sprite symbol id. */
  key?: string;
  emoji?: string;
  /** Avatars only: the <symbol> id in /assets/avatars/spellbomb-avatars.svg. */
  symbol?: string;
  /** Avatars only: true for the free starters (never bought, never dropped). */
  starter?: boolean;
  flavor?: string;
  /** Editorial role assigned by featuredItems(); Featured tab only. */
  feature?: "hero" | "wide";
  unlock?: { label?: string };
}

/** One motion token: duration in seconds plus a GSAP ease string. */
interface MotionToken { d: number; e: string; }

/** The FX layer's public API (see public/js/fx.js). */
interface FXEApi {
  MOTION: Record<string, MotionToken | number>;
  MOTION_TIER: Record<string, "feedback" | "settle" | "narrative">;
  lift(el: Element | null): void;
  drop(el: Element | null): void;
  reduced(): boolean;
  screenChange(name: string): void;
  bombPass(from: Element, to: Element): void;
  explosion(origin?: Element): void;
  correct(streak?: number): void;
  danger(frac: number): void;
  rarityFlash(rarity: string): void;
  countTo(el: Element | null, from: number, to: number, ms?: number, fmt?: (n: number) => string): void;
  odometer(el: Element | null, from: number, to: number, opts?: { ms?: number; prefix?: string }): void;
  deltaChip(from: Element | { x: number; y: number }, to: Element, text: string, kind?: "spend" | "gain"): void;
  pulse(el: Element | null, scale?: number): void;
  confetti(n?: number): void;
  gridReveal(sel: string, y?: number): void;
  gridExit(sel: string): Promise<void>;
  flipTabs(sel: string, mutate: () => void): void;
  shopScroll(): void;
  refreshShopScroll(): void;
  sparkBurst(x: number, y: number, n?: number, color?: string): void;
  setBackdrop(on: boolean): void;
  backdropOn(): boolean;
  getStatus(): Record<string, unknown>;
  retryBackdrop(): Promise<Record<string, unknown>>;
  onStatusChange(fn: (s: Record<string, unknown>) => void): () => void;
}

/** The Discord Activity bridge (public/js/discord.js).
    Everything here is safe to call on the website: `active` is false and the
    rest degrade to the plain-web answer rather than throwing. */
interface SBDiscordApi {
  /** True only inside Discord's Activity iframe. Known synchronously, at load. */
  readonly active: boolean;
  /** The signed-in Discord user, once the handshake lands. */
  readonly user: { id: string; name: string; avatar: string | null } | null;
  /** This server's signed statement of who that user is. */
  readonly identity: string | null;
  /** One launch of the Activity in one voice channel — the shared lobby key. */
  readonly instanceId: string | null;
  /** Why the handshake failed, when it did. */
  readonly error: string | null;
  readonly sdk: any;
  /** Socket.IO options: the proxied path in Discord, `{}` on the website. */
  socketOptions(): { path?: string };
  /** The game's real public address — what a link is worth sharing as. */
  publicOrigin(): string;
  /** Hand a link to the real browser. False if that wasn't possible. */
  openLink(href: string): boolean;
  /** Prefix a same-origin path for Discord's proxy. Identity on the website. */
  url(path: string): string;
  /** Runs the handshake once; every caller shares the same promise. */
  ready(): Promise<unknown>;
}

// --- vendored libraries (public/vendor/*) -----------------------------------
declare var gsap: any;
declare var ScrollTrigger: any;
declare var Flip: any;
declare var Lenis: any;

// --- app globals ------------------------------------------------------------
declare var FXE: FXEApi;
/** The fog renderer (public/js/fog.js) and the off-screen/at-rest pauser (public/js/calm.js). */
declare var SBFog: any;
declare var SBCalm: any;
/** Set by public/js/audio-core.js, consumed by game.js and fx.js. */
declare var SBAudioCore: any;
/** Set by public/js/avatars.js (and require()d by server.js + lib/economy.js). */
declare var SBAvatars: SBAvatarsApi;

interface Window {
  gsap?: any;
  ScrollTrigger?: any;
  Flip?: any;
  Lenis?: any;
  FXE?: FXEApi;
  SBFog?: any;
  SBCalm?: any;
  SBAudioCore?: any;
  SBAvatars?: SBAvatarsApi;
  /** The Discord Activity bridge (public/js/discord.js). Absent on the website. */
  SBDiscord?: SBDiscordApi;
  /** Coarse-pointer / mobile UA sniff, set once at boot in game.js. */
  IS_MOBILE?: boolean;
  /** Player's screen-shake preference. */
  SHAKE_ON?: boolean;
  /** Speech synthesis rate preference. */
  VOICE_RATE?: number;
  /** Guard so the first screen paint makes no sound. */
  _screenSeen?: boolean;
  /** Nonce of a chest opening banked server-side but not yet acknowledged. */
  __chestPendingNonce?: string | null;
  /** Test-only socket stub installed by test/qa-serve.js. */
  __mock?: any;
}
