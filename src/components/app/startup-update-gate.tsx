import * as SplashScreen from 'expo-splash-screen';
import * as Updates from 'expo-updates';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { useT } from '@/i18n';

type Props = { children: ReactNode };

export function StartupUpdateGate({ children }: Props) {
  if (Platform.OS !== 'ios' || !Updates.isEnabled || Updates.isEmergencyLaunch) return children;
  return <IosUpdateGate>{children}</IosUpdateGate>;
}

function IosUpdateGate({ children }: Props) {
  const tr = useT();
  const updates = Updates.useUpdates();
  const [released, setReleased] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const working = useRef(false);
  const { isStartupProcedureRunning, isChecking, isDownloading, isUpdatePending, downloadError } =
    updates;

  // 두 스토어 빌드는 시작할 때 네이티브에서 이미 확인·다운로드한다.
  // 현재 세션이 열린 뒤에는 백그라운드 이벤트로 편집 중인 화면을 다시 막지 않는다.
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
    if (isUpdatePending) {
      working.current = true;
      void Updates.reloadAsync().catch(() => {
        working.current = false;
        setFailed(true);
      });
    } else if (downloadError) {
      setFailed(true);
    } else {
      setReleased(true);
    }
  }, [
    released,
    failed,
    isStartupProcedureRunning,
    isChecking,
    isDownloading,
    isUpdatePending,
    downloadError,
  ]);

  async function retry() {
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
      setFailed(true);
    } finally {
      working.current = false;
      setRetrying(false);
    }
  }

  if (released) return children;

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
      style={styles.screen}
      onLayout={() => {
        void SplashScreen.hideAsync().catch(() => {});
      }}>
      {!showRetry && <ActivityIndicator color="#243273" />}
      <Text accessibilityLiveRegion="polite" style={styles.message}>
        {tr(`app.startupUpdate.${message}`)}
      </Text>
      {showRetry && (
        <Pressable accessibilityRole="button" onPress={retry} style={styles.button}>
          <Text style={styles.buttonText}>{tr('app.startupUpdate.retry')}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    padding: 24,
    backgroundColor: '#FEF1D6',
  },
  message: { textAlign: 'center', fontSize: 17, color: '#243273' },
  button: {
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 12,
    backgroundColor: '#243273',
  },
  buttonText: { fontSize: 16, color: '#FFFFFF' },
});
