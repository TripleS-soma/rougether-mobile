import { furnitureClampBounds, ROOM_RENDER_CONTRACT } from '@/components/room/room-render-contract';

/**
 * Furniture & wallpaper resource catalog (ported/simplified from the prototype
 * `furniture.ts`). Each item carries an `assetKey`; the image is resolved
 * through the dummy resource layer (see asset.ts) until the real CDN exists.
 * Positioning is slot-based (RN-friendly) instead of the web's absolute CSS.
 */
export type Rarity = '일반' | '희귀' | '전설';

/** Display color per rarity tier (badges, reveal cards). */
export const RARITY_COLORS: Record<Rarity, string> = {
  일반: '#9AA0A6',
  희귀: '#7FA8D4',
  전설: '#E8A24A',
};

/**
 * A placement position in the room (not a furniture type), so any furniture
 * image can occupy any slot. Layout: 3 top / 2 mid sides / 3 bottom.
 */
export type FurnitureSlot =
  | 'topLeft'
  | 'topCenter'
  | 'topRight'
  | 'midLeft'
  | 'midRight'
  | 'bottomLeft'
  | 'bottomCenter'
  | 'bottomRight';

/**
 * 자유 배치 한 점 (FREE_V1, #327) — 좌표는 방 렌더 영역 기준 0.0~1.0 정규화,
 * 가구의 **중심점**. z는 쌓임 순서(클수록 위). scale/rotation/flip은 2차에서
 * 편집 UI가 붙고, 렌더는 1차부터 지원한다.
 */
export type PlacedFurniture = {
  furnitureId: string;
  x: number;
  y: number;
  z: number;
  scale?: number;
  rotationDeg?: number;
  flipped?: boolean;
};

/**
 * 새 자유 배치 한 건 (#622) — 아이템 기본 위치(없으면 계약의 공용 중심)에
 * 최상위 z로 놓는다. 꾸미기 addItem과 뽑기 '방에 놓기'가 같은 로직을 쓴다.
 * 클램프 수식은 draggable-furniture.dragClampBounds(워클릿판)와 동일 —
 * 상수는 렌더 계약이 단일 출처라 함께 움직인다.
 */
export function newFreePlacement(item: FurnitureItem, items: PlacedFurniture[]): PlacedFurniture {
  const { editorScale, newPlacementCenter } = ROOM_RENDER_CONTRACT.furniture;
  const maxZ = items.reduce((m, p) => Math.max(m, p.z), 0);
  const scale = Math.min(editorScale.max, Math.max(editorScale.min, item.defaultScale ?? 1));
  const bounds = furnitureClampBounds(scale);
  const clamp = (v: number, range: { min: number; max: number }) =>
    Math.min(range.max, Math.max(range.min, v));
  const hasItemDefault =
    typeof item.defaultPositionX === 'number' && typeof item.defaultPositionY === 'number';
  return {
    furnitureId: item.id,
    x: clamp(hasItemDefault ? item.defaultPositionX! : newPlacementCenter.x, bounds.x),
    y: clamp(hasItemDefault ? item.defaultPositionY! : newPlacementCenter.y, bounds.y),
    z: maxZ + 1,
    scale,
  };
}

/** Catalog tab a furniture item belongs to (decor screen filter). */
export type FurnitureCategory = '가구' | '장식' | '러그' | '한옥';

/**
 * 카테고리별 파스텔 배경 (#1015) — CDN 아트가 없는 슬롯이 서로 구분되게 한다.
 * 화면(`furniture-placeholder.tsx`)에 있던 것을 카탈로그 옆으로 옮겼다:
 * 스타일 값이 아니라 **카탈로그 데이터**라 `RARITY_COLORS`와 같은 자리다.
 */
export const CATEGORY_COLORS: Record<FurnitureCategory, string> = {
  가구: '#EADFD0',
  장식: '#DCE7DA',
  러그: '#E8DCE4',
  한옥: '#EEE2CC',
};

export type FurnitureItem = {
  id: string;
  name: string;
  slot: FurnitureSlot;
  /** Catalog tab grouping (decor screen). */
  category: FurnitureCategory;
  /** Dia price in the shop; gacha-only items are 0. */
  price: number;
  /** 뽑기 전용 — 서버가 가격을 주지 않는다. 상점에서 살 수 없다. */
  gachaOnly?: boolean;
  /** Resource key → resolved to an image via assetSource(). */
  assetKey: string;
  /** 새 FREE_V1 배치에만 적용되는 초기 배율. 기존 배치에는 소급하지 않는다. */
  defaultScale?: number;
  /** 새 FREE_V1 배치 중심점의 정규화 좌표. 둘 중 하나라도 없으면 공통 기본 위치를 사용한다. */
  defaultPositionX?: number;
  defaultPositionY?: number;
  /** Gacha reward metadata (optional). */
  theme?: string;
  /**
   * 사진으로 만든 AI 가구 — 서버 테마 코드 `photo_furniture`(spec market). 거래소에서 산
   * 남의 AI 가구도 같은 아이템이라 true다. 꾸미기의 AI 가구 탭이 이걸로 거른다.
   */
  aiGenerated?: boolean;
  rarity?: Rarity;
};

/** AI 가구가 속하는 서버 테마 코드 (spec `domains/market` — 거래 대상과 같은 기준). */
export const AI_FURNITURE_THEME_CODE = 'photo_furniture';

const fk = (id: string) => `furniture/${id}`;

