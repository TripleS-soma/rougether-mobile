import { act, renderHook, waitFor } from '@testing-library/react-native';

import type { ShopCatalogue } from '@/api/adapters';
import { useFriendRoom } from '@/hooks/use-friend-room';
import { jsonRes as res } from '@/test-utils/fetch';
import { createTestQueryClient, queryWrapper } from '@/test-utils/query-wrapper';
import { useMemberRoomPreviews } from '@/hooks/use-member-room-previews';

const CATALOGUE: ShopCatalogue = {
  furniture: [
    { id: '2', name: '침대', slot: 'bottomLeft', category: '가구', price: 0, assetKey: 'items/a/bed.png' }, // prettier-ignore
  ],
  wallpapers: [{ id: '9', name: '벽지', price: 0, assetKey: 'items/a/wp.png', color: '#FFF' }],
  floors: [],
  backgrounds: [],
  ownedIds: [],
};

const realFetch = global.fetch;
afterEach(() => {
  global.fetch = realFetch;
});

describe('useFriendRoom', () => {
  it('loads a member room + day and maps them to app models', async () => {
    const urls: string[] = [];
    global.fetch = jest.fn(async (url: string) => {
      urls.push(url);
      if (url.includes('/room')) {
        return res({
          character: {
            characterId: 1,
            code: 'otter',
            animations: { idle: 'characters/otter/animations/idle.webp' },
          },
          streak: { currentCount: 5 },
          placements: [
            { assetKey: 'items/snowy-christmas-202611/furniture/christmas-tree-animated-v1.webp' },
          ],
          slots: [
            { slotType: 'bottomLeft', userItemId: 777, assetKey: 'items/a/bed.png' },
            { slotType: 'wallpaper', userItemId: 778, assetKey: 'items/a/wp.png' },
          ],
        });
      }
      if (url.includes('/routine-completions')) {
        return res({
          from: '2026-06-25',
          to: '2026-07-08',
          items: [
            { routineDate: '2026-07-08', routineId: 30, originRoutineId: 3, title: '아침 기상' },
            { routineDate: '2026-07-07', routineId: 30, originRoutineId: 3, title: '아침 기상' },
            { routineDate: '2026-07-07', routineId: 31, originRoutineId: 8, title: '독서 30분' },
          ],
        });
      }
      return res({
        date: '2026-07-08',
        routines: [{ id: 30, originRoutineId: 3, title: '아침 기상', completed: true }],
        todos: [{ id: 9, title: '장보기', status: 'PENDING' }],
      });
    }) as unknown as typeof fetch;

    const { result } = await renderHook(() => useFriendRoom(), { wrapper: queryWrapper() });
    await act(async () => {
      await result.current.load(11, 42, CATALOGUE);
    });
    await waitFor(() => expect(result.current.friendRoom.loading).toBe(false));

    expect(urls.some((u) => u.endsWith('/houses/11/members/42/room'))).toBe(true);
    expect(urls.some((u) => u.endsWith('/houses/11/members/42/day'))).toBe(true);
    expect(urls.some((u) => /\/houses\/11\/members\/42\/routine-completions\?from=/.test(u))).toBe(
      true,
    );

    const { friendRoom } = result.current;
    expect(friendRoom.characterId).toBe('otter');
    // A matched code carries its CDN keys to the room as ordered frames
    // (#263) — friend rooms have no poses[], so the legacy set is flattened.
    expect(friendRoom.characterFrames).toEqual(['characters/otter/animations/idle.webp']);
    expect(friendRoom.streakDays).toBe(5);
    // 표면은 슬롯에서, 가구는 placements에서 (#925) — 응답의 positioned 슬롯은 무시된다.
    expect(friendRoom.placement).toEqual({
      wallpaperId: '9',
      floorId: null,
      backgroundId: null,
      placements: [
        expect.objectContaining({
          furnitureId:
            'room-art:items/snowy-christmas-202611/furniture/christmas-tree-animated-v1.webp',
        }),
      ],
    });
    expect(friendRoom.routines).toHaveLength(2);
    expect(friendRoom.routines[0]).toMatchObject({ id: '3', completed: true });
    expect(friendRoom.routines[1]).toMatchObject({ id: 'todo-9', completed: false });
    // 완료 기록은 날짜별 개수로 — 주간 날짜 줄의 점 (#1423).
    expect(friendRoom.doneCounts).toEqual({ '2026-07-08': 1, '2026-07-07': 2 });
    expect(friendRoom.dayLoading).toBe(false);
  });

  it('drops the frames when the character code has no app-side match', async () => {
    global.fetch = jest.fn(async (url: string) => {
      if (url.includes('/room')) {
        return res({
          // A species the app doesn't know: the room falls back to the default
          // character, so the server animations must not ride along.
          character: {
            characterId: 9,
            code: 'dragon',
            animations: { idle: 'characters/dragon/animations/idle.webp' },
          },
        });
      }
      return res({});
    }) as unknown as typeof fetch;

    const { result } = await renderHook(() => useFriendRoom(), { wrapper: queryWrapper() });
    await act(async () => {
      await result.current.load(11, 42, CATALOGUE);
    });
    await waitFor(() => expect(result.current.friendRoom.loading).toBe(false));

    expect(result.current.friendRoom.characterId).toBeUndefined();
    expect(result.current.friendRoom.characterFrames).toBeUndefined();
  });

  it('내 방과 같은 그림을 쓴다 — 마스터 poses가 응답 animations를 이긴다 (#968)', async () => {
    // 친구 방 응답에는 poses[]가 없어 예전엔 무조건 레거시 animations로 떨어졌고,
    // 내 방(마스터 poses)과 **같은 캐릭터가 다른 그림**으로 나왔다.
    global.fetch = jest.fn(async (url: string) => {
      if (url.includes('/room')) {
        return res({
          character: {
            characterId: 7,
            code: 'cat',
            animations: {
              idle: 'characters/cat/animations/idle.webp',
              poseCycle: 'characters/cat/animations/pose-cycle.webp',
            },
          },
        });
      }
      return res({});
    }) as unknown as typeof fetch;

    const masterFrames = { cat: ['characters/pose-a.webp', 'characters/pose-b.webp'] };
    const { result } = await renderHook(() => useFriendRoom(), { wrapper: queryWrapper() });
    await act(async () => {
      await result.current.load(11, 42, CATALOGUE, masterFrames);
    });
    await waitFor(() => expect(result.current.friendRoom.loading).toBe(false));

    expect(result.current.friendRoom.characterFrames).toEqual([
      'characters/pose-a.webp',
      'characters/pose-b.webp',
    ]);
  });

  it('마스터에 그 캐릭터가 없으면 응답 animations로 떨어진다 (#968)', async () => {
    global.fetch = jest.fn(async (url: string) => {
      if (url.includes('/room')) {
        return res({
          character: {
            characterId: 7,
            code: 'cat',
            animations: { idle: 'characters/cat/animations/idle.webp' },
          },
        });
      }
      return res({});
    }) as unknown as typeof fetch;

    const { result } = await renderHook(() => useFriendRoom(), { wrapper: queryWrapper() });
    await act(async () => {
      // 마스터를 못 받은 상태(빈 맵) — 폴백이 살아 있어야 한다.
      await result.current.load(11, 42, CATALOGUE, {});
    });
    await waitFor(() => expect(result.current.friendRoom.loading).toBe(false));

    expect(result.current.friendRoom.characterFrames).toEqual([
      'characters/cat/animations/idle.webp',
    ]);
  });

  it('hides the dots (undefined) when the history endpoint fails', async () => {
    global.fetch = jest.fn(async (url: string) => {
      if (url.includes('/routine-completions')) {
        return { ok: false, status: 500, text: async () => '{}' };
      }
      return res({});
    }) as unknown as typeof fetch;

    const { result } = await renderHook(() => useFriendRoom(), { wrapper: queryWrapper() });
    await act(async () => {
      await result.current.load(11, 42, CATALOGUE);
    });
    await waitFor(() => expect(result.current.friendRoom.loading).toBe(false));

    expect(result.current.friendRoom.doneCounts).toBeUndefined();
  });

  // 방문 실패는 빈 방으로 위장하지 않는다 (#549).
  it('방·루틴·기록 3요청 전멸 시 error, 재시도 성공 시 해제된다 (#549)', async () => {
    let broken = true;
    global.fetch = jest.fn(async (url: string) => {
      if (broken) return { ok: false, status: 500, text: async () => '{}' };
      if (url.includes('/room')) return res({ streak: { currentCount: 2 } });
      return res({});
    }) as unknown as typeof fetch;

    const { result } = await renderHook(() => useFriendRoom(), { wrapper: queryWrapper() });
    await act(async () => {
      await result.current.load(11, 42, CATALOGUE);
    });
    expect(result.current.friendRoom.error).toBe(true);
    expect(result.current.friendRoom.loading).toBe(false);

    broken = false;
    await act(async () => {
      await result.current.load(11, 42, CATALOGUE);
    });
    expect(result.current.friendRoom.error).toBeFalsy();
    expect(result.current.friendRoom.streakDays).toBe(2);
  });

  it('resets to the empty state when the ids are missing (demo houses)', async () => {
    global.fetch = jest.fn() as unknown as typeof fetch;
    const { result } = await renderHook(() => useFriendRoom(), { wrapper: queryWrapper() });
    await act(async () => {
      await result.current.load(undefined, undefined, CATALOGUE);
    });

    expect(global.fetch).not.toHaveBeenCalled();
    expect(result.current.friendRoom).toMatchObject({
      placement: null,
      routines: [],
      loading: false,
    });
  });
});

