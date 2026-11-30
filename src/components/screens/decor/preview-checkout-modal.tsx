import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { confirmStyles as styles } from '@/components/screens/decor/confirm-modal-styles';
import { Icon } from '@/components/ui/icon';
import { pressedStyle } from '@/components/ui/press-feedback';
import { Spacing } from '@/constants/theme';
import { useTokens, useTypography } from '@/hooks/use-tokens';
import { useT } from '@/i18n';

export type PreviewCheckoutModalProps = {
  visible: boolean;
  /** 적용 시점에 구매가 필요한 프리뷰 전체 (가구 + 표면류). */
  previews: { id: string; name: string; price: number; gachaOnly?: boolean }[];
  /** 살 수 있는 `previews`의 가격 합계 (뽑기 전용 제외). */
  total: number;
  diamondBalance: number;
  /** 일괄 구매 진행 중 — 버튼 잠금 + '구매 중...' 라벨. */
  buying: boolean;
  /** 구매 경로(onBuy)가 배선돼 있는지 — 없으면 '모두 구매하고 저장'이 비활성. */
  canBuy: boolean;
  onBuyAllAndSave: () => void;
  onSaveWithoutPreviews: () => void;
  /** 프리뷰 계속 보기 — 백드롭·하드웨어 뒤로가기도 여기로. */
  onDismiss: () => void;
};

/**
 * 적용하기 시 미구매 프리뷰 일괄 확인 모달 (#501, room-decor-screen에서 분리).
 * 서버는 미보유 배치를 저장할 수 없으므로 모두 사거나 빼고 저장해야 한다.
 * 합계·잔액 비교는 화면이 아니라 여기서 라벨·비활성으로 표현한다.
 */
export function PreviewCheckoutModal({
  visible,
  previews,
  total,
  diamondBalance,
  buying,
  canBuy,
  onBuyAllAndSave,
  onSaveWithoutPreviews,
  onDismiss,
}: PreviewCheckoutModalProps) {
  const t = useTokens();
  const Typography = useTypography();
  const tr = useT();
  // 뽑기 전용은 살 수 없어 저장에서 빠진다 — 살 게 하나도 없으면 구매 버튼을 숨긴다.
  const hasGachaOnly = previews.some((pv) => pv.gachaOnly);
  const hasBuyable = previews.some((pv) => !pv.gachaOnly);
  const buyAllDisabled = buying || !canBuy || diamondBalance < total;
  return (
    <Modal transparent visible={visible} animationType="fade" onRequestClose={onDismiss}>
      <Pressable style={styles.confirmBackdrop} onPress={onDismiss}>
        <Pressable style={[styles.confirmCard, { backgroundColor: t.screen }]}>
          <Text style={[Typography.h3, { color: t.text }]}>
            {tr('roomShop.decor.checkout.title', { n: previews.length })}
          </Text>
          <View style={local.previewList}>
            {previews.map((pv) => (
              <View key={pv.id} style={local.previewRow}>
                <Text style={[Typography.body, local.flex, { color: t.text }]} numberOfLines={1}>
                  {pv.name}
                </Text>
                {pv.gachaOnly ? (
                  <Text style={[Typography.body, { color: t.textMuted }]}>
                    {tr('roomShop.decor.checkout.gachaOnly')}
                  </Text>
                ) : (
                  <View style={local.priceRow}>
                    <Icon name="diamond" size={11} color={t.primary} />
                    <Text style={[Typography.body, { color: t.text }]}>{pv.price}</Text>
                  </View>
                )}
              </View>
            ))}
            {hasBuyable ? (
              <View style={[local.previewRow, local.previewTotalRow, { borderTopColor: t.border }]}>
                <Text style={[Typography.body, local.flex, { color: t.textMuted }]}>
                  {tr('roomShop.decor.checkout.total', { balance: diamondBalance })}
                </Text>
                <View style={local.priceRow}>
                  <Icon name="diamond" size={11} color={t.primary} />
                  <Text style={[Typography.body, { color: t.text }]}>{total}</Text>
                </View>
              </View>
            ) : null}
            {hasGachaOnly ? (
              <Text style={[Typography.supporting, { color: t.textMuted }]}>
                {tr('roomShop.decor.checkout.gachaOnlyNote')}
              </Text>
            ) : null}
          </View>
          <View style={styles.leaveBtns}>
            {hasBuyable ? (
              <Pressable
                onPress={onBuyAllAndSave}
                disabled={buyAllDisabled}
                accessibilityRole="button"
                accessibilityLabel={tr('roomShop.decor.checkout.buyAllA11y')}
                accessibilityState={{ disabled: buyAllDisabled }}
                style={({ pressed }) => [
                  styles.leaveBtn,
                  { backgroundColor: buyAllDisabled ? t.disabledBg : t.primary },
                  pressed && !buyAllDisabled && pressedStyle('fill', t),
                ]}>
                <Text
                  style={[Typography.label, { color: buyAllDisabled ? t.textMuted : t.onPrimary }]}>
                  {tr(
                    buying
                      ? 'roomShop.decor.checkout.buying'
                      : diamondBalance < total
                        ? 'roomShop.decor.checkout.insufficientDiamond'
                        : 'roomShop.decor.checkout.buyAll',
                  )}
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={onSaveWithoutPreviews}
              disabled={buying}
              accessibilityRole="button"
              accessibilityLabel={tr('roomShop.decor.checkout.saveWithoutA11y')}
              style={({ pressed }) => [
                styles.leaveBtn,
                { backgroundColor: hasBuyable ? t.surfaceMuted : t.primary },
                pressed && pressedStyle(hasBuyable ? 'dim' : 'fill', t),
              ]}>
              <Text style={[Typography.label, { color: hasBuyable ? t.text : t.onPrimary }]}>
                {tr('roomShop.decor.checkout.saveWithout')}
              </Text>
            </Pressable>
            <Pressable
              onPress={onDismiss}
              accessibilityRole="button"
              accessibilityLabel={tr('roomShop.decor.checkout.stayA11y')}
              style={({ pressed }) => [styles.leaveStay, pressed && pressedStyle('dim', t)]}>
              <Text style={[Typography.label, { color: t.textMuted }]}>
                {tr('roomShop.decor.checkout.stay')}
              </Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const local = StyleSheet.create({
  flex: {
    flex: 1,
  },
  previewList: {
    alignSelf: 'stretch',
    gap: Spacing.one,
    marginTop: Spacing.two,
  },
  previewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  previewTotalRow: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: Spacing.one,
    marginTop: Spacing.half,
  },
  priceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.half,
  },
});
