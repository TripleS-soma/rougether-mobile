/** Wallet / gacha / shop (item catalogue) adapters. */
import { type Wallet } from '@/constants/currency';
import { GACHA_CATEGORY_META, getGachaCategory, type LobbyGachaCategory } from '@/constants/gacha';
import { GachaAccents, WallpaperTints } from '@/constants/theme';
import { i18n } from '@/i18n';
import {
  AI_FURNITURE_THEME_CODE,
  DEFAULT_WALLPAPER_ID,
  type FurnitureCategory,
  type FurnitureItem,
  type FurnitureSlot,
  type Wallpaper,
} from '@/resources/furniture';
import { type PictogramName } from '@/components/ui/pictograms';
import type {
  GachaResponse,
  ItemResponse,
  MyItemSummary,
  WalletHistoryResponse,
} from '@/api/types';

// --- wallet -------------------------------------------------------------------
// Accepts both WalletResponse (from /me/wallets) and WalletSummary (embedded in
// purchase/draw responses) — they share this shape.
type WalletLike = { currencyType?: 'COIN' | 'DIAMOND'; balance?: number };

/** 재화 이력 사유 enum (#734, 스웨거 7종) — 표시 라벨은 `roomShop.wallet.reason.*`. */
const WALLET_REASONS = [
  'ROUTINE_COMPLETE',
  'TODO_COMPLETE',
  'SIGNUP_BONUS',
  'GACHA_DUPLICATE_CONVERT',
  'INVITE_REWARD',
  'GACHA_DRAW',
  'SHOP_PURCHASE',
  'MARKET_PURCHASE',
  'MARKET_SALE',
  'MARKET_ESCROW_REFUND',
  'FURNITURE_GENERATION',
  'FURNITURE_GENERATION_REFUND',
] as const;

/** 사유 → 표시 라벨. 미지의 enum은 원문, 빈 값은 '기타'. */
function walletReasonLabel(reason: string | undefined): string {
  if (reason && (WALLET_REASONS as readonly string[]).includes(reason)) {
    return i18n.t(`roomShop.wallet.reason.${reason}`);
  }
  return reason || i18n.t('roomShop.wallet.reason.other');
}

/** 지갑 내역 행 표시 모델 (#734). */
export type WalletHistoryEntry = {
  id: number;
  currency: 'coin' | 'diamond';
  /** 적립 양수 / 사용 음수 — 서버 부호 그대로. */
  amount: number;
  /** 사유 한국어 라벨 (미지의 enum은 원문 폴백). */
  reason: string;
  /** 증감 직후 잔액. */
  balanceAfter: number;
  /** ISO 시각 — 표시 포맷은 화면 몫. */
  createdAt?: string;
};

export function toWalletHistoryEntry(h: WalletHistoryResponse): WalletHistoryEntry | null {
  if (h.id == null || h.amount == null) return null;
  return {
    id: h.id,
    currency: h.currencyType === 'DIAMOND' ? 'diamond' : 'coin',
    amount: h.amount,
    reason: walletReasonLabel(h.reason),
    balanceAfter: h.balanceAfter ?? 0,
    createdAt: h.createdAt,
  };
}

export function toWallet(list: WalletLike[]): Wallet {
  let coin = 0;
  let diamond = 0;
  for (const w of list) {
    if (w.currencyType === 'COIN') coin = w.balance ?? 0;
    else if (w.currencyType === 'DIAMOND') diamond = w.balance ?? 0;
  }
  return { coin, diamond };
}

// --- gacha --------------------------------------------------------------------
// Category icons and accents are stable across server ordering. These indexed
// fallbacks only support legacy machines that do not declare a category.
const GACHA_ICONS: PictogramName[] = [
  'gift',
  'pagoda',
  'leaf',
  'croissant',
  'moon',
  'teddy',
  'planet',
  'blossom',
];

export type GachaMachine = {
  active?: boolean;
  id: number;
  name: string;
  costCurrencyType: 'COIN' | 'DIAMOND';
  costAmount: number;
  drawCount: number;
  icon: PictogramName;
  accent: string;
  /**
   * 서버가 준 선물상자 아트 키 (서버 #276). CDN 키가 아니거나 비어 있으면
   * 화면이 `icon` 픽토그램으로 폴백한다 — `isCdnKey`로 판정할 수 있게
   * 가공하지 않고 그대로 싣는다.
   */
  giftBoxKey?: string;
  /** Compatibility grouping; all decoration categories belong to furniture. */
  kind: 'furniture' | 'character';
  category?: LobbyGachaCategory;
  /** 서버 기계 코드 (`bakery_morning` 등) — 노출 판정에 쓴다 (#983). */
  code?: string;
};

export function toGachaMachine(g: GachaResponse, index = 0): GachaMachine {
  const category = getGachaCategory(g);
  const categoryMeta = category ? GACHA_CATEGORY_META[category] : undefined;
  return {
    id: g.gachaId ?? 0,
    active: g.active,
    code: g.code,
    name: g.name ?? '',
    costCurrencyType: g.costCurrencyType ?? 'COIN',
    costAmount: g.costAmount ?? 0,
    drawCount: g.drawCount ?? 1,
    icon: categoryMeta?.icon ?? GACHA_ICONS[index % GACHA_ICONS.length],
    accent: categoryMeta?.accent ?? GachaAccents[index % GachaAccents.length],
    giftBoxKey: g.giftBoxAssetKey,
    category,
    kind:
      category === 'CHARACTER' || (!category && g.code?.startsWith('character'))
        ? 'character'
        : 'furniture',
  };
}

