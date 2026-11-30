'use no memo';
// React Compiler 제외 (#604 후속) — 위젯 트리는 React 렌더러 없이
// 라이브러리가 함수 호출로 평가한다. 컴파일러가 주입하는 useMemoCache가
// 널 디스패처에서 터져 위젯이 투명하게 비던 버그의 수정.

/**
 * 안드로이드 홈 위젯 2종 (#604, 시안 B·D) — RemoteViews 위에서 도는
 * react-native-android-widget 트리라 앱 컴포넌트·훅을 쓸 수 없다.
 * 색은 cozy 토큰 실값(Themes/DarkThemes)을 직접 읽고, 폰트는 시스템,
 * 배치는 FlexWidget 플렉스만 사용한다(절대배치 없음 — 내 방 위젯의
 * 진행 필은 이미지 아래 바 행으로 배치).
 */
import React from 'react';
import { Appearance } from 'react-native';
import {
  FlexWidget,
  ImageWidget,
  requestWidgetUpdate,
  TextWidget,
  type WidgetTaskHandlerProps,
} from 'react-native-android-widget';

import { DarkThemes, Themes } from '@/constants/theme';
import { WIDGET_OPEN_URL } from '@/lib/app-open';
import { todayIso } from '@/utils/datetime';
import { completeWidgetItem, WIDGET_COMPLETE_ACTION } from '@/widgets/widget-complete';
import { widgetCopy, type WidgetCopyKey } from '@/widgets/widget-copy';
import {
  loadWidgetLastActive,
  loadWidgetRoomImage,
  loadWidgetSummary,
  loadWidgetTheme,
  type WidgetSummary,
} from '@/widgets/widget-data';
import { resolveWidgetMood, WIDGET_FACE_IMAGES, type WidgetMood } from '@/widgets/widget-mood';

const EMPTY_SUMMARY: WidgetSummary = { done: 0, total: 0, streak: 0, remaining: [] };
const NEUTRAL_MOOD: WidgetMood = { face: 'neutral' };

/** 캐릭터 얼굴 (#1122) — 헤더 왼쪽 🐾 자리. 아이콘 아트라 모서리를 둥글려 칩처럼. */
function FaceWidget({ mood, size }: { mood: WidgetMood; size: number }) {
  return (
    <ImageWidget
      image={WIDGET_FACE_IMAGES[mood.face]}
      imageWidth={size}
      imageHeight={size}
      radius={Math.round(size * 0.3)}
    />
  );
}

/**
 * 위젯 껍데기 모서리 반경 (#746). 방 캡처는 껍데기에 딱 붙어(패딩 0) 그려지므로
 * **같은 값**을 써야 둥근 느낌이 어긋나지 않는다 — 껍데기가 RemoteViews라
 * 자식을 클립하지 않아, 이미지가 스스로 같은 반경으로 깎여야 한다.
 * iOS는 시스템 반경을 따르는 ContainerRelativeShape로 같은 결과를 낸다.
 */
const WIDGET_RADIUS = 20;

type Palette = (typeof Themes)['cozy'];

const palette = (dark: boolean): Palette => (dark ? DarkThemes.cozy : Themes.cozy);

/**
 * 시안 B — 오늘 리스트 (2×2, #688): 진행 바 + 남은 루틴 제목. 좁은 셀에
 * 맞춘 컴팩트 헤더(라벨 생략)이고, 제목은 flex:1 폭 제약 위에서 truncate가
 * 실제로 동작한다(제약 없이는 긴 제목이 레이아웃을 밀어냈다).
 */
