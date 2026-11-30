import { type MutableRefObject, useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector, type GestureType } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated';

import { FurniturePlaceholder } from '@/components/room/furniture-placeholder';
import { Icon } from '@/components/ui/icon';
import { furnitureClampBounds, ROOM_RENDER_CONTRACT } from '@/components/room/room-render-contract';
import {
  NO_GUIDE,
  SNAP_THRESHOLD_PX,
  snapAxis,
  type SnapTargets,
} from '@/components/room/snap-guides';
import { hapticSelection } from '@/utils/haptics';
import { Radius, Spacing } from '@/constants/theme';
import { useFontEmphasis, useTokens } from '@/hooks/use-tokens';
import type { FurnitureItem, PlacedFurniture } from '@/resources/furniture';
import { useT } from '@/i18n';

/** 크기 조절 클램프 (#333) — 서버 제약은 없지만 방을 벗어나지 않는 선. */
export const SCALE_MIN = ROOM_RENDER_CONTRACT.furniture.editorScale.min;
export const SCALE_MAX = ROOM_RENDER_CONTRACT.furniture.editorScale.max;
/** 드래그 중심 좌표 클램프의 기본값(스케일 1) (#333). */
const FREE_ITEM_WIDTH = ROOM_RENDER_CONTRACT.furniture.baseWidth;

/**
 * 터치 영역 비율 (#768) — 가구 박스는 정사각형인데 아트는 대개 그 안을 다
 * 채우지 않는다. 박스 전체가 터치를 먹으면 위에 놓인 가구의 **투명한 모서리**가
 * 아래 가구를 가려, 눈에 보이는 것과 다른 물건이 잡힌다. 안쪽 78%만 받는다.
 */
const HITBOX_RATIO = 0.78;
/**
 * 수축 후에도 이만큼(px)은 남긴다. 최소 축척(0.5)에서 78%면 40px 아래로
 * 떨어져 작은 소품을 아예 못 집게 되기 때문 — 44pt 권장치를 지킨다.
 */
const MIN_HIT_SIZE = 44;

/** 박스 한 변(px)에 대해 각 변에서 깎아낼 양 — 음수 hitSlop으로 쓴다. */
export function hitSlopInset(boxSize: number): number {
  const target = Math.max(MIN_HIT_SIZE, boxSize * HITBOX_RATIO);
  return Math.max(0, (boxSize - target) / 2);
}
export const dragClampBounds = furnitureClampBounds;

/**
 * 캔버스 핀치의 대상 (#1713) — 선택된 가구가 자기 크기 SV를 여기에 건다. 핀치가
 * 가구 박스(수축된 터치 영역)에서만 시작되면 작은 소품은 두 손가락을 올릴 자리가
 * 없어서, 핀치는 캔버스가 받고 선택된 가구에 배율만 넘긴다.
 */
export type FurniturePinchTarget = {
  begin: () => void;
  /** 핀치 시작 대비 배율(e.scale) — 시작 크기 × 배율을 상·하한으로 자른다. */
  update: (factor: number) => void;
  end: () => void;
};

export type DraggableFurnitureProps = {
  item: FurnitureItem;
  placement: PlacedFurniture;
  /** 방 렌더 영역 크기(px) — 좌표 정규화의 기준. */
  roomSize: { w: number; h: number };
  /** 선택됨 — 링 + 크기 핸들 표시 (#333). */
  selected?: boolean;
  /** 짧은 탭 = 선택 (#333). */
  onSelect?: (furnitureId: string) => void;
  /** 미보유 프리뷰 (#501) — 반투명 + 가격 배지로 그린다. */
  preview?: boolean;
  /** 프리뷰 배지에 표시할 다이아 가격 (#501). */
  previewPrice?: number;
  /**
   * 드래그 종료 — 정규화 중심 좌표(방 안으로 클램프됨). 호출측이 좌표를
   * 커밋한다(z 최상위 승격 포함). 빼기는 툴바 버튼으로만 (#333).
   */
  onDragEnd: (furnitureId: string, x: number, y: number) => void;
  /** 핀치/핸들 종료 — 스케일 커밋 (호출측이 SCALE_MIN~MAX로 클램프). */
  onScaleEnd?: (furnitureId: string, scale: number) => void;
  /**
   * 부모 소유의 "드래그 중" 미러 (#608) — 팬 워클릿이 UI 스레드에서만 쓴다.
   * 선택 툴바 숨김처럼 드래그에 반응해야 하는 오버레이가 Animated 스타일로
   * 구독한다. React 상태로 올리면 리렌더가 활성 팬을 취소하므로 SV 전용.
   */
  dragActiveSV?: SharedValue<boolean>;
  /** 스마트 가이드 후보 (#1644) — 선택된 가구에만 준다. 없으면 스냅 없음. */
  snapTargets?: SnapTargets;
  /**
   * 부모 소유의 가이드 선 위치(px, `NO_GUIDE`=숨김) (#1644) — 팬 워클릿이 매 프레임 쓰고
   * 캔버스의 가이드 선이 Animated 스타일로 읽는다. dragActiveSV와 같은 이유로 SV 전용.
   */
  guideSV?: SharedValue<{ x: number; y: number }>;
  /** 선택되면 자기 크기 조절을 여기에 건다 — 캔버스 핀치가 부른다 (#1713). */
  pinchTargetRef?: MutableRefObject<FurniturePinchTarget | null>;
  /** 캔버스 핀치 — 가구를 끄는 중 두 번째 손가락이 닿아도 이동과 크기 조절이 같이 되게. */
  canvasPinch?: GestureType;
};