export const FURNITURE_ITEMS: FurnitureItem[] = [
  {
    id: 'bed',
    name: '포근한 침대',
    slot: 'bottomLeft',
    category: '가구',
    price: 800,
    assetKey: fk('bed'),
    defaultScale: 1.7,
  },
  {
    id: 'shelf',
    name: '책 선반',
    slot: 'topLeft',
    category: '가구',
    price: 450,
    assetKey: fk('shelf'),
    defaultScale: 1.2,
  },
  { id: 'window', name: '햇살 창문', slot: 'topCenter', category: '장식', price: 400, defaultScale: 1.3, assetKey: fk('window') }, // prettier-ignore
  { id: 'drawer', name: '민트 서랍', slot: 'topRight', category: '가구', price: 500, defaultScale: 1.2, assetKey: fk('drawer') }, // prettier-ignore
  {
    id: 'sofa',
    name: '구름 소파',
    slot: 'bottomRight',
    category: '가구',
    price: 700,
    assetKey: fk('sofa'),
    defaultScale: 1.6,
  },
  { id: 'plant', name: '초록 식물', slot: 'midLeft', category: '장식', price: 250, defaultScale: 0.9, assetKey: fk('plant') }, // prettier-ignore
  {
    id: 'rug',
    name: '체크 러그',
    slot: 'bottomCenter',
    category: '러그',
    price: 380,
    assetKey: fk('rug'),
    defaultScale: 1.8,
  },
  {
    id: 'clock',
    name: '벽 시계',
    slot: 'midRight',
    category: '장식',
    price: 300,
    assetKey: fk('clock'),
    defaultScale: 0.7,
  },
  // 고즈넉 한옥 테마 (가챠 보상) — 카테고리 '한옥', 상점가 0 (뽑기로만 획득)
  {
    id: 'hanok-bed',
    name: '한옥 자개 침대',
    slot: 'bottomLeft',
    category: '한옥',
    price: 0,
    assetKey: fk('hanok-bed'),
    defaultScale: 1.7,
    theme: 'hanok',
    rarity: '전설',
  },
  {
    id: 'hanok-shelf',
    name: '한옥 벽 선반',
    slot: 'topLeft',
    category: '한옥',
    price: 0,
    assetKey: fk('hanok-shelf'),
    defaultScale: 1.2,
    theme: 'hanok',
    rarity: '희귀',
  },
  {
    id: 'hanok-window',
    name: '한옥 아치 창문',
    slot: 'topCenter',
    category: '한옥',
    price: 0,
    assetKey: fk('hanok-window'),
    defaultScale: 1.3,
    theme: 'hanok',
    rarity: '희귀',
  },
  {
    id: 'hanok-rug',
    name: '한옥 풀잎 러그',
    slot: 'bottomCenter',
    category: '한옥',
    price: 0,
    assetKey: fk('hanok-rug'),
    defaultScale: 1.8,
    theme: 'hanok',
    rarity: '일반',
  },
  {
    id: 'hanok-plant',
    name: '한옥 화분',
    slot: 'midLeft',
    category: '한옥',
    price: 0,
    assetKey: fk('hanok-plant'),
    defaultScale: 0.9,
    theme: 'hanok',
    rarity: '일반',
  },
  {
    id: 'hanok-teatable',
    name: '한옥 다과상',
    slot: 'midRight',
    category: '한옥',
    price: 0,
    assetKey: fk('hanok-teatable'),
    defaultScale: 1.1,
    theme: 'hanok',
    rarity: '희귀',
  },
];

export type Wallpaper = {
  id: string;
  name: string;
  /** Dia price in the shop. */
  price: number;
  /** 뽑기 전용 — 서버가 가격을 주지 않는다. 상점에서 살 수 없다. */
  gachaOnly?: boolean;
  assetKey: string;
  /** Fallback room background color while images are dummies. */
  color: string;
  /** Theme (item set) name, for the decor screen's theme filter. */
  theme?: string;
};

export const WALLPAPERS: Wallpaper[] = [
  { id: 'simple', name: '심플 베이지', price: 0, assetKey: 'wallpaper/simple', color: '#F3E9D6' },
  { id: 'paw', name: '발자국 패턴', price: 400, assetKey: 'wallpaper/paw', color: '#F5E6D3' },
  { id: 'flower', name: '꽃무늬 패턴', price: 450, assetKey: 'wallpaper/flower', color: '#F7E4EA' },
  { id: 'forest-simple', name: '숲속 벽지', price: 500, assetKey: 'wallpaper/forest-simple', color: '#E4F0DC' }, // prettier-ignore
  { id: 'hanok-simple', name: '한옥 벽지', price: 600, assetKey: 'wallpaper/hanok-simple', color: '#F2E8D7' }, // prettier-ignore
];

/** 벽지 정보가 없을 때 방 바탕색 (#781) — 크림 벽지와 같은 톤. */
/**
 * 빈 좌석의 바닥 (#1015) — 집 화면이 "주인 없는 방"을 그릴 때 쓰는 가짜
 * 카탈로그 항목이다. `house-screen.tsx`에 있던 것을 진짜 카탈로그 옆으로
 * 옮겼다 — 값의 성격이 WALLPAPERS와 같다.
 */
export const VACANT_FLOOR: Wallpaper[] = [
  { id: 'vacant-floor', name: '빈방 바닥', price: 0, assetKey: 'vacant-floor', color: '#E7D9BE' },
];

export const DEFAULT_WALLPAPER_COLOR = '#F3E9D6';

export const DEFAULT_WALLPAPER_ID = 'simple';