export function TodayListWidget({
  summary,
  dark,
  mood = NEUTRAL_MOOD,
  notice,
}: {
  summary: WidgetSummary;
  dark: boolean;
  /** 표정·문구 (#1122) — 태스크 핸들러가 지금 시각으로 계산해 넘긴다. */
  mood?: WidgetMood;
  /** 위젯 완료 실패 안내 (#1836) — 표정 문구 자리에 한 번 띄운다. */
  notice?: string;
}) {
  const t = palette(dark);
  const progress = summary.total > 0 ? summary.done / summary.total : 0;
  const allDone = summary.total > 0 && summary.remaining.length === 0;
  // 표정 문구의 색 — 걱정·슬픔은 눈에 띄게, 기쁨은 브랜드색.
  const moodColor =
    mood.face === 'worried' || mood.face === 'sad' || mood.face === 'crying'
      ? t.warningText
      : t.primaryText;
  // 안내가 있으면 표정 문구보다 먼저 — 방금 누른 것에 대한 답이다.
  const headline = notice ?? mood.message;
  const headlineColor = notice ? t.warningText : moodColor;
  return (
    <FlexWidget
      clickAction="OPEN_URI"
      clickActionData={{ uri: WIDGET_OPEN_URL }}
      style={{
        height: 'match_parent',
        width: 'match_parent',
        backgroundColor: t.surface as `#${string}`,
        borderRadius: WIDGET_RADIUS,
        padding: 11,
        flexDirection: 'column',
      }}>
      <FlexWidget style={{ flexDirection: 'row', alignItems: 'center', width: 'match_parent' }}>
        <FaceWidget mood={mood} size={20} />
        <FlexWidget style={{ flex: 1 }} />
        {summary.streak > 0 ? (
          <TextWidget
            text={`🔥${summary.streak}  `}
            style={{ fontSize: 13, fontWeight: '700', color: t.warningText as `#${string}` }}
          />
        ) : null}
        <TextWidget
          text={`${summary.done}/${summary.total}`}
          style={{ fontSize: 15, fontWeight: '700', color: t.primaryText as `#${string}` }}
        />
      </FlexWidget>
      <FlexWidget style={{ height: 6 }} />
      {/* 진행 바 — flex 비율로 채운다(퍼센트 폭 미지원). */}
      <FlexWidget
        style={{
          flexDirection: 'row',
          width: 'match_parent',
          height: 6,
          backgroundColor: t.surfaceMuted as `#${string}`,
          borderRadius: 99,
        }}>
        <FlexWidget
          style={{
            flex: Math.round(progress * 100),
            height: 6,
            backgroundColor: t.primary as `#${string}`,
            borderRadius: 99,
          }}
        />
        <FlexWidget style={{ flex: Math.round((1 - progress) * 100), height: 6 }} />
      </FlexWidget>
      <FlexWidget style={{ height: 4 }} />
      {/* 표정 문구 (#1122) — 다 한 날은 축하 한 줄이 목록을 대신하고, 걱정·미접속은
          목록 위에 한 줄 얹는다. 평소(neutral)엔 없다. */}
      {headline && !allDone ? (
        <TextWidget
          text={headline}
          truncate="END"
          maxLines={1}
          style={{ fontSize: 13, fontWeight: '700', color: headlineColor as `#${string}` }}
        />
      ) : null}
      {summary.total === 0 ? (
        <TextWidget
          text={widgetCopy(summary.lang, 'emptyToday')}
          truncate="END"
          maxLines={2}
          style={{ fontSize: 14, color: t.textMuted as `#${string}` }}
        />
      ) : allDone ? (
        // 다 한 날에도 미접속(슬픔·울음)이 우선이면 그 문구가 오므로 색도 mood를 따른다.
        <TextWidget
          text={mood.message ?? widgetCopy(summary.lang, 'allDone')}
          truncate="END"
          maxLines={2}
          style={{ fontSize: 14, fontWeight: '700', color: moodColor as `#${string}` }}
        />
      ) : (
        <FlexWidget style={{ flexDirection: 'column', width: 'match_parent' }}>
          {summary.remaining.map((title, i) => {
            // 줄을 누르면 바로 완료 (#1836). id가 없는 구버전 요약은 껍데기의 "앱 열기"를 따른다.
            const item = summary.remainingItems?.[i];
            const click = item
              ? { clickAction: WIDGET_COMPLETE_ACTION, clickActionData: { id: item.id } }
              : {};
            return (
              <FlexWidget
                key={`r-${i}`}
                {...click}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  paddingVertical: 3,
                  width: 'match_parent',
                }}>
                <TextWidget
                  text="○ "
                  style={{ fontSize: 14, color: t.textDisabled as `#${string}` }}
                />
                <FlexWidget style={{ flex: 1 }}>
                  <TextWidget
                    text={title}
                    truncate="END"
                    maxLines={1}
                    style={{ fontSize: 14, color: t.text as `#${string}`, width: 'match_parent' }}
                  />
                </FlexWidget>
              </FlexWidget>
            );
          })}
          {summary.total - summary.done > summary.remaining.length ? (
            <TextWidget
              text={widgetCopy(summary.lang, 'more', {
                count: summary.total - summary.done - summary.remaining.length,
              })}
              style={{ fontSize: 12, color: t.textMuted as `#${string}`, paddingTop: 2 }}
            />
          ) : null}
        </FlexWidget>
      )}
    </FlexWidget>
  );
}

