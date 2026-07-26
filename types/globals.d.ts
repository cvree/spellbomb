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

/** A single catalog entry as shipped to the client. */
interface ShopItem {
  id: string;
  type: CosmeticType;
  name: string;
  rarity: Rarity;
  /** null means "not for sale at any price" — chest/daily/ultra/secret pools. */
  price: number | null;
  pool: "core" | "chest" | "daily" | "ultra" | "shop" | "secret";
  /** avatars carry an emoji; everything else carries a CSS key. */
  key?: string;
  emoji?: string;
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

// --- vendored libraries (public/vendor/*) -----------------------------------
declare var gsap: any;
declare var ScrollTrigger: any;
declare var Flip: any;
declare var Lenis: any;
declare var THREE: any;
declare var VANTA: any;

// --- app globals ------------------------------------------------------------
declare var FXE: FXEApi;
/** Set by public/js/audio-core.js, consumed by game.js and fx.js. */
declare var SBAudioCore: any;

interface Window {
  gsap?: any;
  ScrollTrigger?: any;
  Flip?: any;
  Lenis?: any;
  THREE?: any;
  VANTA?: any;
  FXE?: FXEApi;
  SBAudioCore?: any;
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
