/**
 * 위젯에서 바로 완료 (#1836, 안드로이드) — 위젯의 루틴 줄을 누르면 앱 화면을 띄우지 않고
 * 헤드리스 작업이 완료 요청을 보낸다.
 *
 * **토큰은 갱신하지 않는다.** refresh는 1회용이라 앱 본체와 동시에 회전하면 서버가
 * 재사용으로 보고 회원의 모든 기기 토큰을 폐기한다(#1388). 만료(401)면 실패로 돌려주고,
 * 위젯은 "앱을 열어 완료해 주세요"를 띄운다.
 */
import { apiPost } from '@/api/client';
import { ApiError } from '@/api/http';
import { getAccessToken, loadSession } from '@/api/auth';
import { toServerItemId } from '@/api/adapters/routine-todo';
import { todayIso } from '@/utils/datetime';
import {
  completeWidgetSummaryItem,
  loadWidgetSummary,
  markWidgetCompletion,
  saveWidgetSummary,
} from '@/widgets/widget-data';

/** 위젯 줄의 탭 동작 이름 — 태스크 핸들러가 이 값으로 분기한다. */
export const WIDGET_COMPLETE_ACTION = 'COMPLETE_ITEM';

export type WidgetCompleteResult = 'done' | 'stale' | 'failed';

/** 이미 완료된 항목(다른 기기·앱에서 먼저 완료)은 실패가 아니다. */
const ALREADY_DONE_STATUS = 409;

/**
 * 요약의 한 줄을 완료한다.
 * - `stale`: 요약이 오늘 것이 아니거나 그 줄이 이미 없다 — 요청하지 않고 다시 그리기만.
 * - `failed`: 로그인 정보 없음·토큰 만료·네트워크 실패.
 */
export async function completeWidgetItem(id: string): Promise<WidgetCompleteResult> {
  const today = todayIso();
  const summary = await loadWidgetSummary();
  if (!summary || summary.date !== today) return 'stale';
  if (!summary.remainingItems?.some((item) => item.id === id)) return 'stale';
  const serverId = toServerItemId(id);
  if (!Number.isFinite(serverId)) return 'stale';

  try {
    if (!getAccessToken()) await loadSession();
    if (!getAccessToken()) return 'failed';
    const options = { refreshOnUnauthorized: false, expectedStatuses: [ALREADY_DONE_STATUS] };
    if (id.startsWith('t')) await apiPost(`/todos/${serverId}/complete`, undefined, options);
    else await apiPost(`/routines/${serverId}/logs`, { routineDate: today }, options);
  } catch (err) {
    if (!(err instanceof ApiError && err.status === ALREADY_DONE_STATUS)) return 'failed';
  }

  await saveWidgetSummary(completeWidgetSummaryItem(summary, id));
  await markWidgetCompletion(new Date().toISOString());
  return 'done';
}
