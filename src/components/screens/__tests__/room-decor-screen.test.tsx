import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import { BackHandler, Platform, StyleSheet } from 'react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';

import {
  decorTabForItem,
  dominantDecorTab,
  RoomDecorScreen,
} from '@/components/screens/room-decor-screen';
import { ToastProvider } from '@/components/ui/toast';
import { FURNITURE_ITEMS, type PlacedFurniture, type Wallpaper } from '@/resources/furniture';

const mockTrack = jest.fn();
jest.mock('@/lib/analytics', () => ({
  ...jest.requireActual('@/lib/analytics'),
  track: (...args: unknown[]) => mockTrack(...args),
}));
const tracked = (event: string) => mockTrack.mock.calls.filter(([e]) => e === event);

// Local demo catalog anchors: 'bed'(포근한 침대) / 'plant'(초록 식물) /
// default wallpaper 'simple', alternative 'paw'(발자국 패턴).
const items = (ids: string[]): PlacedFurniture[] =>
  ids.map((id, i) => ({ furnitureId: id, x: 0.25 + (i % 2) * 0.4, y: 0.3 + Math.floor(i / 2) * 0.4, z: i + 1 })); // prettier-ignore
const firstArgIds = (fn: jest.Mock) =>
  (fn.mock.calls[0][0] as PlacedFurniture[]).map((p) => p.furnitureId);

// 드래그 오버레이는 캔버스 onLayout으로 크기를 알아야 렌더된다 — 테스트에서
// 레이아웃 이벤트를 직접 쏴 320×384px 방을 흉내낸다. (await로 상태 플러시)
const layoutCanvas = (getByTestId: (id: string) => unknown) =>
  fireEvent(getByTestId('decor-canvas') as never, 'layout', {
    nativeEvent: { layout: { width: 320, height: 384 } },
  });

/** 가구 탭 제스처(선택)를 성공 상태로 발사한다. */
const tapItem = (id: string) =>
  act(() =>
    fireGestureHandler(getByGestureTestId(`item-tap-${id}`), [
      { state: State.BEGAN },
      { state: State.ACTIVE },
      { state: State.END },
    ]),
  );

/** 캔버스 핀치(#1713)를 배율 scale로 발사한다 — 두 손가락이 가구 위가 아니어도 된다. */
const pinchCanvas = (scale: number) =>
  act(() =>
    fireGestureHandler(getByGestureTestId('canvas-pinch'), [
      { state: State.BEGAN },
      { state: State.ACTIVE },
      { state: State.ACTIVE, scale },
      { state: State.END, scale },
    ]),
  );

const lastApply = (fn: jest.Mock) =>
  fn.mock.calls[fn.mock.calls.length - 1][0] as PlacedFurniture[];

