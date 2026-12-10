import * as SplashScreen from 'expo-splash-screen';
import * as Updates from 'expo-updates';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { Radius, Spacing } from '@/constants/theme';
import { useTokens, useTypography } from '@/hooks/use-tokens';
import { useT } from '@/i18n';

const CHECK_BUDGET_MS = 1000;

type Props = { children: ReactNode };

export function StartupUpdateGate({ children }: Props) {
  if (
    (Platform.OS !== 'ios' && Platform.OS !== 'android') ||
    !Updates.isEnabled ||
    Updates.isEmergencyLaunch
  )
    return children;
  return <NativeUpdateGate>{children}</NativeUpdateGate>;
}

function NativeUpdateGate({ children }: Props) {
  const tr = useT();
  const t = useTokens();
  const Typography = useTypography();
  const updates = Updates.useUpdates();
  const [released, setReleased] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const working = useRef(false);
  const {
    isStartupProcedureRunning,
    isChecking,
    isDownloading,
    isUpdateAvailable,
    isUpdatePending,
    downloadError,
  } = updates;
  const checkingOnly =
    (isStartupProcedureRunning || isChecking) &&
    !isUpdateAvailable &&
    !isDownloading &&
    !isUpdatePending &&
    !downloadError;

  // 확인만 느린 경우 사용자를 붙잡지 않는다. 이미 발견한 업데이트에는 이 제한을 적용하지 않는다.
  useEffect(() => {
    if (released || failed || !checkingOnly) return;
    const timeout = setTimeout(() => setReleased(true), CHECK_BUDGET_MS);
    return () => clearTimeout(timeout);
  }, [released, failed, checkingOnly]);

  const applyUpdate = useCallback(async () => {
    if (working.current) return;
    working.current = true;
    setRetrying(true);
    try {
      if (!isUpdatePending) {
        const result = await Updates.fetchUpdateAsync();
        if (!result.isNew && !result.isRollBackToEmbedded) {
          setReleased(true);
          return;
        }
      }
      await Updates.reloadAsync();
    } catch {
      working.current = false;
      setRetrying(false);
      setFailed(true);
    }
  }, [isUpdatePending]);

  // 네이티브 시작 검사를 재사용한다. 사용자가 앱에 진입한 뒤에는 입력 중에 재시작하지 않는다.
  useEffect(() => {
    if (
      released ||
      failed ||
      working.current ||
      isStartupProcedureRunning ||
      isChecking ||
      isDownloading
    )
      return;
    if (isUpdatePending) void applyUpdate();
    else if (downloadError) setFailed(true);
    else if (isUpdateAvailable) void applyUpdate();
    else setReleased(true);
  }, [
    released,
    failed,
    isStartupProcedureRunning,
    isChecking,
    isDownloading,
    isUpdatePending,
    isUpdateAvailable,
    downloadError,
    applyUpdate,
  ]);

  if (released) return children;
  // 확인 중에는 기존 네이티브 스플래시를 유지해 짧은 확인 문구가 깜빡이지 않게 한다.
  if (!failed && !retrying && !isDownloading && !isUpdateAvailable && !isUpdatePending) return null;

  const showRetry = failed && !retrying;
  const message = showRetry
    ? 'failed'
    : isUpdatePending
      ? 'opening'
      : isDownloading || retrying
        ? 'downloading'
        : 'checking';
  return (
    <View
      style={[styles.screen, { backgroundColor: t.screen }]}
      onLayout={() => {
        void SplashScreen.hideAsync().catch(() => {});
      }}>
      {!showRetry && <ActivityIndicator color={t.primary} />}
      <Text
        accessibilityLiveRegion="polite"
        style={[styles.message, Typography.body, { color: t.text }]}>
        {tr(`app.startupUpdate.${message}`)}
      </Text>
      {showRetry && (
        <>
          <Pressable
            accessibilityRole="button"
            onPress={applyUpdate}
            style={[styles.button, { backgroundColor: t.primary }]}>
            <Text style={[Typography.label, { color: t.onPrimary }]}>
              {tr('app.startupUpdate.retry')}
            </Text>
          </Pressable>
          {/* 업데이트가 계속 실패해도 앱이 잠기지 않게 지금 버전으로 들어갈 길을 둔다.
              받지 못한 업데이트는 다음 실행 때 다시 확인한다. */}
          <Pressable
            accessibilityRole="button"
            onPress={() => setReleased(true)}
            style={styles.button}>
            <Text style={[Typography.label, { color: t.primaryText }]}>
              {tr('app.startupUpdate.skip')}
            </Text>
          </Pressable>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.three,
    padding: Spacing.four,
  },
  message: { textAlign: 'center' },
  button: {
    paddingVertical: Spacing.three,
    paddingHorizontal: Spacing.four,
    borderRadius: Radius.md,
  },
});
