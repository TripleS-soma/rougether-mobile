import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import Svg, { Path } from 'react-native-svg';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

// 1024px 원본(icon.png, 885KB)은 네이티브 지문 입력이라 그대로 두고, 화면용 336px 사본을 쓴다.
import appIcon from '@/assets/images/login-app-icon.webp';
import { useBrandSplit } from '@/hooks/use-brand-split';
import { LoginConflictDialog } from '@/components/screens/login/login-conflict-dialog';
import { Field } from '@/components/ui/field';
import { Icon } from '@/components/ui/icon';
import { pressedStyle } from '@/components/ui/press-feedback';
import { useToast } from '@/components/ui/toast';
import { OAuthBrand, Radius, ShadowColor, Spacing } from '@/constants/theme';
import { useScreenStyle } from '@/hooks/use-screen-style';
import { useResponsiveColumn } from '@/hooks/use-responsive-column';
import { useFontEmphasis, useTokens, useTypography } from '@/hooks/use-tokens';
import type { SocialProvider } from '@/lib/last-login';
import { isLoginConflict, type LoginConflict, type SocialLoginResult } from '@/lib/login-conflict';
import { useT } from '@/i18n';

/** iOS Modal fade 닫힘(≈300ms)보다 넉넉한 예비 대기 — onDismiss 가 먼저 오면 그쪽이 실행한다. */
const MODAL_DISMISS_FALLBACK_MS = 500;

export type LoginScreenProps = {
  onAuthSuccess?: () => void;
  /** 이메일 가입 잠정 제외 — 진입 링크가 주석 처리돼 현재는 미사용. */
  onGoSignup?: () => void;
  /**
   * Dev-login (개발 빌드 전용 폼): a numeric userId in the email field signs
   * into that account; an empty (or non-numeric) field creates a FRESH user
   * server-side. Resolves true on success. When omitted, submit just calls
   * onAuthSuccess.
   */
  onLogin?: (userId?: number) => Promise<boolean>;
  /**
   * 구글 로그인 (#489) — 계정 시트 → 서버 교환까지 수행하고 결과를 돌려준다.
   * 'cancelled'는 조용히 무시, 'failed'만 에러로 알린다. `LoginConflict`(같은
   * 이메일의 활성 계정이 다른 provider로 있음, 서버 409)는 다이얼로그로
   * [OO로 로그인] / [새 계정으로 계속]을 고르게 한다.
   */
  onGoogleLogin?: () => Promise<SocialLoginResult>;
  /** 카카오 로그인 (#489 소셜 2차) — 시맨틱은 onGoogleLogin과 동일. */
  onKakaoLogin?: () => Promise<SocialLoginResult>;
  onOtherKakaoLogin?: () => Promise<SocialLoginResult>;
  /** 애플 로그인 (#489 소셜 3차) — iOS 전용 버튼(다른 플랫폼에선 숨김). */
  onAppleLogin?: () => Promise<SocialLoginResult>;
  /**
   * 실패 문구에 제공자 코드를 덧붙인다 (#959). 생략하면 문구 그대로 —
   * 화면은 순수하게 유지하고, 코드를 아는 건 인증 레이어다.
   */
  describeSocialFailure?: (base: string) => string;
  /**
   * 마지막으로 성공한 소셜 로그인 (#489 후속) — 해당 버튼에 "최근 로그인"
   * 배지를 붙여 재로그인 때 어느 계정으로 들어왔었는지 알려준다.
   */
  lastLoginProvider?: 'kakao' | 'apple' | 'google' | null;
  /**
   * 화면 밖에서 끝난 로그인 시도의 실패 문구(웹 카카오 리다이렉트 복귀 등).
   * 값이 바뀔 때마다 에러 영역에 반영된다 — 사용자의 다음 시도는 지운다.
   */
  initialError?: string | null;
  redirectConflict?: LoginConflict | null;
  onDismissRedirectConflict?: () => void;
  /**
   * 화면 밖에서 진행 중인 로그인 시도(웹 카카오 리다이렉트 복귀의 코드 교환 등).
   * true인 동안 화면의 `submitting`과 같이 취급해 버튼이 잠긴다 — 아니면 교환
   * 도중 다시 누른 탭이 두 번째 로그인을 시작한다.
   */
  busy?: boolean;
};

/**
 * Login / auth entry screen, ported from the prototype `AuthScreen`.
 * Brand colors come from `useTokens()`; icons and the character avatar are
 * placeholders for now (TODO: port the character system, add an icon set).
 * Field/SocialButton are kept local — extract to `components/ui` once a second
 * screen needs them.
 */