describe('useFriendRoom — 구성원 방 거미줄 청소 (#831)', () => {
  const setUp = (clean: { ok: boolean; status: number; body: unknown }) => {
    global.fetch = jest.fn(async (url: string) => {
      if (url.includes('/cobweb/clean')) {
        return { ok: clean.ok, status: clean.status, text: async () => JSON.stringify(clean.body) };
      }
      if (url.includes('/room'))
        return res({ slots: [], cobweb: { assetKey: 'items/cobweb.png', cleanable: true } });
      return res({ items: [] });
    }) as unknown as typeof fetch;
  };

  const loaded = async () => {
    const { result } = await renderHook(() => useFriendRoom(), { wrapper: queryWrapper() });
    await act(async () => {
      await result.current.load(1, 2, CATALOGUE);
    });
    await waitFor(() => expect(result.current.friendRoom.cobweb).not.toBeNull());
    return result;
  };

  it('청소 성공 → 받은 코인 수를 돌려주고 거미줄을 걷는다', async () => {
    setUp({ ok: true, status: 200, body: { rewardCurrencyType: 'COIN', rewardAmount: 3 } });
    const result = await loaded();

    let reward: number | null = null;
    await act(async () => {
      reward = await result.current.cleanCobweb(1, 2);
    });

    expect(reward).toBe(3);
    expect(result.current.friendRoom.cobweb).toBeNull();
  });

  /** 보상은 최초 1인에게만 — null이어야 화면이 코인 연출을 안 쏜다 (#830과 같은 계약). */
  it('409(이미 청소됨) → null, 거미줄만 걷는다', async () => {
    setUp({ ok: false, status: 409, body: { code: 'ROOM_COBWEB_NOT_ACTIVE' } });
    const result = await loaded();

    let reward: number | null = 999;
    await act(async () => {
      reward = await result.current.cleanCobweb(1, 2);
    });

    expect(reward).toBeNull();
    expect(result.current.friendRoom.cobweb).toBeNull();
  });

  it('그 밖의 실패는 throw — 호출부가 실패 문구를 띄운다', async () => {
    setUp({ ok: false, status: 500, body: {} });
    const result = await loaded();

    await expect(result.current.cleanCobweb(1, 2)).rejects.toBeTruthy();
    expect(result.current.friendRoom.cobweb).not.toBeNull();
  });

  it('selectDate는 그날 day만 다시 받고, 늦게 온 이전 선택은 버린다 (#1423)', async () => {
    const dayUrls: string[] = [];
    let slow: ((v: unknown) => void) | null = null;
    global.fetch = jest.fn(async (url: string) => {
      if (url.includes('/day')) {
        dayUrls.push(url);
        if (url.includes('date=2026-07-01')) {
          await new Promise((r) => {
            slow = r;
          });
          return res({
            routines: [{ id: 1, originRoutineId: 1, title: '늦은 응답', completed: true }],
          });
        }
        if (url.includes('date=2026-07-02')) {
          return res({
            routines: [{ id: 2, originRoutineId: 2, title: '독서 30분', completed: false }],
          });
        }
      }
      return res({});
    }) as unknown as typeof fetch;

    const { result } = await renderHook(() => useFriendRoom(), { wrapper: queryWrapper() });
    await act(async () => {
      await result.current.load(11, 42, CATALOGUE);
    });
    let first: Promise<void> = Promise.resolve();
    await act(async () => {
      first = result.current.selectDate('2026-07-01');
    });
    expect(result.current.friendRoom.selectedDate).toBe('2026-07-01');
    expect(result.current.friendRoom.dayLoading).toBe(true);
    await act(async () => {
      await result.current.selectDate('2026-07-02');
    });
    await act(async () => {
      (slow as unknown as (v: unknown) => void)?.(null);
      await first;
    });
    expect(result.current.friendRoom.selectedDate).toBe('2026-07-02');
    expect(result.current.friendRoom.routines.map((r) => r.title)).toEqual(['독서 30분']);
    expect(result.current.friendRoom.dayLoading).toBe(false);
    expect(dayUrls.some((u) => u.endsWith('/houses/11/members/42/day?date=2026-07-02'))).toBe(true);
  });
});

