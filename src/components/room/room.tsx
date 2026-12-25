import { characterFrameStyle } from '@/components/room/character-scale';
import { SpeakerSprite } from '@/components/room/speaker-sprite';
import { isSpeakerFurniture } from '@/resources/speaker';
import { Image } from 'expo-image';
import { memo, useMemo, useState } from 'react';
import {
  type ImageStyle,
  Pressable,
  type StyleProp,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native';

import { CharacterAvatar } from '@/components/room/character-avatar';
import { CharacterIdle } from '@/components/room/character-idle';
import { FurniturePlaceholder } from '@/components/room/furniture-placeholder';
import {
  ROOM_RENDER_CONTRACT,
  roomFurnitureOrigin,
  roomPercent,
} from '@/components/room/room-render-contract';
import { CHARACTER_OPTIONS, type CharacterId, DEFAULT_CHARACTER_ID } from '@/constants/characters';
import { Radius } from '@/constants/theme';
import { useTokens } from '@/hooks/use-tokens';
import { useT } from '@/i18n';
import { roomArtKey } from '@/resources/room-art';
import { assetSource, isCdnKey } from '@/resources/asset';
import {
  DEFAULT_WALLPAPER_COLOR,
  DEFAULT_WALLPAPER_ID,
  FURNITURE_ITEMS,
  WALLPAPERS,
  type FurnitureItem,
  type PlacedFurniture,
  type Wallpaper,
} from '@/resources/furniture';

type SurfaceArt = Pick<Wallpaper, 'name' | 'color' | 'assetKey'>;

function useSurfaceArt(
  list: Wallpaper[],
  id: string | null | undefined,
  name: string,
): SurfaceArt | undefined {
  return useMemo(() => {
    if (!id) return undefined;
    const assetKey = roomArtKey(id);
    return assetKey
      ? { assetKey, name, color: DEFAULT_WALLPAPER_COLOR }
      : list.find((item) => item.id === id);
  }, [list, id, name]);
}

/**
 * Region a decor-mode tap can target — 표면 밴드 2종뿐이다 (#925).
 * 가구는 슬롯이 아니라 자유 좌표(FREE_V1, #327)라 탭 대상이 아니고, 편집은
 * 꾸미기 화면의 오버레이가 맡는다.
 */
export type RoomRegion = 'wall' | 'floor';

/** 방에 낀 거미줄 (서버 #277). `cleanable`은 청소 단계(#830·#831)에서 쓴다. */
export type RoomCobweb = { assetKey?: string; cleanable?: boolean };

export type RoomProps = {
  onSpeakerPress?: () => void;
  onSpeakerLongPress?: () => void;
  speakerPlaying?: boolean;
  wallpaperId?: string;
  /** Selected floor/background surface item ids (optional room layers). */
  floorId?: string | null;
  backgroundId?: string | null;
  /** `null` renders an unoccupied room — no character (빈방 타일, #281). */
  characterId?: CharacterId | null;
  /** 서버가 등록한 포즈 프레임(CDN 키, 등록 순서) — 없으면 번들 스프라이트 (#735). */
  characterFrames?: string[];
  characterScale?: number;
  /** Item + wallpaper catalogue to resolve ids against (defaults to the local set). */
  furniture?: FurnitureItem[];
  wallpapers?: Wallpaper[];
  floors?: Wallpaper[];
  backgrounds?: Wallpaper[];
  /**
   * 자유 배치 가구 (FREE_V1, #327) — 정규화 좌표(중심점)로 렌더한다. z 오름차순으로
   * 쌓이고, 터치는 받지 않는다(편집은 꾸미기 화면의 오버레이가 담당).
   * 빈 배열 = 가구 없는 방. **슬롯 렌더 폴백은 없다** (#925) — 서버가 정본을
   * placements로 주고, 아직 SLOT_V1인 방은 애초에 가구가 비어 있다.
   */
  placements?: PlacedFurniture[];
  /**
   * 장기 미접속 거미줄 (#829, 서버 #277) — 서버가 방 응답의 nullable
   * `cobweb`으로 준다. 왼쪽 위 모서리에 얹는다. `assetKey`가 CDN 키가
   * 아니거나 없으면 아무것도 그리지 않는다(구버전 서버·목 데이터 대비).
   * 청소(탭)는 다음 단계(#830·#831)라 지금은 표시만 한다.
   */
  cobweb?: RoomCobweb | null;
  /**
   * 거미줄 탭 (#830) — `cobweb.cleanable`이 true이고 이 콜백이 있을 때만
   * 눌린다. 코인 연출을 탭 지점에서 쏘려고 window 좌표를 함께 넘긴다.
   */
  onCleanCobweb?: (at: { x: number; y: number }) => void;
  /** When true, tapping the character cycles through its poses (나의 방). */
  interactiveCharacter?: boolean;
  /**
   * Decor-edit mode (#243): slots and surface bands become tappable and empty
   * slots show a dashed + marker, so the room itself is the catalog's entry
   * point instead of positional filter chips.
   */
  editable?: boolean;
  onRegionPress?: (region: RoomRegion) => void;
  /** Region whose picker is open — ring-highlighted. */
  activeRegion?: RoomRegion | null;
  /**
   * Fill a house slot whose parent already supplies the shared room aspect ratio.
   */
  fill?: boolean;
  /**
   * 원본 해상도로 디코딩할지 — 기본은 `fill`과 같다(집 창문·미리보기는 카메라 줌 대상).
   * 집 좌석처럼 평소엔 작게 보이는 곳은 확대했을 때만 켠다 (성능 장부 M2: 좌석마다 벽지·바닥·
   * 가구를 원본으로 풀어 4인실에서도 네이티브 메모리가 약 43MB 늘었다).
   */
  sharp?: boolean;
  /**
   * 가구와 캐릭터만 그린다 (#1685) — 배경·벽지·바닥·거미줄 없이 투명하게. 리디자인 집 칸이
   * 자기 벽·바닥 그림 위에 방 배치를 그대로 축소해 얹을 때 쓴다. 좌표·크기는 방과 같은
   * 코드 경로라, 칸에서도 내가 둔 순서·위치·비율이 유지된다.
   */
  bare?: boolean;
  style?: StyleProp<ViewStyle>;
};

/** 카탈로그 4종 — 방을 그리는 화면들의 Props와 Room 전달에 공용 (#691). */
export type RoomCatalogProps = Pick<
  RoomProps,
  'furniture' | 'wallpapers' | 'floors' | 'backgrounds'
>;

/**
 * Room에 그대로 전달되는 씬 prop 번들 (#691) — 방을 그리는 화면은 이 타입을
 * Props에 합류(&)하고 `<Room {...scene} />` 스프레드로 전달한다. 화면마다
 * 11개 prop 선언·전달을 나열하던 복붙을 대체한다.
 */
export type RoomSceneProps = RoomCatalogProps &
  Pick<
    RoomProps,
    | 'characterId'
    | 'characterFrames'
    | 'characterScale'
    | 'wallpaperId'
    | 'floorId'
    | 'backgroundId'
    | 'placements'
    | 'cobweb'
    | 'onCleanCobweb'
    | 'onSpeakerPress'
    | 'onSpeakerLongPress'
    | 'speakerPlaying'
  >;

/**
 * A member's live room resolved for a tile/window preview (their placement +
 * worn character). Absent entry = not loaded / fetch failed → mock fallback.
 */
export type MemberRoomPreview = {
  /** 자유 배치 가구 (#327) — 없으면 가구 없는 방 (#925).*/
  placements?: PlacedFurniture[];
  wallpaperId?: string;
  floorId?: string | null;
  backgroundId?: string | null;
  characterId?: CharacterId;
  characterScale?: number;
  /** 그 방에 낀 거미줄 (#829) — 없으면 깨끗한 방. */
  cobweb?: RoomCobweb | null;
};

/**
 * MemberRoomPreview(집 좌석 타일·탐색 창문)를 Room 씬 번들로 변환 (#691).
 * 기본값 규약을 한 곳에 고정한다: room이 없으면 캐릭터 없는 빈 방이고,
 * 가구는 언제나 placements가 정본이다 (슬롯 폴백 없음, #925).
 */
export function memberRoomScene(
  room: MemberRoomPreview | undefined,
  catalogs: RoomCatalogProps,
): RoomSceneProps {
  return {
    ...catalogs,
    characterId: room?.characterId ?? null,
    characterScale: room?.characterScale,
    placements: room?.placements ?? [],
    wallpaperId: room?.wallpaperId,
    floorId: room?.floorId,
    backgroundId: room?.backgroundId,
    cobweb: room?.cobweb ?? null,
  };
}

/**
 * character. Furniture uses in-app placeholders (FurniturePlaceholder) until
 * real art exists. The character is a static pose frame; when
 * `interactiveCharacter` is set, tapping it cycles the pose (나의 방), otherwise
 * static. Shared by the room cluster screens (my room, decor, friend room).
 *
 * memo 경계 (#539): 방 캔버스는 가장 무거운 서브트리라 부모 리렌더에서
 * 끊는다 — 함수/객체 prop은 호출부에서 참조 안정이 전제다.
 */
export const Room = memo(function Room({
  wallpaperId = DEFAULT_WALLPAPER_ID,
  floorId,
  backgroundId,
  characterId = DEFAULT_CHARACTER_ID,
  characterFrames,
  characterScale = 1,
  furniture = FURNITURE_ITEMS,
  wallpapers = WALLPAPERS,
  floors = [],
  backgrounds = [],
  placements = [],
  cobweb = null,
  onCleanCobweb,
  interactiveCharacter = false,
  onSpeakerPress,
  onSpeakerLongPress,
  speakerPlaying = false,
  editable = false,
  onRegionPress,
  activeRegion = null,
  fill = false,
  sharp = fill,
  bare = false,
  style,
}: RoomProps) {
  const t = useTokens();
  const tr = useT();
  const [pose, setPose] = useState(0);

  // 카탈로그 조회·배치 정렬은 방 하나만 보면 싸지만, 집 화면은 좌석 8~12칸이
  // 동시에 살아 있고 핀치 줌·좌석 드래그가 매 프레임 전 좌석을 다시 그린다.
  // (#775가 좌석에 memo 경계를 세운 뒤 Room 내부에 남아 있던 비용.)
  const wallpaper =
    useSurfaceArt(wallpapers, wallpaperId, tr('roomShop.decor.tab.wallpaper')) ?? wallpapers[0];
  const floor = useSurfaceArt(floors, floorId, tr('roomShop.decor.tab.floor'));
  const background = useSurfaceArt(backgrounds, backgroundId, tr('roomShop.decor.tab.background'));
  const furnitureLabel = tr('roomShop.decor.tab.furniture');
  const character = useMemo(
    () => CHARACTER_OPTIONS.find((c) => c.id === characterId) ?? CHARACTER_OPTIONS[0],
    [characterId],
  );

  /**
   * 그릴 가구 목록 — z 오름차순 + 아이템 해석 + 좌표/변형 스타일까지 한 번에.
   * 예전엔 렌더마다 배열을 복사해 정렬하고, 배치 하나마다 카탈로그를 선형
   * 탐색하고(O(배치 x 카탈로그)), 스타일 객체를 새로 만들었다.
   */
  const freeItems = useMemo(() => {
    if (!placements) return null;
    const byId = new Map(furniture.map((f) => [f.id, f]));
    return [...placements]
      .sort((a, b) => a.z - b.z)
      .flatMap((p) => {
        const assetKey = roomArtKey(p.furnitureId);
        const item = assetKey
          ? { id: p.furnitureId, name: furnitureLabel, category: '가구' as const, assetKey }
          : byId.get(p.furnitureId);
        if (!item) return [];
        const transforms = [
          ...(p.scale != null && p.scale !== 1 ? [{ scale: p.scale }] : []),
          ...(p.rotationDeg ? [{ rotate: `${p.rotationDeg}deg` }] : []),
          ...(p.flipped ? [{ scaleX: -1 }] : []),
        ];
        return [
          {
            key: p.furnitureId,
            item,
            style: [
              styles.furniture,
              roomFurnitureOrigin(p.x, p.y),
              transforms.length > 0 && { transform: transforms },
            ] as StyleProp<ViewStyle>,
          },
        ];
      });
  }, [placements, furniture, furnitureLabel]);

  return (
    <View
      testID="room-canvas"
      style={[
        fill ? styles.roomFill : styles.room,
        { backgroundColor: bare ? 'transparent' : (wallpaper?.color ?? DEFAULT_WALLPAPER_COLOR) },
        style,
      ]}>
      {bare ? null : background ? (
        isCdnKey(background.assetKey) ? (
          <Image
            source={assetSource(background.assetKey)}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            cachePolicy="memory-disk"
            transition={120}
            // 확대 대상(sharp)만 원본 해상도.
            allowDownscaling={!sharp}
            accessibilityLabel={background.name}
          />
        ) : (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: background.color }]} />
        )
      ) : null}
      {/* Wallpaper art renders as the wall band on top of the background —
          the room backgroundColor alone is invisible once a background covers
          it, which made applied wallpapers look like a no-op. */}
      {bare ? null : wallpaper && isCdnKey(wallpaper.assetKey) ? (
        <Image
          source={assetSource(wallpaper.assetKey)}
          style={styles.wall}
          contentFit="cover"
          contentPosition={ROOM_RENDER_CONTRACT.surfaces.wallpaper.contentPosition}
          cachePolicy="memory-disk"
          transition={120}
          allowDownscaling={!sharp}
          accessibilityLabel={wallpaper.name}
        />
      ) : background && wallpaper ? (
        <View style={[styles.wall, { backgroundColor: wallpaper.color }]} />
      ) : null}
      {bare ? null : floor ? (
        isCdnKey(floor.assetKey) ? (
          <Image
            source={assetSource(floor.assetKey)}
            style={styles.floor}
            contentFit="cover"
            contentPosition={ROOM_RENDER_CONTRACT.surfaces.floor.contentPosition}
            cachePolicy="memory-disk"
            transition={120}
            allowDownscaling={!sharp}
            accessibilityLabel={floor.name}
          />
        ) : (
          <View style={[styles.floor, { backgroundColor: floor.color }]} />
        )
      ) : null}
      {/* Surface touch bands sit under the furniture so item taps win. */}
      {editable && !bare ? (
        <>
          <Pressable
            onPress={() => onRegionPress?.('wall')}
            accessibilityRole="button"
            accessibilityLabel={tr('app.room.decorateWall')}
            style={[
              styles.wall,
              activeRegion === 'wall' && { borderWidth: 2.5, borderColor: t.primary },
            ]}
          />
          <Pressable
            onPress={() => onRegionPress?.('floor')}
            accessibilityRole="button"
            accessibilityLabel={tr('app.room.decorateFloor')}
            style={[
              styles.floor,
              activeRegion === 'floor' && { borderWidth: 2.5, borderColor: t.primary },
            ]}
          />
        </>
      ) : null}
      {/* 자유 배치 경로 (#327) — z 오름차순, 중심점 앵커(폭 28%의 절반 보정). */}
      {freeItems
        ? freeItems.map(({ key, item, style: itemStyle }) => (
            <View
              key={key}
              testID={`room-furniture-${key}`}
              pointerEvents={
                isSpeakerFurniture(item) && onSpeakerPress && !editable ? 'auto' : 'none'
              }
              style={itemStyle}>
              {isSpeakerFurniture(item) && onSpeakerPress && !editable ? (
                <Pressable
                  style={{ flex: 1 }}
                  onPress={onSpeakerPress}
                  onLongPress={onSpeakerLongPress}
                  accessibilityHint={tr('roomShop.speaker.roomHint')}
                  accessibilityActions={
                    onSpeakerLongPress
                      ? [{ name: 'longpress', label: tr('roomShop.speaker.roomSettingsAction') }]
                      : []
                  }
                  onAccessibilityAction={(event) => {
                    if (event.nativeEvent.actionName === 'longpress') onSpeakerLongPress?.();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={tr(
                    speakerPlaying
                      ? 'roomShop.speaker.roomStopA11y'
                      : 'roomShop.speaker.roomPlayA11y',
                  )}>
                  <SpeakerSprite playing={speakerPlaying} />
                </Pressable>
              ) : (
                <FurniturePlaceholder item={item} sharp={sharp} decorative={bare} />
              )}
            </View>
          ))
        : null}
      {characterId === null ? null : interactiveCharacter ? (
        <Pressable
          // The avatar wraps the pose over however many frames it has (4 local
          // sprites vs. the server's CDN animation set) — just keep counting.
          onPress={() => setPose((p) => p + 1)}
          accessibilityRole="button"
          accessibilityLabel={tr('app.room.poseA11y', { name: character.name })}
          style={[styles.character, characterFrameStyle(characterScale)]}>
          {/* 대기 동작(숨쉬기·탭 반응)은 내가 만지는 방에서만 — 집 좌석처럼 여럿이 함께 보이는
              곳은 정지 그대로 둔다(2026-11-09). */}
          <CharacterIdle pulseKey={pose} style={styles.characterFill}>
            <CharacterAvatar
              characterId={characterId}
              frames={characterFrames}
              roomScale={characterScale}
              pose={pose}
              // 여기서만 포즈가 넘어간다 — 다음 장을 미리 받아둘 값어치가 있다 (#970).
              prefetchFrames
              style={styles.characterFill}
              sharp={sharp}
            />
          </CharacterIdle>
        </Pressable>
      ) : (
        // 인터랙티브 분기와 같은 두 겹 — 자리 박스(계약 좌표)에 아바타를 꽉 채운다.
        // 아바타에 자리 스타일을 직접 주면 CharacterAvatar의 기본 96px 높이가 살아남아
        // 폭은 42%·높이는 96px인 박스에 contain으로 들어가, 작은 방(집 좌석)에선
        // 캐릭터가 러그 위로 떠 보이고(#1194) 큰 방(친구 방)에선 나의 방보다 작았다.
        <View style={[styles.character, characterFrameStyle(characterScale)]} pointerEvents="none">
          <CharacterAvatar
            characterId={characterId}
            frames={characterFrames}
            roomScale={characterScale}
            style={styles.characterFill}
            sharp={sharp}
          />
        </View>
      )}
      {/* 장기 미접속 거미줄 (#829) — 캐릭터·가구 위, 왼쪽 위 모서리.
          청소 탭은 다음 단계(#830·#831)라 지금은 표시 전용이다. */}
      {!bare && isCdnKey(cobweb?.assetKey) ? (
        cobweb.cleanable && onCleanCobweb ? (
          <Pressable
            onPress={(e) => onCleanCobweb({ x: e.nativeEvent.pageX, y: e.nativeEvent.pageY })}
            accessibilityRole="button"
            accessibilityLabel={tr('app.room.cleanCobweb')}
            style={styles.cobweb}>
            <Image
              source={assetSource(cobweb.assetKey)}
              style={StyleSheet.absoluteFill}
              contentFit="contain"
              cachePolicy="memory-disk"
              transition={120}
            />
          </Pressable>
        ) : (
          <Image
            source={assetSource(cobweb.assetKey)}
            style={styles.cobweb}
            contentFit="contain"
            cachePolicy="memory-disk"
            transition={120}
            accessibilityLabel={tr('app.room.cobwebA11y')}
          />
        )
      ) : null}
    </View>
  );
});