export function LoginScreen({
  onAuthSuccess,
  onGoSignup,
  onLogin,
  onGoogleLogin,
  onKakaoLogin,
  onOtherKakaoLogin,
  onAppleLogin,
  lastLoginProvider,
  initialError,
  redirectConflict,
  onDismissRedirectConflict,
  busy,
  describeSocialFailure,
}: LoginScreenProps) {
  const t = useTokens();
  const tr = useT();
  const column = useResponsiveColumn();
  const emph = useFontEmphasis();
  const Typography = useTypography();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [keepLogin, setKeepLogin] = useState(false);
  const [ownSubmitting, setSubmitting] = useState(false);
  // 화면 안 시도와 화면 밖 시도(busy)를 한 상태로 — 가드·버튼 잠금이 같이 본다.
  const submitting = ownSubmitting || !!busy;
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (initialError) setError(initialError);
  }, [initialError]);
  // 같은 이메일 타 provider 계정 안내(서버 409) — 다이얼로그가 열려 있는 동안의 선택지.
  const [localConflict, setConflict] = useState<LoginConflict | null>(null);
  const conflict = redirectConflict ?? localConflict;
  function dismissConflict() {
    if (redirectConflict) onDismissRedirectConflict?.();
    setConflict(null);
  }
  const { show: toast } = useToast();

  // Dev-login: password is a formality; empty userId(email 칸) = new account.
  const canSubmit = password.length > 0 && !submitting;
  // 비밀번호 찾기 / social sign-in have no backend yet — say so instead of
  // silently doing nothing.
  const notReady = () => toast(tr('member.login.notReady'));

  const submit = async () => {
    // Blocked taps explain themselves; only the in-flight state stays silent.
    if (submitting) return;
    if (password.length === 0) {
      toast(tr('member.login.passwordRequired'), 'error');
      return;
    }
    setSubmitting(true);
    setError(null);
    // Dev-login: numeric userId from the email field signs into that account;
    // empty/non-numeric → undefined → the server creates a fresh user.
    const parsed = Number.parseInt(email, 10);
    const userId = Number.isFinite(parsed) ? parsed : undefined;
    const ok = onLogin ? await onLogin(userId) : true;
    setSubmitting(false);
    if (ok) onAuthSuccess?.();
    else setError(tr('member.login.devLoginFailed'));
  };

  // 소셜 로그인 (#489) — 취소는 조용히, 실패만 에러 문구로.
  const submitSocial = async (
    login: (() => Promise<SocialLoginResult>) | undefined,
    failMessage: string,
  ) => {
    if (submitting || !login) return;
    setSubmitting(true);
    setError(null);
    const result = await login();
    setSubmitting(false);
    if (result === 'ok') onAuthSuccess?.();
    // 실패 코드를 문구 뒤에 짧게 붙인다 (#959) — 사용자에겐 무의미하지만
    // 테스터가 스크린샷 한 장만 보내면 원인이 갈린다. 배포본에서만 나는
    // 장애는 재현이 안 돼 이 값이 유일한 단서다.
    else if (result === 'failed') setError(describeSocialFailure?.(failMessage) ?? failMessage);
    // 가입을 막은 409 — 실패가 아니라 선택지. 다이얼로그가 다음 행동을 받는다.
    else if (isLoginConflict(result)) setConflict(result);
  };
  const submitGoogle = () => submitSocial(onGoogleLogin, tr('member.login.googleFailed'));
  const submitKakao = () => submitSocial(onKakaoLogin, tr('member.login.kakaoFailed'));
  const submitApple = () => submitSocial(onAppleLogin, tr('member.login.appleFailed'));

  // 안내 다이얼로그의 [OO로 로그인] — 그 provider 의 평소 로그인 흐름으로 넘긴다.
  // 단, RN Modal 이 닫히는 중에 네이티브 시트(카카오·애플·구글)를 띄우면 iOS 가 present 를
  // 삼켜 아무 반응이 없을 수 있어, 닫힘이 끝난 뒤(onClosed) 시작한다. onDismiss 가 안 오는
  // 경로(Android·구 RN·테스트)를 위해 잠시 뒤 한 번 더 시도하며, 실행은 ref 로 1회만.
  const pendingProviderRef = useRef<SocialProvider | null>(null);
  const startPendingLogin = () => {
    const provider = pendingProviderRef.current;
    if (!provider) return;
    pendingProviderRef.current = null;
    if (provider === 'kakao') void submitKakao();
    else if (provider === 'apple') void submitApple();
    else void submitGoogle();
  };
  const loginWithExisting = (provider: SocialProvider) => {
    pendingProviderRef.current = provider;
    dismissConflict();
    setTimeout(startPendingLogin, Platform.OS === 'ios' ? MODAL_DISMISS_FALLBACK_MS : 0);
  };
  // [새 계정으로 계속] — 같은 자격증명으로 allowNewAccount 재요청.
  const continueAsNew = async () => {
    if (!conflict || submitting) return;
    const pending = conflict;
    dismissConflict();
    setSubmitting(true);
    setError(null);
    const result = await pending.continueAsNew();
    setSubmitting(false);
    if (result === 'ok') onAuthSuccess?.();
    else {
      const failMessage = tr('member.login.newAccountFailed');
      setError(describeSocialFailure?.(failMessage) ?? failMessage);
    }
  };

  const inBrandSplit = useBrandSplit();

  return (
    <View style={[styles.screen, useScreenStyle(['top', 'bottom'])]}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          // 2단에서는 머리(로고·소개)가 왼쪽 칸으로 가서 내용이 짧다 — 왼쪽 소개와 높이를 맞춰 가운데에.
          contentContainerStyle={[styles.body, column, inBrandSplit && styles.bodyCentered]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          {/* 넓은 화면의 2단에서는 왼쪽 칸이 앱 소개를 그린다(`BrandSplit`) — 여기서 또 그리지 않는다. */}
          {inBrandSplit ? null : (
            <View style={styles.header}>
              <View style={[styles.avatar, { backgroundColor: t.surfaceMuted }]}>
                <Image
                  source={appIcon}
                  style={styles.avatarImg}
                  contentFit="cover"
                  accessibilityLabel={tr('member.login.appIconA11y')}
                />
              </View>
              <Text style={[Typography.h1, { color: t.text }]}>{tr('member.login.appName')}</Text>
              <Text style={[styles.subtitle, emph('normal'), { color: t.textMuted }]}>
                {tr('member.login.tagline')}
              </Text>
            </View>
          )}

          {/* dev-login 폼(#489) — 개발 빌드 전용. 배포 빌드는 소셜 로그인만. */}
          {__DEV__ ? (
            <>
              <View style={[styles.card, { backgroundColor: t.surface, shadowColor: ShadowColor }]}>
                <Field
                  placeholder={tr('member.login.emailPlaceholder')}
                  value={email}
                  onChangeText={setEmail}
                  keyboardType="email-address"
                  autoCapitalize="none"
                />
                <Field
                  placeholder={tr('member.login.passwordPlaceholder')}
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry={!showPw}
                  trailing={
                    <Pressable
                      onPress={() => setShowPw((v) => !v)}
                      accessibilityRole="button"
                      style={({ pressed }) => pressed && pressedStyle('dim', t)}>
                      <Text
                        style={[Typography.supporting, emph('semibold'), { color: t.textMuted }]}>
                        {showPw ? tr('member.common.hide') : tr('member.common.show')}
                      </Text>
                    </Pressable>
                  }
                />

                <View style={styles.row}>
                  <Pressable
                    style={({ pressed }) => [styles.checkboxRow, pressed && pressedStyle('dim', t)]}
                    onPress={() => setKeepLogin((v) => !v)}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: keepLogin }}>
                    <View
                      style={[
                        styles.checkbox,
                        { borderColor: t.border },
                        keepLogin && { backgroundColor: t.primary, borderColor: t.primary },
                      ]}>
                      {keepLogin ? <Icon name="check" size={12} color={t.onPrimary} /> : null}
                    </View>
                    <Text style={[Typography.supporting, { color: t.textMuted }]}>
                      {tr('member.login.keepLogin')}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={notReady}
                    style={({ pressed }) => pressed && pressedStyle('dim', t)}>
                    <Text
                      style={[Typography.supporting, emph('semibold'), { color: t.primaryText }]}>
                      {tr('member.login.findPassword')}
                    </Text>
                  </Pressable>
                </View>
              </View>

              <Pressable
                disabled={submitting}
                onPress={submit}
                accessibilityRole="button"
                accessibilityState={{ disabled: !canSubmit }}
                style={({ pressed }) => [
                  styles.submit,
                  { backgroundColor: canSubmit ? t.primary : t.disabledBg },
                  pressed && canSubmit && { backgroundColor: t.primaryActive },
                ]}>
                <Text
                  style={[
                    Typography.body,
                    emph('semibold'),
                    { color: canSubmit ? t.onPrimary : t.textMuted },
                  ]}>
                  {submitting ? tr('member.login.loggingIn') : tr('member.login.login')}
                </Text>
              </Pressable>
            </>
          ) : null}
          {error ? (
            <Text
              style={[styles.errorText, emph('normal'), { color: t.danger }]}
              accessibilityRole="alert">
              {error}
            </Text>
          ) : null}
          <View style={styles.divider}>
            <View style={[styles.line, { backgroundColor: t.border }]} />
            <Text style={[Typography.supporting, { color: t.textMuted }]}>
              {tr('member.login.socialDivider')}
            </Text>
            <View style={[styles.line, { backgroundColor: t.border }]} />
          </View>

          {/* 브랜드 로고 카드 열 (#524) — 원형 아이콘 3개에서 전폭 버튼
              스택으로. 브랜드 규정색 유지, 접근성 라벨은 기존 계약 그대로. */}
          <View style={styles.social}>
            <SocialButton
              bg={OAuthBrand.kakao.bg}
              textColor={OAuthBrand.kakao.fg}
              label="Kakao"
              logo={<Ionicons name="chatbubble" size={18} color={OAuthBrand.kakao.fg} />}
              onPress={onKakaoLogin ? submitKakao : notReady}
              recent={lastLoginProvider === 'kakao'}
            />
            {/* Sign in with Apple은 iOS 전용(expo-apple-authentication) — 다른
                플랫폼에선 동작할 수 없는 버튼을 보여주지 않는다 (#489 소셜 3차). */}
            {Platform.OS === 'ios' ? (
              <SocialButton
                bg={OAuthBrand.apple.bg}
                textColor={OAuthBrand.apple.fg}
                label="Apple"
                logo={<Ionicons name="logo-apple" size={20} color={OAuthBrand.apple.fg} />}
                onPress={onAppleLogin ? submitApple : notReady}
                recent={lastLoginProvider === 'apple'}
              />
            ) : null}
            <SocialButton
              bg={OAuthBrand.google.bg}
              textColor={OAuthBrand.google.fg}
              label="Google"
              logo={<GoogleG size={18} />}
              bordered
              onPress={onGoogleLogin ? submitGoogle : notReady}
              recent={lastLoginProvider === 'google'}
            />
            {onOtherKakaoLogin ? (
              <Pressable
                accessibilityRole="button"
                disabled={submitting}
                onPress={() => submitSocial(onOtherKakaoLogin, tr('member.login.kakaoFailed'))}
                style={({ pressed }) => [styles.switchAccount, pressed && pressedStyle('dim', t)]}>
                <Text style={[Typography.label, { color: t.primaryText }]}>
                  {tr('member.login.otherKakaoAccount')}
                </Text>
              </Pressable>
            ) : null}
          </View>

          {/* 이메일 가입 잠정 제외 — 소셜 로그인만 제공. 이메일 가입을
              되살릴 때 아래 회원가입 진입 링크를 복구할 것.
          <View style={styles.footer}>
            <Text style={[Typography.supporting, { color: t.textMuted }]}>아직 회원이 아니신가요? </Text>
            <Pressable onPress={onGoSignup} accessibilityRole="button">
              <Text style={[Typography.supporting, emph('semibold'), { color: t.primaryText }]}>
                회원가입
              </Text>
            </Pressable>
          </View> */}
        </ScrollView>
      </KeyboardAvoidingView>
      <LoginConflictDialog
        visible={conflict != null}
        message={conflict?.message ?? ''}
        providers={conflict?.providers ?? []}
        onLoginWith={loginWithExisting}
        onContinueAsNew={() => void continueAsNew()}
        onDismiss={dismissConflict}
        onClosed={startPendingLogin}
      />
    </View>
  );
}

