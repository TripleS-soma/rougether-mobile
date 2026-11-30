import {
  buildWidgetSummary,
  completeWidgetSummaryItem,
  markWidgetCompletion,
  takeWidgetCompletion,
  loadWidgetLastActive,
  loadWidgetRoomImage,
  loadWidgetSummary,
  loadWidgetTheme,
  saveWidgetLastActive,
  saveWidgetRoomImage,
  saveWidgetSummary,
  saveWidgetTheme,
} from '@/widgets/widget-data';
import type { Routine } from '@/constants/routines';
import { i18n } from '@/i18n';

const r = (id: string, title: string): Routine => ({ id, title, kind: 'routine' });

describe('widget-data (#604)', () => {
  it('오늘 요약 — 완료 수·남은 제목 앞 3개를 계산한다', () => {
    const scheduled = [
      r('1', '기상'),
      r('2', '영양제'),
      r('3', '산책'),
      r('4', '독서'),
      r('5', '회고'),
    ];
    const completions = { '1': ['2026-07-30'], '9': ['2026-07-30'] };
    expect(buildWidgetSummary(scheduled, completions, 7, '2026-07-30')).toEqual({
      done: 1,
      total: 5,
      streak: 7,
      date: '2026-07-30',
      remaining: ['영양제', '산책', '독서'],
      remainingItems: [
        { id: '2', title: '영양제' },
        { id: '3', title: '산책' },
        { id: '4', title: '독서' },
      ],
    });
    // 다른 날짜의 완료 기록은 오늘 완료로 치지 않는다.
    expect(buildWidgetSummary(scheduled, { '1': ['2026-07-29'] }, 0, '2026-07-30').done).toBe(0);
    expect(buildWidgetSummary([], {}, 3, '2026-07-30')).toEqual({
      done: 0,
      total: 0,
      streak: 3,
      date: '2026-07-30',
      remaining: [],
      remainingItems: [],
    });
  });

  it('요약·방 이미지 저장/로드 왕복', async () => {
    const summary = { done: 2, total: 4, streak: 1, remaining: ['산책'] };
    await saveWidgetSummary(summary);
    // 저장 순간의 앱 언어가 찍힌다(#893) — 기본 언어는 한국어.
    expect(await loadWidgetSummary()).toEqual({ ...summary, lang: 'ko' });

    await saveWidgetRoomImage('data:image/png;base64,QUJD');
    expect(await loadWidgetRoomImage()).toBe('data:image/png;base64,QUJD');
  });

  // 위젯 다크모드 (#746) — 앱의 테마 모드가 적용된 실효 스킴을 위젯이 읽는다.
  // 저장값이 없으면 null이라 위젯이 시스템 스킴으로 폴백한다.
  it('실효 테마 저장/로드 왕복 — 미저장은 null(시스템 폴백)', async () => {
    expect(await loadWidgetTheme()).toBeNull();

    await saveWidgetTheme(true);
    expect(await loadWidgetTheme()).toBe('dark');

    await saveWidgetTheme(false);
    expect(await loadWidgetTheme()).toBe('light');
  });

  it('마지막 접속 시각 저장/로드 왕복 — 미저장은 null (#1122)', async () => {
    expect(await loadWidgetLastActive()).toBeNull();
    await saveWidgetLastActive('2026-09-08T03:00:00.000Z');
    expect(await loadWidgetLastActive()).toBe('2026-09-08T03:00:00.000Z');
  });

  // 위젯 문구 언어 (#893) — 앱 언어를 요약에 남기고, 호출측이 명시하면 그 값을 쓴다.
  describe('요약 언어 도장', () => {
    afterEach(async () => {
      await i18n.changeLanguage('ko');
    });

    it('앱이 영어면 lang=en으로 저장된다', async () => {
      await i18n.changeLanguage('en');
      await saveWidgetSummary({ done: 0, total: 1, streak: 0, remaining: ['Read'] });
      expect((await loadWidgetSummary())?.lang).toBe('en');
    });

    it('호출측이 lang을 넘기면 앱 언어보다 우선한다', async () => {
      await i18n.changeLanguage('en');
      await saveWidgetSummary({ done: 0, total: 1, streak: 0, remaining: [], lang: 'ko' });
      expect((await loadWidgetSummary())?.lang).toBe('ko');
    });
  });
});

// 위젯에서 바로 완료 (#1836)
describe('위젯 완료 반영', () => {
  const base = {
    done: 1,
    total: 4,
    streak: 2,
    date: '2026-11-30',
    remaining: ['영양제', '산책', '독서'],
    remainingItems: [
      { id: 'r2', title: '영양제' },
      { id: 't3', title: '산책' },
      { id: 'r4', title: '독서' },
    ],
  };

  it('완료한 줄을 빼고 완료 수를 올린다', () => {
    expect(completeWidgetSummaryItem(base, 't3')).toEqual({
      ...base,
      done: 2,
      remaining: ['영양제', '독서'],
      remainingItems: [
        { id: 'r2', title: '영양제' },
        { id: 'r4', title: '독서' },
      ],
    });
  });

  it('요약에 없는 id는 그대로 — 두 번 눌려도 숫자가 더 오르지 않는다', () => {
    expect(completeWidgetSummaryItem(base, 'r99')).toBe(base);
  });

  it('완료 표시는 한 번만 읽힌다', async () => {
    expect(await takeWidgetCompletion()).toBe(false);
    await markWidgetCompletion('2026-11-30T01:00:00.000Z');
    expect(await takeWidgetCompletion()).toBe(true);
    expect(await takeWidgetCompletion()).toBe(false);
  });
});
