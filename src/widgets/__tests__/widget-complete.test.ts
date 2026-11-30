import { ApiError } from '@/api/http';
import { completeWidgetItem } from '@/widgets/widget-complete';
import { loadWidgetSummary, saveWidgetSummary, takeWidgetCompletion } from '@/widgets/widget-data';

const mockApiPost = jest.fn();
const mockGetAccessToken = jest.fn();
const mockLoadSession = jest.fn();

jest.mock('@/api/client', () => ({
  apiPost: (...args: unknown[]) => mockApiPost(...args),
}));
jest.mock('@/api/auth', () => ({
  getAccessToken: () => mockGetAccessToken(),
  loadSession: () => mockLoadSession(),
}));
jest.mock('@/utils/datetime', () => ({ todayIso: () => '2026-11-30' }));

const summary = {
  done: 1,
  total: 3,
  streak: 0,
  date: '2026-11-30',
  remaining: ['영양제', '산책'],
  remainingItems: [
    { id: 'r12', title: '영양제' },
    { id: 't7', title: '산책' },
  ],
};

describe('위젯에서 바로 완료 (#1836)', () => {
  beforeEach(async () => {
    mockApiPost.mockReset().mockResolvedValue({});
    mockGetAccessToken.mockReset().mockReturnValue('token');
    mockLoadSession.mockReset().mockResolvedValue(null);
    await saveWidgetSummary(summary);
    await takeWidgetCompletion();
  });

  it('루틴은 오늘 날짜로 완료 기록을 보내고, 토큰은 갱신하지 않는다', async () => {
    expect(await completeWidgetItem('r12')).toBe('done');
    expect(mockApiPost).toHaveBeenCalledWith(
      '/routines/12/logs',
      { routineDate: '2026-11-30' },
      expect.objectContaining({ refreshOnUnauthorized: false }),
    );
    const saved = await loadWidgetSummary();
    expect(saved?.done).toBe(2);
    expect(saved?.remaining).toEqual(['산책']);
    expect(await takeWidgetCompletion()).toBe(true);
  });

  it('할 일은 할 일 완료 경로로 보낸다', async () => {
    expect(await completeWidgetItem('t7')).toBe('done');
    expect(mockApiPost).toHaveBeenCalledWith(
      '/todos/7/complete',
      undefined,
      expect.objectContaining({ refreshOnUnauthorized: false }),
    );
  });

  it('이미 완료된 항목(409)은 완료로 본다', async () => {
    mockApiPost.mockRejectedValue(new ApiError(409, 'POST', '/routines/12/logs'));
    expect(await completeWidgetItem('r12')).toBe('done');
    expect((await loadWidgetSummary())?.done).toBe(2);
  });

  it('토큰 만료(401)면 실패 — 요약은 그대로, 완료 표시도 남기지 않는다', async () => {
    mockApiPost.mockRejectedValue(new ApiError(401, 'POST', '/routines/12/logs'));
    expect(await completeWidgetItem('r12')).toBe('failed');
    expect((await loadWidgetSummary())?.done).toBe(1);
    expect(await takeWidgetCompletion()).toBe(false);
  });

  it('로그인 정보가 없으면 저장된 세션을 읽어 보고, 그래도 없으면 요청하지 않는다', async () => {
    mockGetAccessToken.mockReturnValue(null);
    expect(await completeWidgetItem('r12')).toBe('failed');
    expect(mockLoadSession).toHaveBeenCalled();
    expect(mockApiPost).not.toHaveBeenCalled();
  });

  it('어제 요약이면 요청하지 않는다', async () => {
    await saveWidgetSummary({ ...summary, date: '2026-11-29' });
    expect(await completeWidgetItem('r12')).toBe('stale');
    expect(mockApiPost).not.toHaveBeenCalled();
  });

  it('요약에 없는 줄이면 요청하지 않는다', async () => {
    expect(await completeWidgetItem('r99')).toBe('stale');
    expect(mockApiPost).not.toHaveBeenCalled();
  });
});
