import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { Spacing } from '@/constants/theme';
import { useTokens, useTypography } from '@/hooks/use-tokens';
import { markAppReady } from '@/lib/app-ready';
import { useT } from '@/i18n';
import {
  getSchedule,
  refreshMaintenance,
  restoreMaintenance,
  subscribeMaintenance,
} from '@/lib/maintenance';

function seoul(ms: number) {
  return new Date(ms + 9 * 3600000).toISOString().slice(5, 16).replace('T', ' ');
}

export function MaintenanceGate({ children }: { children: ReactNode }) {
  const tr = useT();
  const t = useTokens();
  const typography = useTypography();
  const insets = useSafeAreaInsets();
  const schedule = useSyncExternalStore(subscribeMaintenance, getSchedule, () => null);
  const [, tick] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [checking, setChecking] = useState(false);
  const now = Date.now();
  const visible = schedule && schedule.announceAt <= now && now < schedule.endAt;
  const active = !!visible && now >= schedule.startAt;
  const queryClient = useQueryClient();
  const previouslyActive = useRef(false);
  useEffect(() => {
    if (active) markAppReady();
    if (!active && previouslyActive.current) void queryClient.invalidateQueries();
    previouslyActive.current = active;
  }, [active, queryClient]);
  const banner = visible && !active;
  const interval = visible ? 15000 : 60000;
  useEffect(() => {
    void restoreMaintenance();
    void refreshMaintenance();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        tick((n) => n + 1);
        void refreshMaintenance();
      }
    });
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    const poll = setInterval(() => {
      if (AppState.currentState === 'active') void refreshMaintenance();
    }, interval);
    return () => clearInterval(poll);
  }, [interval]);
  useEffect(() => {
    if (!schedule) return;
    const next = [schedule.announceAt, schedule.startAt, schedule.endAt].find((at) => at > now);
    if (!next) return;
    const timer = setTimeout(
      () => tick((n) => n + 1),
      Math.max(1, Math.min(next - Date.now(), 86400000)),
    );
    return () => clearTimeout(timer);
  }, [schedule, now]);

  const range = schedule ? seoul(schedule.startAt) + ' – ' + seoul(schedule.endAt) + ' KST' : '';
  return (
    <>
      {banner && schedule ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded(!expanded)}
          style={[
            styles.banner,
            { backgroundColor: t.primary, paddingTop: insets.top + Spacing.two },
          ]}>
          <Text style={[typography.supporting, { color: t.primaryText }]}>
            {tr('app.maintenance.notice')} · {range}
          </Text>
          <Text
            numberOfLines={expanded ? undefined : 2}
            style={[typography.body, { color: t.primaryText }]}>
            {schedule.message}
          </Text>
        </Pressable>
      ) : null}
      <View
        style={styles.fill}
        accessibilityElementsHidden={active}
        importantForAccessibility={active ? 'no-hide-descendants' : 'auto'}>
        {children}
      </View>
      {active && schedule ? (
        <Modal visible presentationStyle="fullScreen" onRequestClose={() => {}}>
          <ScrollView
            style={{ backgroundColor: t.screen }}
            contentContainerStyle={[
              styles.screen,
              { paddingTop: insets.top + Spacing.six, paddingBottom: insets.bottom + Spacing.six },
            ]}>
            <Text accessibilityRole="header" style={[typography.h2, { color: t.text }]}>
              {tr('app.maintenance.title')}
            </Text>
            <Text style={[typography.body, { color: t.text }]}>{schedule.message}</Text>
            <Text style={[typography.supporting, { color: t.textMuted }]}>{range}</Text>
            <Text style={[typography.supporting, { color: t.textMuted }]}>
              {tr('app.maintenance.auto')}
            </Text>
            <Button
              label={tr(checking ? 'app.maintenance.checking' : 'app.maintenance.retry')}
              onPress={() => {
                setChecking(true);
                void refreshMaintenance().finally(() => setChecking(false));
              }}
            />
          </ScrollView>
        </Modal>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  banner: { paddingHorizontal: Spacing.four, paddingBottom: Spacing.two, gap: Spacing.one },
  screen: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing.six,
    gap: Spacing.four,
  },
});
