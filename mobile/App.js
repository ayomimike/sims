import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as SecureStore from 'expo-secure-store';
import { useFonts } from 'expo-font';
import {
  BricolageGrotesque_600SemiBold,
  BricolageGrotesque_700Bold,
} from '@expo-google-fonts/bricolage-grotesque';
import {
  PublicSans_400Regular,
  PublicSans_600SemiBold,
} from '@expo-google-fonts/public-sans';
import { apiRequest, isValidUser, normalizeApiBaseUrl } from './src/api';

const DEFAULT_API_URL = 'http://10.0.2.2:4000/api';
const API_URL_KEY = 'sims_mobile_api_url';
const TOKEN_KEY = 'sims_mobile_token';

// Two typefaces: Bricolage Grotesque for headings and figures, Public Sans for everything else.
const HEADING = 'BricolageGrotesque_700Bold';
const HEADING_MEDIUM = 'BricolageGrotesque_600SemiBold';
const BODY = 'PublicSans_400Regular';
const BODY_BOLD = 'PublicSans_600SemiBold';

// Same palette as the web app: ink is the base, amber is the single accent.
const colors = {
  ink: '#17233b',
  inkSoft: '#273750',
  amber: '#b8741a',
  amberText: '#8f5710',
  amberLight: '#fbf2e4',
  paper: '#f4f5f7',
  white: '#ffffff',
  text: '#202b3d',
  muted: '#5b677a',
  line: '#e6e9ee',
  red: '#a8321f',
  redLight: '#fdf0ee',
  green: '#1a7a4d',
};

async function readStoredValue(key) {
  if (Platform.OS === 'web') {
    return globalThis.localStorage?.getItem(key) || null;
  }
  return SecureStore.getItemAsync(key);
}

async function writeStoredValue(key, value) {
  if (Platform.OS === 'web') {
    globalThis.localStorage?.setItem(key, value);
    return;
  }
  await SecureStore.setItemAsync(key, value);
}

async function deleteStoredValue(key) {
  if (Platform.OS === 'web') {
    globalThis.localStorage?.removeItem(key);
    return;
  }
  await SecureStore.deleteItemAsync(key);
}

const roleLabels = {
  admin: 'Administrator',
  storekeeper: 'Storekeeper',
  cashier: 'Cashier',
};

const typeLabels = {
  IN: 'Stock in',
  OUT: 'Stock out',
  ADJUST: 'Adjusted',
};

function Brand({ light = false }) {
  return (
    <View style={styles.brand}>
      <View style={styles.brandMark}><Text style={styles.brandLetter}>S</Text></View>
      <Text style={[styles.brandName, light && { color: colors.white }]}>SIMS</Text>
    </View>
  );
}

function formatNaira(value) {
  const number = Number(value) || 0;
  try {
    return `₦${number.toLocaleString('en-NG', { maximumFractionDigits: 2 })}`;
  } catch {
    return `₦${number.toFixed(2)}`;
  }
}

function formatTransactionDate(value) {
  if (!value) return 'No date';
  const date = new Date(value.includes('T') ? value : `${value.replace(' ', 'T')}Z`);
  if (Number.isNaN(date.getTime())) return 'Date unavailable';
  return date.toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' });
}

function PrimaryButton({ label, onPress, busy = false, tone = 'primary' }) {
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityState={{ disabled: busy, busy }}
      activeOpacity={0.85}
      disabled={busy}
      onPress={onPress}
      style={[styles.button, tone === 'quiet' && styles.buttonQuiet, busy && styles.buttonBusy]}
    >
      {busy
        ? <ActivityIndicator color={colors.white} />
        : <Text style={[styles.buttonText, tone === 'quiet' && styles.buttonQuietText]}>{label}</Text>}
    </TouchableOpacity>
  );
}

function Stat({ label, value, note, flagged = false }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={[styles.statValue, flagged && { color: colors.red }]}>{value}</Text>
      <Text style={styles.statNote}>{note}</Text>
    </View>
  );
}