describe('구성원 방 응답 공유 (성능 장부 N5)', () => {
  const roomCalls = () =>
    (global.fetch as jest.Mock).mock.calls.filter(([u]) => /\/members\/42\/room$/.test(String(u)))
      .length;
  const world = () => {
    global.fetch = jest.fn(async (url: string) => {
      if (url.endsWith('/members/42/room')) return res({ slots: [], placements: [] });
      return res({ items: [] });
    }) as unknown as typeof fetch;
  };

  it('좌석 미리보기 직후 친구 방에 들어가면 방을 다시 받지 않는다', async () => {
    world();
    const client = createTestQueryClient();
    const wrapper = queryWrapper(client);
    const previews = await renderHook(() => useMemberRoomPreviews(), { wrapper });
    const friend = await renderHook(() => useFriendRoom(), { wrapper });
    await act(async () => {
      await previews.result.current.load(11, [42], { furniture: [], wallpapers: [], floors: [], backgrounds: [], ownedIds: [] }); // prettier-ignore
    });
    expect(roomCalls()).toBe(1);
    await act(async () => {
      await friend.result.current.load(11, 42);
    });
    expect(roomCalls()).toBe(1);
  });

  it('거미줄을 치우면 다음 방문은 방을 다시 받는다', async () => {
    world();
    const client = createTestQueryClient();
    const wrapper = queryWrapper(client);
    const friend = await renderHook(() => useFriendRoom(), { wrapper });
    await act(async () => {
      await friend.result.current.load(11, 42);
    });
    (global.fetch as jest.Mock).mockImplementation(async (url: string) =>
      url.includes('/cobweb')
        ? res({ rewardAmount: 3 })
        : res({ slots: [], placements: [], items: [] }),
    );
    await act(async () => {
      await friend.result.current.cleanCobweb(11, 42);
    });
    await act(async () => {
      await friend.result.current.load(11, 42);
    });
    expect(roomCalls()).toBe(2);
  });
});