describe('RoomDecorScreen (#327 — 자유 배치)', () => {
  it('keeps the character centered when resizing, supports undo, and saves its scale', async () => {
    const onApply = jest.fn();
    const { getByTestId, getByLabelText, getByText, getByRole, queryByTestId } = await render(
      <RoomDecorScreen initialItems={[]} initialCharacterScale={1} onApply={onApply} />,
    );
    expect(getByTestId('decor-character').parent?.props.pointerEvents).toBe('none');
    await fireEvent.press(getByRole('button', { name: '캐릭터 크기' }));
    await waitFor(() => expect(getByTestId('character-size-slider')).toBeTruthy());
    await fireEvent(getByTestId('character-size-slider'), 'accessibilityAction', {
      nativeEvent: { actionName: 'decrement' },
    });
    expect(getByTestId('character-size-slider').props.accessibilityValue.now).toBe(99);
    const frame = StyleSheet.flatten(getByTestId('decor-character').props.style);
    const left = parseFloat(frame.left);
    const width = parseFloat(frame.width);
    expect(left + width / 2).toBeCloseTo(50);
    const dismissSizeSheet = getByTestId('bottom-sheet-modal').props.onDismiss;
    await fireEvent.press(getByText('확인'));
    await waitFor(() => expect(queryByTestId('character-size-slider')).toBeNull());
    // UIKit의 닫힘 완료 후에만 뒤쪽 화면에서 다음 동작을 할 수 있다.
    await act(async () => dismissSizeSheet());
    await fireEvent.press(getByLabelText('실행 취소'));
    await fireEvent.press(getByRole('button', { name: '캐릭터 크기' }));
    await waitFor(() =>
      expect(getByTestId('character-size-slider').props.accessibilityValue.now).toBe(100),
    );
    await fireEvent.press(getByLabelText('캐릭터 크게'));
    await fireEvent.press(getByText('확인'));
    await fireEvent.press(getByText('적용하기'));
    await waitFor(() =>
      expect(onApply).toHaveBeenCalledWith([], expect.any(String), null, null, 1.01),
    );
  });

  it('renders the title with the furniture panel open by default (#487)', async () => {
    const { getByLabelText, queryByText, queryByLabelText } = await render(<RoomDecorScreen />);
    // 헤더 제거(#510) — 제목 없이 플로팅 뒤로가기·재화만 남는다.
    expect(queryByText('나의 방 꾸미기')).toBeNull();
    expect(getByLabelText('뒤로가기')).toBeTruthy();
    // 전체보기 버튼/가이드 카드 없이 진입 즉시 가구·소품 탭이 열려 있다.
    expect(getByLabelText('가구 탭')).toBeTruthy();
    expect(queryByLabelText('전체보기')).toBeNull();
    expect(queryByText('가구를 끌어서 꾸며보세요')).toBeNull();
    // 슬롯 픽커(빈 자리 + 마커)는 자유 배치에서 사라진다.
    expect(queryByLabelText('중간 왼쪽 자리 비어 있음')).toBeNull();
    expect(queryByText('위 왼쪽')).toBeNull();
  });

  /**
   * 갤럭시 S25(384dp, 영어) 실측: 탭 줄이 한 줄 고정이라 뒤쪽 탭이 화면 밖으로 잘려 누를 수
   * 없었다(#1495 — 그땐 거래소 탭). jest는 레이아웃을 계산하지 않으므로 줄바꿈을 잠근다.
   */
  it('wraps the category tabs so trailing tabs stay reachable on narrow phones', async () => {
    const { getByLabelText } = await render(<RoomDecorScreen />);
    let node = getByLabelText('가구 탭').parent;
    while (node && StyleSheet.flatten(node.props.style)?.flexDirection !== 'row') {
      node = node.parent;
    }
    expect(StyleSheet.flatten(node?.props.style)).toMatchObject({ flexWrap: 'wrap' });
  });

  // 거래소는 전체 메뉴(≡)의 독립 화면으로 옮겼다 (#1502).
  it('has no market tab or selling row — the market lives in the full menu', async () => {
    const { queryByLabelText, queryByText } = await render(<RoomDecorScreen />);
    expect(queryByLabelText('거래소 탭')).toBeNull();
    expect(queryByText(/판매 중인 가구/)).toBeNull();
  });

  it('adds an item to the room center from 전체보기 and applies', async () => {
    const onApply = jest.fn();
    const { getByText, getByLabelText } = await render(
      <RoomDecorScreen initialItems={[]} onApply={onApply} />,
    );

    await fireEvent.press(getByLabelText('소품 탭')); // 장식류는 소품 탭 (#488)
    await fireEvent.press(getByLabelText('초록 식물'));
    await fireEvent.press(getByText('적용하기'));
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    // 방 가운데(0.5, 0.55)에 최상위 z로 추가된다.
    expect(onApply.mock.calls[0][0]).toEqual([
      expect.objectContaining({ furnitureId: 'plant', x: 0.5, y: 0.55, z: 1 }),
    ]);
    expect(onApply.mock.calls[0].slice(1)).toEqual(['simple', null, null, 1]);
  });

  it('snapshots item render defaults only when a new FREE_V1 item is placed', async () => {
    const onApply = jest.fn();
    const furniture = [
      {
        ...FURNITURE_ITEMS[0],
        id: 'scale-reference',
        name: '기준 램프',
        defaultScale: 1.24,
        defaultPositionX: 0.35,
        defaultPositionY: 0.65,
      },
    ];
    const { getByText, getByLabelText } = await render(
      <RoomDecorScreen initialItems={[]} furniture={furniture} onApply={onApply} />,
    );

    await fireEvent.press(getByLabelText('기준 램프'));
    await fireEvent.press(getByText('적용하기'));

    await waitFor(() => expect(onApply).toHaveBeenCalled());
    expect(onApply.mock.calls[0][0]).toEqual([
      expect.objectContaining({
        furnitureId: 'scale-reference',
        scale: 1.24,
        x: 0.35,
        y: 0.65,
      }),
    ]);
  });

  it('uses the shared center when either item default coordinate is missing', async () => {
    const onApply = jest.fn();
    const furniture = [
      {
        ...FURNITURE_ITEMS[0],
        id: 'partial-position',
        name: '좌표 한쪽만 있는 램프',
        defaultPositionX: 0.2,
        defaultPositionY: undefined,
      },
    ];
    const { getByText, getByLabelText } = await render(
      <RoomDecorScreen initialItems={[]} furniture={furniture} onApply={onApply} />,
    );

    await fireEvent.press(getByLabelText('좌표 한쪽만 있는 램프'));
    await fireEvent.press(getByText('적용하기'));

    await waitFor(() => expect(onApply).toHaveBeenCalled());
    expect(onApply.mock.calls[0][0]).toEqual([
      expect.objectContaining({ furnitureId: 'partial-position', x: 0.5, y: 0.55 }),
    ]);
  });

  it('clamps a large item default position inside the room', async () => {
    const onApply = jest.fn();
    const furniture = [
      {
        ...FURNITURE_ITEMS[0],
        id: 'edge-position',
        name: '가장자리 큰 램프',
        defaultScale: 2,
        defaultPositionX: 0,
        defaultPositionY: 1,
      },
    ];
    const { getByText, getByLabelText } = await render(
      <RoomDecorScreen initialItems={[]} furniture={furniture} onApply={onApply} />,
    );

    await fireEvent.press(getByLabelText('가장자리 큰 램프'));
    await fireEvent.press(getByText('적용하기'));

    await waitFor(() => expect(onApply).toHaveBeenCalled());
    expect(onApply.mock.calls[0][0]).toEqual([
      expect.objectContaining({
        furnitureId: 'edge-position',
        scale: 2,
        x: 0.28,
        y: expect.closeTo(23 / 30),
      }),
    ]);
  });

  it('keeps an existing placement scale instead of reapplying the catalogue default', async () => {
    const onApply = jest.fn();
    const furniture = [
      {
        ...FURNITURE_ITEMS[0],
        id: 'scale-reference',
        name: '기준 램프',
        defaultScale: 1.24,
        defaultPositionX: 0.2,
        defaultPositionY: 0.8,
      },
    ];
    const existing: PlacedFurniture = {
      furnitureId: 'scale-reference',
      x: 0.4,
      y: 0.6,
      z: 1,
      scale: 0.8,
    };
    const { getByText } = await render(
      <RoomDecorScreen initialItems={[existing]} furniture={furniture} onApply={onApply} />,
    );

    await fireEvent.press(getByText('적용하기'));

    await waitFor(() => expect(onApply).toHaveBeenCalled());
    expect(onApply.mock.calls[0][0]).toEqual([existing]);
  });

  it('toggles a placed item off in the full catalog', async () => {
    const onApply = jest.fn();
    const { getByText, getByLabelText } = await render(
      <RoomDecorScreen initialItems={items(['plant'])} onApply={onApply} />,
    );

    // 타일 이름 텍스트는 사라졌다 (#487) — 카탈로그 타일은 접근성 라벨로 누른다.
    await fireEvent.press(getByLabelText('소품 탭')); // 장식류는 소품 탭 (#488)
    await fireEvent.press(getByLabelText('초록 식물'));
    await fireEvent.press(getByText('적용하기'));
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    expect(firstArgIds(onApply)).toEqual([]);
  });

  it('picks a wallpaper by tapping the wall', async () => {
    const onApply = jest.fn();
    const { getByText, getByLabelText } = await render(
      <RoomDecorScreen initialItems={[]} onApply={onApply} />,
    );

    await fireEvent.press(getByLabelText('벽 꾸미기'));
    await fireEvent.press(getByLabelText('발자국 패턴'));
    await fireEvent.press(getByText('적용하기'));
    await waitFor(() => expect(onApply).toHaveBeenCalledWith([], 'paw', null, null, 1));
  });

  it('offers 배경/바닥 segments only when the catalogue has them', async () => {
    const floors: Wallpaper[] = [
      { id: 'f1', name: '원목 바닥재', price: 100, assetKey: 'items/a/floor.png', color: '#EEE' },
    ];
    const backgrounds: Wallpaper[] = [
      { id: 'b1', name: '해변 배경', price: 100, assetKey: 'items/a/bg.png', color: '#DDD' },
    ];

    const bare = await render(<RoomDecorScreen initialItems={[]} />);
    await fireEvent.press(bare.getByLabelText('벽 꾸미기'));
    expect(bare.queryByText('배경')).toBeNull();
    expect(bare.queryByText('바닥')).toBeNull();

    const full = await render(
      <RoomDecorScreen initialItems={[]} floors={floors} backgrounds={backgrounds} />,
    );
    await fireEvent.press(full.getByLabelText('벽 꾸미기'));
    expect(full.getByText('배경')).toBeTruthy();
    expect(full.getByText('바닥')).toBeTruthy();
  });

  it('selects floor and background through the surface segments', async () => {
    const onApply = jest.fn();
    const floors: Wallpaper[] = [
      { id: 'f1', name: '원목 바닥재', price: 100, assetKey: 'items/a/floor.png', color: '#EEE' },
    ];
    const backgrounds: Wallpaper[] = [
      { id: 'b1', name: '해변 배경', price: 100, assetKey: 'items/a/bg.png', color: '#DDD' },
    ];
    const { getByText, getByLabelText } = await render(
      <RoomDecorScreen
        initialItems={[]}
        floors={floors}
        backgrounds={backgrounds}
        onApply={onApply}
      />,
    );

    await fireEvent.press(getByLabelText('바닥 꾸미기'));
    await fireEvent.press(getByLabelText('원목 바닥재'));
    await fireEvent.press(getByText('배경'));
    await fireEvent.press(getByLabelText('해변 배경'));
    await fireEvent.press(getByText('적용하기'));
    await waitFor(() => expect(onApply).toHaveBeenCalledWith([], 'simple', 'f1', 'b1', 1));
  });

  it('clears an applied floor via 비우기', async () => {
    const onApply = jest.fn();
    const floors: Wallpaper[] = [
      { id: 'f1', name: '원목 바닥재', price: 100, assetKey: 'items/a/floor.png', color: '#EEE' },
    ];
    const { getByText, getByLabelText } = await render(
      <RoomDecorScreen initialItems={[]} initialFloorId="f1" floors={floors} onApply={onApply} />,
    );

    await fireEvent.press(getByLabelText('바닥 꾸미기'));
    await fireEvent.press(getByLabelText('비우기'));
    await fireEvent.press(getByText('적용하기'));
    await waitFor(() => expect(onApply).toHaveBeenCalledWith([], 'simple', null, null, 1));
  });

  it('서브픽커의 선택 닫기는 전체 패널로 복귀한다 (#487)', async () => {
    const { getByLabelText, queryByLabelText } = await render(
      <RoomDecorScreen initialItems={items(['bed'])} />,
    );

    // 기본 'all' 패널에는 닫기 버튼이 없다 — 닫을 곳이 없는 기본 상태.
    expect(queryByLabelText('선택 닫기')).toBeNull();
    // 벽 탭 → 벽지 서브픽커(닫기 있음) → 닫으면 다시 전체 패널.
    await fireEvent.press(getByLabelText('벽 꾸미기'));
    await fireEvent.press(getByLabelText('선택 닫기'));
    expect(getByLabelText('가구 탭')).toBeTruthy();
    expect(queryByLabelText('선택 닫기')).toBeNull();
  });
});

describe('RoomDecorScreen — 안드로이드 하드웨어 백 (#488)', () => {
  it('서브픽커는 all로 복귀, all에선 폴스루, dirty면 나가기 확인', async () => {
    const spy = jest.spyOn(BackHandler, 'addEventListener');
    const { getByLabelText, getByText } = await render(<RoomDecorScreen initialItems={[]} />);
    const lastHandler = () =>
      spy.mock.calls[spy.mock.calls.length - 1][1] as unknown as () => boolean;

    // 벽지 서브픽커에서 백 → 소비(true)하고 전체 패널로 복귀.
    await fireEvent.press(getByLabelText('벽 꾸미기'));
    let handled = false;
    await act(async () => {
      handled = lastHandler()();
    });
    expect(handled).toBe(true);
    expect(getByLabelText('가구 탭')).toBeTruthy();

    // 기본(all) + 변경 없음 → false (셸의 기본 뒤로가기로 폴스루).
    await act(async () => {
      handled = lastHandler()();
    });
    expect(handled).toBe(false);

    // 아이템 추가(dirty) 후 백 → 나가기 확인 모달을 띄우고 소비.
    await fireEvent.press(getByLabelText('소품 탭')); // 장식류는 소품 탭 (#488)
    await fireEvent.press(getByLabelText('초록 식물'));
    await act(async () => {
      handled = lastHandler()();
    });
    expect(handled).toBe(true);
    expect(getByText('변경사항을 저장할까요?')).toBeTruthy();
    spy.mockRestore();
  });
});

