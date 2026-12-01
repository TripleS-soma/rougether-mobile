import {
  closeOpenSwipeRow,
  PRESS_START_EVENT,
} from '@/components/screens/my-room/swipe-delete-row';
import { useT, i18n } from '@/i18n';
import { SpeakerSheet } from '@/components/room/speaker-sheet';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';

import {
  livesInPager,
  NAV_ORDER,
  SCREEN_FOR_TAB,
  type Screen,
  splitPaneHost,
} from '@/components/app/navigation';
import { SplitDetailOverlay } from '@/components/app/split-detail-overlay';
import { TabPager } from '@/components/app/tab-pager';
import { useAppNavigation } from '@/components/app/use-app-navigation';
import { requestReviewAtGoodMoment, useStoreReview } from '@/hooks/use-store-review';
import { usePagerTab, useScreenTransition } from '@/components/app/use-screen-transition';
import { useFriendVisit } from '@/components/app/use-friend-visit';
import { hasNoHouses, useHousePages } from '@/components/app/use-house-pages';
import { useFeedPages } from '@/components/app/use-feed-pages';
import { useFeedHouseNavigation } from '@/components/app/use-feed-house-navigation';
import { useToast } from '@/components/ui/toast';
import { useMarketPages } from '@/components/app/use-market-pages';
import { useMissionLinks } from '@/components/app/use-mission-links';
import { useMyRoomPages } from '@/components/app/use-my-room-pages';
import { useSettingsSurface } from '@/components/app/use-settings-surface';
import { HouseScreen } from '@/components/screens/house-screen';
import { FeedSplit } from '@/components/feed/feed-split';
import { FeedScreen } from '@/components/screens/feed-screen';
import type { FeedMinigameRecordDraft } from '@/components/screens/feed/types';
import { FEED_ENABLED } from '@/constants/feed';
import { MARKET_ENABLED } from '@/constants/market';
import { isScheduledOn, MyRoomScreen } from '@/components/screens/my-room-screen';
import { RoomDecorScreen } from '@/components/screens/room-decor-screen';
import { useStableCallback } from '@/hooks/use-stable-value';
import { useDecorEntry } from '@/components/app/use-decor-entry';
import { useSpeakerSurface } from '@/components/app/use-speaker-surface';
import { useGachaSurface } from '@/components/app/use-gacha-surface';
import { useMissionSurface } from '@/components/app/use-mission-surface';
import { MyPageScreen } from '@/components/screens/my-page-screen';
import { FurnitureStudio } from '@/components/app/furniture-studio';
import { BottomNav, type NavTab } from '@/components/ui/bottom-nav';
import { NavRail } from '@/components/ui/nav-rail';
import { useAppFrame } from '@/hooks/use-app-frame';
import { NotificationBanner } from '@/components/ui/notification-banner';
import { DEFAULT_CHARACTER_ID, type CharacterId } from '@/constants/characters';
import { screenView, track } from '@/lib/analytics';
import { todayIso } from '@/utils/datetime';
import { useAttendanceSurface } from '@/components/app/use-attendance-surface';
import { useWidgetSync } from '@/components/app/use-widget-sync';
import { useDiagnosticsRecorder } from '@/hooks/use-diagnostics-recorder';
import { useHouses } from '@/hooks/use-houses';
import { useRoomLayouts } from '@/hooks/use-room-layouts';
import { useMyCharacters } from '@/hooks/use-my-characters';
import { useMyRoomData } from '@/hooks/use-my-room-data';
import { useMemberRoomPreviews } from '@/hooks/use-member-room-previews';
import { useShop } from '@/hooks/use-shop';
import { useResolvedScheme } from '@/hooks/use-tokens';
import { DEFAULT_WALLPAPER_ID, type PlacedFurniture } from '@/resources/furniture';
import { usePagerLock } from '@/components/app/use-pager-lock';
import { tutorialCoachStep } from '@/components/app/use-tutorial-coach';
import {
  MARKET_TOUR_ID,
  MARKET_TOUR_TARGETS,
  marketTourCoachSteps,
} from '@/components/app/feature-tours';
import { useFeatureTour } from '@/hooks/use-feature-tour';
import { CoachMarkOverlay } from '@/components/ui/coach-mark';
import { useTabScroll } from '@/components/app/use-tab-scroll';
import { MinigameActiveContext, useMinigameSurface } from '@/components/app/use-minigame-surface';
import { notificationDestination } from '@/components/app/notification-destination';
import type { NotificationEntry } from '@/components/screens/notification-list-screen';
import { usePeperoGiftSurface } from '@/components/app/use-pepero-gift-surface';
import { useChristmasSurface } from '@/components/app/use-christmas-surface';
import { useAppSheetPresent } from '@/lib/modal-presence';
import { requestAdTrackingOnce } from '@/lib/ad-tracking';

// 내비게이션 상수·backTargetFor는 navigation.ts로 이동 (#692) — 기존
// 임포터(테스트 등)를 위한 재수출.
export { backTargetFor, type Screen } from '@/components/app/navigation';

export type AppShellProps = {
  /** Character chosen at onboarding; defaults to the sample character. */
  characterId?: CharacterId;
  /** Re-run the onboarding (설정 → 튜토리얼 다시 보기 → 온보딩 → 미션 체인). */
  onReplayOnboarding?: () => void;
  /** 온보딩을 방금 마쳤음 — 온보딩 미션 체인을 시작한다 (#571, 구 코치마크 #351). */
  /** 첫 화면 (#1139 시작 화면 설정) — 기본 나의 방. */
  initialScreen?: Screen;
  startMissions?: boolean;
  /**
   * 미션 배너에 건너뛰기를 노출할지 (#1023) — 설정 → '튜토리얼 다시 보기'로
   * 다시 돈 체인에서만 켠다. 첫 실행에는 출구를 두지 않는다.
   */
  missionSkipEnabled?: boolean;
  /**
   * 마스터 `/characters` 프레임 맵. 친구 방이 친구 캐릭터를 **내 방과 같은 그림**으로
   * 그리는 데 쓴다 (#968) — 친구 방 응답에는 `poses[]`가 없어 앱이 가진 마스터가
   * 유일한 출처다. 루트가 이미 받아둔 값이라 추가 요청은 없다.
   */
  characterFrames?: Partial<Record<CharacterId, string[]>>;
};

