import { useSplitLeftTopInset } from '@/hooks/use-split-pane-insets';
import { Button } from '@/components/ui/button';
import { CharacterScaleSheet } from '@/components/screens/decor/character-scale-sheet';
import { characterFrameStyle, normalizeCharacterScale } from '@/components/room/character-scale';
import { type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';

import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { CharacterAvatar } from '@/components/room/character-avatar';
import {
  DraggableFurniture,
  dragClampBounds,
  type FurniturePinchTarget,
  SCALE_MAX,
  SCALE_MIN,
} from '@/components/room/draggable-furniture';
import { Room, type RoomCatalogProps, type RoomRegion } from '@/components/room/room';
import { BuyConfirmModal } from '@/components/screens/decor/buy-confirm-modal';
import { FurnitureGrid, SwatchGrid } from '@/components/screens/decor/decor-grid';
import { PreviewCheckoutModal } from '@/components/screens/decor/preview-checkout-modal';
import {
  furniturePreviewsOf,
  type LayoutValues,
  mergePendingPreviews,
  previewTotalOf,
  stripPreviews,
  SURFACE_LABEL,
  surfacePreviewsOf,
} from '@/components/screens/decor/preview-economics';
import { UnsavedLeaveModal } from '@/components/screens/decor/unsaved-leave-modal';
import { useDecorHistory } from '@/components/screens/decor/decor-history';
import { decorShortcutFor, isTypingTarget } from '@/components/screens/decor/decor-shortcuts';
import { NO_GUIDE, snapTargetsFor } from '@/components/room/snap-guides';
import { ROOM_RENDER_CONTRACT, roomPercent } from '@/components/room/room-render-contract';
import { Loading } from '@/components/ui/loading';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { RetryState } from '@/components/ui/retry-state';
import { ToggleSwitch } from '@/components/ui/toggle-switch';
import { type CharacterId, DEFAULT_CHARACTER_ID } from '@/constants/characters';
import { ActionBar } from '@/components/ui/action-bar';
import { GlassSurface } from '@/components/ui/glass-surface';
import { Icon } from '@/components/ui/icon';
import { WalletPills } from '@/components/ui/wallet-pills';
import { ContentMaxWidth, Radius, ShadowColor, Spacing } from '@/constants/theme';
import {
  DEFAULT_WALLPAPER_ID,
  FURNITURE_ITEMS,
  type FurnitureItem,
  type PlacedFurniture,
  newFreePlacement,
  type Wallpaper,
  WALLPAPERS,
} from '@/resources/furniture';
import { useToast } from '@/components/ui/toast';
import { CoachTarget } from '@/components/ui/coach-mark';
import { useActionBarInset, useHeaderInsetStyle, useScreenStyle } from '@/hooks/use-screen-style';
import { useStableCallback } from '@/hooks/use-stable-value';
import { track } from '@/lib/analytics';
import { APP_FRAME_MAX_WIDTH, useAppFrame } from '@/hooks/use-app-frame';
import { shortScreenHeroWidth } from '@/utils/short-screen';
import { useResponsiveColumn } from '@/hooks/use-responsive-column';
import { useTokens, useTypography } from '@/hooks/use-tokens';
import { useT } from '@/i18n';
import { pressedStyle } from '@/components/ui/press-feedback';

/**
 * What the picker panel is currently choosing for: the full catalog ('all',
 * 기본 상태 — 항상 열려 있다 #487), or one of the surface layers. Tapping the
 * room's wall opens the wallpaper picker (with a 배경 segment); tapping the
 * floor band opens the floor picker. null 상태는 없다 — 서브픽커를 닫으면
 * 'all'로 복귀한다.
 */
type PickerTarget = 'wallpaper' | 'floor' | 'background' | 'all';

// RoomCatalogProps: 아이템·표면 카탈로그 (로컬 기본; floors/backgrounds는 API 전용, #691).
/**
 * 카탈로그 그리드의 종류 탭 — 한 번에 한 그리드만 보여준다 (#488). 가구 거래소는 예전엔 여기
 * 탭이었지만 전체 메뉴(≡)의 독립 화면으로 옮겼다(#1502).
 */
export type DecorTab = 'furniture' | 'decor' | 'wallpaper' | 'floor' | 'background' | 'ai';

/**
 * 소품 = 서버 categoryCode 'decor'(장식)와 'floor'(러그); 가구 = 나머지
 * (서버 'furniture', 데모 '한옥' 세트 포함).
 */
const isDecorItem = (i: FurnitureItem) =>
  !i.aiGenerated && (i.category === '장식' || i.category === '러그');

/** 가구 탭 = 소품도 AI 가구도 아닌 것. AI 가구는 자기 탭으로만 간다(겹쳐 보이지 않게). */
const isFurnitureTabItem = (i: FurnitureItem) => !i.aiGenerated && !isDecorItem(i);

/**
 * 뽑은 아이템 id가 어느 탭에 있는지 (#897). 뽑기 결과(`DrawResult`)에는
 * 종류가 없어서 카탈로그로 되짚는 수밖에 없다. 어디에도 없으면 undefined —
 * 캐릭터 보상이거나 카탈로그가 아직 안 실린 경우다.
 */
export function decorTabForItem(
  itemId: string,
  catalogs: {
    furniture?: FurnitureItem[];
    wallpapers?: Wallpaper[];
    floors?: Wallpaper[];
    backgrounds?: Wallpaper[];
  },
): DecorTab | undefined {
  if (catalogs.wallpapers?.some((w) => w.id === itemId)) return 'wallpaper';
  if (catalogs.floors?.some((f) => f.id === itemId)) return 'floor';
  if (catalogs.backgrounds?.some((b) => b.id === itemId)) return 'background';
  const item = catalogs.furniture?.find((f) => f.id === itemId);
  if (!item) return undefined;
  if (item.aiGenerated) return 'ai';
  return isDecorItem(item) ? 'decor' : 'furniture';
}

/**
 * 여러 개를 뽑았을 때 열 탭 (#897) — **가장 많이 나온 종류**. 동률이면 결과에
 * 먼저 나온 쪽이 이긴다. 하나도 못 알아보면 undefined(탭을 건드리지 않는다).
 */
export function dominantDecorTab(
  itemIds: string[],
  catalogs: Parameters<typeof decorTabForItem>[1],
): DecorTab | undefined {
  const counts = new Map<DecorTab, number>();
  for (const id of itemIds) {
    const tab = decorTabForItem(id, catalogs);
    if (tab) counts.set(tab, (counts.get(tab) ?? 0) + 1);
  }
  let best: DecorTab | undefined;
  let bestCount = 0;
  // Map은 삽입 순서를 지키므로 먼저 들어온 종류가 동률에서 이긴다.
  for (const [tab, n] of counts) {
    if (n > bestCount) {
      best = tab;
      bestCount = n;
    }
  }
  return best;
}

export type RoomDecorScreenProps = RoomCatalogProps & {
  /** 자유 배치 초기 상태 (#327); 없으면 데모 프리필. */
  initialItems?: PlacedFurniture[];
  initialCharacterScale?: number;
  /** 방이 이미 FREE_V1로 전환됐는지 — 첫 저장 전환 확인 모달 판단. */
  initialWallpaperId?: string;
  initialFloorId?: string | null;
  initialBackgroundId?: string | null;
  /** Ids the user owns; owned items are placeable, the rest are buyable with diamond. */
  ownedIds?: string[];
  /** True while the catalogue is loading from the API. */
  loading?: boolean;
  /** True when the catalogue failed to load (shows an error + 다시 시도). */
  loadError?: boolean;
  /** Re-run the failed catalogue load. */
  onRetry?: () => void;
  /** Coin + diamond balances shown in the header. */
  coinBalance?: number;
  /** Dia balance, for buying not-yet-owned items in the catalog. */
  diamondBalance?: number;
  characterId?: CharacterId;
  /** Worn character's CDN animation keys (forwarded to the <Room /> preview). */
  characterFrames?: string[];
  onBack?: () => void;
  /**
   * Buy a not-yet-owned catalog item with diamond. Resolve true on success —
   * 일괄 구매(프리뷰 확인 모달)가 실패 시 저장을 중단한다 (#501).
   */
  onBuy?: (itemId: string) => Promise<boolean> | void;
  /**
   * Commit the current layout (null floor/background = surface cleared).
   * 'conflict' = 다른 기기 선저장(409) — 화면이 재로드 모달을 띄운다.
   */
  onApply?: (
    items: PlacedFurniture[],
    wallpaperId: string,
    floorId: string | null,
    backgroundId: string | null,
    characterScale: number,
  ) => Promise<'ok' | 'conflict' | 'fail'> | void;
  /** 리비전 충돌 모달의 '새로 불러오기' — 서버 상태로 재로드 후 화면을 나간다. */
  onConflictReload?: () => void;
  /** 방금 뽑은 아이템 id (#630) — 카탈로그 맨 앞 정렬 + NEW 배지로 강조. */
  highlightItemIds?: string[];
  /**
   * 처음 열릴 때 펼칠 종류 탭 (#897). 뽑기에서 넘어오면 뽑은 게 있는 탭을
   * 연다 — 하이라이트가 안 보이는 탭에 있으면 소용이 없다. 화면이 열릴 때만
   * 쓰는 씨앗값이라, 이후 사용자가 탭을 바꾸면 그 선택이 이긴다.
   */
  initialTab?: DecorTab;
};

/**
 * Room decoration screen (#243 redesign): the live <Room /> preview IS the
 * catalog's entry point — empty slots show a dashed +, tapping any slot (or
 * the wall/floor band) opens a picker for that exact spot, and picks preview
 * instantly. No positional filter chips; position is expressed by touching the
 * room. The picker doubles as the shop — owned items place, the rest are
 * bought with 다이아 first. Selection is local until `onApply` commits it.
 * Spec domain: rougether-spec domains/room + shop.
 */
/**
 * 표면류 기본값 — **모듈 상수여야 한다**. 기본 파라미터에 `[]` 리터럴을 두면
 * prop을 안 넘긴 호출자에게 매 렌더 새 배열이 생겨 `owned`·`sorted*` memo가
 * 통째로 무효화되고, 그리드 memo 경계가 조용히 무력해진다 (#794 리뷰).
 */
const NO_SURFACES: Wallpaper[] = [];

export function RoomDecorScreen({
  initialItems,
  initialCharacterScale = 1,
  onConflictReload,
  highlightItemIds,
  initialTab = 'furniture',
  initialWallpaperId = DEFAULT_WALLPAPER_ID,
  initialFloorId = null,
  initialBackgroundId = null,
  ownedIds,
  furniture = FURNITURE_ITEMS,
  wallpapers = WALLPAPERS,
  floors = NO_SURFACES,
  backgrounds = NO_SURFACES,
  loading = false,
  loadError = false,
  onRetry,
  coinBalance = 0,
  diamondBalance = 0,
  characterId = DEFAULT_CHARACTER_ID,
  characterFrames,
  onBack,
  onBuy,
  onApply,
}: RoomDecorScreenProps) {
  const t = useTokens();
  const column = useResponsiveColumn();
  const Typography = useTypography();
  const tr = useT();
  const { show: toast } = useToast();
  const headerInset = useHeaderInsetStyle();
  // 창을 다 쓰는 2단의 왼쪽 칸이 비울 위 인셋 — 모서리 묶음(펼친 아이폰 Duo)이면 0, 전체 폭의 상태
  // 표시줄(안드로이드·아이패드)이면 그 높이.
  const leftTopInset = useSplitLeftTopInset(0);
  // 떠 있는 적용하기 바(#1069) 밑으로 카탈로그가 지나가도록 하단 패딩.
  const actionBarInset = useActionBarInset();
  // 웹 데스크톱 2단 (#1230 후속) — 창 ≥ 960px에서만 true.
  const { split, splitFill = false, width: frameWidth, height: frameHeight } = useAppFrame();
  // 넓고 짧은 화면(접힌 아이폰 Duo·iPhone SE) — 캔버스가 폭을 다 쓰면 가구 목록이 적용하기
  // 밑으로 숨는다. 캔버스 높이를 화면 절반에 맞춰 가운데 둔다(미리보기 좌우 여백을 뺀 폭 기준).
  const shortCanvasWidth = split
    ? undefined
    : shortScreenHeroWidth(
        frameWidth - Spacing.three * 2,
        frameHeight,
        ROOM_RENDER_CONTRACT.room.aspectRatio,
      );

  // 창을 다 쓰는 2단(펼친 폴더블·태블릿) — 방은 폭을 따라 높이가 정해지므로(5:6) 칸이 넓고 낮으면
  // 적용하기 바 밑으로 내려간다. 미리보기 위 여백 아래 ~ 적용하기 바 위에 들어가는 폭으로 묶는다.
  const splitCanvasWidth = splitFill
    ? Math.min(
        frameWidth / 2 - Spacing.three * 2,
        Math.max(0, frameHeight - Spacing.four - Spacing.two - actionBarInset) *
          ROOM_RENDER_CONTRACT.room.aspectRatio,
      )
    : undefined;
  const fittedCanvasWidth = shortCanvasWidth ?? splitCanvasWidth;

  // Owned items are placeable; everything else in the catalog is buyable.
  // (The demo default owns the whole catalogue, surfaces included.)
  const owned = useMemo(
    () =>
      new Set(
        ownedIds ?? [...furniture, ...wallpapers, ...floors, ...backgrounds].map((i) => i.id),
      ),
    [ownedIds, furniture, wallpapers, floors, backgrounds],
  );

  // 자유 배치 상태 (#327). dev 갤러리용 데모 프리필 — 슬롯 앵커가 사라져
  // (#925) 좌표를 직접 적는다. 실사용 경로는 항상 initialItems를 받는다.
  const demoItems = (): PlacedFurniture[] =>
    (
      [
        ['hanok-bed', 0.3, 0.72],
        ['hanok-shelf', 0.28, 0.3],
        ['hanok-window', 0.72, 0.3],
        ['hanok-rug', 0.7, 0.72],
      ] as const
    )
      .filter(([id]) => furniture.some((f) => f.id === id))
      .map(([id, x, y], i) => ({ furnitureId: id, x, y, z: i + 1 }));
  // 편집 문서 = 가구 배치 + 표면 3종. 실행 취소·다시 실행이 이 단위로 되돌린다 (#1640).
  // 바꾸는 쪽은 아래 setter 4개를 그대로 쓴다 — 각 호출이 히스토리 한 단계(변화 없으면 무시).
  const {
    doc,
    commit: commitDoc,
    undo,
    redo,
    canUndo,
    canRedo,
  } = useDecorHistory(() => ({
    characterScale: normalizeCharacterScale(initialCharacterScale),
    items: initialItems ?? demoItems(),
    wallpaperId: initialWallpaperId,
    floorId: initialFloorId,
    backgroundId: initialBackgroundId,
  }));
  const { items, wallpaperId, floorId, backgroundId } = doc;
  const characterScale = doc.characterScale ?? 1;
  const [characterScaleOpen, setCharacterScaleOpen] = useState(false);
  const [previewCharacterScale, setPreviewCharacterScale] = useState<number | null>(null);
  const resolve = <T,>(u: SetStateAction<T>, prev: T): T =>
    typeof u === 'function' ? (u as (p: T) => T)(prev) : u;
  const setItems = (u: SetStateAction<PlacedFurniture[]>) =>
    commitDoc((d) => ({ ...d, items: resolve(u, d.items) }));
  const setWallpaperId = (u: SetStateAction<string>) =>
    commitDoc((d) => ({ ...d, wallpaperId: resolve(u, d.wallpaperId) }));
  const setFloorId = (u: SetStateAction<string | null>) =>
    commitDoc((d) => ({ ...d, floorId: resolve(u, d.floorId) }));
  const setBackgroundId = (u: SetStateAction<string | null>) =>
    commitDoc((d) => ({ ...d, backgroundId: resolve(u, d.backgroundId) }));
  // 타일마다 placed.includes를 돌면 카탈로그 크기의 제곱이 된다 (실서버 가구
  // 122종) — 조회는 Set으로 O(1) (#794).
  const placedSet = useMemo(() => new Set(items.map((p) => p.furnitureId)), [items]);
  // Snapshot of the layout at mount — leaving with a different layout
  // (미적용 변경) asks whether to save first. 좌표까지 비교한다.
  const snap = (
    its: PlacedFurniture[],
    wp: string,
    fl: string | null,
    bg: string | null,
    scale: number,
  ): string => JSON.stringify({ its, wp, fl, bg, scale });
  const initialSnapRef = useRef<string | null>(null);
  if (initialSnapRef.current === null) {
    initialSnapRef.current = snap(items, wallpaperId, floorId, backgroundId, characterScale);
  }
  // 가구를 놓을 때마다·툴바를 누를 때마다 배치 전량을 직렬화하던 자리 (#771).
  // **비싼 직렬화만** memo하고 비교는 매 렌더 한다 — `initialSnapRef`는 저장
  // 성공 때 doApply가 갱신하는 ref라, dirty 전체를 memo하면 저장 후에도
  // 낡은 true가 캐시돼 "변경사항을 저장할까요?"가 잘못 다시 뜬다.
  const currentSnap = useMemo(
    () => snap(items, wallpaperId, floorId, backgroundId, characterScale),
    [items, wallpaperId, floorId, backgroundId, characterScale],
  );
  const dirty = currentSnap !== initialSnapRef.current;
  // 첫 변경 (#1664) — 무엇을 바꿨든 한 번. 저장으로 dirty가 풀렸다 다시 켜져도 세지 않는다.
  const editedOnceRef = useRef(false);
  useEffect(() => {
    if (dirty && !editedOnceRef.current) {
      editedOnceRef.current = true;
      track('decor_edit');
    }
  }, [dirty]);
  const [confirmLeave, setConfirmLeave] = useState(false);
  // 뒤로가기가 아닌 이탈(거래소 상세·내 주문, #1427)의 목적지 — 없으면 onBack.
  const leaveTargetRef = useRef<(() => void) | null>(null);
  const leave = () => {
    const go = leaveTargetRef.current;
    leaveTargetRef.current = null;
    if (go) go();
    else onBack?.();
  };

  // --- 프리뷰 (#501): 미보유인데 배치/적용돼 있는 아이템. 별도 상태 없이
  // owned와의 차집합으로 유도한다 — 구매 성공으로 ownedIds가 갱신되면 그
  // 자리에서 자동으로 정식 배치가 된다.
  // 계산은 decor/preview-economics.ts(순수) — 여기서는 memo 경계만 잡는다.
  const surfacePreviews = useMemo(
    () =>
      surfacePreviewsOf(
        owned,
        { wallpaperId, floorId, backgroundId },
        {
          wallpaperId: initialWallpaperId,
          floorId: initialFloorId,
          backgroundId: initialBackgroundId,
        },
        { wallpapers, floors, backgrounds },
      ),
    [
      owned,
      wallpaperId,
      floorId,
      backgroundId,
      wallpapers,
      floors,
      backgrounds,
      initialWallpaperId,
      initialFloorId,
      initialBackgroundId,
    ],
  );
  const furniturePreviews = useMemo(
    () => furniturePreviewsOf(items, owned, furniture),
    [items, owned, furniture],
  );
  /** 적용 시점에 구매가 필요한 프리뷰 전체 (가구 + 표면류). */
  const pendingPreviews = useMemo(
    () => mergePendingPreviews(furniturePreviews, surfacePreviews),
    [furniturePreviews, surfacePreviews],
  );
  const previewTotal = previewTotalOf(pendingPreviews);
  // 적용하기 시 미구매 프리뷰 일괄 확인 모달 (#501).
  const [confirmPreviews, setConfirmPreviews] = useState(false);
  const [bulkBuying, setBulkBuying] = useState(false);
  // 진입 즉시 가구 패널이 열려 있다 (#487) — 전체보기 버튼/가이드 카드 없이
  // 'all'이 기본 상태. 서브픽커(벽지/바닥)를 닫으면 'all'로 복귀한다.
  const [picker, setPicker] = useState<PickerTarget>('all');
  const pendingBackRef = useRef(true);
  // 409 리비전 충돌(다른 기기 선저장) — 재로드 안내 모달.
  const [conflictOpen, setConflictOpen] = useState(false);

  type ApplyValues = LayoutValues;
  const currentValues = (): ApplyValues => ({
    items,
    wallpaperId,
    floorId,
    backgroundId,
    characterScale,
  });
  // 제외하고 저장 등에서 넘어온 값 — 마이그레이션 확인을 건너뛴 뒤에도 유지.
  const doApply = async (thenBack: boolean, v: ApplyValues = currentValues()) => {
    const result = await onApply?.(
      v.items,
      v.wallpaperId,
      v.floorId,
      v.backgroundId,
      v.characterScale ?? 1,
    );
    if (result === 'conflict') return setConflictOpen(true);
    if (result === 'fail') return; // 실패 토스트는 훅이 띄운다.
    initialSnapRef.current = snap(
      v.items,
      v.wallpaperId,
      v.floorId,
      v.backgroundId,
      v.characterScale ?? 1,
    );
    if (thenBack) leave();
  };
  /** 프리뷰 정리가 끝난 값으로 저장을 이어간다. */
  const proceedApply = (thenBack: boolean, v: ApplyValues) => {
    void doApply(thenBack, v);
  };
  const apply = (thenBack = true) => {
    // 미구매 프리뷰가 남아 있으면 일괄 확인부터 (#501) — 서버는 미보유를
    // 저장할 수 없다(placement에 userItemId 필수).
    if (pendingPreviews.length > 0) {
      pendingBackRef.current = thenBack;
      setConfirmPreviews(true);
      return;
    }
    proceedApply(thenBack, currentValues());
  };
  /** 프리뷰를 뺀 저장값 — 표면류는 진입 시점 값으로 복원한다. */
  const strippedValues = (): ApplyValues =>
    stripPreviews(currentValues(), owned, {
      wallpaperId: initialWallpaperId,
      floorId: initialFloorId,
      backgroundId: initialBackgroundId,
    });
  // 화면 상태도 저장값과 맞춘다 — 프리뷰가 방에 남아 보이면 안 된다.
  // 한 단계로 — 프리뷰 빼기가 실행 취소 4번으로 쪼개지지 않게 (#1640).
  const commitValues = (v: ApplyValues) =>
    commitDoc(() => ({
      characterScale: v.characterScale,
      items: v.items,
      wallpaperId: v.wallpaperId,
      floorId: v.floorId,
      backgroundId: v.backgroundId,
    }));
  const saveWithoutPreviews = () => {
    const v = strippedValues();
    commitValues(v);
    setConfirmPreviews(false);
    proceedApply(pendingBackRef.current, v);
  };
  const buyAllAndSave = async () => {
    if (!onBuy) return;
    setBulkBuying(true);
    try {
      const bought: string[] = [];
      for (const pv of pendingPreviews) {
        // 뽑기 전용은 살 수 없다 — 건너뛰고 아래에서 저장값에서 뺀다.
        if (pv.gachaOnly) continue;
        const ok = await onBuy(pv.id);
        if (ok === false) {
          // 실패(잔액 부족 등) 토스트는 구매 훅이 띄운다 — 모달을 닫고
          // 프리뷰는 그대로 두어 사용자가 정리하게 한다.
          setConfirmPreviews(false);
          return;
        }
        bought.push(pv.id);
      }
      setConfirmPreviews(false);
      if (bought.length < pendingPreviews.length) {
        // 못 산 것(뽑기 전용)이 남았다 — 방금 산 것만 보유로 치고 나머지를 뺀다.
        // `owned`는 이 렌더의 값이라 방금 산 id를 직접 더한다.
        const v = stripPreviews(currentValues(), new Set([...owned, ...bought]), {
          wallpaperId: initialWallpaperId,
          floorId: initialFloorId,
          backgroundId: initialBackgroundId,
        });
        commitValues(v);
        proceedApply(pendingBackRef.current, v);
        return;
      }
      proceedApply(pendingBackRef.current, currentValues());
    } finally {
      setBulkBuying(false);
    }
  };
  const handleBack = () => {
    leaveTargetRef.current = null;
    if (dirty) setConfirmLeave(true);
    else onBack?.();
  };
  // Android hardware back: close the picker first, then run the same
  // unsaved-changes guard; without a reason we fall through to the shell.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      // 서브픽커만 닫는다 — 'all'은 기본 상태라 다음 가드(dirty)로 넘어간다 (#487).
      if (picker !== 'all') {
        setPicker('all');
        return true;
      }
      if (confirmLeave) {
        setConfirmLeave(false);
        leaveTargetRef.current = null;
        return true;
      }
      if (dirty) {
        leaveTargetRef.current = null;
        setConfirmLeave(true);
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [picker, confirmLeave, dirty]);
  // Purchase pending the 구매하시겠습니까? confirm — buying is irreversible diamond spend.
  const [pendingBuy, setPendingBuy] = useState<{ id: string; name: string; price: number } | null>(
    null,
  );
  // 구매 버튼 마이크로 전환 (#453) — 눌림(buying) → 체크 변신(done) 후 모달이
  // 닫힌다. 성공이 확인된 뒤에만 체크를 보여준다(실패에 체크는 거짓말).
  const [buyPhase, setBuyPhase] = useState<'idle' | 'buying' | 'done'>('idle');
  const buyCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (buyCloseTimer.current) clearTimeout(buyCloseTimer.current);
    },
    [],
  );
  /** 구매 진입점 공통 (#501) — 잔액 부족은 모달 대신 토스트로 끝낸다. */
  const requestBuy = (item: { id: string; name: string; price: number; gachaOnly?: boolean }) => {
    // 뽑기 전용은 서버가 구매를 받지 않는다 — 확인 창을 띄우지 않고 알려준다.
    if (item.gachaOnly) {
      toast(tr('roomShop.decor.gachaOnly'));
      return;
    }
    if (diamondBalance < item.price) {
      toast(tr('roomShop.decor.insufficientDiamond'), 'error');
      return;
    }
    setBuyPhase('idle');
    setPendingBuy(item);
  };
  const confirmPendingBuy = async () => {
    const p = pendingBuy;
    if (!p || buyPhase !== 'idle') return;
    setBuyPhase('buying');
    try {
      // onBuy가 void를 반환하면(스토리·데모) 성공으로 간주한다.
      const result = await Promise.resolve(onBuy?.(p.id));
      const ok = result !== false;
      if (!ok) {
        // 실패 토스트는 구매 훅이 띄운다 — 모달만 닫는다.
        setBuyPhase('idle');
        setPendingBuy(null);
        return;
      }
      setBuyPhase('done');
      buyCloseTimer.current = setTimeout(() => {
        setPendingBuy(null);
        setBuyPhase('idle');
      }, 700);
    } catch {
      setBuyPhase('idle');
      setPendingBuy(null);
    }
  };

  // 자유 배치 모드에선 방의 벽/바닥 밴드만 픽커 진입점이다 (가구는 트레이·전체보기).
  const onRegionPress = (region: RoomRegion) => {
    if (region !== 'wall' && region !== 'floor') return;
    setPicker(region === 'wall' || floors.length === 0 ? 'wallpaper' : 'floor');
  };
  const activeRegion: RoomRegion | null =
    picker === 'all' ? null : picker === 'wallpaper' || picker === 'background' ? 'wall' : picker;

  // 방 렌더 영역 크기(px) — 정규화 좌표의 기준 (#327).
  const [roomSize, setRoomSize] = useState({ w: 0, h: 0 });
  // 선택된 가구 — 링 + 툴바(회전/반전/앞뒤/빼기) + 크기 핸들 대상 (#333).
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedSnapTargets = useMemo(
    () => (selectedId ? snapTargetsFor(items, selectedId) : undefined),
    [items, selectedId],
  );
  // 실행 취소·다시 실행으로 선택된 가구가 방에서 사라지면 선택(링·툴바)도 푼다 (#1640).
  useEffect(() => {
    if (selectedId && !items.some((p) => p.furnitureId === selectedId)) setSelectedId(null);
  }, [items, selectedId]);
  // 드래그 중 여부 (#608) — 팬 워클릿이 UI 스레드에서 쓰는 미러. React 상태로
  // 받으면 리렌더가 활성 팬을 취소하므로(draggable-furniture 참고) 툴바 숨김은
  // Animated 스타일로만 반응한다. jest의 useSharedValue는 렌더마다 새 객체라
  // useRef로 앵커 (#539 계약).
  const dragActive = useRef(useSharedValue(false)).current;
  // opacity 0은 글래스 면(#1050)을 아예 안 그리고 복귀도 불안정해서, 드래그 중엔
  // 접는(scale) 방식으로 숨긴다 — 리렌더 없이 UI 스레드에서만 반응하는 건 그대로.
  // 스마트 가이드 (#1644) — 드래그 중 팬 워클릿이 쓰는 가이드 선 위치(px). dragActive와 같은
  // 이유로 useRef 앵커. 후보는 선택된 가구에만 계산해 넘긴다(선택된 것만 끌 수 있다).
  const guide = useRef(useSharedValue({ x: NO_GUIDE, y: NO_GUIDE })).current;
  // 캔버스 핀치 (#1713) — 가구가 선택돼 있으면 방 어디서든 두 손가락으로 그 가구 크기를
  // 바꾼다. 예전엔 핀치가 가구 박스(수축된 터치 영역, #768)에서만 시작돼 작은 소품은 두
  // 손가락을 올릴 자리가 없었다. 선택된 가구가 pinchTarget에 자기 크기 SV를 걸고,
  // 핀치는 JS 스레드에서 배율만 넘긴다(핀치 중 React 상태는 바꾸지 않는다).
  const pinchTarget = useRef<FurniturePinchTarget | null>(null);
  const canvasPinch = Gesture.Pinch()
    .withTestId('canvas-pinch')
    .runOnJS(true)
    .enabled(selectedId != null)
    .onStart(() => pinchTarget.current?.begin())
    .onUpdate((e) => pinchTarget.current?.update(e.scale))
    .onEnd(() => pinchTarget.current?.end());
  const guideXStyle = useAnimatedStyle(() => ({
    opacity: guide.value.x === NO_GUIDE ? 0 : 1,
    transform: [{ translateX: Math.max(0, guide.value.x) }],
  }));
  const guideYStyle = useAnimatedStyle(() => ({
    opacity: guide.value.y === NO_GUIDE ? 0 : 1,
    transform: [{ translateY: Math.max(0, guide.value.y) }],
  }));
  const toolbarDragStyle = useAnimatedStyle(() => ({
    transform: [{ scale: withTiming(dragActive.value ? 0.01 : 1, { duration: 120 }) }],
    // 숨은 툴바의 유령 터치 차단 — 두 번째 손가락이 빼기를 누르는 사고 방지.
    pointerEvents: dragActive.value ? ('none' as const) : ('auto' as const),
  }));
  // 프리뷰 가구는 "선택된 상태에서 한 번 더 탭"이 구매다 (#501).
  const handleFurnitureSelect = (id: string) => {
    if (selectedId === id && !owned.has(id)) {
      const item = furniture.find((f) => f.id === id);
      if (item) requestBuy(item);
      return;
    }
    setSelectedId(id);
  };

  /** 아이템별 FREE 기본 위치에 새 가구를 놓는다 — 같은 가구는 방에 1개만.
   * 위치 로직은 뽑기 '방에 놓기'(#622)와 공유(newFreePlacement). */
  const addItem = (item: FurnitureItem) => {
    if (items.some((p) => p.furnitureId === item.id)) {
      toast(tr('roomShop.decor.alreadyPlaced'), 'error');
      return;
    }
    setItems((prev) => [...prev, newFreePlacement(item, prev)]);
  };
  const removeItem = (id: string) => {
    setItems((prev) => prev.filter((p) => p.furnitureId !== id));
    setSelectedId((prev) => (prev === id ? null : prev));
  };
  /** 드래그 종료 — 방 안으로 클램프해 좌표 커밋 + 최상위 승격. */
  const commitDrag = (id: string, x: number, y: number) => {
    setItems((prev) => {
      const maxZ = prev.reduce((m, p) => Math.max(m, p.z), 0);
      const target = prev.find((p) => p.furnitureId === id);
      const bounds = dragClampBounds(target?.scale ?? 1);
      const clamp = (v: number, axis: 'x' | 'y') =>
        Math.min(bounds[axis].max, Math.max(bounds[axis].min, v));
      return prev.map((p) =>
        p.furnitureId === id ? { ...p, x: clamp(x, 'x'), y: clamp(y, 'y'), z: maxZ + 1 } : p,
      );
    });
  };
  /** 핀치/핸들 종료 — 스케일 클램프 후 커밋 (#333). */
  const commitScale = (id: string, scale: number) => {
    const clamped = Math.round(Math.min(SCALE_MAX, Math.max(SCALE_MIN, scale)) * 100) / 100;
    const bounds = dragClampBounds(clamped);
    const clamp = (v: number, axis: 'x' | 'y') =>
      Math.min(bounds[axis].max, Math.max(bounds[axis].min, v));
    setItems((prev) =>
      prev.map((p) =>
        p.furnitureId === id ? { ...p, x: clamp(p.x, 'x'), y: clamp(p.y, 'y'), scale: clamped } : p,
      ),
    );
  };
  /** 선택된 가구만 바꾼다 — 툴바 액션 공용 (#333). */
  const mutateSelected = (fn: (p: PlacedFurniture) => PlacedFurniture) =>
    setItems((prev) => prev.map((p) => (p.furnitureId === selectedId ? fn(p) : p)));
  const rotateSelected = (dir: 1 | -1) =>
    mutateSelected((p) => ({
      ...p,
      rotationDeg: ((((p.rotationDeg ?? 0) + dir * 15) % 360) + 360) % 360,
    }));
  const flipSelected = () => mutateSelected((p) => ({ ...p, flipped: !p.flipped }));
  // z 이웃과 한 칸 스왑은 겹치지 않은 아이템과 순서만 바뀌어 "안 눌리는" 것처럼
  // 보인다 — 항상 눈에 보이는 맨 앞/맨 뒤 점프로 한다 (#333).
  const bringToFront = () =>
    setItems((prev) => {
      const maxZ = prev.reduce((m, p) => Math.max(m, p.z), 0);
      return prev.map((p) => (p.furnitureId === selectedId ? { ...p, z: maxZ + 1 } : p));
    });
  const sendToBack = () =>
    setItems((prev) =>
      prev.map((p) => (p.furnitureId === selectedId ? { ...p, z: 1 } : { ...p, z: p.z + 1 })),
    );
  /** 방향키 미세 이동 (#1642) — 방 안으로 클램프, 연타는 히스토리 한 단계로 묶는다. */
  const nudgeSelected = (dx: number, dy: number) => {
    if (!selectedId) return;
    const id = selectedId;
    commitDoc(
      (d) => ({
        ...d,
        items: d.items.map((p) => {
          if (p.furnitureId !== id) return p;
          const bounds = dragClampBounds(p.scale ?? 1);
          const clamp = (v: number, axis: 'x' | 'y') =>
            Math.min(bounds[axis].max, Math.max(bounds[axis].min, v));
          return { ...p, x: clamp(p.x + dx, 'x'), y: clamp(p.y + dy, 'y') };
        }),
      }),
      { key: `nudge:${id}`, at: Date.now() },
    );
  };

  // 웹 키보드 단축키 (#1642) — 데스크톱 2단 꾸미기. 리스너는 한 번만 달고, 매 렌더 최신
  // 선택·히스토리를 읽는 핸들러를 ref로 갈아 끼운다(선택이 바뀔 때마다 떼고 붙이지 않게).
  const shortcutRef = useRef<(e: KeyboardEvent) => void>(() => {});
  shortcutRef.current = (e: KeyboardEvent) => {
    if (isTypingTarget(e.target)) return;
    const action = decorShortcutFor(e);
    if (!action) return;
    if (action.kind === 'undo' || action.kind === 'redo') {
      e.preventDefault();
      if (action.kind === 'undo') undo();
      else redo();
      return;
    }
    // 나머지는 선택된 가구가 있을 때만 — 없으면 브라우저 기본 동작을 막지 않는다.
    if (!selectedId) return;
    e.preventDefault();
    if (action.kind === 'remove') removeItem(selectedId);
    else if (action.kind === 'deselect') setSelectedId(null);
    else if (action.kind === 'front') bringToFront();
    else if (action.kind === 'back') sendToBack();
    else nudgeSelected(action.dx, action.dy);
  };
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const doc = document;
    const onKeyDown = (e: KeyboardEvent) => shortcutRef.current(e);
    doc.addEventListener('keydown', onKeyDown);
    return () => doc.removeEventListener('keydown', onKeyDown);
  }, []);

  // What the open picker offers, owned first so placing needs no digging.
  // 보유중 filter hides the shop side of every picker (slot/surface/전체보기).
  const [ownedOnly, setOwnedOnly] = useState(false);
  // 전체보기 탭 — 표면류(surfaceSlotType: 벽지/바닥/배경)에 더해, positioned
  // 아이템은 categoryCode(가구/소품)로 한 번 더 나눈다 (#488). 한 번에 한
  // 그리드만 — 통짜 세로 나열은 스크롤이 너무 길다.
  const [allTab, setAllTab] = useState<DecorTab>(initialTab);
  const furnitureTabItems = useMemo(() => furniture.filter(isFurnitureTabItem), [furniture]);
  const decorTabItems = useMemo(() => furniture.filter(isDecorItem), [furniture]);
  const aiTabItems = useMemo(() => furniture.filter((i) => i.aiGenerated), [furniture]);
  const isSurfacePicker = picker === 'wallpaper' || picker === 'floor' || picker === 'background';
  // 방금 뽑은 아이템(#630)이 맨 앞, 그다음 보유 순 — 뽑기에서 넘어온 사용자가
  // 찾을 필요 없게 한다.
  const highlightSet = useMemo(() => new Set(highlightItemIds ?? []), [highlightItemIds]);

  // 카탈로그 그리드에 내려가는 콜백은 전부 참조 고정 (#794) — 인라인 람다면
  // 방을 한 번 건드릴 때마다 새 함수가 내려가 memo가 통째로 뚫린다.
  const selectWallpaper = useStableCallback((id: string) => setWallpaperId(id));
  const selectFloor = useStableCallback((id: string) =>
    setFloorId((prev) => (prev === id ? null : id)),
  );
  const selectBackground = useStableCallback((id: string) =>
    setBackgroundId((prev) => (prev === id ? null : id)),
  );
  const clearFloor = useStableCallback(() => setFloorId(null));
  const clearBackground = useStableCallback(() => setBackgroundId(null));
  // 에러가 아니라 '못 사고 돌아선' 순간 — Sentry에는 안 잡히고 이벤트로만
  // 남는다 (#799). 가격 장벽이 이탈 원인인지 여기서만 보인다.
  const blockedBuy = useStableCallback(() => {
    track('purchase_blocked', { currency: 'diamond' });
    toast(tr('roomShop.decor.insufficientDiamond'), 'error');
  });
  // 이 세션에서 가구를 놓아봤는지 (#1043) — decor_open→decor_place→room_save
  // 퍼널의 가운데 단계. 배치마다 쏘면 소음이라 마운트당 1회만.
  const placedOnceRef = useRef(false);
  // 배치 안 된 가구는 방 가운데로 추가, 배치된 가구는 다시 빼기.
  const togglePlace = useStableCallback((item: FurnitureItem) => {
    if (placedSet.has(item.id)) return removeItem(item.id);
    if (!placedOnceRef.current) {
      placedOnceRef.current = true;
      track('decor_place');
    }
    return addItem(item);
  });
  const byOwnedFirst = useCallback(
    <T extends { id: string }>(arr: T[]) =>
      (ownedOnly ? arr.filter((i) => owned.has(i.id)) : [...arr]).sort(
        (a, b) =>
          Number(highlightSet.has(b.id)) - Number(highlightSet.has(a.id)) ||
          Number(owned.has(b.id)) - Number(owned.has(a.id)),
      ),
    [ownedOnly, owned, highlightSet],
  );
  const sortedWallpapers = useMemo(() => byOwnedFirst(wallpapers), [byOwnedFirst, wallpapers]);
  const sortedFloors = useMemo(() => byOwnedFirst(floors), [byOwnedFirst, floors]);
  const sortedBackgrounds = useMemo(() => byOwnedFirst(backgrounds), [byOwnedFirst, backgrounds]);
  const sortedFurnitureTabItems = useMemo(
    () => byOwnedFirst(furnitureTabItems),
    [byOwnedFirst, furnitureTabItems],
  );
  const sortedDecorTabItems = useMemo(
    () => byOwnedFirst(decorTabItems),
    [byOwnedFirst, decorTabItems],
  );
  const sortedAiTabItems = useMemo(() => byOwnedFirst(aiTabItems), [byOwnedFirst, aiTabItems]);
  // 종류 탭 — 가구가 기본, 소품(categoryCode decor·러그)은 분리, 표면류·AI 가구는 있을 때만
  // (#488). AI 가구는 사진으로 만든 내 가구라 상점 카탈로그와 섞이지 않게 따로 모은다.
  const allTabs = useMemo<DecorTab[]>(
    () => [
      'furniture',
      'decor',
      'wallpaper',
      ...(floors.length > 0 ? (['floor'] as const) : []),
      ...(backgrounds.length > 0 ? (['background'] as const) : []),
      ...(aiTabItems.length > 0 ? (['ai'] as const) : []),
    ],
    [floors.length, backgrounds.length, aiTabItems.length],
  );
  // 고른 탭이 사라지면(마지막 AI 가구를 팔았거나 진입 탭에 항목이 없을 때) 빈 화면 대신 가구 탭.
  const shownTab: DecorTab = allTabs.includes(allTab) ? allTab : 'furniture';

  // 캔버스·카탈로그는 2단과 1단이 같은 트리다 — 아래 분기는 배치만 정한다. 예전엔 두 분기가
  // 이 JSX를 따로 들고 있어(341줄) 한쪽만 고치면 웹 2단에서만 조용히 어긋났다(장부 2라운드 1번).
  const bodyStyle = [
    styles.body,
    headerInset,
    actionBarInset ? { paddingBottom: actionBarInset } : null,
  ];
  // 캔버스만 묶는다 — 방은 aspectRatio라 폭이 넓어지면 높이도 같이 커져 카탈로그가 화면
  // 밖으로 밀린다. 카탈로그는 반대로 폭을 다 써서 열을 늘린다(DecorGrid) — 한 번에 보이는
  // 가구가 많을수록 좋다 (#725).
  const canvasView = (
    <View
      testID="decor-preview"
      style={[
        styles.preview,
        column,
        shortCanvasWidth !== undefined ? { paddingTop: Spacing.three } : null,
      ]}>
      {/* 캔버스 = 방과 정확히 같은 박스 — 오버레이 좌표·정규화의 기준.
        (preview의 padding 박스 기준으로 재면 저장 좌표가 어긋난다.) */}
      <GestureDetector gesture={canvasPinch}>
        <View
          testID="decor-canvas"
          style={[
            styles.canvas,
            fittedCanvasWidth !== undefined
              ? { width: fittedCanvasWidth, alignSelf: 'center' }
              : null,
          ]}
          onLayout={(e) =>
            setRoomSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })
          }>
          {/* 가구는 Room이 아니라 드래그 오버레이가 그린다 — 방은 표면만. */}
          <Room
            characterId={null}
            wallpaperId={wallpaperId}
            floorId={floorId}
            backgroundId={backgroundId}
            placements={[]}
            furniture={furniture}
            wallpapers={wallpapers}
            floors={floors}
            backgrounds={backgrounds}
            editable
            onRegionPress={onRegionPress}
            activeRegion={activeRegion}
          />
          {/* 선택 중에만 존재하는 투명 레이어 — 빈 캔버스 탭 = 선택 해제.
          아이템(z≥1)보다 아래라 가구 탭·드래그는 그대로 통과한다. */}
          {selectedId ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tr('roomShop.decor.deselectA11y')}
              style={StyleSheet.absoluteFill}
              onPress={() => setSelectedId(null)}
            />
          ) : null}
          {roomSize.w > 0 && roomSize.h > 0
            ? [...items]
                .sort((a, b) => a.z - b.z)
                .map((p) => {
                  const item = furniture.find((f) => f.id === p.furnitureId);
                  if (!item) return null;
                  return (
                    <DraggableFurniture
                      key={p.furnitureId}
                      item={item}
                      placement={p}
                      roomSize={roomSize}
                      selected={p.furnitureId === selectedId}
                      onSelect={handleFurnitureSelect}
                      onDragEnd={commitDrag}
                      onScaleEnd={commitScale}
                      dragActiveSV={dragActive}
                      snapTargets={p.furnitureId === selectedId ? selectedSnapTargets : undefined}
                      guideSV={guide}
                      preview={!owned.has(p.furnitureId)}
                      previewPrice={item.price}
                      pinchTargetRef={pinchTarget}
                      canvasPinch={canvasPinch}
                    />
                  );
                })
            : null}
          {/* 표면류 프리뷰 가격 칩 (#501) — 탭하면 구매 확인. */}
          {surfacePreviews.length > 0 ? (
            <View style={styles.previewChips} pointerEvents="box-none">
              {surfacePreviews.map((sp) => (
                <Pressable
                  key={sp.kind}
                  onPress={() => requestBuy(sp)}
                  accessibilityRole="button"
                  accessibilityLabel={tr(
                    sp.gachaOnly
                      ? 'roomShop.decor.surfacePreviewGachaOnly'
                      : 'roomShop.decor.surfacePreviewBuyA11y',
                    { surface: SURFACE_LABEL[sp.kind] },
                  )}
                  style={({ pressed }) => [pressed && pressedStyle('dim', t)]}>
                  <GlassSurface style={styles.previewChip} fallbackColor={t.surface}>
                    {sp.gachaOnly ? null : <Icon name="diamond" size={10} color={t.primary} />}
                    <Text style={[Typography.supporting, { color: t.text }]}>
                      {sp.gachaOnly
                        ? tr('roomShop.decor.surfacePreviewGachaOnly', {
                            surface: SURFACE_LABEL[sp.kind],
                          })
                        : `${SURFACE_LABEL[sp.kind]} ${sp.price}`}
                    </Text>
                  </GlassSurface>
                </Pressable>
              ))}
            </View>
          ) : null}
          {/* 스마트 가이드 선 (#1644) — 드래그 중 붙은 축에만 보인다. 리렌더 없이 SV로만 움직인다. */}
          <Animated.View
            pointerEvents="none"
            testID="snap-guide-x"
            style={[styles.guideX, { backgroundColor: t.primary }, guideXStyle]}
          />
          <Animated.View
            pointerEvents="none"
            testID="snap-guide-y"
            style={[styles.guideY, { backgroundColor: t.primary }, guideYStyle]}
          />
          {/* 캐릭터는 항상 가구 앞 — 오버레이(드래그 중 z 9999)보다 위 전용 레이어. */}
          <View pointerEvents="none" style={styles.characterLayer}>
            {/* Room과 같은 두 겹(자리 박스 + 꽉 채운 아바타) — 아바타에 자리 스타일을
            직접 주면 기본 96px 높이가 남아 나의 방보다 작게 그려졌다. */}
            <View
              testID="decor-character"
              style={[
                styles.characterFigure,
                characterFrameStyle(previewCharacterScale ?? characterScale),
              ]}>
              <CharacterAvatar
                characterId={characterId}
                frames={characterFrames}
                roomScale={previewCharacterScale ?? characterScale}
                style={styles.characterFill}
              />
            </View>
          </View>
          {/* 선택 툴바 (#333) — 캔버스 위 플로팅, 캐릭터 레이어보다도 위.
          벽 쪽(상반부) 가구를 가리지 않게 하단으로 회피하고(#608), 점프가
          거슬리지 않게 드래그 중에는 숨겼다가 드롭 시점에 재배치된다. */}
          {selectedId ? (
            <Animated.View
              testID="selection-toolbar"
              style={[
                styles.toolbar,
                (items.find((p) => p.furnitureId === selectedId)?.y ?? 1) < 0.5
                  ? styles.toolbarBottom
                  : styles.toolbarTop,
                toolbarDragStyle,
              ]}>
              <GlassSurface style={styles.toolbarFace} fallbackColor={t.surface}>
                {(
                  [
                    ['rotate-ccw', 'roomShop.decor.tool.rotateCcw', () => rotateSelected(-1)],
                    ['rotate-cw', 'roomShop.decor.tool.rotateCw', () => rotateSelected(1)],
                    ['flip', 'roomShop.decor.tool.flip', flipSelected],
                    ['layer-up', 'roomShop.decor.tool.toFront', bringToFront],
                    ['layer-down', 'roomShop.decor.tool.toBack', sendToBack],
                    ['trash', 'roomShop.decor.tool.remove', () => removeItem(selectedId)],
                  ] as const
                ).map(([icon, labelKey, onPress]) => (
                  <Pressable
                    key={icon}
                    onPress={onPress}
                    accessibilityRole="button"
                    accessibilityLabel={tr(labelKey)}
                    hitSlop={4}
                    style={({ pressed }) => [
                      styles.toolBtn,
                      { backgroundColor: t.surfaceMuted },
                      pressed && pressedStyle('dim', t),
                    ]}>
                    <Icon name={icon} size={18} color={icon === 'trash' ? t.danger : t.text} />
                  </Pressable>
                ))}
              </GlassSurface>
            </Animated.View>
          ) : null}
        </View>
      </GestureDetector>
    </View>
  );
  const catalogBody = (
    <>
      {loading ? (
        <View style={styles.loadingBlock}>
          <Loading />
          <Text style={[Typography.supporting, { color: t.textMuted }]}>
            {tr('roomShop.decor.catalogLoading')}
          </Text>
        </View>
      ) : null}

      {!loading && loadError ? (
        <View style={styles.loadingBlock}>
          <RetryState message={tr('roomShop.decor.catalogError')} onRetry={onRetry} />
        </View>
      ) : null}

      {!loading && !loadError ? (
        <View style={[styles.panel, { backgroundColor: t.surface }]}>
          <View style={styles.panelHead}>
            {picker === 'all' ? (
              // 전체보기: 서버 분류별 탭 (allTabs 참고).
              <View style={styles.segment}>
                {allTabs.map((key) => {
                  const label = tr(`roomShop.decor.tab.${key}`);
                  const active = shownTab === key;
                  return (
                    <Pressable
                      key={key}
                      onPress={() => setAllTab(key)}
                      accessibilityRole="button"
                      accessibilityLabel={tr('roomShop.decor.tabA11y', { label })}
                      accessibilityState={{ selected: active }}
                      style={({ pressed }) => [
                        styles.segBtn,
                        { backgroundColor: active ? t.primary : t.surfaceMuted },
                        pressed && pressedStyle('dim', t),
                      ]}>
                      <Text
                        style={[
                          Typography.supporting,
                          { color: active ? t.onPrimary : t.textMuted },
                        ]}>
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : isSurfacePicker ? (
              // 벽 탭은 벽지/배경을 함께 다룬다 (배경은 벽 너머 풍경).
              <View style={styles.segment}>
                {(
                  [
                    'wallpaper' as const,
                    ...(backgrounds.length > 0 ? ['background' as const] : []),
                    ...(floors.length > 0 ? ['floor' as const] : []),
                  ] as const
                ).map((key) => {
                  const label = tr(`roomShop.decor.tab.${key}`);
                  const active = picker === key;
                  return (
                    <Pressable
                      key={key}
                      onPress={() => setPicker(key)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      style={({ pressed }) => [
                        styles.segBtn,
                        { backgroundColor: active ? t.primary : t.surfaceMuted },
                        pressed && pressedStyle('dim', t),
                      ]}>
                      <Text
                        style={[
                          Typography.supporting,
                          { color: active ? t.onPrimary : t.textMuted },
                        ]}>
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : (
              <Text style={[Typography.label, styles.flex, { color: t.text }]}>
                {tr('roomShop.decor.slotPickerTitle')}
              </Text>
            )}
            {/* 'all'은 기본 상태라 닫을 곳이 없다 — 서브픽커에서만 전체로 복귀 (#487). */}
            {picker !== 'all' ? (
              <Pressable
                onPress={() => setPicker('all')}
                accessibilityRole="button"
                accessibilityLabel={tr('roomShop.decor.closePickerA11y')}
                hitSlop={8}
                style={({ pressed }) => [
                  styles.closeBtn,
                  { backgroundColor: t.surfaceMuted },
                  pressed && pressedStyle('dim', t),
                ]}>
                <Icon name="close" size={14} color={t.text} />
              </Pressable>
            ) : null}
          </View>

          <View style={styles.decorActions}>
            <Button
              label={tr('roomShop.characterScale.title')}
              variant="secondary"
              onPress={() => {
                setSelectedId(null);
                setCharacterScaleOpen(true);
              }}
              style={{ paddingVertical: Spacing.two, paddingHorizontal: Spacing.three }}
            />
            <View style={styles.filterRow}>
              <Text style={[Typography.supporting, { color: t.textMuted }]}>
                {tr('roomShop.decor.ownedOnly')}
              </Text>
              <ToggleSwitch
                value={ownedOnly}
                onToggle={() => setOwnedOnly((v) => !v)}
                accessibilityLabel={tr('roomShop.decor.ownedOnly')}
              />
            </View>
          </View>

          {picker === 'wallpaper' ? (
            <SwatchGrid
              items={sortedWallpapers}
              selectedId={wallpaperId}
              onSelect={selectWallpaper}
              owned={owned}
              diamondBalance={diamondBalance}
              onBuyRequest={setPendingBuy}
              onBlockedBuy={blockedBuy}
              t={t}
            />
          ) : null}
          {picker === 'floor' ? (
            <SwatchGrid
              items={sortedFloors}
              selectedId={floorId}
              onSelect={selectFloor}
              onClear={floorId ? clearFloor : undefined}
              owned={owned}
              diamondBalance={diamondBalance}
              onBuyRequest={setPendingBuy}
              onBlockedBuy={blockedBuy}
              t={t}
            />
          ) : null}
          {picker === 'background' ? (
            <SwatchGrid
              items={sortedBackgrounds}
              selectedId={backgroundId}
              onSelect={selectBackground}
              onClear={backgroundId ? clearBackground : undefined}
              owned={owned}
              diamondBalance={diamondBalance}
              onBuyRequest={setPendingBuy}
              onBlockedBuy={blockedBuy}
              t={t}
            />
          ) : null}
          {picker === 'all' &&
          (shownTab === 'furniture' || shownTab === 'decor' || shownTab === 'ai') ? (
            <FurnitureGrid
              items={
                shownTab === 'furniture'
                  ? sortedFurnitureTabItems
                  : shownTab === 'decor'
                    ? sortedDecorTabItems
                    : sortedAiTabItems
              }
              placed={placedSet}
              onPlace={togglePlace}
              owned={owned}
              highlighted={highlightSet}
              t={t}
            />
          ) : null}
          {picker === 'all' && shownTab === 'wallpaper' ? (
            <SwatchGrid
              items={sortedWallpapers}
              selectedId={wallpaperId}
              onSelect={selectWallpaper}
              owned={owned}
              diamondBalance={diamondBalance}
              onBuyRequest={setPendingBuy}
              onBlockedBuy={blockedBuy}
              t={t}
            />
          ) : null}
          {picker === 'all' && shownTab === 'floor' ? (
            <SwatchGrid
              items={sortedFloors}
              selectedId={floorId}
              onSelect={selectFloor}
              onClear={floorId ? clearFloor : undefined}
              owned={owned}
              diamondBalance={diamondBalance}
              onBuyRequest={setPendingBuy}
              onBlockedBuy={blockedBuy}
              t={t}
            />
          ) : null}
          {picker === 'all' && shownTab === 'background' ? (
            <SwatchGrid
              items={sortedBackgrounds}
              selectedId={backgroundId}
              onSelect={selectBackground}
              onClear={backgroundId ? clearBackground : undefined}
              owned={owned}
              diamondBalance={diamondBalance}
              onBuyRequest={setPendingBuy}
              onBlockedBuy={blockedBuy}
              t={t}
            />
          ) : null}
        </View>
      ) : null}
    </>
  );

  return (
    <View style={[styles.screen, useScreenStyle([])]}>
      {/* 헤더 대신 화면 고정 플로팅 (#510) — 패널이 그만큼 올라와 가구가 더
          보인다. 뒤로가기는 상시 접근, 재화는 프리뷰 구매(#501) 잔액 확인용. */}
      {/* 웹 데스크톱 2단 (#1230 후속): 왼쪽에 방 캔버스 고정, 오른쪽에 카탈로그 스크롤.
          폰·좁은 창은 종전대로 한 스크롤에 위아래로. */}
      {split ? (
        <View style={[styles.splitRow, splitFill && styles.splitRowFill]} testID="decor-split">
          {/* 창을 다 쓰는 2단의 왼쪽 칸은 위 안전 영역을 비우지 않는다 — 펼친 아이폰 Duo의 시스템
              표시는 오른쪽 위 모서리에만 있는데 인셋은 위쪽 전체 폭으로 온다. */}
          <View
            style={
              splitFill
                ? [styles.splitPaneFill, leftTopInset > 0 ? { paddingTop: leftTopInset } : null]
                : [styles.splitHero, headerInset]
            }
            testID="decor-split-hero">
            {canvasView}
          </View>
          <ScrollView
            style={splitFill ? styles.splitPaneFill : styles.splitPanel}
            // 창을 다 쓰는 2단은 카탈로그가 오른쪽 끝까지 가서, 떠 있는 되돌리기·재화 줄 아래에서 시작한다.
            contentContainerStyle={
              splitFill
                ? [bodyStyle, { paddingTop: Number(headerInset.paddingTop) + Spacing.six }]
                : bodyStyle
            }
            testID="decor-split-panel">
            {catalogBody}
          </ScrollView>
        </View>
      ) : (
        <ScrollView contentContainerStyle={bodyStyle}>
          {canvasView}
          {catalogBody}
        </ScrollView>
      )}

      {/* 화면 고정 플로팅 뒤로가기·재화 (#510) — 스크롤과 무관하게 유지. */}
      <View style={[styles.floatBar, headerInset]} pointerEvents="box-none">
        <Pressable
          onPress={handleBack}
          accessibilityRole="button"
          accessibilityLabel={tr('roomShop.decor.back')}
          style={({ pressed }) => [
            styles.iconBtn,
            styles.floatBtn,
            pressed && pressedStyle('dim', t),
          ]}>
          <GlassSurface style={styles.iconBtnFace} fallbackColor={t.surface}>
            <Icon name="back" size={26} color={t.text} />
          </GlassSurface>
        </Pressable>
        <View style={styles.floatRight} pointerEvents="box-none">
          {/* 실행 취소·다시 실행 (#1640) — 오른쪽 위, 재화 알약 왼쪽. 캔버스 위 선택 툴바·가격
            칩과 겹치지 않고, 스크롤해도 화면에 고정된다. 되돌릴 게 없으면 비활성. */}
          <GlassSurface style={[styles.floatBtn, styles.historyFace]} fallbackColor={t.surface}>
            {(
              [
                ['undo', 'roomShop.decor.tool.undo', canUndo, undo],
                ['redo', 'roomShop.decor.tool.redo', canRedo, redo],
              ] as const
            ).map(([icon, labelKey, enabled, onPress]) => (
              <Pressable
                key={icon}
                onPress={onPress}
                disabled={!enabled}
                accessibilityRole="button"
                accessibilityLabel={tr(labelKey)}
                accessibilityState={{ disabled: !enabled }}
                hitSlop={4}
                style={({ pressed }) => [styles.toolBtn, pressed && pressedStyle('dim', t)]}>
                <Icon name={icon} size={18} color={enabled ? t.text : t.textDisabled} />
              </Pressable>
            ))}
          </GlassSurface>
          <GlassSurface
            interactive={false}
            fallbackColor={t.surface}
            style={[styles.floatBtn, styles.floatWallet]}>
            <WalletPills coin={coinBalance} diamond={diamondBalance} />
          </GlassSurface>
        </View>
      </View>

      {/* Buying spends diamond irreversibly — confirm before calling onBuy. */}
      <BuyConfirmModal
        item={pendingBuy}
        phase={buyPhase}
        onCancel={() => setPendingBuy(null)}
        onConfirm={() => void confirmPendingBuy()}
      />

      <CharacterScaleSheet
        visible={characterScaleOpen}
        value={previewCharacterScale ?? characterScale}
        onPreview={setPreviewCharacterScale}
        onCommit={(value) => commitDoc((d) => ({ ...d, characterScale: value }))}
        onClose={() => setCharacterScaleOpen(false)}
      />
      {/* Leaving with unapplied changes — save, discard, or stay. */}
      <UnsavedLeaveModal
        visible={confirmLeave}
        onSaveAndLeave={() => {
          track('decor_leave_unsaved', { action: 'save' });
          setConfirmLeave(false);
          apply(true);
        }}
        onLeaveWithoutSaving={() => {
          track('decor_leave_unsaved', { action: 'discard' });
          setConfirmLeave(false);
          leave();
        }}
        onStay={() => {
          track('decor_leave_unsaved', { action: 'stay' });
          leaveTargetRef.current = null;
          setConfirmLeave(false);
        }}
      />

      {/* 적용 시 미구매 프리뷰 일괄 확인 (#501) — 서버는 미보유 저장 불가. */}
      <PreviewCheckoutModal
        visible={confirmPreviews}
        previews={pendingPreviews}
        total={previewTotal}
        diamondBalance={diamondBalance}
        buying={bulkBuying}
        canBuy={!!onBuy}
        onBuyAllAndSave={() => void buyAllAndSave()}
        onSaveWithoutPreviews={saveWithoutPreviews}
        onDismiss={() => setConfirmPreviews(false)}
      />

      {/* 다른 기기가 먼저 저장한 경우(409) — 서버 상태로 다시 시작해야 한다 (#674 공용화). */}
      <ConfirmDialog
        visible={conflictOpen}
        title={tr('roomShop.decor.conflictTitle')}
        body={tr('roomShop.decor.conflictBody')}
        confirmLabel={tr('roomShop.decor.conflictConfirm')}
        cancelLabel={tr('roomShop.decor.conflictCancel')}
        cancelAccessibilityLabel={tr('roomShop.decor.conflictCloseA11y')}
        onConfirm={() => {
          setConflictOpen(false);
          onConflictReload?.();
          onBack?.();
        }}
        onCancel={() => setConflictOpen(false)}
      />

      {/* 적용하기는 떠 있는 액션 바 (#1069) — 카탈로그가 그 밑으로 스크롤된다. */}
      <ActionBar>
        <Pressable
          onPress={() => apply(true)}
          accessibilityRole="button"
          accessibilityLabel={tr('common.apply')}
          style={({ pressed }) => [
            styles.applyBtn,
            split ? styles.splitApply : null,
            pressed && pressedStyle('dim', t),
          ]}>
          {/* 튜토리얼 코치마크 대상 (#1324) — 격자와 함께 구멍을 이룬다. */}
          <CoachTarget id="decor-apply">
            <GlassSurface style={styles.applyFace} tintColor={t.primary} fallbackColor={t.primary}>
              <Icon name="check" size={16} color={t.onPrimary} />
              <Text style={[Typography.label, { color: t.onPrimary }]}>{tr('common.apply')}</Text>
            </GlassSurface>
          </CoachTarget>
        </Pressable>
      </ActionBar>
    </View>
  );
}

/** 가이드 선 두께(px) (#1644). */
const GUIDE_THICKNESS = 1.5;

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  // 2단 (#1230 후속) — 왼쪽 방 칸(폰 컬럼 폭) + 오른쪽 카탈로그(콘텐츠 폭), 한 블록으로 중앙.
  splitRow: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: Spacing.six,
  },
  splitHero: {
    width: APP_FRAME_MAX_WIDTH,
    flexGrow: 0,
  },
  // ScrollView 기본 flexGrow 1을 끈다 — 안 그러면 남은 폭을 다 먹어 블록이 안 모인다.
  splitPanel: {
    width: ContentMaxWidth,
    flexGrow: 0,
    flexShrink: 1,
  },
  // 터치 기기의 2단(펼친 폴더블·태블릿) — 두 칸이 1:1로 창을 다 쓴다. 가운데 블록·틈 없음.
  splitRowFill: { justifyContent: 'flex-start', gap: 0 },
  splitPaneFill: { flex: 1, flexBasis: 0, minWidth: 0 },
  // 적용하기도 블록 폭에 맞춘다 — 창 끝까지 늘어나지 않게.
  splitApply: {
    width: '100%',
    maxWidth: APP_FRAME_MAX_WIDTH + Spacing.six + ContentMaxWidth,
    alignSelf: 'center',
  },
  floatBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.three,
  },
  floatBtn: {
    // 그리드 위에 떠도 가독되게 살짝 띄운 카드 느낌.
    shadowColor: ShadowColor,
    shadowOpacity: 0.12,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  floatWallet: {
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.one,
    paddingVertical: Spacing.half,
  },
  flex: {
    flex: 1,
  },
  previewChips: {
    position: 'absolute',
    // 플로팅 뒤로가기(#510) 아래로 — 캔버스 상단은 버튼 차지.
    top: Spacing.two + 48,
    left: Spacing.two,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.one,
    zIndex: 10000,
  },
  previewChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: Spacing.two,
    paddingVertical: 3,
    borderRadius: Radius.pill,
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: Radius.xl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // 떠 있는 원형 버튼의 면 (#1050 규칙) — 위치·크기는 버튼이, 모양·배경은 면이.
  iconBtnFace: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: Radius.xl,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    paddingBottom: Spacing.six,
  },
  preview: {
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.four,
    paddingBottom: Spacing.two,
  },
  // 오버레이·정규화 좌표의 기준 박스 — Room(정사각)과 정확히 일치.
  canvas: {
    width: '100%',
    aspectRatio: ROOM_RENDER_CONTRACT.room.aspectRatio,
  },
  // 캐릭터는 항상 가구 앞 (#327) — 드래그 중 아이템(z 9999)보다도 위.
  characterLayer: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 10000,
  },
  // 선택 툴바 (#333) — 캔버스 중앙 상/하단 플로팅, 모든 레이어 위.
  toolbar: {
    position: 'absolute',
    alignSelf: 'center',
    zIndex: 10001,
  },
  // 툴바의 면 — 글래스/폴백 배경은 GlassSurface가 칠한다.
  toolbarFace: {
    flexDirection: 'row',
    gap: Spacing.one,
    borderRadius: Radius.pill,
    padding: Spacing.one,
  },
  // 하반부 가구 선택 — 기본 자리. 플로팅 재화 필(#510) 줄 아래에서 시작.
  toolbarTop: {
    top: Spacing.two + 48,
  },
  // 상반부(벽 쪽) 가구 선택 — 가리지 않게 하단으로 회피 (#608).
  toolbarBottom: {
    bottom: Spacing.two,
  },
  // 스마트 가이드 선 (#1644) — 위치는 transform으로만 바꾼다(레이아웃 재계산 없음).
  guideX: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: GUIDE_THICKNESS,
    marginLeft: -GUIDE_THICKNESS / 2,
    zIndex: 10000,
  },
  guideY: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    height: GUIDE_THICKNESS,
    marginTop: -GUIDE_THICKNESS / 2,
    zIndex: 10000,
  },
  // 플로팅 줄 오른쪽 묶음 — 실행 취소 알약 + 재화 (#1640).
  floatRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  // 실행 취소 알약 (#1640).
  historyFace: {
    flexDirection: 'row',
    gap: Spacing.half,
    padding: Spacing.half,
    borderRadius: Radius.pill,
  },
  toolBtn: {
    width: 36,
    height: 36,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Room의 캐릭터 배치와 동일한 자리 (absolute center-bottom, 42%).
  characterFigure: {
    position: 'absolute',
    left: roomPercent(
      ROOM_RENDER_CONTRACT.character.centerX - ROOM_RENDER_CONTRACT.character.width / 2,
    ),
    bottom: roomPercent(ROOM_RENDER_CONTRACT.character.bottom),
    width: roomPercent(ROOM_RENDER_CONTRACT.character.width),
    aspectRatio: ROOM_RENDER_CONTRACT.character.aspectRatio,
  },
  characterFill: { width: '100%', height: '100%' },
  decorActions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: Spacing.two,
  },
  // 판매 중 안내 줄 (#1427).
  panel: {
    marginHorizontal: Spacing.three,
    marginTop: Spacing.two,
    borderRadius: Radius.lg,
    borderCurve: 'continuous',
    padding: Spacing.three,
    gap: Spacing.three,
  },
  panelHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  segment: {
    flex: 1,
    flexDirection: 'row',
    // 넘치면 다음 줄로 — 한 줄 고정이면 좁은 화면(갤럭시 S25 384dp, 영어·큰 글꼴)에서 뒤쪽 탭
    // (배경·거래소)이 화면 밖으로 잘려 누를 수 없었다.
    flexWrap: 'wrap',
    gap: Spacing.one,
  },
  segBtn: {
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one,
    borderRadius: Radius.pill,
  },
  closeBtn: {
    width: 28,
    height: 28,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingBlock: {
    alignItems: 'center',
    paddingVertical: Spacing.six,
    gap: Spacing.two,
  },
  applyBar: {
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.three,
    paddingBottom: Spacing.four,
    borderTopWidth: 1,
  },
  applyBtn: {
    borderRadius: Radius.pill,
  },
  applyFace: {
    flexDirection: 'row',
    borderRadius: Radius.pill,
    paddingVertical: Spacing.three,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.one,
  },
});