/** 양옆 채움 그림의 흐림 정도 — 무늬는 뭉개고 색과 밝기만 이어지게. */
const BACKDROP_BLUR_RADIUS = 24;

export type RoomBackdropProps = Pick<
  RoomProps,
  'wallpaperId' | 'floorId' | 'wallpapers' | 'floors'
>;

/**
 * 방 양옆 채움 — 넓고 짧은 화면(접힌 아이폰 Duo·iPhone SE)에서 방을 가운데 좁게 그릴 때,
 * 방 뒤에 깔아 양옆을 **같은 벽지·바닥 그림**으로 흐리게 잇는다. 벽지·바닥에 고정 색만
 * 두면 서버 카탈로그 색이 그림과 무관한 색조라 경계가 드러난다. 띠 높이는 방 계약의
 * 벽(위 2/3)·바닥(아래 1/3)과 같아 방 가장자리에서 수평선이 이어진다.
 */
export const RoomBackdrop = memo(function RoomBackdrop({
  wallpaperId,
  floorId,
  wallpapers = WALLPAPERS,
  floors = [],
}: RoomBackdropProps) {
  const tr = useT();
  const wallpaper =
    useSurfaceArt(wallpapers, wallpaperId, tr('roomShop.decor.tab.wallpaper')) ?? wallpapers[0];
  const floor = useSurfaceArt(floors, floorId, tr('roomShop.decor.tab.floor'));
  const wallColor = wallpaper?.color ?? DEFAULT_WALLPAPER_COLOR;
  const band = (item: SurfaceArt | undefined, style: ImageStyle, testID: string) =>
    item && isCdnKey(item.assetKey) ? (
      <Image
        testID={testID}
        source={assetSource(item.assetKey)}
        style={style}
        contentFit="cover"
        blurRadius={BACKDROP_BLUR_RADIUS}
        cachePolicy="memory-disk"
      />
    ) : item ? (
      <View testID={testID} style={[style, { backgroundColor: item.color }]} />
    ) : null;
  return (
    <View
      testID="room-backdrop"
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { backgroundColor: wallColor }]}>
      {band(wallpaper, styles.wall, 'room-backdrop-wall')}
      {band(floor, styles.floor, 'room-backdrop-floor')}
    </View>
  );
});