// --- shop (items) -------------------------------------------------------------
// The API's `defaultSlot` uses the same names as the app's FurnitureSlot, so
// positioned items map straight onto the room's slots.
const CATEGORY_LABEL: Record<string, FurnitureCategory> = {
  furniture: '가구',
  decor: '장식',
  floor: '러그',
};
const VALID_SLOTS: FurnitureSlot[] = [
  'topLeft',
  'topCenter',
  'topRight',
  'midLeft',
  'midRight',
  'bottomLeft',
  'bottomCenter',
  'bottomRight',
];
// Placeholder tints for wallpapers, cycled by index so tiles stay
// distinguishable until real art exists (the API supplies no room-fill color).

/**
 * 뽑기 전용 — 서버는 살 수 없는 아이템의 가격(과 구매 재화)을 null로 준다
 * (`GET /items` 설명). 0으로 접으면 "0원인데 안 사지는" 아이템이 된다.
 */
const gachaOnlyFlag = (i: ItemResponse) => (i.priceAmount == null ? { gachaOnly: true } : null);

const isPositioned = (i: ItemResponse) =>
  i.placementType === 'positioned' &&
  !!i.defaultSlot &&
  VALID_SLOTS.includes(i.defaultSlot as FurnitureSlot);

/** "Forest Sage Set - Arched Window" → "Arched Window" (theme shows separately). */
const stripSetPrefix = (name?: string) => (name ?? '').replace(/^.*?Set\s*-\s*/, '');

function toFurnitureItem(item: ItemResponse): FurnitureItem {
  return {
    id: String(item.id ?? ''),
    name: stripSetPrefix(item.name),
    slot: (item.defaultSlot as FurnitureSlot) ?? 'topLeft',
    category: CATEGORY_LABEL[item.categoryCode ?? ''] ?? '장식',
    price: item.priceAmount ?? 0,
    ...gachaOnlyFlag(item),
    assetKey: item.assetKey ?? '',
    defaultScale: item.defaultScale ?? 1,
    defaultPositionX: item.defaultPositionX ?? undefined,
    defaultPositionY: item.defaultPositionY ?? undefined,
    theme: item.theme?.name,
    ...(item.theme?.code === AI_FURNITURE_THEME_CODE ? { aiGenerated: true } : null),
  };
}

function toWallpaper(item: ItemResponse, index = 0): Wallpaper {
  return {
    id: String(item.id ?? ''),
    name: stripSetPrefix(item.name),
    price: item.priceAmount ?? 0,
    ...gachaOnlyFlag(item),
    assetKey: item.assetKey ?? '',
    color: WallpaperTints[index % WallpaperTints.length],
    theme: item.theme?.name,
  };
}

export type ShopCatalogue = {
  furniture: FurnitureItem[];
  wallpapers: Wallpaper[];
  /** Floor/background surfaces (categoryCode floor/background) — single-select like wallpaper. */
  floors: Wallpaper[];
  backgrounds: Wallpaper[];
  ownedIds: string[];
};

// Surface items share the wallpaper shape: one per room surface slot.
const bySurfaceCategory = (items: ItemResponse[], categoryCode: string) =>
  items.filter((i) => i.categoryCode === categoryCode).map((i, idx) => toWallpaper(i, idx));

export function toShopCatalogue(
  items: ItemResponse[],
  inventory: MyItemSummary[] = [],
): ShopCatalogue {
  // Personal AI furniture is not part of the public shop catalogue.
  const merged = new Map(items.map((item) => [item.id, item]));
  for (const owned of inventory) {
    if (owned.itemId == null) continue;
    const existing = merged.get(owned.itemId);
    merged.set(owned.itemId, { ...existing, ...owned, id: owned.itemId, owned: true });
  }
  items = [...merged.values()];
  return {
    furniture: items.filter(isPositioned).map(toFurnitureItem),
    wallpapers: bySurfaceCategory(items, 'wallpaper'),
    floors: bySurfaceCategory(items, 'floor'),
    backgrounds: bySurfaceCategory(items, 'background'),
    ownedIds: items.filter((i) => i.owned).map((i) => String(i.id)),
  };
}

/**
 * 저장 전 방의 **표면 기본값** — 소유한 벽지·바닥·배경에서 고른다.
 *
 * 예전엔 슬롯마다 소유 가구를 하나씩 채워 "빈 방을 피하는" 역할도 했는데,
 * 가구를 놓을 앵커가 사라져(#925) 표면만 남았다. 가구는 사용자가 놓은
 * 자리(placements)에만 나온다.
 */
export function ownedPlacement(cat: ShopCatalogue): {
  wallpaperId: string;
  floorId: string | null;
  backgroundId: string | null;
} {
  const owned = new Set(cat.ownedIds);
  const wp = cat.wallpapers.find((w) => owned.has(w.id));
  return {
    wallpaperId: wp?.id ?? cat.wallpapers[0]?.id ?? DEFAULT_WALLPAPER_ID,
    floorId: cat.floors.find((f) => owned.has(f.id))?.id ?? null,
    backgroundId: cat.backgrounds.find((b) => owned.has(b.id))?.id ?? null,
  };
}
