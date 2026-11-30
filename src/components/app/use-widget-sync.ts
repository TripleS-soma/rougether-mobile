import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import type { Routine } from '@/constants/routines';
import { useLanguage } from '@/hooks/use-language';
import { useWidgetPresence } from '@/hooks/use-widget-presence';
import { isScheduledOn } from '@/components/screens/my-room-screen';
import { todayIso } from '@/utils/datetime';
import { refreshWidgets } from '@/widgets/rougether-widgets';
import {
  buildWidgetSummary,
  saveWidgetSummary,
  saveWidgetTheme,
  takeWidgetCompletion,
} from '@/widgets/widget-data';
import { useLatestRef } from '@/hooks/use-stable-value';
import { supportsHomeWidget } from '@/config/features';

/**
 * 홈 위젯 동기화 (앱 셸에서 분리, 리팩토링 4묶음) — 셸의 다른 어떤 상태와도 결합이 없다.
 *
 * - 오늘 요약 (#604 안드, #606 iOS): 완료 토글·루틴 변경·스트릭 갱신이 위젯에 바로
 *   반영되게 요약을 기록하고 재렌더를 민다. 같은 요약이면(직렬화 비교) 쓰지 않는다.
 * - 다크모드 (#746): 앱의 테마 모드가 적용된 실효 스킴을 위젯 저장소에 기록한다. 위젯은
 *   시스템 설정만 볼 수 있어, 앱에서 다크로 바꿔도 위젯이 라이트로 남던 불일치를 없앤다.
 * - 마지막 접속 (#1122): 위젯이 미접속 일수로 표정을 바꾼다.
 * - 언어 (#893): 요약에 앱 언어를 싣는다. 설정에서 언어만 바꿔도 요약을 다시 써서 위젯이
 *   다음 루틴 변경까지 옛 언어로 남지 않게 한다.
 * - 위젯에서 완료 (#1836): 앱이 떠 있는 동안 위젯에서 완료하면 앱의 완료 기록이 옛것으로
 *   남는다. 포그라운드로 돌아올 때 표시를 확인해 `onWidgetCompletion`으로 다시 받게 한다.
 */
export function useWidgetSync({
  resolvedScheme,
  routines,
  completions,
  streak,
  onWidgetCompletion,
}: {
  resolvedScheme: 'light' | 'dark';
  routines: Routine[];
  completions: Record<string, string[]>;
  streak: number;
  /** 위젯에서 완료한 뒤 앱이 돌아왔을 때 — 완료 기록을 다시 받는다. */
  onWidgetCompletion?: () => void;
}) {
  const onWidgetCompletionRef = useLatestRef(onWidgetCompletion);
  useEffect(() => {
    if (!supportsHomeWidget()) return;
    const check = () => {
      void takeWidgetCompletion().then((completed) => {
        if (completed) onWidgetCompletionRef.current?.();
      });
    };
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') check();
    });
    return () => sub.remove();
  }, [onWidgetCompletionRef]);

  useEffect(() => {
    if (!supportsHomeWidget()) return;
    void saveWidgetTheme(resolvedScheme === 'dark').then(refreshWidgets);
  }, [resolvedScheme]);

  useWidgetPresence();

  const { language } = useLanguage();
  const summarySigRef = useRef('');
  useEffect(() => {
    // 홈 위젯이 있는 플랫폼만 — 웹은 제외.
    if (!supportsHomeWidget()) return;
    const today = todayIso();
    const summary = buildWidgetSummary(
      routines.filter((r) => isScheduledOn(r, today)),
      completions,
      streak,
      today,
    );
    summary.lang = language;
    const sig = JSON.stringify(summary);
    if (sig === summarySigRef.current) return;
    summarySigRef.current = sig;
    void saveWidgetSummary(summary).then(refreshWidgets);
  }, [routines, completions, streak, language]);
}