describe('RoomDecorScreen — 프리뷰·구매 (#501)', () => {
  it('places an unowned item as a preview instead of opening the buy modal', async () => {
    const { getByLabelText, getByTestId, queryByText } = await render(
      <RoomDecorScreen initialItems={[]} ownedIds={['bed']} diamondBalance={9999} />,
    );

    await fireEvent.press(getByLabelText('소품 탭'));
    await fireEvent.press(getByLabelText('초록 식물 미리 배치'));
    expect(queryByText('구매하시겠습니까?')).toBeNull();

    await layoutCanvas(getByTestId);
    // 반투명 프리뷰 + 가격 배지로 방에 놓인다.
    expect(getByLabelText('초록 식물 프리뷰 옮기기')).toBeTruthy();
    expect(getByTestId('preview-badge-plant')).toBeTruthy();
  });

  it('re-tapping the selected preview opens the buy confirm and buys', async () => {
    const onBuy = jest.fn(async () => true);
    const { getByText, getByLabelText, getByTestId } = await render(
      <RoomDecorScreen initialItems={[]} ownedIds={['bed']} diamondBalance={9999} onBuy={onBuy} />,
    );

    await fireEvent.press(getByLabelText('소품 탭'));
    await fireEvent.press(getByLabelText('초록 식물 미리 배치'));
    await layoutCanvas(getByTestId);

    await tapItem('plant'); // 첫 탭 = 선택
    expect(getByTestId('selection-ring-plant')).toBeTruthy();
    await tapItem('plant'); // 선택 상태에서 한 번 더 = 구매 확인
    expect(getByText(/초록 식물.*구매해요/)).toBeTruthy();

    await fireEvent.press(getByLabelText('구매 확인'));
    expect(onBuy).toHaveBeenCalledWith('plant');
  });

  it('구매 성공 시 버튼이 체크로 변신하고 모달이 닫힌다 (#453)', async () => {
    const onBuy = jest.fn(async () => true);
    const { getByText, getByLabelText, getByTestId, queryByText } = await render(
      <RoomDecorScreen initialItems={[]} ownedIds={['bed']} diamondBalance={9999} onBuy={onBuy} />,
    );

    await fireEvent.press(getByLabelText('소품 탭'));
    await fireEvent.press(getByLabelText('초록 식물 미리 배치'));
    await layoutCanvas(getByTestId);
    await tapItem('plant');
    await tapItem('plant');
    expect(getByText(/초록 식물.*구매해요/)).toBeTruthy();

    await fireEvent.press(getByLabelText('구매 확인'));
    // 성공 확인 후 체크가 팝 — 연출 동안 모달은 아직 열려 있고 닫기는 잠긴다.
    await waitFor(() => expect(getByTestId('buy-done-check')).toBeTruthy());
    expect(getByText('구매하시겠습니까?')).toBeTruthy();
    // 연출(700ms)이 끝나면 저절로 닫힌다.
    await waitFor(() => expect(queryByText('구매하시겠습니까?')).toBeNull(), { timeout: 1500 });
  });

  it('구매 실패면 체크 없이 모달만 닫힌다 (#453)', async () => {
    const onBuy = jest.fn(async () => false);
    const { getByLabelText, getByTestId, queryByTestId, queryByText } = await render(
      <RoomDecorScreen initialItems={[]} ownedIds={['bed']} diamondBalance={9999} onBuy={onBuy} />,
    );

    await fireEvent.press(getByLabelText('소품 탭'));
    await fireEvent.press(getByLabelText('초록 식물 미리 배치'));
    await layoutCanvas(getByTestId);
    await tapItem('plant');
    await tapItem('plant');

    await fireEvent.press(getByLabelText('구매 확인'));
    await waitFor(() => expect(queryByText('구매하시겠습니까?')).toBeNull());
    expect(queryByTestId('buy-done-check')).toBeNull();
  });

  it('선택 툴바에 구매 버튼은 없다 — 구매는 프리뷰 재탭으로만', async () => {
    const { getByLabelText, getByTestId, queryByLabelText } = await render(
      <RoomDecorScreen initialItems={[]} ownedIds={['bed']} diamondBalance={9999} />,
    );
    await fireEvent.press(getByLabelText('소품 탭'));
    await fireEvent.press(getByLabelText('초록 식물 미리 배치'));
    await layoutCanvas(getByTestId);
    await tapItem('plant');
    expect(getByTestId('selection-ring-plant')).toBeTruthy();
    expect(queryByLabelText('초록 식물 구매')).toBeNull();
  });

  it('잔액 부족이면 구매 확인 대신 토스트', async () => {
    const onBuy = jest.fn();
    const { getByText, getByLabelText, getByTestId, queryByText } = await render(
      <ToastProvider>
        <RoomDecorScreen initialItems={[]} ownedIds={['bed']} diamondBalance={0} onBuy={onBuy} />
      </ToastProvider>,
    );

    await fireEvent.press(getByLabelText('소품 탭'));
    await fireEvent.press(getByLabelText('초록 식물 미리 배치'));
    await layoutCanvas(getByTestId);
    await tapItem('plant');
    await tapItem('plant');

    expect(queryByText('구매하시겠습니까?')).toBeNull();
    expect(getByText('다이아가 부족해요')).toBeTruthy();
    expect(onBuy).not.toHaveBeenCalled();
  });

  it('미보유 벽지는 프리뷰 적용 + 가격 칩, 재탭이 구매다', async () => {
    const { getByText, getByLabelText, queryByText } = await render(
      <RoomDecorScreen initialItems={[]} ownedIds={['bed', 'simple']} diamondBalance={9999} />,
    );

    await fireEvent.press(getByLabelText('벽지 탭'));
    await fireEvent.press(getByLabelText('발자국 패턴 미리 적용'));
    // 즉시 적용(프리뷰) — 구매 모달 없이 방 상단에 가격 칩이 뜬다.
    expect(queryByText('구매하시겠습니까?')).toBeNull();
    expect(getByLabelText('벽지 프리뷰 구매')).toBeTruthy();

    // 적용 중(선택 링) 타일을 한 번 더 탭 = 구매 확인.
    await fireEvent.press(getByLabelText('발자국 패턴 구매'));
    expect(getByText(/발자국 패턴.*구매해요/)).toBeTruthy();
  });

  it('적용하기 시 미구매 프리뷰가 있으면 일괄 확인 — 제외하고 저장', async () => {
    const onApply = jest.fn();
    const { getByText, getByLabelText } = await render(
      <RoomDecorScreen
        initialItems={items(['bed'])}
        ownedIds={['bed', 'simple']}
        diamondBalance={9999}
        onApply={onApply}
      />,
    );

    await fireEvent.press(getByLabelText('소품 탭'));
    await fireEvent.press(getByLabelText('초록 식물 미리 배치'));
    await fireEvent.press(getByLabelText('적용하기'));

    expect(getByText(/구매하지 않은 프리뷰가 1개/)).toBeTruthy();
    await fireEvent.press(getByLabelText('제외하고 저장'));
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    // 프리뷰(plant)는 저장에서 빠지고 보유분만 실린다.
    expect(lastApply(onApply).map((p) => p.furnitureId)).toEqual(['bed']);
  });

  it('적용하기 일괄 확인 — 모두 구매하고 저장', async () => {
    const onApply = jest.fn();
    const onBuy = jest.fn(async () => true);
    const { getByLabelText } = await render(
      <RoomDecorScreen
        initialItems={items(['bed'])}
        ownedIds={['bed', 'simple']}
        diamondBalance={9999}
        onBuy={onBuy}
        onApply={onApply}
      />,
    );

    await fireEvent.press(getByLabelText('소품 탭'));
    await fireEvent.press(getByLabelText('초록 식물 미리 배치'));
    await fireEvent.press(getByLabelText('적용하기'));
    await fireEvent.press(getByLabelText('모두 구매하고 저장'));

    await waitFor(() => expect(onApply).toHaveBeenCalled());
    expect(onBuy).toHaveBeenCalledWith('plant');
    // 구매 후에는 프리뷰였던 가구도 그대로 저장에 실린다.
    expect(
      lastApply(onApply)
        .map((p) => p.furnitureId)
        .sort(),
    ).toEqual(['bed', 'plant']);
  });

  it('뽑기 전용 프리뷰는 구매를 시도하지 않고, 살 수 있는 것만 사서 저장한다', async () => {
    const onApply = jest.fn();
    const onBuy = jest.fn(async () => true);
    const furniture = FURNITURE_ITEMS.map((f) =>
      f.id === 'plant' ? { ...f, price: 0, gachaOnly: true } : f,
    );
    const { getByLabelText, getByText } = await render(
      <RoomDecorScreen
        furniture={furniture}
        initialItems={items(['bed'])}
        ownedIds={['bed', 'simple']}
        diamondBalance={9999}
        onBuy={onBuy}
        onApply={onApply}
      />,
    );

    await fireEvent.press(getByLabelText('소품 탭'));
    await fireEvent.press(getByLabelText('초록 식물 미리 배치'));
    await fireEvent.press(getByLabelText('벽지 탭'));
    await fireEvent.press(getByLabelText('발자국 패턴 미리 적용'));
    await fireEvent.press(getByLabelText('적용하기'));
    expect(getByText('뽑기 전용은 저장할 때 빠져요')).toBeTruthy();
    await fireEvent.press(getByLabelText('모두 구매하고 저장'));

    await waitFor(() => expect(onApply).toHaveBeenCalled());
    expect(onBuy.mock.calls).toEqual([['paw']]);
    expect(lastApply(onApply).map((p) => p.furnitureId)).toEqual(['bed']);
  });

  it('일괄 확인에서 합계가 잔액을 넘으면 모두 구매 버튼이 비활성', async () => {
    const { getByLabelText } = await render(
      <RoomDecorScreen
        initialItems={items(['bed'])}
        ownedIds={['bed', 'simple']}
        diamondBalance={1}
        onBuy={jest.fn()}
      />,
    );
    await fireEvent.press(getByLabelText('소품 탭'));
    await fireEvent.press(getByLabelText('초록 식물 미리 배치'));
    await fireEvent.press(getByLabelText('적용하기'));
    expect(getByLabelText('모두 구매하고 저장').props.accessibilityState.disabled).toBe(true);
  });
});