const styles = StyleSheet.create({
  /** 왼쪽 위 모서리 — 방 크기에 비례하도록 %로 둔다(타일·전체 화면 공용). */
  cobweb: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: '26%',
    height: '26%',
  },
  roomFill: {
    width: '100%',
    height: '100%',
    borderRadius: Radius.sm,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  room: {
    width: '100%',
    aspectRatio: ROOM_RENDER_CONTRACT.room.aspectRatio,
    borderRadius: ROOM_RENDER_CONTRACT.room.borderRadiusPx,
    overflow: 'hidden',
  },
  // The 1205×964 wallpaper covers two thirds of the room above the floor.
  wall: {
    position: 'absolute',
    top: roomPercent(ROOM_RENDER_CONTRACT.surfaces.wallpaper.top),
    left: roomPercent(ROOM_RENDER_CONTRACT.surfaces.wallpaper.left),
    width: roomPercent(ROOM_RENDER_CONTRACT.surfaces.wallpaper.width),
    height: roomPercent(ROOM_RENDER_CONTRACT.surfaces.wallpaper.height),
  },
  // Floor starts exactly where the wall ends, without a bare strip.
  floor: {
    position: 'absolute',
    top: roomPercent(ROOM_RENDER_CONTRACT.surfaces.floor.top),
    left: roomPercent(ROOM_RENDER_CONTRACT.surfaces.floor.left),
    width: roomPercent(ROOM_RENDER_CONTRACT.surfaces.floor.width),
    height: roomPercent(ROOM_RENDER_CONTRACT.surfaces.floor.height),
  },
  // Slot styles may override the width (bottom corners stay 24%).
  furniture: {
    position: 'absolute',
    width: roomPercent(ROOM_RENDER_CONTRACT.furniture.baseWidth),
    aspectRatio: ROOM_RENDER_CONTRACT.furniture.aspectRatio,
  },
  character: {
    position: 'absolute',
    left: roomPercent(
      ROOM_RENDER_CONTRACT.character.centerX - ROOM_RENDER_CONTRACT.character.width / 2,
    ),
    bottom: roomPercent(ROOM_RENDER_CONTRACT.character.bottom),
    width: roomPercent(ROOM_RENDER_CONTRACT.character.width),
    aspectRatio: ROOM_RENDER_CONTRACT.character.aspectRatio,
  },
  characterFill: {
    width: '100%',
    height: '100%',
  },
});