/** 구글 공식 4색 G 마크 — 카드 버튼용 (#524). */
function GoogleG({ size = 18 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48">
      <Path
        fill={OAuthBrand.googleG.red}
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <Path
        fill={OAuthBrand.googleG.blue}
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <Path
        fill={OAuthBrand.googleG.yellow}
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <Path
        fill={OAuthBrand.googleG.green}
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </Svg>
  );
}

type SocialButtonProps = {
  bg: string;
  textColor: string;
  label: string;
  logo: ReactNode;
  bordered?: boolean;
  onPress?: () => void;
  /** 마지막으로 로그인한 방법 — 우측에 "최근 로그인" 배지를 붙인다. */
  recent?: boolean;
};

function SocialButton({
  bg,
  textColor,
  label,
  logo,
  bordered,
  onPress,
  recent,
}: SocialButtonProps) {
  const t = useTokens();
  const tr = useT();
  const emph = useFontEmphasis();
  const Typography = useTypography();
  return (
    <Pressable
      style={({ pressed }) => [
        styles.socialCard,
        { backgroundColor: bg },
        bordered && { borderWidth: StyleSheet.hairlineWidth, borderColor: t.border },
        pressed && styles.socialCardPressed,
      ]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={
        recent
          ? tr('member.login.startWithRecentA11y', { label })
          : tr('member.login.startWithA11y', { label })
      }>
      <View style={styles.socialLogo}>{logo}</View>
      <Text style={[styles.socialLabel, emph('semibold'), { color: textColor }]}>
        {tr('member.login.startWith', { label })}
      </Text>
      {/* 브랜드색 버튼(노랑/검정/흰색) 위 어디서든 읽히도록 배지는 버튼의
          textColor에서 파생 — 배경은 10% 틴트, 글자는 본문색 그대로. */}
      {recent ? (
        <View style={[styles.recentBadge, { backgroundColor: `${textColor}1A` }]}>
          <Text style={[Typography.caption, emph('semibold'), { color: textColor }]}>
            {tr('member.login.recentBadge')}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

/**
 * 소셜 버튼 좌우 여백 (#835) — 절대 배치된 로고(left: Spacing.four)를 비켜갈
 * 만큼. 양쪽을 같은 값으로 둬야 배지 없는 버튼의 라벨이 가운데 온다.
 */
const SOCIAL_SIDE_PAD = Spacing.four + 28;

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  flex: {
    flex: 1,
  },
  // Generous edge padding so the submit/social buttons never hug the screen
  // edges; small screens scroll instead of clipping.
  body: {
    flexGrow: 1,
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.four,
    paddingBottom: Spacing.five,
  },
  bodyCentered: { justifyContent: 'center' },
  header: {
    alignItems: 'center',
    paddingTop: Spacing.five,
    paddingBottom: Spacing.four,
    gap: Spacing.one,
  },
  avatar: {
    width: 112,
    height: 112,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.two,
    overflow: 'hidden',
  },
  avatarImg: {
    width: '100%',
    height: '100%',
  },
  subtitle: {
    fontSize: 16,
    textAlign: 'center',
  },
  card: {
    borderRadius: Radius.lg,
    borderCurve: 'continuous',
    padding: Spacing.four,
    gap: Spacing.three,
    shadowOpacity: 0.08,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  checkbox: {
    width: 18,
    height: 18,
    borderRadius: Radius.sm,
    borderCurve: 'continuous',
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submit: {
    marginTop: Spacing.three,
    paddingVertical: Spacing.three,
    borderRadius: Radius.pill,
    alignItems: 'center',
  },
  errorText: {
    fontSize: 15,
    textAlign: 'center',
    marginTop: Spacing.two,
  },
  divider: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    marginVertical: Spacing.four,
  },
  line: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
  },
  social: {
    gap: Spacing.two,
  },
  switchAccount: { alignItems: 'center', paddingVertical: Spacing.three },
  socialCard: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: Spacing.three,
    // 로고가 절대 배치라 왼쪽은 그만큼 비워 둔다. 오른쪽도 같은 값이어야
    // 배지 없는 버튼(구글)의 라벨이 정확히 가운데 온다.
    paddingHorizontal: SOCIAL_SIDE_PAD,
    gap: Spacing.two,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
  },
  socialCardPressed: {
    opacity: 0.85,
  },
  socialLogo: {
    position: 'absolute',
    left: Spacing.four,
  },
  socialLabel: {
    // 남은 폭을 전부 차지한다 — 배지가 레이아웃에 있으므로 라벨은 그만큼
    // 줄어들 뿐 절대 침범하지 못한다 (#835).
    flex: 1,
    fontSize: 17,
    textAlign: 'center',
  },
  recentBadge: {
    // 절대 배치 금지 (#835) — 흐름에 있어야 라벨이 배지 폭을 알고 줄어든다.
    paddingHorizontal: Spacing.two,
    paddingVertical: 3,
    borderRadius: Radius.pill,
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: Spacing.four,
  },
});
