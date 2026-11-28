import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import * as Updates from 'expo-updates';
import { Text } from 'react-native';

import { StartupUpdateGate } from '../startup-update-gate';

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
  jest.resetAllMocks();
  simulate({});
  reload.mockResolvedValue(undefined);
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
