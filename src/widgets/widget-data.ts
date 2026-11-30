/**
 * 홈 위젯 데이터 계층 (#604 안드, #606 iOS) — 앱이 오늘 요약·방 캡처를
 * 기록하면 안드는 위젯 태스크가 AsyncStorage에서, iOS는 SwiftUI 위젯이
 * App Group UserDefaults에서 읽어 렌더한다. 위젯은 앱 프로세스를 못
 * 띄우므로 "앱이 쓰고 위젯이 읽는" 단방향이 전부다.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

import type { Routine } from '@/constants/routines';
import { currentWidgetLanguage } from '@/widgets/widget-copy';

const SUMMARY_KEY = 'rougether.widget.summary.v1';
const ROOM_IMAGE_KEY = 'rougether.widget.room-image.v1';
/** 실효 라이트/다크 (#746) — 앱의 테마 모드 설정이 반영된 최종 값. */
const THEME_KEY = 'rougether.widget.theme.v1';
/** 마지막 실제 접속(포그라운드) 시각 ISO (#1122) — 위젯이 미접속 일수를 센다. */
const LAST_ACTIVE_KEY = 'rougether.widget.last-active.v1';
/** 위젯에서 완료한 시각 ISO (#1836) — 떠 있던 앱이 돌아올 때 이 표시를 보고 다시 받는다. */
const WIDGET_COMPLETED_KEY = 'rougether.widget.completed-at.v1';

/** iOS 위젯 App Group (#606) — SwiftUI 위젯이 이 suite의 UserDefaults를 읽는다. */
const IOS_APP_GROUP = 'group.com.triples.rougether';
/** App Group UserDefaults 키 — targets/widgets/index.swift와 계약. */
const IOS_SUMMARY_KEY = 'summary';
const IOS_ROOM_IMAGE_KEY = 'roomImage';
const IOS_THEME_KEY = 'theme';
/** iOS 위젯은 아직 안 읽는다(#1122 iOS는 네이티브 윈도우) — 미리 미러만 해 둔다. */
const IOS_LAST_ACTIVE_KEY = 'lastActive';

/**
 * iOS 미러 기록 (#606) — 저장은 AsyncStorage(안드 태스크 핸들러·테스트의 단일
 * 출처)에 하고, iOS에서만 App Group에 복사한 뒤 위젯 타임라인을 리로드한다.
 * 네이티브 전용 모듈이라 lazy require (push-token.ts 계약) — 미빌드 기기·웹은
 * 조용히 no-op.
 */
function mirrorToIosWidgets(key: string, value: string) {
  if (Platform.OS !== 'ios') return;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const targets = require('@bacons/apple-targets') as typeof import('@bacons/apple-targets');
    const { ExtensionStorage } = targets;
    new ExtensionStorage(IOS_APP_GROUP).set(key, value);
    ExtensionStorage.reloadWidget();
  } catch {
    // 위젯은 부가 표면 — 구버전 빌드에 OTA가 먼저 닿아도 앱은 멀쩡해야 한다.
  }
}

/**
 * iOS App Group에서 값 자체를 제거한다 (#922) — mirrorToIosWidgets의 반대편.
 * 빈 문자열로 덮어도 위젯은 플레이스홀더로 떨어지지만, 남의 계정 데이터를
 * 지우는 자리에서 "빈 값으로 덮기"와 "지우기"는 같지 않다.
 */
function removeFromIosWidgets(key: string) {
  if (Platform.OS !== 'ios') return;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const targets = require('@bacons/apple-targets') as typeof import('@bacons/apple-targets');
    const { ExtensionStorage } = targets;
    new ExtensionStorage(IOS_APP_GROUP).remove(key);
    ExtensionStorage.reloadWidget();
  } catch {
    // 위젯은 부가 표면 — 미빌드 기기·웹은 조용히 no-op.
  }
}