/** 시안 D — 내 방 (정방형): 방 캡처 + 아래 진행 바 행. */
export function MyRoomWidget({
  summary,
  roomImage,
  dark,
  mood = NEUTRAL_MOOD,
}: {
  summary: WidgetSummary;
  roomImage: string | null;
  dark: boolean;
  mood?: WidgetMood;
}) {
  const t = palette(dark);
  return (
    <FlexWidget
      clickAction="OPEN_URI"
      clickActionData={{ uri: WIDGET_OPEN_URL }}
      style={{
        height: 'match_parent',
        width: 'match_parent',
        backgroundColor: t.surface as `#${string}`,
        borderRadius: WIDGET_RADIUS,
        flexDirection: 'column',
      }}>
      {roomImage ? (
        <FlexWidget
          style={{
            flex: 1,
            width: 'match_parent',
            alignItems: 'center',
            justifyContent: 'center',
            // 캡처가 칸 비율과 안 맞아 레터박스가 생겨도 하단 바와 같은 색이
            // 되게 (#778) — 배경을 비워 두면 그 자리가 검게 보인다.
            backgroundColor: t.surface as `#${string}`,
            borderRadius: WIDGET_RADIUS,
          }}>
          <ImageWidget
            image={roomImage as `data:image${string}`}
            imageWidth={512}
            imageHeight={512}
            style={{ width: 'match_parent', height: 'match_parent' }}
            radius={WIDGET_RADIUS}
          />
        </FlexWidget>
      ) : (
        <FlexWidget
          style={{
            flex: 1,
            width: 'match_parent',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: t.surfaceMuted as `#${string}`,
            borderRadius: WIDGET_RADIUS,
          }}>
          <TextWidget text="🐾" style={{ fontSize: 28 }} />
          <TextWidget
            text={widgetCopy(summary.lang, 'roomEmpty')}
            style={{ fontSize: 13, color: t.textMuted as `#${string}`, paddingTop: 4 }}
          />
        </FlexWidget>
      )}
      <FlexWidget
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          width: 'match_parent',
          paddingHorizontal: 12,
          paddingVertical: 7,
        }}>
        <FaceWidget mood={mood} size={18} />
        <TextWidget
          text={` ${summary.done}/${summary.total}`}
          style={{ fontSize: 14, fontWeight: '700', color: t.primaryText as `#${string}` }}
        />
        <FlexWidget style={{ flex: 1 }} />
        {summary.streak > 0 ? (
          <TextWidget
            text={widgetCopy(summary.lang, 'streakDays', { streak: summary.streak })}
            style={{ fontSize: 14, fontWeight: '700', color: t.warningText as `#${string}` }}
          />
        ) : null}
      </FlexWidget>
    </FlexWidget>
  );
}

/** 이름별 위젯 트리 — 태스크 핸들러와 즉시 갱신이 공유한다. */
async function buildWidget(
  widgetName: string,
  noticeKey?: WidgetCopyKey,
): Promise<React.JSX.Element> {
  // 앱의 테마 모드 설정이 반영된 실효 스킴을 우선한다 (#746) — 저장값이 없는
  // 구버전 상태에서만 시스템 스킴으로 폴백.
  const saved = await loadWidgetTheme();
  const dark = saved ? saved === 'dark' : Appearance.getColorScheme() === 'dark';
  const summary = (await loadWidgetSummary()) ?? EMPTY_SUMMARY;
  // 표정은 그리는 순간의 시각으로 (#1122) — 주기 갱신(30분)마다 저녁·미접속이 반영된다.
  const mood = resolveWidgetMood({
    summary,
    todayIso: todayIso(),
    now: new Date(),
    lastActiveAt: await loadWidgetLastActive(),
  });
  if (widgetName === 'RougetherRoom') {
    const roomImage = await loadWidgetRoomImage();
    return <MyRoomWidget summary={summary} roomImage={roomImage} dark={dark} mood={mood} />;
  }
  const notice = noticeKey ? widgetCopy(summary.lang, noticeKey) : undefined;
  return <TodayListWidget summary={summary} dark={dark} mood={mood} notice={notice} />;
}

/** 위젯 태스크 핸들러 — 추가/주기 갱신/리사이즈 등 시스템 이벤트에 렌더. */
export async function widgetTaskHandler(props: WidgetTaskHandlerProps): Promise<void> {
  let noticeKey: WidgetCopyKey | undefined;
  // 루틴 줄 탭 (#1836) — 완료를 보내고, 실패하면 앱을 열라는 안내를 한 번 띄운다.
  if (props.widgetAction === 'WIDGET_CLICK' && props.clickAction === WIDGET_COMPLETE_ACTION) {
    const id = props.clickActionData?.id;
    const result = typeof id === 'string' ? await completeWidgetItem(id) : 'stale';
    if (result === 'failed') noticeKey = 'openToComplete';
    // 내 방 위젯의 완료 수도 같이 맞춘다.
    if (result === 'done') refreshWidgets();
  }
  props.renderWidget(await buildWidget(props.widgetInfo.widgetName, noticeKey));
}

/**
 * 앱 안의 변화(완료 토글·방 꾸미기)를 위젯에 즉시 반영. 안드로이드 전용 —
 * 그 외 플랫폼/모듈 부재(웹 하니스)는 no-op. 라이브러리는 이 파일 상단에서
 * 이미 정적으로 임포트되고, 안드로이드가 아니면 스스로 no-op 네이티브
 * 모듈로 떨어진다 — 여기서 따로 require할 이유가 없다.
 */
export function refreshWidgets(): void {
  try {
    for (const widgetName of ['RougetherToday', 'RougetherRoom']) {
      void requestWidgetUpdate({
        widgetName,
        renderWidget: () => buildWidget(widgetName),
      }).catch(() => {});
    }
  } catch {
    // no-op — 위젯 미지원 환경.
  }
}
