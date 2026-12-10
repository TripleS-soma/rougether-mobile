import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import * as Updates from 'expo-updates';
import { Platform, Text } from 'react-native';

import { StartupUpdateGate } from '@/components/app/startup-update-gate';

jest.mock('expo-updates', () => ({
  isEnabled: true,
  useUpdates: jest.fn(),
  reloadAsync: jest.fn(),
  fetchUpdateAsync: jest.fn(),
}));
jest.mock('expo-splash-screen', () => ({ hideAsync: jest.fn().mockResolvedValue(undefined) }));

const state = {
  isStartupProcedureRunning: false,
  isChecking: false,
  isDownloading: false,
  isUpdateAvailable: false,
  isUpdatePending: false,
  downloadError: undefined as Error | undefined,
  checkError: undefined as Error | undefined,
};
const useUpdates = jest.mocked(Updates.useUpdates);
const reload = jest.mocked(Updates.reloadAsync);
const fetchUpdate = jest.mocked(Updates.fetchUpdateAsync);
function simulate(changes: Partial<typeof state>) {
  useUpdates.mockReturnValue({ ...state, ...changes } as ReturnType<typeof Updates.useUpdates>);
}
const app = () => (
  <StartupUpdateGate>
    <Text>홈</Text>
  </StartupUpdateGate>
);

beforeEach(() => {
  jest.clearAllMocks();
  simulate({});
  reload.mockResolvedValue(undefined);
});

describe.each(['ios', 'android'] as const)('%s 콜드 스타트', (os) => {
  const originalOS = Platform.OS;
  beforeEach(() => {
    Platform.OS = os;
  });
  afterEach(() => {
    Platform.OS = originalOS;
  });

  it('업데이트 확인 전에는 자동 로그인 세션 복원도 시작하지 않는다', async () => {
    const restoreSession = jest.fn();
    function Session() {
      restoreSession();
      return <Text>자동 로그인</Text>;
    }
    simulate({ isChecking: true });
    const tree = () => (
      <StartupUpdateGate>
        <Session />
      </StartupUpdateGate>
    );
    const ui = await render(tree());
    expect(restoreSession).not.toHaveBeenCalled();
    simulate({});
    await ui.rerender(tree());
    expect(await ui.findByText('자동 로그인')).toBeTruthy();
  });

  it('확인이 느리면 기존 스플래시에서 1초까지만 기다리고 앱을 연다', async () => {
    jest.useFakeTimers();
    try {
      simulate({ isStartupProcedureRunning: true });
      const ui = await render(app());
      expect(ui.queryByText('업데이트 확인 중…')).toBeNull();
      await act(async () => jest.advanceTimersByTime(999));
      expect(ui.queryByText('홈')).toBeNull();
      await act(async () => jest.advanceTimersByTime(1));
      expect(ui.getByText('홈')).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('확인 도중 발견한 업데이트 다운로드에는 1초 제한을 적용하지 않는다', async () => {
    jest.useFakeTimers();
    try {
      simulate({ isChecking: true });
      const ui = await render(app());
      simulate({ isDownloading: true, isUpdateAvailable: true });
      await ui.rerender(app());
      await act(async () => jest.advanceTimersByTime(2000));
      expect(ui.queryByText('홈')).toBeNull();
      expect(ui.getByText('업데이트 다운로드 중…')).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('다운로드 중에는 홈을 마운트하지 않고 완료 뒤 한 번만 재시작한다', async () => {
    simulate({ isStartupProcedureRunning: true, isDownloading: true });
    const ui = await render(app());
    expect(ui.queryByText('홈')).toBeNull();
    expect(ui.getByText('업데이트 다운로드 중…')).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
    simulate({ isUpdatePending: true });
    await ui.rerender(app());
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    await ui.rerender(app());
    expect(ui.queryByText('홈')).toBeNull();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('업데이트가 없거나 확인 서버가 오프라인이면 기존 홈을 열고 이후 편집을 방해하지 않는다', async () => {
    simulate({ checkError: new Error('offline') });
    const ui = await render(app());
    expect(await ui.findByText('홈')).toBeTruthy();
    simulate({ isUpdatePending: true });
    await ui.rerender(app());
    expect(ui.getByText('홈')).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
  });

  it('다운로드 실패 시 이전 홈에 진입하지 않고 재시도에 성공하면 새 버전을 연다', async () => {
    simulate({ downloadError: new Error('download') });
    fetchUpdate.mockResolvedValue({ isNew: true } as Awaited<
      ReturnType<typeof Updates.fetchUpdateAsync>
    >);
    const ui = await render(app());
    await fireEvent.press(await ui.findByText('다시 시도'));
    expect(fetchUpdate).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(ui.queryByText('다시 시도')).toBeNull();
    expect(ui.queryByText('홈')).toBeNull();
  });

  it('다운로드 실패 시 나중에 하기를 누르면 지금 버전으로 들어가고 재시작하지 않는다', async () => {
    simulate({ downloadError: new Error('download') });
    const ui = await render(app());
    await fireEvent.press(await ui.findByText('나중에 하기'));
    expect(ui.getByText('홈')).toBeTruthy();
    simulate({ isUpdatePending: true });
    await ui.rerender(app());
    expect(ui.getByText('홈')).toBeTruthy();
    expect(fetchUpdate).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('재시작 실패 시에도 나중에 하기로 지금 버전에 들어갈 수 있다', async () => {
    simulate({ isUpdatePending: true });
    reload.mockRejectedValueOnce(new Error('reload'));
    const ui = await render(app());
    await fireEvent.press(await ui.findByText('나중에 하기'));
    expect(ui.getByText('홈')).toBeTruthy();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('재시작 실패 시 자동 반복하지 않고 저장된 업데이트로 다시 시도한다', async () => {
    simulate({ isUpdatePending: true });
    reload.mockRejectedValueOnce(new Error('reload'));
    const ui = await render(app());
    const button = await ui.findByText('다시 시도');
    expect(reload).toHaveBeenCalledTimes(1);
    await act(async () => {
      await fireEvent.press(button);
    });
    expect(reload).toHaveBeenCalledTimes(2);
    expect(fetchUpdate).not.toHaveBeenCalled();
  });
});