/**
 * 탈퇴 시 위젯 표면을 비운다 (#922).
 *
 * AsyncStorage만 지우면 **iOS 홈 화면 위젯에는 이전 계정의 방 이미지가 그대로
 * 남는다** — SwiftUI 위젯이 읽는 곳은 App Group UserDefaults이지 AsyncStorage가
 * 아니기 때문이다(mirrorToIosWidgets 참조). 두 곳을 같이 비워야 실제로 사라진다.
 */
export async function clearWidgetData(): Promise<void> {
  try {
    await AsyncStorage.multiRemove([
      SUMMARY_KEY,
      ROOM_IMAGE_KEY,
      THEME_KEY,
      LAST_ACTIVE_KEY,
      WIDGET_COMPLETED_KEY,
    ]);
  } catch {
    // App Group 정리는 그대로 시도한다 — 눈에 보이는 쪽이 그쪽이다.
  }
  removeFromIosWidgets(IOS_SUMMARY_KEY);
  removeFromIosWidgets(IOS_ROOM_IMAGE_KEY);
  removeFromIosWidgets(IOS_THEME_KEY);
  removeFromIosWidgets(IOS_LAST_ACTIVE_KEY);
}

export type WidgetSummaryItem = { id: string; title: string };

export type WidgetSummary = {
  done: number;
  total: number;
  streak: number;
  /** 미완료 루틴 제목 앞 3개 — 오늘 리스트 위젯의 행. */
  remaining: string[];
  /**
   * `remaining`과 같은 줄의 앱 id("r12"·"t12", #1836) — 위젯에서 바로 완료할 때 쓴다.
   * iOS 위젯(Swift)은 아직 읽지 않는다. 구버전 저장값엔 없다 → 줄을 눌러도 앱만 열린다.
   */
  remainingItems?: WidgetSummaryItem[];
  /** 요약이 가리키는 날짜(기기 로컬 "YYYY-MM-DD", #1122) — 자정이 지난 요약으로 "다 했다"고 우기지 않게. 구버전 저장값엔 없다. */
  date?: string;
  /**
   * 저장 시점의 앱 언어('ko'|'en', #893) — 위젯이 이 언어로 문구를 고른다. 안드로이드는
   * 태스크 핸들러가, iOS는 App Group에 미러된 같은 JSON을 Swift가 읽는다(모르는 키는
   * Decodable이 무시하므로 구버전 위젯 영향 없음). 구버전 저장값엔 없다 → 한국어.
   */
  lang?: string;
};

/**
 * 오늘 요약 계산 — 나의 방 방탭과 같은 집계(그날 예정 항목 기준). 예정
 * 판정(isScheduledOn)은 호출측에서 걸러 넘긴다(스케줄 규칙의 단일 출처는
 * my-room-screen).
 */
export function buildWidgetSummary(
  scheduled: Routine[],
  completions: Record<string, string[]>,
  streak: number,
  todayIso: string,
): WidgetSummary {
  const isDone = (r: Routine) => (completions[r.id] ?? []).includes(todayIso);
  const remaining = scheduled.filter((r) => !isDone(r)).slice(0, 3);
  return {
    done: scheduled.filter(isDone).length,
    total: scheduled.length,
    streak,
    date: todayIso,
    remaining: remaining.map((r) => r.title),
    remainingItems: remaining.map((r) => ({ id: r.id, title: r.title })),
  };
}

/**
 * 위젯에서 한 줄을 완료한 뒤의 요약 (#1836) — 그 줄을 빼고 완료 수를 올린다. 앱이 다음에
 * 켜지면 서버 값으로 요약을 다시 쓰므로, 여기서는 눈에 보이는 숫자만 맞춘다.
 * 요약에 없는 id면 그대로 돌려준다(두 번 눌림).
 */
export function completeWidgetSummaryItem(summary: WidgetSummary, id: string): WidgetSummary {
  const items = summary.remainingItems ?? [];
  if (!items.some((item) => item.id === id)) return summary;
  const left = items.filter((item) => item.id !== id);
  return {
    ...summary,
    done: Math.min(summary.total, summary.done + 1),
    remaining: left.map((item) => item.title),
    remainingItems: left,
  };
}