function Root() {
  const insets = useSafeAreaInsets();
  const [fontsLoaded, fontError] = useFonts({
    BricolageGrotesque_600SemiBold,
    BricolageGrotesque_700Bold,
    PublicSans_400Regular,
    PublicSans_600SemiBold,
  });

  const [apiUrl, setApiUrl] = useState(DEFAULT_API_URL);
  const [serverOpen, setServerOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(null);
  const [dashboard, setDashboard] = useState(null);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [dashboardError, setDashboardError] = useState('');
  const [loading, setLoading] = useState(true);
  const [signingIn, setSigningIn] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [retryToken, setRetryToken] = useState(null);

  const passwordRef = useRef(null);
  // Refs, not state: they must change immediately, before React re-renders.
  const signingInRef = useRef(false);
  const sessionRef = useRef(0);
  const dashboardAbortRef = useRef(null);

  async function restoreSession() {
    setLoading(true);
    setErrorMessage('');
    setRetryToken(null);
    try {
      const [savedApiUrl, savedToken] = await Promise.all([
        readStoredValue(API_URL_KEY),
        readStoredValue(TOKEN_KEY),
      ]);
      const serverUrl = savedApiUrl || DEFAULT_API_URL;
      setApiUrl(serverUrl);

      if (savedToken) {
        try {
          const result = await apiRequest(serverUrl, '/auth/me', { token: savedToken });
          if (!isValidUser(result.user)) {
            throw new Error('The SIMS server returned an invalid account.');
          }
          setToken(savedToken);
          setUser(result.user);
        } catch (error) {
          if (error.status === 401) {
            await deleteStoredValue(TOKEN_KEY);
            setErrorMessage('Your session has expired. Sign in again to continue.');
          } else {
            // Keep the token so Try again works, and open the server box so the address can be fixed.
            setErrorMessage(error.message);
            setRetryToken(savedToken);
            setServerOpen(true);
          }
        }
      }
    } catch {
      setErrorMessage('Could not load the saved SIMS session. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    restoreSession();
    return () => dashboardAbortRef.current?.abort();
  }, []);

  async function signIn() {
    // A second Enter press or tap lands here before the first request has finished.
    if (signingInRef.current) return;
    setErrorMessage('');
    if (!email.trim() || !password) {
      setErrorMessage('Enter your email address and password to sign in.');
      return;
    }

    signingInRef.current = true;
    setSigningIn(true);
    try {
      const serverUrl = normalizeApiBaseUrl(apiUrl);
      await writeStoredValue(API_URL_KEY, serverUrl);
      const result = await apiRequest(serverUrl, '/auth/login', {
        method: 'POST',
        body: { email: email.trim(), password },
      });
      if (typeof result.token !== 'string' || !isValidUser(result.user)) {
        throw new Error('The SIMS server returned an invalid sign-in response.');
      }

      await writeStoredValue(TOKEN_KEY, result.token);
      sessionRef.current += 1;
      setApiUrl(serverUrl);
      setRetryToken(null);
      setToken(result.token);
      setUser(result.user);
      setPassword('');
    } catch (error) {
      setErrorMessage(error.message);
      if (error.code === 'TIMEOUT' || /reach the SIMS server/.test(error.message)) setServerOpen(true);
    } finally {
      signingInRef.current = false;
      setSigningIn(false);
    }
  }

  async function signOut() {
    // Invalidate anything still in flight so it cannot land in the next user's session.
    sessionRef.current += 1;
    dashboardAbortRef.current?.abort();
    dashboardAbortRef.current = null;
    setUser(null);
    setToken(null);
    setDashboard(null);
    setDashboardError('');
    setDashboardLoading(false);
    setPassword('');
    setErrorMessage('');
    try {
      await deleteStoredValue(TOKEN_KEY);
    } catch {
      setErrorMessage('You are signed out here, but the saved sign-in could not be cleared from this phone.');
    }
  }

  async function refreshDashboard(showSpinner = true) {
    if (!token) return;
    const sessionId = sessionRef.current;
    dashboardAbortRef.current?.abort();
    const controller = new AbortController();
    dashboardAbortRef.current = controller;
    const stale = () => sessionId !== sessionRef.current || controller.signal.aborted;

    if (showSpinner) setDashboardLoading(true);
    setDashboardError('');
    try {
      const result = await apiRequest(apiUrl, '/dashboard', { token, signal: controller.signal });
      if (stale()) return;
      setDashboard(result);
    } catch (error) {
      if (stale()) return;
      setDashboardError(error.message);
      if (error.status === 401) {
        await deleteStoredValue(TOKEN_KEY);
        setToken(null);
        setUser(null);
        setDashboard(null);
        setErrorMessage('Your session has expired. Sign in again to continue.');
      }
    } finally {
      if (!stale()) setDashboardLoading(false);
    }
  }

  useEffect(() => {
    if (user && token) refreshDashboard(true);
  }, [user, token, apiUrl]);

  if (loading || (!fontsLoaded && !fontError)) {
    return (
      <View style={[styles.loadingScreen, { paddingTop: insets.top }]}>
        <StatusBar barStyle="light-content" backgroundColor={colors.ink} />
        <Brand light />
        <ActivityIndicator color={colors.white} size="large" />
        <Text style={styles.loadingText}>Connecting to your store…</Text>
      </View>
    );
  }

  if (user) {
    const totals = dashboard?.totals || {};
    const lowStock = dashboard?.low_stock || [];
    const recent = (dashboard?.recent || []).slice(0, 6);
    const lowCount = Number(totals.low_stock) || 0;

    return (
      <View style={styles.screen}>
        <StatusBar barStyle="light-content" backgroundColor={colors.ink} />
        <ScrollView
          contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}
          refreshControl={(
            <RefreshControl
              refreshing={dashboardLoading && !!dashboard}
              onRefresh={() => refreshDashboard(false)}
              colors={[colors.amber]}
              tintColor={colors.white}
              progressViewOffset={insets.top}
            />
          )}
        >
          <View style={[styles.hero, { paddingTop: insets.top + 12 }]}>
            <View style={styles.heroTop}>
              <Brand light />
              <TouchableOpacity accessibilityRole="button" onPress={signOut} style={styles.signOutButton}>
                <Text style={styles.signOutText}>Sign out</Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.heroGreeting}>Hi {user.name.split(' ')[0]}, here is your store today.</Text>
            <Text style={styles.heroRole}>{roleLabels[user.role]}</Text>
            <Text style={styles.heroLabel}>Stock on hand</Text>
            <Text style={styles.heroValue}>{dashboard ? formatNaira(totals.stock_value) : '₦ …'}</Text>
          </View>

          <View style={styles.body}>
            {dashboardError ? (
              <View accessibilityRole="alert" style={styles.errorBox}>
                <Text style={styles.errorTitle}>Could not refresh your store data</Text>
                <Text style={styles.errorText}>{dashboardError}</Text>
                <TouchableOpacity accessibilityRole="button" onPress={() => refreshDashboard(true)} style={styles.inlineAction}>
                  <Text style={styles.inlineActionText}>Try again</Text>
                </TouchableOpacity>
              </View>
            ) : null}

            {dashboardLoading && !dashboard ? (
              <View style={styles.dashboardLoading}>
                <ActivityIndicator color={colors.ink} />
                <Text style={styles.mutedText}>Loading store data…</Text>
              </View>
            ) : dashboard ? (
              <>
                <View style={styles.statRow}>
                  <Stat label="Products" value={Number(totals.products) || 0} note="active items" />
                  <View style={styles.statDivider} />
                  <Stat
                    label="Low stock"
                    value={lowCount}
                    note={lowCount > 0 ? 'need restocking' : 'all fine'}
                    flagged={lowCount > 0}
                  />
                  <View style={styles.statDivider} />
                  <Stat label="Today" value={Number(totals.today_tx) || 0} note="movements" />
                </View>

                <Text style={styles.sectionTitle}>Running low</Text>
                <View style={styles.list}>
                  {lowStock.length ? lowStock.map((item) => (
                    <View key={item.product_id} style={styles.row}>
                      <View style={styles.rowMain}>
                        <Text style={styles.rowTitle}>{item.name}</Text>
                        <Text style={styles.rowMeta}>{item.barcode_value || 'No barcode'}</Text>
                      </View>
                      <View style={styles.rowEnd}>
                        <Text style={styles.lowQuantity}>{item.quantity} left</Text>
                        <Text style={styles.rowMeta}>reorder at {item.reorder_level}</Text>
                      </View>
                    </View>
                  )) : (
                    <Text style={styles.emptyText}>Nothing is below its reorder level right now.</Text>
                  )}
                </View>

                <Text style={styles.sectionTitle}>Latest movements</Text>
                <View style={styles.list}>
                  {recent.length ? recent.map((item) => (
                    <View key={item.transaction_id} style={styles.row}>
                      <View style={styles.rowMain}>
                        <Text style={styles.rowTitle}>{item.product_name}</Text>
                        <Text style={styles.rowMeta}>
                          {typeLabels[item.type] || item.type} · {item.user_name} · {formatTransactionDate(item.created_at)}
                        </Text>
                      </View>
                      <View style={styles.rowEnd}>
                        <Text style={styles.rowTitle}>{item.type === 'OUT' ? '−' : item.type === 'IN' ? '+' : ''}{item.quantity}</Text>
                        <Text style={styles.rowMeta}>{item.balance_after} in stock</Text>
                      </View>
                    </View>
                  )) : (
                    <Text style={styles.emptyText}>No stock movements have been recorded yet.</Text>
                  )}
                </View>
                <Text style={styles.pullHint}>Pull down to refresh</Text>
              </>
            ) : null}
          </View>
        </ScrollView>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.loginRoot}>
      <StatusBar barStyle="light-content" backgroundColor={colors.ink} />
      <ScrollView
        contentContainerStyle={styles.loginScroll}
        keyboardShouldPersistTaps="handled"
      >
        <View style={[styles.loginHero, { paddingTop: insets.top + 24 }]}>
          <Brand light />
          <Text style={styles.loginHeadline}>Know what is on your shelves.</Text>
          <Text style={styles.loginLead}>Sign in to check stock, low items and today's movements.</Text>
        </View>

        <View style={[styles.sheet, { paddingBottom: insets.bottom + 28 }]}>
          {errorMessage ? (
            <View accessibilityRole="alert" style={styles.errorBox}>
              <Text style={styles.errorTitle}>{retryToken ? 'Could not reach your store' : 'Could not sign in'}</Text>
              <Text style={styles.errorText}>{errorMessage}</Text>
              {retryToken ? (
                <TouchableOpacity accessibilityRole="button" onPress={restoreSession} style={styles.inlineAction}>
                  <Text style={styles.inlineActionText}>Try again</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}

          <Text style={styles.fieldLabel}>Email address</Text>
          <TextInput
            accessibilityLabel="Email address"
            autoCapitalize="none"
            autoComplete="email"
            autoCorrect={false}
            keyboardType="email-address"
            onChangeText={setEmail}
            onSubmitEditing={() => passwordRef.current?.focus()}
            placeholder="you@store.com"
            placeholderTextColor="#7c8798"
            returnKeyType="next"
            blurOnSubmit={false}
            style={styles.input}
            value={email}
          />

          <Text style={styles.fieldLabel}>Password</Text>
          <View style={styles.passwordRow}>
            <TextInput
              ref={passwordRef}
              accessibilityLabel="Password"
              autoCapitalize="none"
              autoComplete="password"
              onChangeText={setPassword}
              onSubmitEditing={signIn}
              placeholder="Your password"
              placeholderTextColor="#7c8798"
              returnKeyType="go"
              secureTextEntry={!showPassword}
              style={[styles.input, styles.passwordInput]}
              value={password}
            />
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
              onPress={() => setShowPassword(!showPassword)}
              style={styles.passwordToggle}
            >
              <Text style={styles.passwordToggleText}>{showPassword ? 'Hide' : 'Show'}</Text>
            </TouchableOpacity>
          </View>

          <PrimaryButton label="Sign in" onPress={signIn} busy={signingIn} />

          <View style={styles.serverBlock}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityState={{ expanded: serverOpen }}
              onPress={() => setServerOpen(!serverOpen)}
              style={styles.serverToggle}
            >
              <Text style={styles.serverToggleText}>
                {serverOpen ? 'Hide server address' : 'Change server address'}
              </Text>
            </TouchableOpacity>
            {serverOpen ? (
              <>
                <TextInput
                  accessibilityLabel="SIMS server address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  onChangeText={setApiUrl}
                  placeholder="http://192.168.1.20:4000/api"
                  placeholderTextColor="#7c8798"
                  style={styles.input}
                  value={apiUrl}
                />
                <Text style={styles.fieldHint}>
                  On a real phone, use your computer's network address, for example http://192.168.1.20:4000. The Android emulator uses 10.0.2.2.
                </Text>
              </>
            ) : null}
          </View>

          <Text style={styles.footnote}>No account yet? Ask your SIMS administrator to add you.</Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <Root />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.paper },
  loadingScreen: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 20, backgroundColor: colors.ink },
  loadingText: { color: '#c9d1df', fontFamily: BODY, fontSize: 16 },

  brand: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  brandMark: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: colors.amber },
  brandLetter: { color: colors.white, fontFamily: HEADING, fontSize: 20 },
  brandName: { color: colors.ink, fontFamily: HEADING, fontSize: 22, letterSpacing: 0.5 },

  loginRoot: { flex: 1, backgroundColor: colors.ink },
  loginScroll: { flexGrow: 1, backgroundColor: colors.ink },
  loginHero: { paddingHorizontal: 24, paddingBottom: 36 },
  loginHeadline: { marginTop: 36, color: colors.white, fontFamily: HEADING, fontSize: 34, lineHeight: 40 },
  loginLead: { marginTop: 12, color: '#c9d1df', fontFamily: BODY, fontSize: 17, lineHeight: 26 },
  sheet: {
    flex: 1,
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    paddingHorizontal: 24,
    paddingTop: 28,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    backgroundColor: colors.paper,
  },
  fieldLabel: { marginTop: 18, marginBottom: 8, color: colors.text, fontFamily: BODY_BOLD, fontSize: 15 },
  input: {
    minHeight: 52,
    paddingHorizontal: 14,
    borderWidth: 1.5,
    borderColor: '#b9c1cd',
    borderRadius: 12,
    backgroundColor: colors.white,
    color: colors.text,
    fontFamily: BODY,
    fontSize: 16,
  },
  fieldHint: { marginTop: 8, color: colors.muted, fontFamily: BODY, fontSize: 14, lineHeight: 21 },
  passwordRow: { flexDirection: 'row', alignItems: 'center' },
  passwordInput: { flex: 1, paddingRight: 72 },
  passwordToggle: { position: 'absolute', right: 4, minWidth: 56, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  passwordToggleText: { color: colors.amberText, fontFamily: BODY_BOLD, fontSize: 15 },

  button: { minHeight: 54, alignItems: 'center', justifyContent: 'center', marginTop: 26, paddingHorizontal: 16, borderRadius: 12, backgroundColor: colors.ink },
  buttonBusy: { opacity: 0.75 },
  buttonText: { color: colors.white, fontFamily: BODY_BOLD, fontSize: 17 },
  buttonQuiet: { backgroundColor: colors.white },
  buttonQuietText: { color: colors.ink },

  serverBlock: { marginTop: 20 },
  serverToggle: { minHeight: 48, justifyContent: 'center' },
  serverToggleText: { color: colors.amberText, fontFamily: BODY_BOLD, fontSize: 15, textDecorationLine: 'underline' },
  footnote: { marginTop: 16, color: colors.muted, fontFamily: BODY, fontSize: 14, lineHeight: 21 },

  errorBox: { marginBottom: 6, padding: 14, borderWidth: 1.5, borderColor: colors.red, borderRadius: 12, backgroundColor: colors.redLight },
  errorTitle: { color: colors.red, fontFamily: BODY_BOLD, fontSize: 15 },
  errorText: { marginTop: 4, color: colors.text, fontFamily: BODY, fontSize: 15, lineHeight: 22 },
  inlineAction: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center', marginTop: 4 },
  inlineActionText: { color: colors.red, fontFamily: BODY_BOLD, fontSize: 15, textDecorationLine: 'underline' },

  hero: { paddingHorizontal: 24, paddingBottom: 32, borderBottomLeftRadius: 28, borderBottomRightRadius: 28, backgroundColor: colors.ink },
  heroTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  signOutButton: { minHeight: 48, minWidth: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  signOutText: { color: '#e3e8f0', fontFamily: BODY_BOLD, fontSize: 15, textDecorationLine: 'underline' },
  heroGreeting: { marginTop: 20, color: colors.white, fontFamily: HEADING_MEDIUM, fontSize: 24, lineHeight: 30 },
  heroRole: { marginTop: 4, color: '#c9d1df', fontFamily: BODY, fontSize: 15 },
  heroLabel: { marginTop: 28, color: '#c9d1df', fontFamily: BODY, fontSize: 15 },
  heroValue: { marginTop: 2, color: colors.white, fontFamily: HEADING, fontSize: 44, lineHeight: 52 },

  body: { width: '100%', maxWidth: 560, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 20 },
  dashboardLoading: { alignItems: 'center', gap: 10, paddingVertical: 40 },
  mutedText: { color: colors.muted, fontFamily: BODY, fontSize: 16 },

  statRow: { flexDirection: 'row', paddingVertical: 16, borderRadius: 16, backgroundColor: colors.white },
  stat: { flex: 1, paddingHorizontal: 14 },
  statDivider: { width: 1, backgroundColor: colors.line },
  statLabel: { color: colors.muted, fontFamily: BODY, fontSize: 14 },
  statValue: { marginTop: 4, color: colors.ink, fontFamily: HEADING, fontSize: 30, lineHeight: 36 },
  statNote: { color: colors.muted, fontFamily: BODY, fontSize: 13 },

  sectionTitle: { marginTop: 28, marginBottom: 10, color: colors.ink, fontFamily: HEADING, fontSize: 21 },
  list: { overflow: 'hidden', borderRadius: 16, backgroundColor: colors.white },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: colors.line },
  rowMain: { flex: 1, paddingRight: 12 },
  rowEnd: { alignItems: 'flex-end' },
  rowTitle: { color: colors.text, fontFamily: BODY_BOLD, fontSize: 16, lineHeight: 22 },
  rowMeta: { marginTop: 2, color: colors.muted, fontFamily: BODY, fontSize: 13, lineHeight: 19 },
  lowQuantity: { color: colors.red, fontFamily: BODY_BOLD, fontSize: 16 },
  emptyText: { padding: 18, color: colors.muted, fontFamily: BODY, fontSize: 16, lineHeight: 24 },
  pullHint: { marginTop: 20, color: colors.muted, fontFamily: BODY, fontSize: 14, textAlign: 'center' },
});
