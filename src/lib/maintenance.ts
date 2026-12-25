import AsyncStorage from '@react-native-async-storage/async-storage';

import endpoints from '@/config/shared-endpoints.json';

const base = (process.env.EXPO_PUBLIC_ASSET_URL ?? endpoints.assetBase).replace(/\/+$/, '');
const url = base + '/items/_system/maintenance.json';
const key = 'rougether.maintenance.v1.' + base;
export type Schedule = { announceAt: number; startAt: number; endAt: number; message: string };

function decode(value: unknown): Schedule | null {
  if (!value || typeof value !== 'object') return null;
  const { announceAt, startAt, endAt, message } = value as Schedule;
  if (
    ![announceAt, startAt, endAt].every(Number.isSafeInteger) ||
    typeof message !== 'string' ||
    message.length > 240
  )
    return null;
  const off = announceAt === 0 && startAt === 0 && endAt === 0 && message === '';
  if (
    !off &&
    !(
      announceAt >= 0 &&
      announceAt <= startAt &&
      startAt > 0 &&
      endAt > startAt &&
      endAt <= 8640000000000000 &&
      endAt - startAt <= 86400000 &&
      message.trim()
    )
  )
    return null;
  return { announceAt, startAt, endAt, message };
}

let current: Schedule | null = null;
let pending: Promise<void> | undefined;
const listeners = new Set<() => void>();
export function subscribeMaintenance(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getSchedule() {
  return current;
}

export function activeMaintenance() {
  const now = Date.now();
  return current && current.startAt <= now && now < current.endAt ? current : null;
}

function update(schedule: Schedule) {
  current = schedule;
  listeners.forEach((listener) => listener());
}

export async function restoreMaintenance() {
  try {
    const saved = await AsyncStorage.getItem(key);
    const schedule = saved && decode(JSON.parse(saved));
    if (schedule && !current && schedule.endAt > Date.now()) update(schedule);
  } catch {
    // 캐시가 손상되어도 CDN 조회를 계속한다.
  }
}

async function load() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      credentials: 'omit',
      cache: 'no-store',
    });
    if (response.status !== 200) return;
    const schedule = decode(await response.json());
    if (!schedule) return;
    const encoded = JSON.stringify(schedule);
    if (encoded === JSON.stringify(current)) return;
    update(schedule);
    await AsyncStorage.setItem(key, encoded);
  } catch {
    // 네트워크 장애에는 마지막 유효한 일정의 종료 시각까지만 적용한다.
  } finally {
    clearTimeout(timeout);
  }
}

export function refreshMaintenance() {
  pending ??= load().finally(() => {
    pending = undefined;
  });
  return pending;
}