export async function saveWidgetSummary(summary: WidgetSummary): Promise<void> {
  // 언어는 저장 순간의 앱 언어로 찍는다(#893) — 호출측이 명시하면 그 값을 존중.
  const stamped: WidgetSummary = { ...summary, lang: summary.lang ?? currentWidgetLanguage() };
  const json = JSON.stringify(stamped);
  try {
    await AsyncStorage.setItem(SUMMARY_KEY, json);
  } catch {
    // 위젯은 부가 표면 — 저장 실패는 다음 갱신으로 수렴한다.
  }
  mirrorToIosWidgets(IOS_SUMMARY_KEY, json);
}

export async function loadWidgetSummary(): Promise<WidgetSummary | null> {
  try {
    const raw = await AsyncStorage.getItem(SUMMARY_KEY);
    return raw ? (JSON.parse(raw) as WidgetSummary) : null;
  } catch {
    return null;
  }
}

/** 방 캡처(data URI PNG) — 내 방 위젯의 배경. 방이 바뀔 때만 갱신된다. */
export async function saveWidgetRoomImage(dataUri: string): Promise<void> {
  try {
    await AsyncStorage.setItem(ROOM_IMAGE_KEY, dataUri);
  } catch {
    // ignore — 위젯은 캡처 전 폴백(빈 방 문구)을 그린다.
  }
  mirrorToIosWidgets(IOS_ROOM_IMAGE_KEY, dataUri);
}

/**
 * 실효 테마 기록 (#746) — 앱의 테마 모드('system'|'light'|'dark')가 적용된
 * 최종 스킴. 위젯은 시스템 설정만 볼 수 있어, 앱에서 다크로 바꿔도 위젯이
 * 라이트로 남던 불일치를 없앤다. 값이 없으면 위젯은 시스템 스킴으로 폴백.
 */
export async function saveWidgetTheme(dark: boolean): Promise<void> {
  const value = dark ? 'dark' : 'light';
  try {
    await AsyncStorage.setItem(THEME_KEY, value);
  } catch {
    // ignore — 위젯이 시스템 스킴으로 폴백한다.
  }
  mirrorToIosWidgets(IOS_THEME_KEY, value);
}

/** 저장된 실효 테마 — 없으면 null(위젯이 시스템 스킴으로 폴백). */
export async function loadWidgetTheme(): Promise<'light' | 'dark' | null> {
  try {
    const raw = await AsyncStorage.getItem(THEME_KEY);
    return raw === 'dark' || raw === 'light' ? raw : null;
  } catch {
    return null;
  }
}

export async function loadWidgetRoomImage(): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(ROOM_IMAGE_KEY);
  } catch {
    return null;
  }
}

/** 마지막 실제 접속 시각 (#1122) — 앱이 포그라운드가 될 때마다 기록한다. */
export async function saveWidgetLastActive(iso: string): Promise<void> {
  try {
    await AsyncStorage.setItem(LAST_ACTIVE_KEY, iso);
  } catch {
    // 위젯은 부가 표면 — 다음 포그라운드에 다시 기록된다.
  }
  mirrorToIosWidgets(IOS_LAST_ACTIVE_KEY, iso);
}

export async function loadWidgetLastActive(): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(LAST_ACTIVE_KEY);
  } catch {
    return null;
  }
}

/** 위젯에서 완료했다는 표시 (#1836) — 앱이 포그라운드로 올 때 읽고 지운다. */
export async function markWidgetCompletion(at: string): Promise<void> {
  try {
    await AsyncStorage.setItem(WIDGET_COMPLETED_KEY, at);
  } catch {
    // 표시가 없어도 앱을 새로 켜면 서버 값으로 맞는다.
  }
}

/** 표시가 있으면 지우고 true — 앱이 완료 기록을 다시 받아야 한다는 뜻. */
export async function takeWidgetCompletion(): Promise<boolean> {
  try {
    const at = await AsyncStorage.getItem(WIDGET_COMPLETED_KEY);
    if (!at) return false;
    await AsyncStorage.removeItem(WIDGET_COMPLETED_KEY);
    return true;
  } catch {
    return false;
  }
}