/**
 * 꾸미기 캔버스의 드래그 가능한 가구 (#327/#333, RNGH + Reanimated). 이동·크기는
 * UI 스레드의 shared value로 움직이고, 놓는 순간에만 JS로 커밋한다. 회전·반전은
 * 툴바(React 상태)로만 바뀐다 — 제스처 중 리렌더가 없어야 팬이 살아남는다.
 */
export function DraggableFurniture({
  item,
  placement,
  roomSize,
  selected = false,
  onSelect,
  onDragEnd,
  onScaleEnd,
  dragActiveSV,
  snapTargets,
  guideSV,
  preview = false,
  previewPrice,
  pinchTargetRef,
  canvasPinch,
}: DraggableFurnitureProps) {
  const t = useTokens();
  const emph = useFontEmphasis();
  const tr = useT();
  const cx = useSharedValue(placement.x * roomSize.w);
  const cy = useSharedValue(placement.y * roomSize.h);
  const scaleSV = useSharedValue(placement.scale ?? 1);
  const start = useSharedValue({ x: 0, y: 0 });
  const baseScale = useSharedValue(1);
  const dragging = useSharedValue(false);

  // 부모 상태(좌표·스케일 커밋, 재로드)와 방 크기 변화를 따라간다.
  useEffect(() => {
    cx.value = placement.x * roomSize.w;
    cy.value = placement.y * roomSize.h;
  }, [placement.x, placement.y, roomSize.w, roomSize.h, cx, cy]);
  useEffect(() => {
    scaleSV.value = placement.scale ?? 1;
  }, [placement.scale, scaleSV]);

  const commitScale = (value: number) => onScaleEnd?.(placement.furnitureId, value);
  const select = () => onSelect?.(placement.furnitureId);

  const itemW = roomSize.w * FREE_ITEM_WIDTH;
  // 음수 hitSlop = 터치 영역 수축 (#768). 변환(scale) 이전 좌표계라 확대·축소
  // 어디서든 같은 비율로 줄어든다.
  const shrink = -hitSlopInset(itemW);

  // 주의: 드래그 중에는 React 상태를 건드리지 않는다 — 리렌더가 제스처를
  // 재생성해 활성 팬을 취소시킨다. z 승격·선택은 제스처 종료에서 처리.
  const pan = Gesture.Pan()
    .withTestId(`item-pan-${placement.furnitureId}`)
    // 선택된 것만 움직인다 (#768) — 예전엔 모든 가구가 팬을 갖고 있어, 고른
    // 것과 무관하게 손가락 아래 z가 높은 가구가 끌려갔다. 선택 안 된 가구는
    // 탭(선택)만 받는다.
    .enabled(selected)
    .hitSlop(shrink)
    .simultaneousWithExternalGesture(...(canvasPinch ? [canvasPinch] : []))
    .onStart(() => {
      dragging.value = true;
      if (dragActiveSV) dragActiveSV.value = true;
      start.value = { x: cx.value, y: cy.value };
    })
    .onUpdate((e) => {
      // 실제 렌더 크기(기본 박스 × scale)까지 방 안에 남게 한다 (#333).
      const clamp = dragClampBounds(scaleSV.value, roomSize.w / roomSize.h);
      const minX = clamp.x.min * roomSize.w;
      const maxX = clamp.x.max * roomSize.w;
      const minY = clamp.y.min * roomSize.h;
      const maxY = clamp.y.max * roomSize.h;
      let x = Math.min(maxX, Math.max(minX, start.value.x + e.translationX));
      let y = Math.min(maxY, Math.max(minY, start.value.y + e.translationY));
      // 스마트 가이드 (#1644) — 다른 가구 중심선·방 가운데에 가까우면 붙인다.
      if (snapTargets) {
        const sx = snapAxis(x, snapTargets.xs, roomSize.w, SNAP_THRESHOLD_PX, minX, maxX);
        const sy = snapAxis(y, snapTargets.ys, roomSize.h, SNAP_THRESHOLD_PX, minY, maxY);
        if (sx !== NO_GUIDE) x = sx;
        if (sy !== NO_GUIDE) y = sy;
        if (guideSV) {
          const prev = guideSV.value;
          // 새로 붙는 순간에만 톡 — 붙어 있는 동안 매 프레임 울리지 않게.
          if ((sx !== NO_GUIDE && sx !== prev.x) || (sy !== NO_GUIDE && sy !== prev.y)) {
            runOnJS(hapticSelection)();
          }
          if (sx !== prev.x || sy !== prev.y) guideSV.value = { x: sx, y: sy };
        }
      }
      cx.value = x;
      cy.value = y;
    })
    .onEnd(() => {
      dragging.value = false;
      runOnJS(onDragEnd)(placement.furnitureId, cx.value / roomSize.w, cy.value / roomSize.h);
    })
    .onFinalize(() => {
      // 취소·중단 경로 포함 항상 해제 — 툴바가 숨은 채 남지 않게.
      dragging.value = false;
      if (dragActiveSV) dragActiveSV.value = false;
      if (guideSV) guideSV.value = { x: NO_GUIDE, y: NO_GUIDE };
    });

  // 짧은 탭 = 선택 (#333). 팬이 활성화되면(=진짜 드래그) 탭은 무산된다.
  const tap = Gesture.Tap()
    .withTestId(`item-tap-${placement.furnitureId}`)
    .hitSlop(shrink)
    .onEnd((_e, success) => {
      if (success) runOnJS(select)();
    });

  // 핀치 크기 조절 (#333) — 캔버스 어디서든 두 손가락으로 (#1713). 핀치 제스처는
  // 캔버스가 갖고, 선택된 가구만 자기 크기 SV를 대상으로 건다(#768: 선택된 것만 크기 조절).
  // 캔버스 핀치는 JS 스레드에서 돌아 SV에 직접 쓴다 — 핀치 중 React 상태는 안 바뀐다.
  useEffect(() => {
    if (!selected || !pinchTargetRef) return;
    const target: FurniturePinchTarget = {
      begin: () => {
        baseScale.value = scaleSV.value;
      },
      update: (factor) => {
        // 라이브 클램프 (#654) — 상한·하한에서 즉시 멈춰, 손을 뗄 때
        // commitScale이 되돌리는 스냅백이 보이지 않게 한다.
        scaleSV.value = Math.min(SCALE_MAX, Math.max(SCALE_MIN, baseScale.value * factor));
      },
      end: () => onScaleEnd?.(placement.furnitureId, scaleSV.value),
    };
    pinchTargetRef.current = target;
    return () => {
      if (pinchTargetRef.current === target) pinchTargetRef.current = null;
    };
  }, [selected, pinchTargetRef, baseScale, scaleSV, onScaleEnd, placement.furnitureId]);

  // 탭은 팬의 실패만 기다린다 — 핀치(캔버스)까지 기다리면(웹) 마우스 핀치가 영영
  // 실패하지 않아 탭이 무한 대기한다.
  // 선택 전에는 **탭만** 조합한다 — 비활성(enabled=false) 팬을 Exclusive에 두면
  // 웹 RNGH 오케스트레이터가 그 팬을 "아직 안 끝난 핸들러"로 보고 탭을 영영
  // 기다려, 데스크톱 웹에서 가구를 아예 고를 수 없었다(2026-09-09 실측). 네이티브는
  // 비활성 인식기를 실패로 치니 두 조합이 같은 뜻이다.
  const gesture = selected ? Gesture.Exclusive(pan, tap) : tap;

  // 크기 핸들(우하단) 드래그 — 대각선 이동량을 스케일로 환산 (#333).
  const handlePan = Gesture.Pan()
    .withTestId(`item-handle-${placement.furnitureId}`)
    .onStart(() => {
      baseScale.value = scaleSV.value;
    })
    .onUpdate((e) => {
      // 핸들도 핀치와 같은 라이브 클램프 (#654).
      scaleSV.value = Math.min(
        SCALE_MAX,
        Math.max(SCALE_MIN, baseScale.value + (e.translationX + e.translationY) / itemW),
      );
    })
    .onEnd(() => {
      runOnJS(commitScale)(scaleSV.value);
    });

  const animStyle = useAnimatedStyle(() => ({
    position: 'absolute',
    left: cx.value - itemW / 2,
    top: cy.value - itemW / 2,
    width: itemW,
    height: itemW,
    // 스케일(핀치/핸들 실시간) × 드는 동안 살짝 확대 피드백. 회전·반전은
    // React 상태에서 온다(툴바 탭 → 리렌더).
    transform: [
      { scale: withSpring(scaleSV.value * (dragging.value ? 1.06 : 1)) },
      ...(placement.rotationDeg ? [{ rotate: `${placement.rotationDeg}deg` }] : []),
      ...(placement.flipped ? [{ scaleX: -1 }] : []),
    ],
    opacity: dragging.value ? 0.9 : 1,
    zIndex: dragging.value ? 9999 : placement.z,
    // 웹: 텍스트 선택/이미지 드래그가 포인터를 가로채 팬이 취소되는 것 방지.
    userSelect: 'none',
  }));

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        accessible
        accessibilityRole="button"
        accessibilityLabel={tr(
          preview
            ? 'roomShop.decor.furniture.movePreviewA11y'
            : 'roomShop.decor.furniture.moveA11y',
          { name: item.name },
        )}
        accessibilityHint={tr('roomShop.decor.furniture.moveHint')}
        accessibilityState={{ selected }}
        style={animStyle}>
        {/* 자식(이미지·이름표)이 이벤트 타깃이 되지 않게 — 제스처는 래퍼가 받는다. */}
        <View pointerEvents="none" style={[styles.fill, preview && styles.previewFill]}>
          <FurniturePlaceholder item={item} />
        </View>
        {/* 미보유 프리뷰 배지 (#501) — 가격이 항상 보여 '탭하면 구매'를 암시. */}
        {preview && previewPrice != null ? (
          <View
            pointerEvents="none"
            style={[styles.previewBadge, { backgroundColor: t.surface, borderColor: t.border }]}
            testID={`preview-badge-${placement.furnitureId}`}>
            {item.gachaOnly ? null : <Icon name="diamond" size={9} color={t.primary} />}
            <Text style={[styles.previewBadgeText, emph('normal'), { color: t.text }]}>
              {item.gachaOnly ? tr('roomShop.decor.grid.gachaOnly') : previewPrice}
            </Text>
          </View>
        ) : null}
        {selected ? (
          <>
            <View
              pointerEvents="none"
              style={[styles.ring, { borderColor: t.primary }]}
              testID={`selection-ring-${placement.furnitureId}`}
            />
            <GestureDetector gesture={handlePan}>
              <Animated.View
                accessible
                accessibilityRole="adjustable"
                accessibilityLabel={tr('roomShop.decor.furniture.resizeA11y', { name: item.name })}
                hitSlop={10}
                style={[styles.handle, { borderColor: t.primary, backgroundColor: t.surface }]}
              />
            </GestureDetector>
          </>
        ) : null}
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  fill: { width: '100%', height: '100%' },
  previewFill: { opacity: 0.6 },
  previewBadge: {
    position: 'absolute',
    top: -8,
    right: -6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.half,
    paddingHorizontal: 5,
    paddingVertical: Spacing.half,
    borderRadius: Radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  previewBadgeText: { fontSize: 12 },
  ring: {
    ...StyleSheet.absoluteFillObject,
    borderWidth: 2.5,
    borderRadius: 10,
  },
  handle: {
    position: 'absolute',
    right: -7,
    bottom: -7,
    width: 16,
    height: 16,
    borderRadius: Radius.sm,
    borderWidth: 2.5,
  },
});