describe('RoomDecorScreen — 저장 흐름', () => {
  it('전환 확인 모달 없이 바로 저장한다 (#925)', async () => {
    const onApply = jest.fn();
    const onBack = jest.fn();
    const { getByText, queryByText } = await render(
      <RoomDecorScreen initialItems={items(['bed'])} onApply={onApply} onBack={onBack} />,
    );

    await fireEvent.press(getByText('적용하기'));
    // 슬롯 렌더가 사라져 "이전 방식으로 되돌릴 수 없다"고 물을 것이 없어졌다 (#327 모달 제거).
    expect(queryByText('새 꾸미기 방식으로 전환할까요?')).toBeNull();
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    await waitFor(() => expect(onBack).toHaveBeenCalled());
  });

  it('리비전 충돌(409)이면 재로드 모달 → 새로 불러오기 (#327)', async () => {
    const onApply = jest.fn(async () => 'conflict' as const);
    const onConflictReload = jest.fn();
    const onBack = jest.fn();
    const { getByText, getByLabelText } = await render(
      <RoomDecorScreen
        initialItems={items(['bed'])}
        onApply={onApply}
        onConflictReload={onConflictReload}
        onBack={onBack}
      />,
    );

    await fireEvent.press(getByText('적용하기'));
    await waitFor(() => expect(getByText('다른 기기에서 먼저 저장했어요')).toBeTruthy());
    expect(onBack).not.toHaveBeenCalled();

    await fireEvent.press(getByLabelText('새로 불러오기'));
    expect(onConflictReload).toHaveBeenCalled();
    expect(onBack).toHaveBeenCalled();
  });

  /**
   * 꾸미기 퍼널 계측 (#1664) — decor_place는 새 가구 추가만 세서, 벽지만 바꾸고 저장한 사람이
   * "배치 없이 나감"으로 읽혔다(GA: decor_open 98명 → decor_place 66명인데 room_save 90명).
   */
  it('벽지만 바꿔도 첫 변경을 한 번 센다 — 가구 추가만 세던 decor_place와 다르게 (#1664)', async () => {
    mockTrack.mockClear();
    const { getByLabelText } = await render(<RoomDecorScreen initialItems={[]} />);
    expect(tracked('decor_edit')).toHaveLength(0);
    await fireEvent.press(getByLabelText('벽 꾸미기'));
    await fireEvent.press(getByLabelText('발자국 패턴'));
    expect(tracked('decor_edit')).toHaveLength(1);
    expect(tracked('decor_place')).toHaveLength(0);
    // 더 바꿔도 세션당 한 번.
    await fireEvent.press(getByLabelText('심플 베이지'));
    expect(tracked('decor_edit')).toHaveLength(1);
  });

  it('저장 안 한 채 나가려 할 때 고른 것을 남긴다 — 그냥 둘러본 것과 버린 것을 가른다 (#1664)', async () => {
    mockTrack.mockClear();
    const { getByLabelText } = await render(
      <RoomDecorScreen initialItems={[]} onBack={jest.fn()} onApply={jest.fn()} />,
    );
    await fireEvent.press(getByLabelText('소품 탭'));
    await fireEvent.press(getByLabelText('초록 식물'));
    await fireEvent.press(getByLabelText('뒤로가기'));
    await fireEvent.press(getByLabelText('계속 꾸미기'));
    await fireEvent.press(getByLabelText('뒤로가기'));
    await fireEvent.press(getByLabelText('저장하지 않고 나가기'));
    expect(tracked('decor_leave_unsaved').map(([, p]) => p)).toEqual([
      { action: 'stay' },
      { action: 'discard' },
    ]);
  });

  it('goes straight back when nothing changed', async () => {
    const onBack = jest.fn();
    const { getByLabelText, queryByText } = await render(
      <RoomDecorScreen initialItems={items(['bed'])} onBack={onBack} />,
    );

    await fireEvent.press(getByLabelText('뒤로가기'));

    expect(queryByText('변경사항을 저장할까요?')).toBeNull();
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('asks to save unapplied changes on back, and saves when confirmed', async () => {
    const onBack = jest.fn();
    const onApply = jest.fn();
    const { getByText, getByLabelText } = await render(
      <RoomDecorScreen initialItems={[]} onBack={onBack} onApply={onApply} />,
    );

    await fireEvent.press(getByLabelText('소품 탭')); // 장식류는 소품 탭 (#488)
    await fireEvent.press(getByLabelText('초록 식물'));
    await fireEvent.press(getByLabelText('뒤로가기'));

    expect(getByText('변경사항을 저장할까요?')).toBeTruthy();
    expect(onBack).not.toHaveBeenCalled();

    await fireEvent.press(getByLabelText('저장하고 나가기'));
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    expect(firstArgIds(onApply)).toEqual(['plant']);
    await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1));
  });

  it('discards changes when leaving without saving', async () => {
    const onBack = jest.fn();
    const onApply = jest.fn();
    const { getByLabelText } = await render(
      <RoomDecorScreen initialItems={[]} onBack={onBack} onApply={onApply} />,
    );

    await fireEvent.press(getByLabelText('소품 탭')); // 장식류는 소품 탭 (#488)
    await fireEvent.press(getByLabelText('초록 식물'));
    await fireEvent.press(getByLabelText('뒤로가기'));
    await fireEvent.press(getByLabelText('저장하지 않고 나가기'));

    expect(onApply).not.toHaveBeenCalled();
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('stays on the screen via 계속 꾸미기', async () => {
    const onBack = jest.fn();
    const { getByLabelText, queryByText } = await render(
      <RoomDecorScreen initialItems={[]} onBack={onBack} />,
    );

    await fireEvent.press(getByLabelText('소품 탭')); // 장식류는 소품 탭 (#488)
    await fireEvent.press(getByLabelText('초록 식물'));
    await fireEvent.press(getByLabelText('뒤로가기'));
    await fireEvent.press(getByLabelText('계속 꾸미기'));

    expect(queryByText('변경사항을 저장할까요?')).toBeNull();
    expect(onBack).not.toHaveBeenCalled();
  });
});

describe('RoomDecorScreen — 선택 · 편집 툴바 (#333)', () => {
  it('uses measured portrait height for item centers and bottom-edge drag/save', async () => {
    const onApply = jest.fn();
    const ui = await render(
      <RoomDecorScreen
        initialItems={[{ furnitureId: 'plant', x: 0.5, y: 0.5, z: 1 }]}
        onApply={onApply}
      />,
    );
    await layoutCanvas(ui.getByTestId);
    const style = StyleSheet.flatten(ui.getByLabelText('초록 식물 옮기기').props.style);
    expect(style.width).toBeCloseTo(89.6);
    expect(style.height).toBeCloseTo(89.6);
    expect(style.top + style.height / 2).toBeCloseTo(192);
    await tapItem('plant');
    await act(() =>
      fireGestureHandler(getByGestureTestId('item-pan-plant'), [
        { state: State.BEGAN },
        { state: State.ACTIVE },
        { state: State.ACTIVE, translationX: 0, translationY: 1000 },
        { state: State.END, translationX: 0, translationY: 1000 },
      ]),
    );
    await fireEvent.press(ui.getByText('적용하기'));
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    const saved = lastApply(onApply)[0];
    expect(saved.x).toBeCloseTo(0.5);
    expect(saved.y * 384 + 44.8).toBeCloseTo(384);
    await ui.rerender(<RoomDecorScreen initialItems={lastApply(onApply)} onApply={onApply} />);
    const reopened = StyleSheet.flatten(ui.getByLabelText('초록 식물 옮기기').props.style);
    expect(reopened.top + reopened.height).toBeCloseTo(384);
  });

  it('tapping an item selects it: ring + toolbar appear, empty-canvas tap deselects', async () => {
    const { getByTestId, getByLabelText, queryByLabelText, queryByTestId } = await render(
      <RoomDecorScreen initialItems={items(['plant'])} />,
    );
    await layoutCanvas(getByTestId);

    expect(queryByLabelText('오른쪽 회전')).toBeNull();
    await tapItem('plant');
    expect(getByTestId('selection-ring-plant')).toBeTruthy();
    expect(getByLabelText('왼쪽 회전')).toBeTruthy();
    expect(getByLabelText('오른쪽 회전')).toBeTruthy();
    expect(getByLabelText('좌우 반전')).toBeTruthy();
    expect(getByLabelText('맨 앞으로')).toBeTruthy();
    expect(getByLabelText('맨 뒤로')).toBeTruthy();
    expect(getByLabelText('빼기')).toBeTruthy();

    await fireEvent.press(getByLabelText('선택 해제'));
    expect(queryByTestId('selection-ring-plant')).toBeNull();
    expect(queryByLabelText('오른쪽 회전')).toBeNull();
  });

  it('좌·우 회전은 15° 스텝(음수는 360으로 래핑); 좌우 반전 토글', async () => {
    const onApply = jest.fn();
    const { getByTestId, getByText, getByLabelText } = await render(
      <RoomDecorScreen initialItems={items(['plant'])} onApply={onApply} />,
    );
    await layoutCanvas(getByTestId);
    await tapItem('plant');

    await fireEvent.press(getByLabelText('오른쪽 회전'));
    await fireEvent.press(getByLabelText('오른쪽 회전'));
    await fireEvent.press(getByLabelText('왼쪽 회전'));
    await fireEvent.press(getByLabelText('좌우 반전'));
    await fireEvent.press(getByText('적용하기'));
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    expect(lastApply(onApply)[0]).toEqual(
      expect.objectContaining({ furnitureId: 'plant', rotationDeg: 15, flipped: true }),
    );

    // 0°에서 왼쪽으로 더 돌리면 345°로 래핑; 반전 재탭은 원상복구.
    await fireEvent.press(getByLabelText('왼쪽 회전'));
    await fireEvent.press(getByLabelText('왼쪽 회전'));
    await fireEvent.press(getByLabelText('좌우 반전'));
    await fireEvent.press(getByText('적용하기'));
    await waitFor(() => expect(onApply).toHaveBeenCalledTimes(2));
    expect(lastApply(onApply)[0]).toEqual(
      expect.objectContaining({ rotationDeg: 345, flipped: false }),
    );
  });

  it('맨 앞으로/맨 뒤로 jumps the selected item across the whole stack', async () => {
    const onApply = jest.fn();
    // bed z=1(맨 뒤), plant z=2, rug z=3(맨 앞).
    const { getByTestId, getByText, getByLabelText } = await render(
      <RoomDecorScreen initialItems={items(['bed', 'plant', 'rug'])} onApply={onApply} />,
    );
    await layoutCanvas(getByTestId);
    await tapItem('bed');

    await fireEvent.press(getByLabelText('맨 앞으로'));
    await fireEvent.press(getByText('적용하기'));
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    const zOf = (id: string) => lastApply(onApply).find((p) => p.furnitureId === id)?.z ?? 0;
    // 한 번에 전체 스택 위로 — 중간(z 이웃)과의 스왑이 아니다.
    expect(zOf('bed')).toBeGreaterThan(zOf('rug'));
    expect(zOf('rug')).toBeGreaterThan(zOf('plant'));

    await fireEvent.press(getByLabelText('맨 뒤로'));
    await fireEvent.press(getByText('적용하기'));
    await waitFor(() => expect(onApply).toHaveBeenCalledTimes(2));
    expect(zOf('bed')).toBeLessThan(zOf('plant'));
    expect(zOf('plant')).toBeLessThan(zOf('rug'));
  });

  it('빼기 removes the selected item and closes the toolbar', async () => {
    const onApply = jest.fn();
    const { getByTestId, getByText, getByLabelText, queryByLabelText } = await render(
      <RoomDecorScreen initialItems={items(['plant'])} onApply={onApply} />,
    );
    await layoutCanvas(getByTestId);
    await tapItem('plant');

    await fireEvent.press(getByLabelText('빼기'));
    expect(queryByLabelText('오른쪽 회전')).toBeNull();
    await fireEvent.press(getByText('적용하기'));
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    expect(firstArgIds(onApply)).toEqual([]);
  });

  // 실행 취소·다시 실행 (#1640).
  it('실행 취소로 뺀 가구가 돌아오고, 다시 실행으로 다시 빠진다', async () => {
    const onApply = jest.fn();
    const { getByTestId, getByText, getByLabelText } = await render(
      <RoomDecorScreen initialItems={items(['plant', 'rug'])} onApply={onApply} />,
    );
    await layoutCanvas(getByTestId);
    // 처음엔 되돌릴 게 없다.
    expect(getByLabelText('실행 취소').props.accessibilityState).toMatchObject({ disabled: true });
    expect(getByLabelText('다시 실행').props.accessibilityState).toMatchObject({ disabled: true });

    await tapItem('plant');
    await fireEvent.press(getByLabelText('빼기'));
    await fireEvent.press(getByLabelText('실행 취소'));
    await fireEvent.press(getByText('적용하기'));
    await waitFor(() => expect(onApply).toHaveBeenCalledTimes(1));
    expect(firstArgIds(onApply).sort()).toEqual(['plant', 'rug']);

    await fireEvent.press(getByLabelText('다시 실행'));
    await fireEvent.press(getByText('적용하기'));
    await waitFor(() => expect(onApply).toHaveBeenCalledTimes(2));
    expect(onApply.mock.calls[1][0].map((p: PlacedFurniture) => p.furnitureId)).toEqual(['rug']);
  });

  it('되돌려서 처음 상태가 되면 미적용 변경이 없다 — 뒤로가기 확인이 안 뜬다', async () => {
    const onBack = jest.fn();
    const { getByTestId, getByLabelText, queryByText } = await render(
      <RoomDecorScreen initialItems={items(['plant'])} onBack={onBack} />,
    );
    await layoutCanvas(getByTestId);
    await tapItem('plant');
    await fireEvent.press(getByLabelText('좌우 반전'));
    await fireEvent.press(getByLabelText('실행 취소'));
    await fireEvent.press(getByLabelText('뒤로가기'));
    expect(onBack).toHaveBeenCalled();
    expect(queryByText('변경사항을 저장할까요?')).toBeNull();
  });

  it('웹 단축키 — Delete로 빼고 ⌘Z로 되돌리고, 방향키 연타는 한 단계 (#1642)', async () => {
    const listeners: Record<string, (e: unknown) => void> = {};
    const g = global as unknown as { document?: unknown };
    const prevDoc = g.document;
    const prevOS = Platform.OS;
    g.document = {
      addEventListener: (type: string, fn: (e: unknown) => void) => (listeners[type] = fn),
      removeEventListener: () => {},
    };
    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
    try {
      const onApply = jest.fn();
      const { getByTestId, getByText } = await render(
        <RoomDecorScreen initialItems={items(['plant', 'rug'])} onApply={onApply} />,
      );
      await layoutCanvas(getByTestId);
      const key = (k: Record<string, unknown>) =>
        act(() =>
          listeners.keydown({ target: { tagName: 'DIV' }, preventDefault: jest.fn(), ...k }),
        );

      await tapItem('plant');
      await key({ key: 'ArrowRight' });
      await key({ key: 'ArrowRight' });
      await key({ key: 'ArrowRight' });
      await key({ key: 'Delete' });
      await key({ key: 'z', metaKey: true }); // 빼기 되돌림
      await key({ key: 'z', metaKey: true }); // 방향키 3번이 한 단계로 되돌아감
      await fireEvent.press(getByText('적용하기'));
      await waitFor(() => expect(onApply).toHaveBeenCalledTimes(1));
      const saved = onApply.mock.calls[0][0] as PlacedFurniture[];
      expect(saved.map((p) => p.furnitureId).sort()).toEqual(['plant', 'rug']);
      expect(saved.find((p) => p.furnitureId === 'plant')?.x).toBe(items(['plant'])[0].x);
    } finally {
      Object.defineProperty(Platform, 'OS', { value: prevOS, configurable: true });
      g.document = prevDoc;
    }
  });

  // 스마트 가이드·스냅 (#1644) — 320×384 방, plant(0.25→80px) / rug(0.65→208px).
  const dragPlant = (translationX: number) =>
    act(() =>
      fireGestureHandler(getByGestureTestId('item-pan-plant'), [
        { state: State.BEGAN },
        { state: State.ACTIVE },
        { state: State.ACTIVE, translationX, translationY: 0 },
        { state: State.END, translationX, translationY: 0 },
      ]),
    );

  it('다른 가구 중심선 6px 안으로 끌면 그 선에 붙는다', async () => {
    const onApply = jest.fn();
    const { getByTestId, getByText } = await render(
      <RoomDecorScreen initialItems={items(['plant', 'rug'])} onApply={onApply} />,
    );
    await layoutCanvas(getByTestId);
    await tapItem('plant');
    await dragPlant(124); // 80 + 124 = 204px → rug 중심 208px에서 4px
    await fireEvent.press(getByText('적용하기'));
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    expect(lastApply(onApply).find((p) => p.furnitureId === 'plant')?.x).toBeCloseTo(0.65);
  });

  it('임계 밖이면 놓은 자리 그대로, 손을 떼면 가이드 선은 숨는다', async () => {
    const onApply = jest.fn();
    const { getByTestId, getByText } = await render(
      <RoomDecorScreen initialItems={items(['plant', 'rug'])} onApply={onApply} />,
    );
    await layoutCanvas(getByTestId);
    await tapItem('plant');
    await dragPlant(100); // 180px — 방 가운데 160px에서 20px, rug 208px에서 28px
    await fireEvent.press(getByText('적용하기'));
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    expect(lastApply(onApply).find((p) => p.furnitureId === 'plant')?.x).toBeCloseTo(180 / 320);
    expect(StyleSheet.flatten(getByTestId('snap-guide-x').props.style).opacity).toBe(0);
  });

  it('pinch scale commits clamped to 0.5–3.5', async () => {
    const onApply = jest.fn();
    const { getByTestId, getByText } = await render(
      <RoomDecorScreen initialItems={items(['plant'])} onApply={onApply} />,
    );
    await layoutCanvas(getByTestId);
    // 선택된 가구만 이동·크기 조절을 받는다 (#768).
    await tapItem('plant');

    await pinchCanvas(5);
    await fireEvent.press(getByText('적용하기'));
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    // scale 3.5(#654 상한)에서 실제 폭이 0.98이 되므로 기존 x=0.20도 최소 중심
    // 0.49로 재클램프된다 (부동소수 오차 → closeTo).
    expect(lastApply(onApply)[0].scale).toBe(3.5);
    expect(lastApply(onApply)[0].x).toBeCloseTo(0.49, 5);

    await pinchCanvas(0.01);
    await fireEvent.press(getByText('적용하기'));
    await waitFor(() => expect(onApply).toHaveBeenCalledTimes(2));
    expect(lastApply(onApply)[0]).toEqual(expect.objectContaining({ scale: 0.5 }));
  });

  it('선택한 가구는 방 어디서든 두 손가락 핀치로 크기가 바뀐다 (#1713)', async () => {
    // 핀치는 캔버스가 받는다 — 예전엔 가구 박스(수축된 터치 영역)에서만 시작돼 작은 소품은
    // 두 손가락을 올릴 자리가 없었다. 가구에는 이제 핀치 핸들러가 없다.
    const onApply = jest.fn();
    const ui = await render(<RoomDecorScreen initialItems={items(['plant'])} onApply={onApply} />);
    await layoutCanvas(ui.getByTestId);
    await tapItem('plant');
    expect(() => getByGestureTestId('item-pinch-plant')).toThrow();

    await pinchCanvas(2);
    await fireEvent.press(ui.getByText('적용하기'));
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    expect(lastApply(onApply)[0].scale).toBe(2);
  });

  it('선택을 바꾸면 핀치 대상도 따라간다 — 이전 가구는 그대로 (#1713)', async () => {
    const onApply = jest.fn();
    const ui = await render(
      <RoomDecorScreen initialItems={items(['plant', 'bed'])} onApply={onApply} />,
    );
    await layoutCanvas(ui.getByTestId);
    await tapItem('plant');
    await tapItem('bed');

    await pinchCanvas(1.5);
    await fireEvent.press(ui.getByText('적용하기'));
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    const byId = Object.fromEntries(lastApply(onApply).map((p) => [p.furnitureId, p.scale ?? 1]));
    expect(byId).toEqual({ plant: 1, bed: 1.5 });
  });

  it('선택이 없으면 캔버스 핀치는 아무 가구도 바꾸지 않는다 (#1713)', async () => {
    const onApply = jest.fn();
    const ui = await render(<RoomDecorScreen initialItems={items(['plant'])} onApply={onApply} />);
    await layoutCanvas(ui.getByTestId);

    await pinchCanvas(2);
    // 바뀐 게 없음을 확인하려고 가구 하나를 살짝 옮겨 적용한다 — 크기는 그대로여야 한다.
    await tapItem('plant');
    await act(() =>
      fireGestureHandler(getByGestureTestId('item-pan-plant'), [
        { state: State.BEGAN },
        { state: State.ACTIVE, translationX: 0, translationY: 0 },
        { state: State.ACTIVE, translationX: 10, translationY: 0 },
        { state: State.END, translationX: 10, translationY: 0 },
      ]),
    );
    await fireEvent.press(ui.getByText('적용하기'));
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    expect(lastApply(onApply)[0].scale ?? 1).toBe(1);
  });

  it('resize handle drag commits a new scale', async () => {
    const onApply = jest.fn();
    const { getByTestId, getByText } = await render(
      <RoomDecorScreen initialItems={items(['plant'])} onApply={onApply} />,
    );
    await layoutCanvas(getByTestId);
    await tapItem('plant');

    // itemW = 320 * 0.28 = 89.6px; (45+45)/89.6 ≈ +1.0 → scale ≈ 2 (클램프 상한).
    await act(() =>
      fireGestureHandler(getByGestureTestId('item-handle-plant'), [
        { state: State.BEGAN },
        { state: State.ACTIVE },
        { state: State.ACTIVE, translationX: 45, translationY: 45 },
        { state: State.END, translationX: 45, translationY: 45 },
      ]),
    );
    await fireEvent.press(getByText('적용하기'));
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    expect(lastApply(onApply)[0]).toEqual(expect.objectContaining({ scale: 2 }));
  });

  it('drag is clamped to the room bounds — no drag-out removal', async () => {
    const onApply = jest.fn();
    const { getByTestId, getByText } = await render(
      <RoomDecorScreen initialItems={items(['plant'])} onApply={onApply} />,
    );
    await layoutCanvas(getByTestId);
    // 선택된 가구만 이동·크기 조절을 받는다 (#768).
    await tapItem('plant');

    // 캔버스 폭(320px)만큼 오른쪽으로 끌어도 UI 스레드 클램프에 걸려
    // scale 1 기준 중심 0.86에서 멈춘다 — 가구는 빠지지 않는다.
    await act(() =>
      fireGestureHandler(getByGestureTestId('item-pan-plant'), [
        { state: State.BEGAN },
        { state: State.ACTIVE },
        { state: State.ACTIVE, translationX: 400, translationY: 0 },
        { state: State.END, translationX: 400, translationY: 0 },
      ]),
    );
    await fireEvent.press(getByText('적용하기'));
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    expect(lastApply(onApply)[0]).toEqual(
      expect.objectContaining({ furnitureId: 'plant', x: 0.86 }),
    );
  });

  // #767의 회귀 방지 — 이 PR의 핵심 계약이라 반대 케이스를 직접 못박는다.
  it('선택 안 된 가구는 팬·핀치를 받지 않는다 (#768)', async () => {
    const onApply = jest.fn();
    const before = items(['plant']);
    const { getByTestId, getByText } = await render(
      <RoomDecorScreen initialItems={before} onApply={onApply} />,
    );
    await layoutCanvas(getByTestId);

    // 선택하지 않은 가구에는 팬·핀치 핸들러가 아예 조합되지 않는다 — 비활성 팬을
    // Exclusive에 두면 웹에서 탭이 영영 대기하던 것(2026-09-09). 끌거나 집을 수 없다.
    expect(() => getByGestureTestId('item-pan-plant')).toThrow();

    await fireEvent.press(getByText('적용하기'));
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    // 좌표·스케일 모두 처음 그대로 — 포커스 아닌 가구는 꿈쩍도 하지 않는다.
    expect(lastApply(onApply)[0]).toEqual(
      expect.objectContaining({ furnitureId: 'plant', x: before[0].x, y: before[0].y }),
    );
    expect(lastApply(onApply)[0].scale ?? 1).toBe(before[0].scale ?? 1);
  });

  it('scaled furniture drag clamp uses its rendered width', async () => {
    const onApply = jest.fn();
    const scaled = items(['plant']).map((item) => ({ ...item, scale: 2 }));
    const { getByTestId, getByText } = await render(
      <RoomDecorScreen initialItems={scaled} onApply={onApply} />,
    );
    await layoutCanvas(getByTestId);
    // 선택된 가구만 이동·크기 조절을 받는다 (#768).
    await tapItem('plant');

    await act(() =>
      fireGestureHandler(getByGestureTestId('item-pan-plant'), [
        { state: State.BEGAN },
        { state: State.ACTIVE },
        { state: State.ACTIVE, translationX: 400, translationY: 0 },
        { state: State.END, translationX: 400, translationY: 0 },
      ]),
    );
    await fireEvent.press(getByText('적용하기'));
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    // 0.28 기본 폭 × scale 2 = 0.56, 반경 0.28을 제외한 오른쪽 경계.
    expect(lastApply(onApply)[0]).toEqual(
      expect.objectContaining({ furnitureId: 'plant', x: 0.72 }),
    );
  });
});

describe('RoomDecorScreen — 선택 툴바 위치 회피 (#608)', () => {
  const placedAt = (id: string, y: number): PlacedFurniture[] => [
    { furnitureId: id, x: 0.5, y, z: 1 },
  ];
  const toolbarStyle = (getByTestId: (id: string) => { props: Record<string, unknown> }) =>
    StyleSheet.flatten(getByTestId('selection-toolbar').props.style as never) as {
      top?: number;
      bottom?: number;
    };

  it('벽 쪽(상반부) 가구를 선택하면 툴바가 캔버스 하단으로 회피한다', async () => {
    const { getByTestId } = await render(<RoomDecorScreen initialItems={placedAt('plant', 0.3)} />);
    await layoutCanvas(getByTestId);
    await tapItem('plant');

    const style = toolbarStyle(getByTestId);
    expect(style.bottom).toBeDefined();
    expect(style.top).toBeUndefined();
  });

  it('하반부 가구는 상단 자리를 유지하고, 드래그로 벽 쪽에 놓으면 하단으로 옮겨간다', async () => {
    const { getByTestId } = await render(<RoomDecorScreen initialItems={placedAt('plant', 0.7)} />);
    await layoutCanvas(getByTestId);
    await tapItem('plant');
    expect(toolbarStyle(getByTestId).top).toBeDefined();
    expect(toolbarStyle(getByTestId).bottom).toBeUndefined();

    // 중심 0.7×320=224px에서 위로 160px → 64px = y 0.2 (상반부)로 드롭.
    await act(() =>
      fireGestureHandler(getByGestureTestId('item-pan-plant'), [
        { state: State.BEGAN },
        { state: State.ACTIVE },
        { state: State.ACTIVE, translationX: 0, translationY: -160 },
        { state: State.END, translationX: 0, translationY: -160 },
      ]),
    );
    expect(toolbarStyle(getByTestId).bottom).toBeDefined();
    expect(toolbarStyle(getByTestId).top).toBeUndefined();
  });
});

describe('RoomDecorScreen — 뽑기에서 온 NEW 강조 (#630)', () => {
  it('highlightItemIds 아이템이 카탈로그 맨 앞 + NEW 배지로 뜬다', async () => {
    const { getByTestId, queryByTestId, getByLabelText } = await render(
      <RoomDecorScreen initialItems={[]} highlightItemIds={['plant']} />,
    );
    // plant는 소품 탭 — NEW 배지가 붙는다.
    await fireEvent.press(getByLabelText('소품 탭'));
    expect(getByTestId('new-badge-plant')).toBeTruthy();
    // 강조 없는 아이템에는 배지가 없다.
    expect(queryByTestId('new-badge-rug')).toBeNull();
  });
});

describe('RoomDecorScreen — 전체보기 탭', () => {
  it('splits the full catalog into tabs: 가구 default, 소품·벽지 on switch (#488)', async () => {
    const onApply = jest.fn();
    const { getByText, getByLabelText, queryByText, queryByLabelText } = await render(
      <RoomDecorScreen initialItems={[]} onApply={onApply} />,
    );

    // 기본 탭은 가구 — 소품(장식류)·벽지는 아직 안 보인다. (이름 텍스트는
    // 표시하지 않으므로 접근성 라벨로 확인, #487)
    expect(getByLabelText('포근한 침대')).toBeTruthy();
    expect(queryByLabelText('초록 식물')).toBeNull();
    expect(queryByText('발자국 패턴')).toBeNull();

    // 소품 탭: 장식·러그류만.
    await fireEvent.press(getByLabelText('소품 탭'));
    expect(getByLabelText('초록 식물')).toBeTruthy();
    expect(queryByLabelText('포근한 침대')).toBeNull();

    await fireEvent.press(getByLabelText('벽지 탭'));
    expect(queryByLabelText('초록 식물')).toBeNull();
    await fireEvent.press(getByLabelText('발자국 패턴'));
    await fireEvent.press(getByText('적용하기'));
    await waitFor(() => expect(onApply).toHaveBeenCalledWith([], 'paw', null, null, 1));
  });

  it('shows 바닥/배경 tabs only when the catalogue has them', async () => {
    const floors: Wallpaper[] = [
      { id: 'f1', name: '원목 바닥재', price: 100, assetKey: 'items/a/floor.png', color: '#EEE' },
    ];

    const bare = await render(<RoomDecorScreen initialItems={[]} />);
    expect(bare.queryByLabelText('바닥 탭')).toBeNull();
    expect(bare.queryByLabelText('배경 탭')).toBeNull();

    const withFloors = await render(<RoomDecorScreen initialItems={[]} floors={floors} />);
    await fireEvent.press(withFloors.getByLabelText('바닥 탭'));
    expect(withFloors.getByLabelText('원목 바닥재')).toBeTruthy();
  });
});

describe('RoomDecorScreen — 보유중 필터', () => {
  it('hides the shop side of the picker with the 보유중 toggle', async () => {
    const { getByLabelText, queryByLabelText } = await render(
      <RoomDecorScreen initialItems={[]} ownedIds={['bed']} diamondBalance={9999} />,
    );

    // 가구 탭: 보유한 침대 + (미보유) 상점 측이 함께 보인다.
    expect(getByLabelText('포근한 침대')).toBeTruthy();
    // 소품 탭으로 — 미보유 plant는 프리뷰 배치 타일로 보인다 (#501).
    await fireEvent.press(getByLabelText('소품 탭'));
    expect(getByLabelText('초록 식물 미리 배치')).toBeTruthy();

    await fireEvent.press(getByLabelText('보유중만 보기'));
    expect(queryByLabelText('초록 식물')).toBeNull();

    // Toggling back restores the shop side.
    await fireEvent.press(getByLabelText('보유중만 보기'));
    expect(queryByLabelText('초록 식물 미리 배치')).toBeTruthy();
  });

  /**
   * AI 가구 탭 — 사진으로 만든 가구(`photo_furniture`)를 상점 가구와 섞지 않고 따로 모은다.
   * 가진 게 있을 때만 보이고, 가구 탭에는 다시 나오지 않는다.
   */
  describe('AI 가구 탭', () => {
    const AI_ITEM = {
      ...FURNITURE_ITEMS[0],
      id: 'ai-1',
      name: '내가 만든 의자',
      aiGenerated: true,
    };

    it('AI 가구가 있으면 탭이 생기고, 누르면 AI 가구만 보인다', async () => {
      const furniture = [FURNITURE_ITEMS[0], AI_ITEM];
      const { getByLabelText, queryByLabelText } = await render(
        <RoomDecorScreen
          initialItems={[]}
          furniture={furniture}
          ownedIds={[FURNITURE_ITEMS[0].id, 'ai-1']}
        />,
      );
      // 기본 가구 탭에는 AI 가구가 없다.
      expect(getByLabelText(FURNITURE_ITEMS[0].name)).toBeTruthy();
      expect(queryByLabelText('내가 만든 의자')).toBeNull();

      await fireEvent.press(getByLabelText('AI 가구 탭'));
      expect(getByLabelText('내가 만든 의자')).toBeTruthy();
      expect(queryByLabelText(FURNITURE_ITEMS[0].name)).toBeNull();
    });

    it('AI 가구가 없으면 탭이 없다', async () => {
      const { queryByLabelText } = await render(<RoomDecorScreen initialItems={[]} />);
      expect(queryByLabelText('AI 가구 탭')).toBeNull();
    });

    it('AI 탭으로 진입했는데 AI 가구가 없으면 가구 탭을 보여준다', async () => {
      const { getByLabelText } = await render(
        <RoomDecorScreen
          initialItems={[]}
          initialTab="ai"
          furniture={[FURNITURE_ITEMS[0]]}
          ownedIds={[FURNITURE_ITEMS[0].id]}
        />,
      );
      expect(getByLabelText('가구 탭').props.accessibilityState).toMatchObject({ selected: true });
      expect(getByLabelText(FURNITURE_ITEMS[0].name)).toBeTruthy();
    });

    it('스튜디오에서 넘어온 AI 가구는 AI 탭으로 되짚는다', () => {
      expect(decorTabForItem('ai-1', { furniture: [AI_ITEM] })).toBe('ai');
    });
  });

  /**
   * 뽑기에서 넘어오면 하이라이트만으론 부족하다 (#897) — 뽑은 게 안 보이는
   * 탭에 있으면 찾아야 한다.
   */
  describe('뽑은 종류의 탭을 연다 (#897)', () => {
    const CATALOGS = {
      furniture: [
        {
          id: 'bed',
          name: '침대',
          slot: 'bottomLeft' as const,
          category: '가구' as const,
          price: 0,
          assetKey: 'items/a/bed.png',
        },
        {
          id: 'rug',
          name: '러그',
          slot: 'bottomCenter' as const,
          category: '러그' as const,
          price: 0,
          assetKey: 'items/a/rug.png',
        },
      ],
      wallpapers: [
        { id: 'wp1', name: '벽지', price: 0, color: '#fff', assetKey: 'items/a/wp.png' },
      ],
      floors: [{ id: 'fl1', name: '바닥', price: 0, color: '#eee', assetKey: 'items/a/fl.png' }],
      backgrounds: [
        { id: 'bg1', name: '배경', price: 0, color: '#ddd', assetKey: 'items/a/bg.png' },
      ],
    };

    it('아이템 id를 카탈로그로 되짚어 탭을 고른다', () => {
      expect(decorTabForItem('wp1', CATALOGS)).toBe('wallpaper');
      expect(decorTabForItem('fl1', CATALOGS)).toBe('floor');
      expect(decorTabForItem('bg1', CATALOGS)).toBe('background');
      expect(decorTabForItem('bed', CATALOGS)).toBe('furniture');
      // 러그는 '소품' 탭이다 (서버 categoryCode 'floor').
      expect(decorTabForItem('rug', CATALOGS)).toBe('decor');
      // 캐릭터 보상 등 카탈로그에 없는 것.
      expect(decorTabForItem('unknown', CATALOGS)).toBeUndefined();
    });

    it('벽지 2개 + 가구 1개를 뽑으면 벽지 탭', () => {
      expect(dominantDecorTab(['wp1', 'wp1', 'bed'], CATALOGS)).toBe('wallpaper');
    });

    it('동률이면 결과에 먼저 나온 종류가 이긴다', () => {
      expect(dominantDecorTab(['bed', 'wp1'], CATALOGS)).toBe('furniture');
      expect(dominantDecorTab(['wp1', 'bed'], CATALOGS)).toBe('wallpaper');
    });

    it('알아볼 수 있는 게 없으면 탭을 건드리지 않는다', () => {
      expect(dominantDecorTab(['unknown', ''], CATALOGS)).toBeUndefined();
      expect(dominantDecorTab([], CATALOGS)).toBeUndefined();
    });

    it('initialTab을 주면 그 탭이 열린 채로 시작한다', async () => {
      const { getByLabelText } = await render(
        <RoomDecorScreen initialItems={[]} initialTab="wallpaper" {...CATALOGS} />,
      );
      expect(getByLabelText('벽지 탭').props.accessibilityState.selected).toBe(true);
      expect(getByLabelText('가구 탭').props.accessibilityState.selected).toBe(false);
    });

    it('initialTab이 없으면 가구 탭 — 꾸미기를 직접 열었을 때', async () => {
      const { getByLabelText } = await render(<RoomDecorScreen initialItems={[]} {...CATALOGS} />);
      expect(getByLabelText('가구 탭').props.accessibilityState.selected).toBe(true);
    });
  });
});

describe('RoomDecorScreen — 카탈로그 열 수 (#725)', () => {
  /** 그리드에 레이아웃 폭을 쏘고, 타일이 실제로 받은 flexBasis를 돌려준다. */
  const basisAt = async (width: number | null) => {
    const { getAllByTestId } = await render(<RoomDecorScreen initialItems={[]} />);
    if (width != null) {
      // act로 감싸야 setState가 플러시된다 (위 layoutCanvas와 같은 이유).
      await act(async () => {
        fireEvent(getAllByTestId('decor-grid')[0], 'layout', {
          nativeEvent: { layout: { width, height: 400 } },
        });
      });
    }
    // 레이아웃 뒤에는 다시 찾는다 — 상태가 바뀌며 리렌더돼 앞의 인스턴스는 낡는다.
    // 타일은 그리드의 직계 버튼 — 라벨은 보유 여부에 따라 달라져 role로 집는다.
    const tile = within(getAllByTestId('decor-grid')[0]).getAllByRole('button')[0];
    return StyleSheet.flatten(tile.props.style)?.flexBasis;
  };

  it('레이아웃 전에는 기존 4열 퍼센트 그대로 — 폰 첫 프레임이 안 튄다', async () => {
    expect(await basisAt(null)).toBe('22%');
  });

  it('폰 폭이면 4열', async () => {
    // 390 화면에서 패널 여백·패딩을 뺀 326. (326 - 간격 3칸) / 4
    expect(await basisAt(326)).toBeCloseTo((326 - 3 * 8) / 4, 5);
  });

  it('태블릿 폭이면 상한인 8열에서 멈춘다', async () => {
    // 폭만 보면 12열이 들어가지만 MAX_COLUMNS가 8에서 끊는다.
    expect(await basisAt(960)).toBeCloseTo((960 - 7 * 8) / 8, 5);
  });

  it('아주 좁아도 4열 밑으로는 안 내려간다', async () => {
    expect(await basisAt(200)).toBeCloseTo((200 - 3 * 8) / 4, 5);
  });
  it('선택 전 가구의 제스처는 탭뿐 — 비활성 팬을 Exclusive에 두면 웹에서 탭이 영영 대기한다 (2026-09-09)', async () => {
    const ui = await render(
      <RoomDecorScreen initialItems={[{ furnitureId: 'plant', x: 0.5, y: 0.5, z: 1 }]} />,
    );
    await layoutCanvas(ui.getByTestId);
    // 선택 전: 팬 핸들러가 아예 조합되지 않는다. 핀치는 캔버스가 갖는다 (#1713).
    expect(() => getByGestureTestId('item-pan-plant')).toThrow();
    expect(getByGestureTestId('item-tap-plant')).toBeTruthy();
    await tapItem('plant');
    // 선택 후: 이동이 붙는다(크기 조절은 캔버스 핀치·핸들).
    expect(getByGestureTestId('item-pan-plant')).toBeTruthy();
    expect(ui.getByTestId('selection-ring-plant')).toBeTruthy();
  });
});