describe('스와이프 이웃 미리 받기 (#1635)', () => {
  const dayCalls = () =>
    (global.fetch as jest.Mock).mock.calls.filter(([u]) => /\/members\/43\/day$/.test(String(u)))
      .length;
  const world = () => {
    global.fetch = jest.fn(async (url: string) => {
      if (url.endsWith('/room')) return res({ slots: [], placements: [] });
      if (url.includes('/routine-completions')) return res({ items: [] });
      return res({
        date: '2026-07-08',
        routines: [{ id: 50, originRoutineId: 5, title: '물 한 잔', completed: false }],
        todos: [],
      });
    }) as unknown as typeof fetch;
  };

  /** 렌더마다 loading 값을 남긴다 — 중간에 스피너 단계를 거쳤는지 보려면 모든 렌더를 봐야 한다. */
  const track = async () => {
    const seen: boolean[] = [];
    const hook = await renderHook(
      () => {
        const r = useFriendRoom();
        seen.push(r.friendRoom.loading);
        return r;
      },
      { wrapper: queryWrapper() },
    );
    return { ...hook, seen };
  };

  it('미리 받은 친구로 넘기면 로딩 없이 바로 목록이 채워지고, 다시 받지 않는다', async () => {
    world();
    const { result, seen } = await track();
    await act(async () => {
      result.current.prefetch(11, 43);
    });
    await waitFor(() => expect(dayCalls()).toBe(1));
    seen.length = 0;
    await act(async () => {
      await result.current.load(11, 43);
    });
    // 빈 방 + 스피너 단계를 한 번도 거치지 않는다.
    expect(seen).not.toContain(true);
    expect(result.current.friendRoom.routines.map((r) => r.title)).toEqual(['물 한 잔']);
    // 신선한 캐시면 fetchQuery가 그대로 돌려준다 — 오늘 목록을 다시 받지 않는다.
    expect(dayCalls()).toBe(1);
  });

  it('캐시가 없으면 평소처럼 로딩을 거친다', async () => {
    world();
    // 응답을 한 틱 늦춰야 로딩 렌더가 따로 커밋된다(같은 틱이면 React가 합친다).
    const inner = global.fetch as jest.Mock;
    global.fetch = jest.fn(
      (url: string) => new Promise((r) => setTimeout(() => r(inner(url)), 5)),
    ) as unknown as typeof fetch;
    const { result } = await track();
    let pending: Promise<void> = Promise.resolve();
    await act(async () => {
      pending = result.current.load(11, 43);
    });
    // 응답 전: 빈 목록 + 로딩(화면은 스켈레톤 행을 그린다).
    expect(result.current.friendRoom.loading).toBe(true);
    await act(async () => {
      await pending;
    });
    expect(result.current.friendRoom.loading).toBe(false);
  });
});