/** 프레임 맵 기본값 — 인라인 `{}`은 매 렌더 새 객체라 소비자의 메모가 깨진다. */
const NO_CHARACTER_FRAMES: Partial<Record<CharacterId, string[]>> = {};

/**
 * The app shell that wires every non-auth screen together with shared state:
 * 나의 방 / 집 / 설정 tabs plus the pushed sub-screens (decor, routine manage/add,
 * gacha, friend room, house search/create). Mirrors the prototype App.tsx
 * navigation, minus the auth flow.
 */
export function AppShell({
  characterId = DEFAULT_CHARACTER_ID,
  onReplayOnboarding,
  initialScreen = 'myRoom',
  startMissions = false,
  missionSkipEnabled = false,
  characterFrames = NO_CHARACTER_FRAMES,
}: AppShellProps) {
  const christmasActiveRef = useRef(false);
  const peperoBlockingRef = useRef(false);
  const isChristmasBlocking = useCallback(
    () => christmasActiveRef.current || peperoBlockingRef.current,
    [],
  );
  const openChristmasRef = useRef<() => void>(() => undefined);
  const openChristmas = useCallback(() => openChristmasRef.current(), []);
  const [christmasMachineId, setChristmasMachineId] = useState<number | undefined>();
  const [nativePromptsReady, setNativePromptsReady] = useState(false);
  const appSheetPresent = useAppSheetPresent();
  // 집 하늘 연출용 현재 비 여부 (#360) — 서울 고정, 30분 캐시.
  // 위젯에 넘길 실효 라이트/다크 (#746) — 앱 테마 모드 설정이 적용된 값.
  const resolvedScheme = useResolvedScheme();
  const [screen, setScreen] = useState<Screen>(initialScreen);
  // 버그 제보 진단 기록 (#1162) — 화면 이동·앱 상태를 메모리에만.
  useDiagnosticsRecorder(screen);
  // 미니게임 결과의 [자랑하기] → 피드 작성 (2026-10-14). 피드 배선(useFeedPages)이 아래에서
  // 서므로 ref로 잇는다 — 미니게임 서피스는 [나도 도전하기]용 openGame을 피드에 넘겨 준다.
  const shareRecordRef = useRef<((record: FeedMinigameRecordDraft) => void) | null>(null);
  const shareMinigameRecord = useCallback(
    (record: FeedMinigameRecordDraft) => shareRecordRef.current?.(record),
    [],
  );
  // 채팅 사진의 [피드에 올리기] → 피드 작성 (2026-11-11). 같은 이유로 ref로 잇는다 — 집 배선
  // (useHousePages)이 피드 배선보다 먼저 선다.
  const sharePhotoRef = useRef<((uri: string) => void) | null>(null);
  const shareChatPhoto = useCallback((uri: string) => sharePhotoRef.current?.(uri), []);
  const minigames = useMinigameSurface({
    screen,
    setScreen,
    onShareRecord: FEED_ENABLED ? shareMinigameRecord : undefined,
  });
  // Remember where the add/edit-routine screen was opened from, so its back
  // button returns to the right place (my-room or routine manage).
  const [addReturnScreen, setAddReturnScreen] = useState<Screen>('routineManage');
  // 내 정보 → 주간회고 (#1056 → #1088): 연 곳으로 되돌아오게 addReturnScreen을 함께 세팅.
  const openWeeklyReportFromMyPage = useCallback(() => {
    setAddReturnScreen('myPage');
    setScreen('weeklyReport');
  }, []);

  // 튜토리얼 코치마크 (#1324) — 미션 진행 중 (현재 미션, 현재 화면)에 맞는 대상을 짚고
  // 나머지를 잠근다. 완료 시트(Modal)가 떠 있는 동안은 그 시트가 유일한 조작이라 접는다.
  const [coachFrame, setCoachFrame] = useState({ w: 0, h: 0 });

  // Routines / todos / categories / completion / wallet come from the API.
  // 전체 객체는 use-my-room-pages(나의 방 탭·서브화면 배선, #692 5단계)로
  // 흘러가고, 셸은 교차 도메인 소비자(위젯 요약·미션 연동·프로필·상점 지갑)
  // 가 쓰는 조각만 여기서 푼다.
  const myRoomData = useMyRoomData();
  const {
    routines,
    completions,
    categories,
    wallet,
    nickname: apiNickname,
    bio: apiBio,
    streak,
    loading: myRoomLoading,
    toggleCompletion,
    saveProfile,
    addRoutine,
    deleteRoutine,
    ensureCategory,
    unlinkRoutineMission,
    unlinkCategoryHouse,
    deleteCategoryCascade,
  } = myRoomData;

  // 온보딩 미션 체인 (#571) — 진행·진입 이동·배너·완료 시트는 use-mission-surface (장부 5번).
  // 단계 완료는 아래 액션 지점들이 complete로 쏜다.
  const {
    missions,
    completeMission,
    banner: missionBanner,
    sheet: missionSheet,
  } = useMissionSurface({ startMissions, missionSkipEnabled, screen, setScreen, completions });

  // 루틴 추가 — 추가 화면과 공동미션 연동 추가 공용. (첫 루틴 등록 미션은 뺐다 —
  // 온보딩 직후 추천 루틴 게이트(#1149)가 그 역할. 이름은 호출부 안정을 위해 유지.)
  const addRoutineWithMission = useCallback(
    async (n: Parameters<typeof addRoutine>[0]) => addRoutine(n),
    [addRoutine],
  );

  // 출석 이벤트·재화 내역 시트 (#851·#1089) — use-attendance-surface가 데이터·열림·JSX를 소유.
  const {
    attendance,
    attendancePending,
    openAttendance,
    openAttendanceAfterFirstCompletion,
    openFurnitureStudio,
    openWalletHistory,
    sheets: attendanceSheets,
  } = useAttendanceSurface({ setScreen, blocked: isChristmasBlocking });

  // Owned characters + worn one (GET /me/characters). Once loaded, the worn
  // character overrides the onboarding pick everywhere but friend rooms.
  const {
    characters: ownedCharacters,
    selectedCharacterId,
    selectedCharacterFrames: wornCharacterFrames,
    select: selectWornCharacter,
  } = useMyCharacters();
  const wornCharacterId = selectedCharacterId ?? characterId;
  const wearCharacter = useCallback(
    (serverId: number) => {
      void selectWornCharacter(serverId);
    },
    [selectWornCharacter],
  );

  // Houses (내 집 목록 + 탐색 + 참여/생성/강퇴/나가기) from the API.
  // 전체 객체는 use-house-pages(집 탭·서브화면 배선, #692 6단계)로 흘러가고,
  // 셸은 교차 도메인 소비자(자리 배치·미션 연동·친구 방문)가 쓰는 조각만
  // 여기서 푼다.
  const housesData = useHouses();
  const {
    houses,
    loading: housesLoading,
    contributedMissionIds,
    cheerMember,
    leaveHouse,
    applyMissionContribution,
    deleteMission,
  } = housesData;
  const noHouses = hasNoHouses(housesData);

  // 내비게이션 컨트롤러 (#692) — 뒤로가기·엣지 백·전환 손맛·페이저 정착. 페이지 훅보다
  // 먼저 세워 서브화면들이 뒤로 맵(BACK_SCREEN)을 다시 적지 않고 goBack을 그대로 쓴다(장부 6번).
  // 주간 보기(#1327)가 하드웨어 백·엣지 백을 가로채 펼침 연출을 먼저 돌린다.
  const weekBackRef = useRef<(() => boolean) | null>(null);
  const { edgeBackPan, activeTab, handlePageChange, goBack } = useAppNavigation({
    screen,
    setScreen,
    addReturnScreen,
    noHouses,
    backInterceptorRef: weekBackRef,
  });

  // Locally saved tile arrangements (#278) — the 집 화면 shows arranged houses
  // and drag-and-drop swaps persist per viewer+house on this device.
  const { houses: arrangedHouses, swapSeats } = useRoomLayouts(houses);

  // Which house the 집 switcher is on — kept here because HouseScreen
  // unmounts while visiting a friend's room and must reopen on the same house.
  // 상태는 셸 소유 (#692 6단계) — 미션 연동(현재 집)·친구 방문(스와이프 순회)
  // 이 use-house-pages보다 먼저 서서 소비하므로 훅으로 못 내린다.
  const [houseIndex, setHouseIndex] = useState(0);
  const currentHouse = houses[houseIndex] ?? houses[0];
  const { show: showFeedHouseToast } = useToast();
  const openFeedHouse = useFeedHouseNavigation({
    houses,
    screen,
    refreshHouses: housesData.refreshHouses,
    setHouseIndex,
    setScreen,
    onMissing: () => showFeedHouseToast(i18n.t('feed.house.loadError'), 'error'),
  });

  // Shop catalogue + purchase (diamond via API; wallet synced from the purchase
  // response). Server-side room placement isn't wired yet, so arrangement is
  // client-side — seeded from the owned-items placement.
  const {
    catalogue,
    ownedIds,
    placement,
    growthLevel,
    characterUnlocked,
    characterUnlockLevel,
    growthPoints,
    pointsToNextLevel,
    loading: shopLoading,
    error: shopError,
    retry: retryShop,
    purchase: purchaseFurniture,
    cleanCobweb,
    refreshOwned,
    saveLayout,
  } = useShop();

  const [characterScale, setCharacterScale] = useState(1);
  const [placedItems, setPlacedItems] = useState<PlacedFurniture[]>([]);
  const [wallpaperId, setWallpaperId] = useState(DEFAULT_WALLPAPER_ID);
  const [floorId, setFloorId] = useState<string | null>(null);
  const [backgroundId, setBackgroundId] = useState<string | null>(null);
  useEffect(() => {
    setPlacedItems(placement.items);
    setCharacterScale(placement.characterScale);
    setWallpaperId(placement.wallpaperId);
    setFloorId(placement.floorId);
    setBackgroundId(placement.backgroundId);
  }, [placement]);

  // Meta 설치 광고 측정의 ATT 요청 (#1616) — 메인 화면 진입 때 한 번(결정되면 다시 안 묻는다).
  useEffect(() => {
    let alive = true;
    void requestAdTrackingOnce().finally(() => {
      if (alive) setNativePromptsReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  // 꾸미기 진입 (#630·#897·#1043) — 뽑기에서 온 NEW 강조·열 탭·진입 계측. use-decor-entry.ts (장부 5번).
  const {
    newDecorItemIds,
    decorInitialTab,
    setDecorInitialTab,
    placeableFurnitureIds,
    goPlaceDrawn,
  } = useDecorEntry({ screen, setScreen, catalogue });

  // 공동미션 ↔ 내 루틴 연동 (#272 → #578) — use-mission-links.ts로 이관 (#692 3단계).
  const {
    addMissionRoutine,
    houseCategoryIds,
    houseLinkedRoutines,
    contributedMissionIdList,
    deleteMissionWithLinked,
    removeMissionRoutine,
    unlinkMissionRoutine,
    unlinkHouseCategory,
    houseNameById,
    leaveHouseWithLinked,
    toggleWithMissionGuard,
  } = useMissionLinks({
    houses,
    currentHouse,
    routines,
    completions,
    categories,
    myRoomLoading,
    housesLoading,
    contributedMissionIds,
    ensureCategory,
    addRoutineWithMission,
    unlinkRoutineMission,
    unlinkCategoryHouse,
    deleteRoutine,
    deleteCategoryCascade,
    toggleCompletion,
    leaveHouse,
    deleteMission,
    applyMissionContribution,
  });

  /**
   * Profile + settings — **사본을 두지 않는다** (#924).
   *
   * 예전엔 셸이 `useState('준서')`로 별도 사본을 들고 API 값으로 seed했다.
   * 같은 값이 두 군데 살면서 화면마다 다른 걸 보게 됐고, 하드코딩된 남의
   * 이름이 로딩 구간에 노출됐다(온보딩에서 한 번 데었던 그 문제 —
   * onboarding-screen의 주석 참고). `saveProfile`이 이미 낙관적으로
   * 갱신하므로 사본 없이 그대로 파생하면 된다.
   */
  const nickname = apiNickname ?? '';
  const bio = apiBio ?? '';
  // 내 정보·설정 서피스 (#692 2단계 → #1088) — 내 정보 탭·서브화면 9종의 훅·콜백·JSX 소유.
  const handleProfileSave = useCallback(
    // saveProfile이 낙관적으로 상태를 바꾸고 실패 시 되돌린다 — 여기서 또
    // 손대면 되돌리기가 어긋난다 (#924). 집 좌석 라벨만은 별도 캐시(서버
    // 멤버 목록)에 살아서 재조회 없이 따로 파생해줘야 한다.
    (nick: string, b: string) => {
      void saveProfile(nick, b);
      housesData.applyMyNickname(nick);
    },
    [saveProfile, housesData],
  );
  const settingsSurface = useSettingsSurface({
    screen,
    setScreen,
    onReplayOnboarding,
    // 주간회고 다시 보기 (#1056) — 데이터는 나의 방 페이지 훅 소유. 훅 순서상
    // myRoomPages가 뒤에 오므로 setScreen 기반의 안정 콜백으로 연결한다.
    onOpenWeeklyReport: openWeeklyReportFromMyPage,
    profile: {
      nickname,
      bio,
      characterId: wornCharacterId,
      characterFrames: wornCharacterFrames,
      ownedCharacters,
      onSelectCharacter: wearCharacter,
      onSave: handleProfileSave,
    },
    stats: { streak, coin: wallet.coin, diamond: wallet.diamond },
    // 바로가기 (#1089) — 출석은 이벤트가 있을 때만 배선(없으면 타일이 숨는다).
    shortcuts: {
      onOpenAttendance: attendance.status ? openAttendance : undefined,
      onOpenChristmasEvent: openChristmas,
      attendancePending,
      onOpenWalletHistory: openWalletHistory,
    },
    // 무효화 누락 2건 (리팩토링 3묶음): 가져온 루틴·초대 보상이 즉시 보이게.
    onRoutinesImported: myRoomData.reload,
    // 첫 온보딩 직후 1회만 (#1007) — 온보딩 다시 보기는 미션 건너뛰기가 켜진 쪽이다.
    offerInvitePaste: startMissions && !missionSkipEnabled,
  });
  // 뽑기 화면 (장부 5번) — 카탈로그·스타터 기계 전환·JSX는 use-gacha-surface.
  const completeFirstDraw = useCallback(() => completeMission('first-draw'), [completeMission]);
  const gachaSurface = useGachaSurface({
    screen,
    initialMachineId: christmasMachineId,
    wallet,
    characterUnlocked,
    characterUnlockLevel,
    starterFlow: missions.step?.id === 'first-draw' && !missionSkipEnabled,
    soundEffectsEnabled: settingsSurface.soundSettings.effects,
    goBack,
    placeableFurnitureIds,
    goPlaceDrawn,
    onFirstDrawConfirmed: completeFirstDraw,
  });
  // 방 스피커 (#1325) — 재생·시트·소리 설정 연동. use-speaker-surface.ts (장부 5번).
  const { speaker, speakerOpen, playSpeaker, toggleSpeaker, openSpeaker, closeSpeaker } =
    useSpeakerSurface({
      screen,
      placedItems,
      catalogue,
      musicEnabled: settingsSurface.soundSettings.music,
      enableSpeakerMusic: settingsSurface.enableSpeakerMusic,
    });
  // 나의 방 페이지 배선 (#692 5단계) — 나의 방 탭 페이지와 서브화면 4종
  // (루틴 관리·추가·카테고리 관리·알림 목록)의 훅·콜백·JSX 소유.
  const completedTodayHandler = useCallback(() => {
    completeMission('complete-routine');
    openAttendanceAfterFirstCompletion();
  }, [completeMission, openAttendanceAfterFirstCompletion]);

  // 알림 카드 탭 → 그 알림의 화면 (2026-10-08). 목적지가 피드·집·나의 방 페이지 훅에 흩어져 있어
  // 셸이 모은다 — 뒤에 서는 페이지 훅의 값은 누를 때 읽는다(useStableCallback).
  // 푸시 탭·인앱 배너도 같은 경로 (#1409). 갈 곳을 모르면 false — 부른 쪽이 알림함으로.
  const openNotification = useStableCallback(
    (target: Pick<NotificationEntry, 'type' | 'refId'> & { houseId?: number }): boolean => {
      const dest = notificationDestination(target.type, target.refId, target.houseId);
      if (!dest) return false;
      if (dest.kind === 'feedPost') feedPages.openPost(dest.postId);
      else if (dest.kind === 'weeklyReport') myRoomPages.openWeeklyReport(screen);
      else if (dest.kind === 'houseMembers') housePages.openMembers();
      else if (dest.kind === 'marketOrders') marketPages.openOrders();
      else if (dest.kind === 'marketAsset') marketPages.openAsset(dest.assetId);
      else if (dest.kind === 'houseChat') housePages.openChatFor(dest.houseId);
      else if (dest.kind === 'houseFeedPost') housePages.openFeedPostFor(dest.houseId, dest.postId);
      else setScreen(dest.screen);
      return true;
    },
  );
  const myRoomPages = useMyRoomPages({
    nav: { screen, setScreen, goBack, setAddReturnScreen },
    data: myRoomData,
    nickname,
    missionLinks: {
      toggleWithMissionGuard,
      houseCategoryIds,
      addRoutineWithMission,
      unlinkHouseCategory,
      houseNameById,
    },
    // 그날 첫 완료 → 튜토리얼 '루틴 완료' 미션(#1324) + 출석 시트 자동 출석 (#1294).
    onCompletedToday: completedTodayHandler,
    onOpenNotification: openNotification,
    character: { wornCharacterId, wornCharacterFrames },
    room: {
      growthLevel,
      characterUnlocked,
      characterUnlockLevel,
      growthPoints,
      pointsToNextLevel,
      placements: placedItems,
      characterScale,
      wallpaperId,
      floorId,
      backgroundId,
      catalogue,
      cobweb: placement.cobweb,
      onCleanCobweb: cleanCobweb,
      markedTodoDates: myRoomData.markedTodoDates,
    },
  });
  // 홈 위젯 동기화 (#604·#746·#1122) — 요약·다크모드·마지막 접속. 셸과 결합 없음.
  const reloadMyRoom = myRoomData.reload;
  const reloadAfterWidgetCompletion = useCallback(() => {
    void reloadMyRoom().catch(() => undefined);
  }, [reloadMyRoom]);
  useWidgetSync({
    resolvedScheme,
    routines,
    completions,
    streak,
    onWidgetCompletion: reloadAfterWidgetCompletion,
  });

  // 스토어 리뷰 요청 (#1107) — 오늘 예정 루틴이 전부 완료되는 완료 순간에만.
  // 시트·모달 위에 겹치지 않게 탭 루트(나의 방·달력)에서만 띄운다. 오늘 아직 출석 전이면
  // 그 완료가 출석 시트를 자동으로 여므로(#1294) 같은 순간의 리뷰 요청은 건너뛴다.
  const todayForReview = todayIso();
  const todayRoutines = useMemo(
    () => routines.filter((r) => isScheduledOn(r, todayForReview)),
    [routines, todayForReview],
  );
  const todayDoneCount = useMemo(
    () => todayRoutines.filter((r) => (completions[r.id] ?? []).includes(todayForReview)).length,
    [todayRoutines, completions, todayForReview],
  );
  useStoreReview({
    doneCount: todayDoneCount,
    totalCount: todayRoutines.length,
    streak,
    ready: !myRoomLoading,
    suppressed:
      (screen !== 'myRoom' && screen !== 'calendar') ||
      attendancePending ||
      christmasActiveRef.current ||
      peperoBlockingRef.current,
  });

  // 화면 전환 추적 (#437) — 셸의 screen 상태가 곧 내비게이션 단위.
  useEffect(() => {
    screenView(screen);
  }, [screen]);

  // 멤버 방 프리뷰 (#775) — 집 좌석 타일과 친구 방문이 함께 쓴다. 훅 호출이
  // use-house-pages 안에 있으면 그보다 먼저 서는 use-friend-visit이 거미줄
  // 청소 후 타일을 갱신할 방법이 없어(#831) 셸로 끌어올렸다.
  const memberRoomPreviews = useMemberRoomPreviews();

  // 친구 방문 클러스터 (#149·#644) — use-friend-visit.tsx로 이관 (#692 4단계).
  const { visitFriend, subScreen: friendRoomSubScreen } = useFriendVisit({
    setScreen,
    catalogue,
    characterFrames,
    arrangedHouses,
    houseIndex,
    screen,
    cheerMember,
    clearPreviewCobweb: memberRoomPreviews.clearCobweb,
  });

  // Android hardware back navigates the shell's own screen stack; 루트(나의 방)
  // 에서는 바로 끄지 않고 더블 백으로 종료한다 (#522) — 첫 입력은 토스트
  // 안내, EXIT_WINDOW 안에 한 번 더 누르면 종료. (iOS는 시스템 종료
  // 뒤로가기가 없고 코드 종료도 금지라 해당 경로 자체가 없다.)
  // --- 하단 탭 수평 페이저 (#563) ---
  // 집 화면이 확대·자리 드래그로 제스처 전권을 가져간 동안 페이저를 잠근다.
  // 단 집 "페이지가 활성일 때만" — 확대를 남겨둔 채 탭 버튼으로 떠났을 때
  // 다른 페이지의 스와이프까지 막으면 안 된다. TabPager·내비와 결합된 셸
  // 잔류 클러스터 (#692 6단계) — 잠금 콜백만 집 페이지 prop으로 내려간다.
  const {
    lock: pagerLock,
    setHouseLocked: handleHousePagerLock,
    setTutorialLocked,
  } = usePagerLock(screen);

  // 탭별 스크롤 위치 (#763) — 서브화면에서 페이저가 언마운트돼도 셸이 기억한다.
  const tabScroll = useTabScroll();

  // 집 페이지 배선 (#692 6단계) — 집 탭 페이지와 서브화면 2종(집 탐색·집
  // 생성)의 훅·콜백·JSX 소유. noHouses 판정·탐색 이탈 미션 판정을 반환해
  // 아래 내비 훅·BottomNav로 흘린다.
  const housePages = useHousePages({
    nav: { screen, setScreen, goBack },
    data: housesData,
    houseIndex,
    setHouseIndex,
    currentHouse,
    arranged: { arrangedHouses, swapSeats },
    missionLinks: {
      leaveHouseWithLinked,
      deleteMissionWithLinked,
      removeMissionRoutine,
      unlinkMissionRoutine,
      addMissionRoutine,
      houseLinkedRoutines,
      contributedMissionIdList,
    },
    visitFriend,
    openMyRoom: myRoomPages.openMyRoom,
    completeMission,
    inviteMissionActive: missions.step?.id === 'invite-house',
    completeInviteLater: missions.completeInviteLater,
    catalogue,
    shopLoading,
    nickname,
    selectedCharacterId,
    wornCharacterId,
    onPagerLockChange: handleHousePagerLock,
    roomPreviewStore: memberRoomPreviews,
    onShareChatPhoto: FEED_ENABLED ? shareChatPhoto : undefined,
  });

  // 피드 페이지 배선 (#1409) — 피드 탭과 서브화면 2종(상세·작성). FEED_ENABLED가 꺼져
  // 있으면 요청도 화면도 없다.
  const feedPages = useFeedPages({
    nav: { screen, setScreen, goBack },
    openGame: minigames.openGame,
    onOpenHouse: openFeedHouse,
    // 작성 화면의 "올릴 곳" 선택지 — 집 스위처 순서의 내 집.
    houses: arrangedHouses,
  });
  const feedShareRecord = feedPages.shareRecord;
  useEffect(() => {
    shareRecordRef.current = feedShareRecord;
  }, [feedShareRecord]);
  const feedSharePhoto = feedPages.sharePhoto;
  useEffect(() => {
    sharePhotoRef.current = feedSharePhoto;
  }, [feedSharePhoto]);

  // 가구 거래소 배선 (#1427) — 목록(전체 메뉴에서 여는 독립 화면, #1502)·상세·내 주문 서브화면,
  // 스튜디오 발행. MARKET_ENABLED가 꺼져 있으면 요청도 화면도 없다.
  // 거래소 첫 진입 튜토리얼 — 온보딩 미션(완전 잠금 코치마크)이 도는 동안엔 띄우지 않는다.
  const onboardingCoaching = missions.step != null && missions.completedIndex == null;
  const marketTour = useFeatureTour(
    MARKET_TOUR_ID,
    MARKET_TOUR_TARGETS.length,
    MARKET_ENABLED && screen === 'market' && !onboardingCoaching,
  );
  const marketPages = useMarketPages({
    nav: { screen, setScreen, goBack },
    coinBalance: wallet.coin,
    diamondBalance: wallet.diamond,
    onOpenGuide: marketTour.replay,
  });

  // 코치마크 단계 (#1324) — noHouses를 읽으므로 그 아래에서 계산.
  const coachStep =
    missions.step && missions.completedIndex == null
      ? tutorialCoachStep(missions.step.id, screen, {
          noHouses: noHouses,
          navVisible: activeTab != null,
          bannerVisible: missionBanner != null,
        })
      : null;
  const coachSteps = useMemo(() => (coachStep ? [coachStep] : []), [coachStep]);
  const tr = useT();
  const marketTourSteps = useMemo(() => marketTourCoachSteps(tr), [tr]);
  useEffect(() => {
    setTutorialLocked(coachStep != null);
  }, [coachStep, setTutorialLocked]);

  const goChristmasGacha = useCallback((machineId: number) => {
    setChristmasMachineId(machineId);
    setScreen('gacha');
  }, []);
  useEffect(() => {
    if (screen !== 'gacha') setChristmasMachineId(undefined);
  }, [screen]);
  const goGiftDecor = useCallback(() => setScreen('decor'), []);
  const peperoSurface = usePeperoGiftSurface({
    home: screen === 'myRoom',
    ready: nativePromptsReady && !myRoomLoading && missions.loaded !== false,
    blocked:
      appSheetPresent ||
      !!coachStep ||
      marketTour.visible ||
      missions.step != null ||
      missions.completedIndex != null ||
      settingsSurface.inviteActive ||
      speakerOpen ||
      christmasActiveRef.current,
    onGoDecor: goGiftDecor,
  });
  peperoBlockingRef.current = peperoSurface.blocking;
  const christmasSurface = useChristmasSurface({
    home: screen === 'myRoom',
    ready: nativePromptsReady && !myRoomLoading && missions.loaded !== false,
    blocked:
      peperoSurface.blocking ||
      appSheetPresent ||
      !!coachStep ||
      marketTour.visible ||
      missions.step != null ||
      missions.completedIndex != null ||
      settingsSurface.inviteActive ||
      speakerOpen,
    onGoGacha: goChristmasGacha,
  });
  christmasActiveRef.current = christmasSurface.active;
  openChristmasRef.current = christmasSurface.open;

  // 시작 화면이 집인데 집이 없으면(#571 규칙) 탐색으로 — 집 목록이 도착한 첫 순간 한 번만.
  const startHouseCorrectedRef = useRef(initialScreen !== 'house');
  useEffect(() => {
    if (startHouseCorrectedRef.current || !noHouses) return;
    startHouseCorrectedRef.current = true;
    setScreen((s) => (s === 'house' ? 'houseSearch' : s));
  }, [noHouses]);

  // 탭 층 — 하단 탭 서피스는 수평 페이저에 상주한다 (#563). 스와이프 중 이웃 화면이 손가락을 따라
  // 끝까지 보이고, 비활성 페이지는 페이저가 드래그/정착 중에만 그린다.
  // 서브화면에 가 있는 동안에도 언마운트하지 않는다 (2026-11-11 실기기 영상) — 전환 훅이 밑에 숨겨
  // 두었다가 그대로 다시 민다. 예전엔 서브화면에 들어갈 때마다 다섯 탭을 통째로 내렸다 올려, 방으로
  // 돌아오는 슬라이드가 약 240ms 멈췄다. 주간 보기(#1327)를 페이저의 달력 페이지가 제자리에서
  // 접히게 한 것(2026-11-04)과 같은 이유다. 서브화면 동안 페이저는 마지막 탭에 서서 쉰다.
  // 2단에서는 설정·도움말 같은 서브화면을 탭 화면의 오른쪽 칸에 연다(`splitPaneHost`). 그동안 층과
  // 페이저에는 그 탭 화면으로 보인다 — 탭 층이 그대로 서 있고 왼쪽 세로 탭 줄도 남는다.
  const { split, navRail = false } = useAppFrame();
  const paneHost = splitPaneHost(screen, split, addReturnScreen, noHouses);
  const shellScreen: Screen = paneHost ? SCREEN_FOR_TAB[paneHost] : screen;
  const navTab = paneHost ?? activeTab;
  const pagerTab = usePagerTab(shellScreen);
  // 셸 자식에 넘기는 콜백은 참조를 고정한다 — 인라인이면 셸이 렌더될 때마다
  // 하단 바·미션 시트가 같이 다시 그려진다(성능 장부 R9).
  const changeTab = useStableCallback((tab: NavTab) =>
    // 집이 없으면 집 탭은 빈 상태 대신 집 탐색으로 직행 (#571).
    setScreen(tab === 'house' && noHouses ? 'houseSearch' : SCREEN_FOR_TAB[tab]),
  );

  // 현재 서브화면 트리 — 슬라이드 전환(#1094)이 직전 렌더의 노드를 떠나는 층으로 들고 있는다.
  const screenNode = (
    <>
      {minigames.subScreen}
      {screen === 'furnitureStudio' ? (
        <FurnitureStudio
          key={`${attendance.status?.eventId ?? 0}:${attendance.status?.completed ?? false}`}
          onBack={goBack}
          onAttendance={
            attendance.status?.reward?.type === 'GENERATION_CREDIT' ? openAttendance : undefined
          }
          onGoToRoom={async () => {
            const refreshed = await refreshOwned();
            if (refreshed) {
              setDecorInitialTab('ai');
              setScreen('decor');
            }
            return refreshed;
          }}
          onIssue={marketPages.onIssue}
        />
      ) : null}
      {screen === 'decor' ? (
        <RoomDecorScreen
          initialItems={placedItems}
          initialCharacterScale={characterScale}
          highlightItemIds={newDecorItemIds}
          initialTab={decorInitialTab}
          initialWallpaperId={wallpaperId}
          initialFloorId={floorId}
          initialBackgroundId={backgroundId}
          ownedIds={ownedIds}
          furniture={catalogue.furniture}
          wallpapers={catalogue.wallpapers}
          floors={catalogue.floors}
          backgrounds={catalogue.backgrounds}
          loading={shopLoading}
          loadError={shopError}
          onRetry={retryShop}
          coinBalance={wallet.coin}
          diamondBalance={wallet.diamond}
          characterId={wornCharacterId}
          characterFrames={wornCharacterFrames}
          // 일괄 구매(프리뷰 저장, #501)가 결과를 기다린다 — Promise를 그대로.
          onBuy={(itemId) => purchaseFurniture(itemId)}
          onApply={async (its, wp, fl, bg, scale) => {
            const result = await saveLayout(its, wp, fl, bg, scale);
            if (result === 'ok') {
              setPlacedItems(its);
              setCharacterScale(scale);
              setWallpaperId(wp);
              setFloorId(fl);
              setBackgroundId(bg);
              // 집 좌석의 내 방 미리보기가 옛 방으로 남지 않게 (#1099).
              memberRoomPreviews.invalidate();
              // 꾸미기 저장 성공 = 미션 3 완료 (#571) — 새 아이템 포함
              // 여부는 따지지 않는다(사양 단순화).
              // 퍼널 마지막 칸 (#799) — 루틴→코인→뽑기→꾸미기 한 바퀴가
              // 닫힌 지점. 미션은 스킵 가능하므로 저장 자체를 센다.
              track('room_save', { item_count: its.length });
              completeMission('place-furniture');
              // 방을 꾸며 저장한 순간 — 리뷰를 청하기 좋은 때 (#1678).
              requestReviewAtGoodMoment('room_save');
            }
            return result;
          }}
          onConflictReload={() => {
            void retryShop();
          }}
          onBack={goBack}
        />
      ) : null}

      {/* 나의 방 서브화면 4종 (#692 5단계) — use-my-room-pages가 그린다. */}
      {myRoomPages.subScreen}

      {/* 뽑기 (장부 5번) — use-gacha-surface가 그린다. */}
      {gachaSurface.subScreen}

      {/* 친구 방 (#149) — use-friend-visit이 그린다 (#692 4단계). */}
      {friendRoomSubScreen}

      {/* 집 서브화면 2종 (#692 6단계) — use-house-pages가 그린다. */}
      {housePages.subScreen}

      {/* 피드 서브화면 2종 (#1409) — use-feed-pages가 그린다. */}
      {feedPages.subScreen}

      {/* 거래소 서브화면 2종 (#1427) — use-market-pages가 그린다. */}
      {marketPages.subScreen}

      {/* 내 정보 서브화면 9종(설정 포함, #692 → #1088) — use-settings-surface가 그린다. */}
      {settingsSurface.subScreen}
    </>
  );
  // 2단에서 탭 화면의 오른쪽 칸에 여는 서브화면 — 그 탭의 덮개에만 넘긴다.
  const paneDetail = (tab: NavTab) => (paneHost === tab ? screenNode : null);

  // 넓은 창(펼친 폴더블·태블릿·데스크톱 웹)은 탭 바가 왼쪽 세로 줄이다. 줄은 탭 층 안에 둔다 —
  // 서브화면은 그 위로 밀려 들어와 줄까지 덮고, 돌아올 때 탭 층의 폭이 바뀌지 않는다.
  const tabsNode = (
    // 줄이 없을 때도 같은 래퍼 — 접었다 펼 때 페이저가 리마운트되지 않게.
    <View style={styles.tabsRow} testID="tabs-layer">
      {navRail && navTab ? (
        <NavRail
          active={navTab}
          badges={attendancePending ? MY_PAGE_BADGE : undefined}
          onChange={changeTab}
        />
      ) : null}
      <View style={styles.tabsPager}>
        <TabPager
          index={NAV_ORDER.indexOf(pagerTab)}
          onIndexChange={handlePageChange}
          lock={pagerLock}
          suspended={!livesInPager(shellScreen)}>
          {/* 달력은 나의 방과 같은 데이터·콜백을 쓰는 두 번째 인스턴스 (#1138) — 방
          캔버스는 view='room'일 때만 그려지므로 비용은 목록 하나 분이다. */}
          <SplitDetailOverlay detail={paneDetail('myRoom')}>
            <MyRoomScreen
              {...myRoomPages.tabProps}
              view="room"
              onOpenMarket={marketPages.openMarket}
              onSpeakerPress={toggleSpeaker}
              onSpeakerLongPress={openSpeaker}
              speakerPlaying={speaker.playing}
              {...tabScroll.myRoom}
              onOpenFurnitureStudio={openFurnitureStudio}
              onOpenMinigames={minigames.openMinigames}
            />
          </SplitDetailOverlay>
          <SplitDetailOverlay detail={paneDetail('calendar')}>
            {screen === 'calendarWeek' ? (
              <MyRoomScreen
                {...myRoomPages.calendarWeekProps}
                view="calendar"
                backInterceptorRef={weekBackRef}
                {...tabScroll.calendar}
              />
            ) : (
              <MyRoomScreen
                {...myRoomPages.calendarTabProps}
                view="calendar"
                {...tabScroll.calendar}
              />
            )}
          </SplitDetailOverlay>
          {/* 집은 2단에서 스스로 [집 그림 | 집 정보] 두 칸으로 나눈다 — 캔버스는 왼쪽 칸 폭 안에 머문다.
          내 정보는 스스로 콘텐츠 폭을 제한한다(useResponsiveColumn). */}
          <SplitDetailOverlay detail={paneDetail('house')}>
            <HouseScreen {...housePages.tabProps} {...tabScroll.house} />
          </SplitDetailOverlay>
          {/* 피드 (#1409) — 집과 내 정보 사이. 꺼져 있으면 페이지 자체가 없다(NAV_ORDER와 같이). */}
          {FEED_ENABLED ? (
            <SplitDetailOverlay detail={paneDetail('feed')}>
              <FeedSplit detail={feedPages.detailPane}>
                <FeedScreen {...feedPages.tabProps} {...tabScroll.feed} />
              </FeedSplit>
            </SplitDetailOverlay>
          ) : null}
          <SplitDetailOverlay detail={paneDetail('myPage')}>
            <MyPageScreen {...settingsSurface.myPageProps} {...tabScroll.myPage} />
          </SplitDetailOverlay>
        </TabPager>
      </View>
    </View>
  );

  const layers = useScreenTransition({
    screen: shellScreen,
    addReturnScreen,
    tabsNode,
    // 칸에 여는 화면은 층으로 올리지 않는다 — 위 덮개가 그린다.
    node: paneHost ? null : screenNode,
  });

  return (
    <View
      style={styles.root}
      // 열린 스와이프 삭제 버튼은 다른 어떤 터치에도 닫힌다 (#1676) — 터치는 루트까지 올라온다.
      {...{ [PRESS_START_EVENT]: closeOpenSwipeRow }}
      onLayout={(e) =>
        setCoachFrame({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })
      }>
      <SpeakerSheet
        visible={speakerOpen}
        onClose={closeSpeaker}
        trackId={speaker.trackId}
        volume={speaker.volume}
        playing={speaker.playing}
        loading={speaker.loading}
        error={speaker.error}
        onPlay={playSpeaker}
        onStop={speaker.stop}
        onSelectTrack={speaker.selectTrack}
        onVolumeChange={speaker.setVolume}
      />
      {/* 엣지 백 (#564) — 콘텐츠 전체를 감싸되 관찰만 한다(차단 없음). */}
      <MinigameActiveContext.Provider
        value={screen === 'minigameRunner' ? minigames.activeSessionId : null}>
        <GestureDetector gesture={edgeBackPan}>
          <View style={styles.content}>
            {/* 층 슬라이드 (#1094) — 탭 층은 상주하고, 서브화면은 전환 중 300ms만 두 층이 함께 산다. */}
            {layers.map((layer) => (
              <Animated.View
                key={layer.key}
                testID={`screen-layer-${layer.key}`}
                pointerEvents={layer.pointerEvents}
                // 밑에 쉬는 탭 층은 스크린 리더에도 없는 화면이다.
                accessibilityElementsHidden={layer.hidden}
                importantForAccessibility={layer.hidden ? 'no-hide-descendants' : 'auto'}
                style={[styles.layer, layer.style, layer.hidden ? styles.hiddenLayer : null]}>
                {layer.node}
              </Animated.View>
            ))}
          </View>
        </GestureDetector>
      </MinigameActiveContext.Provider>

      {navTab && !navRail ? (
        <BottomNav
          active={navTab}
          // 미출석 점은 방 메뉴 버튼에서 내 정보 탭으로 (#1089).
          badges={attendancePending ? MY_PAGE_BADGE : undefined}
          onChange={changeTab}
        />
      ) : null}

      {/* 인앱 푸시 배너 (#902) — 앱이 켜져 있을 때 도착한 알림. 미션 배너와
          같은 상단 슬롯이지만 zIndex가 높아 잠깐 덮었다 5초 뒤 사라진다.
          key로 다시 마운트해야 연속 수신 때 애니메이션·타이머가 새로 돈다. */}
      {myRoomPages.pushBanner ? (
        <NotificationBanner
          key={myRoomPages.pushBanner.key}
          type={myRoomPages.pushBanner.type}
          title={myRoomPages.pushBanner.title}
          body={myRoomPages.pushBanner.body}
          onPress={myRoomPages.pushBanner.onPress ?? myRoomPages.openNotifications}
          onDismiss={myRoomPages.dismissPushBanner}
          secondaryAction={myRoomPages.pushBanner.secondaryAction}
        />
      ) : null}

      {/* 온보딩 미션 진행 배너·완료 전환 시트 (#571) — use-mission-surface가 그린다. */}
      {missionBanner}
      {missionSheet}

      {/* 출석·재화 내역 시트 (#851·#1089) — use-attendance-surface가 그린다. */}
      {attendanceSheets}
      {peperoSurface.overlay}
      {christmasSurface.overlays}

      {/* 친구 초대 확인·붙여넣기 시트 (#1007) — use-settings-surface가 그린다. */}
      {settingsSurface.inviteSheets}

      {/* 튜토리얼 코치마크 (#1324) — 마지막 자식: 하단 바·미션 배너까지 덮고 대상만 뚫는다. */}
      {coachStep ? (
        <CoachMarkOverlay
          hardLock
          steps={coachSteps}
          index={0}
          frame={coachFrame}
          caption={tr('app.shell.missionCaption', {
            index: missions.stepIndex + 1,
            total: missions.totalSteps,
          })}
        />
      ) : marketTour.visible ? (
        <CoachMarkOverlay
          steps={marketTourSteps}
          index={marketTour.index}
          onNext={marketTour.next}
          onSkip={marketTour.skip}
          frame={coachFrame}
        />
      ) : null}
    </View>
  );
}

// 참조 고정 — BottomNav prop이 렌더마다 새 객체면 memo 검증(#539)에 잡힌다.
const MY_PAGE_BADGE = { myPage: true } as const;

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  content: {
    flex: 1,
  },
  tabsRow: { flex: 1, flexDirection: 'row' },
  tabsPager: { flex: 1, minWidth: 0 },
  layer: {
    ...StyleSheet.absoluteFillObject,
  },
  // display:none이 아니라 투명 — 레이아웃을 그대로 둬야 돌아올 때 다시 재지 않고(폭 0 → 실제 폭으로
  // 페이저가 한 프레임 깨진다) 그 자리에서 밀려 들어온다. 투명한 뷰는 그려지지 않는다.
  hiddenLayer: {
    opacity: 0,
  },
});
