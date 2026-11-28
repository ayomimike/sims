import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { apiRequest, isValidUser, normalizeApiBaseUrl } from './src/api';

const DEFAULT_API_URL = 'http://10.0.2.2:4000/api';
const API_URL_KEY = 'sims_mobile_api_url';
const TOKEN_KEY = 'sims_mobile_token';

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

const roleTools = {
  admin: ['Products', 'Stock movements', 'Sales', 'Reports', 'Team access'],
  storekeeper: ['Products', 'Stock movements', 'Sales', 'Reports'],
  cashier: ['Products', 'Sales'],
};

function Brand() {
  return (
    <View style={styles.brand}>
      <View style={styles.brandMark}><Text style={styles.brandLetter}>S</Text></View>
      <Text style={styles.brandName}>SIMS<Text style={styles.brandPeriod}>.</Text></Text>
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
  if (!value) return '—';
  const date = new Date(value.includes('T') ? value : `${value.replace(' ', 'T')}Z`);
  if (Number.isNaN(date.getTime())) return 'Date unavailable';
  return date.toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' });
}

function ActionButton({ label, onPress, disabled = false, secondary = false }) {
  return (
    <TouchableOpacity
      accessibilityRole="button"
      activeOpacity={0.82}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.button,
        secondary && styles.secondaryButton,
        disabled && styles.buttonDisabled,
      ]}
    >
      {disabled && label === 'Signing in…'
        ? <ActivityIndicator color="#ffffff" />
        : <Text style={[styles.buttonText, secondary && styles.secondaryButtonText]}>{label}</Text>}
    </TouchableOpacity>
  );
}

export default function App() {
  const [apiUrl, setApiUrl] = useState(DEFAULT_API_URL);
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

  useEffect(() => {
    let active = true;

    async function restoreSession() {
      try {
        const [savedApiUrl, token] = await Promise.all([
          readStoredValue(API_URL_KEY),
          readStoredValue(TOKEN_KEY),
        ]);
        const serverUrl = savedApiUrl || DEFAULT_API_URL;
        if (active) setApiUrl(serverUrl);

        if (token) {
          try {
            const result = await apiRequest(serverUrl, '/auth/me', { token });
            if (!isValidUser(result.user)) {
              throw new Error('The SIMS server returned an invalid account.');
            }
            if (active) {
              setToken(token);
              setUser(result.user);
            }
          } catch (error) {
            if (error.status === 401) {
              await deleteStoredValue(TOKEN_KEY);
            } else if (active) {
              setErrorMessage(error.message);
            }
          }
        }
      } catch {
        if (active) setErrorMessage('Could not load the saved SIMS session. Please try again.');
      } finally {
        if (active) setLoading(false);
      }
    }

    restoreSession();
    return () => { active = false; };
  }, []);

  async function signIn() {
    setErrorMessage('');
    if (!email.trim() || !password) {
      setErrorMessage('Enter your email address and password.');
      return;
    }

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
      setApiUrl(serverUrl);
      setToken(result.token);
      setUser(result.user);
      setPassword('');
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setSigningIn(false);
    }
  }

  async function signOut() {
    try {
      await deleteStoredValue(TOKEN_KEY);
      setUser(null);
      setToken(null);
      setDashboard(null);
      setPassword('');
      setErrorMessage('');
    } catch {
      setErrorMessage('Could not clear the saved sign-in. Please try again.');
    }
  }

  async function refreshDashboard(showSpinner = true) {
    if (!token) return;
    if (showSpinner) setDashboardLoading(true);
    setDashboardError('');
    try {
      const result = await apiRequest(apiUrl, '/dashboard', { token });
      setDashboard(result);
    } catch (error) {
      setDashboardError(error.message);
      if (error.status === 401) {
        await deleteStoredValue(TOKEN_KEY);
        setToken(null);
        setUser(null);
        setDashboard(null);
      }
    } finally {
      setDashboardLoading(false);
    }
  }

  useEffect(() => {
    if (user && token) refreshDashboard(true);
  }, [user, token, apiUrl]);

  if (loading) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <StatusBar barStyle="dark-content" />
        <View style={styles.loadingScreen}>
          <ActivityIndicator color="#b8741a" size="large" />
          <Text style={styles.loadingText}>Checking your SIMS session…</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" />
      {user ? (
        <ScrollView
          contentContainerStyle={styles.homeScroll}
          refreshControl={
            <RefreshControl
              refreshing={dashboardLoading}
              onRefresh={() => refreshDashboard(false)}
              colors={["#b8741a"]}
              tintColor="#b8741a"
            />
          }
        >
          <View style={styles.homeHeader}>
            <Brand />
            <TouchableOpacity accessibilityRole="button" onPress={signOut} style={styles.signOutButton}>
              <Text style={styles.signOutText}>Sign out</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.homeContent}>
            <Text style={styles.eyebrow}>MOBILE DASHBOARD</Text>
            <Text style={styles.homeTitle}>Welcome, {user.name.split(' ')[0]}.</Text>
            <Text style={styles.homeSubtitle}>{roleLabels[user.role]} · Pull down to refresh</Text>

            {dashboardError ? (
              <View accessibilityRole="alert" style={styles.errorBox}>
                <Text style={styles.errorText}>{dashboardError}</Text>
              </View>
            ) : null}

            {dashboardLoading && !dashboard ? (
              <View style={styles.dashboardLoading}>
                <ActivityIndicator color="#b8741a" size="small" />
                <Text style={styles.loadingText}>Loading store data…</Text>
              </View>
            ) : dashboard ? (
              <>
                <View style={styles.summaryGrid}>
                  <View style={styles.summaryCard}>
                    <Text style={styles.summaryLabel}>Products</Text>
                    <Text style={styles.summaryValue}>{Number(dashboard.totals?.products || 0)}</Text>
                    <Text style={styles.summaryHint}>Active items</Text>
                  </View>
                  <View style={styles.summaryCard}>
                    <Text style={styles.summaryLabel}>Stock value</Text>
                    <Text style={styles.summaryValueSmall}>{formatNaira(dashboard.totals?.stock_value)}</Text>
                    <Text style={styles.summaryHint}>At cost price</Text>
                  </View>
                  <View style={[styles.summaryCard, Number(dashboard.totals?.low_stock) > 0 && styles.summaryCardWarning]}>
                    <Text style={styles.summaryLabel}>Low stock</Text>
                    <Text style={styles.summaryValue}>{Number(dashboard.totals?.low_stock || 0)}</Text>
                    <Text style={styles.summaryHint}>Needs attention</Text>
                  </View>
                  <View style={styles.summaryCard}>
                    <Text style={styles.summaryLabel}>Today</Text>
                    <Text style={styles.summaryValue}>{Number(dashboard.totals?.today_tx || 0)}</Text>
                    <Text style={styles.summaryHint}>Transactions</Text>
                  </View>
                </View>

                <View style={styles.dashboardSection}>
                  <View style={styles.dashboardSectionHeader}>
                    <Text style={styles.dashboardSectionTitle}>Low-stock items</Text>
                    <Text style={styles.dashboardSectionCount}>{dashboard.low_stock?.length || 0}</Text>
                  </View>
                  {dashboard.low_stock?.length ? dashboard.low_stock.map((item) => (
                    <View key={item.product_id} style={styles.lowStockRow}>
                      <View style={styles.lowStockCopy}>
                        <Text style={styles.lowStockName}>{item.name}</Text>
                        <Text style={styles.lowStockCode}>{item.barcode_value || 'No barcode'}</Text>
                      </View>
                      <View style={styles.lowStockAmount}>
                        <Text style={styles.lowStockQuantity}>{item.quantity}</Text>
                        <Text style={styles.lowStockLevel}>of {item.reorder_level} minimum</Text>
                      </View>
                    </View>
                  )) : (
                    <Text style={styles.emptySectionText}>No products are below their reorder level.</Text>
                  )}
                </View>

                <View style={styles.dashboardSection}>
                  <View style={styles.dashboardSectionHeader}>
                    <Text style={styles.dashboardSectionTitle}>Recent transactions</Text>
                    <Text style={styles.dashboardSectionCount}>{dashboard.recent?.length || 0}</Text>
                  </View>
                  {dashboard.recent?.length ? dashboard.recent.slice(0, 6).map((item) => (
                    <View key={item.transaction_id} style={styles.transactionRow}>
                      <View style={[styles.transactionType, item.type === 'IN' ? styles.transactionIn : item.type === 'OUT' ? styles.transactionOut : styles.transactionAdjust]}>
                        <Text style={styles.transactionTypeText}>{item.type}</Text>
                      </View>
                      <View style={styles.transactionCopy}>
                        <Text style={styles.transactionName}>{item.product_name}</Text>
                        <Text style={styles.transactionMeta}>{item.user_name} · {formatTransactionDate(item.created_at)}</Text>
                      </View>
                      <View style={styles.transactionBalance}>
                        <Text style={styles.transactionQuantity}>{item.type === 'OUT' ? '-' : ''}{item.quantity}</Text>
                        <Text style={styles.transactionBalanceText}>Bal. {item.balance_after}</Text>
                      </View>
                    </View>
                  )) : (
                    <Text style={styles.emptySectionText}>No stock transactions have been recorded yet.</Text>
                  )}
                </View>

                <View style={styles.accountFooter}>
                  <Text style={styles.accountFooterName}>{user.name}</Text>
                  <Text style={styles.accountFooterRole}>{roleLabels[user.role]}</Text>
                </View>
              </>
            ) : null}
          </View>
        </ScrollView>
      ) : (
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.keyboardView}
        >
          <ScrollView contentContainerStyle={styles.loginScroll} keyboardShouldPersistTaps="handled">
            <View style={styles.loginCard}>
              <Brand />
              <Text style={styles.eyebrow}>SMART INVENTORY MANAGEMENT</Text>
              <Text style={styles.loginTitle}>Welcome back</Text>
              <Text style={styles.loginSubtitle}>Sign in to manage your store workspace.</Text>

              {errorMessage ? (
                <View accessibilityRole="alert" style={styles.errorBox}>
                  <Text style={styles.errorText}>{errorMessage}</Text>
                </View>
              ) : null}

              <Text style={styles.fieldLabel}>SIMS server address</Text>
              <TextInput
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                onChangeText={setApiUrl}
                placeholder="http://10.0.2.2:4000/api"
                style={styles.input}
                value={apiUrl}
              />
              <Text style={styles.fieldHint}>For a physical phone, use your computer’s local network IP address.</Text>

              <Text style={styles.fieldLabel}>Email address</Text>
              <TextInput
                autoCapitalize="none"
                autoComplete="email"
                autoCorrect={false}
                keyboardType="email-address"
                onChangeText={setEmail}
                onSubmitEditing={signIn}
                placeholder="you@store.com"
                returnKeyType="next"
                style={styles.input}
                value={email}
              />

              <Text style={styles.fieldLabel}>Password</Text>
              <View style={styles.passwordRow}>
                <TextInput
                  autoCapitalize="none"
                  autoComplete="password"
                  onChangeText={setPassword}
                  onSubmitEditing={signIn}
                  placeholder="Enter your password"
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

              <ActionButton label={signingIn ? 'Signing in…' : 'Sign in'} onPress={signIn} disabled={signingIn} />
              <Text style={styles.loginFootnote}>Ask your SIMS administrator for an account if you do not have one.</Text>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#f5f6f8',
  },
  keyboardView: { flex: 1 },
  loginScroll: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 20,
  },
  loginCard: {
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    padding: 24,
    borderWidth: 1,
    borderColor: '#e5e8ed',
    borderRadius: 16,
    backgroundColor: '#ffffff',
  },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 9, marginBottom: 28 },
  brandMark: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    backgroundColor: '#17233b',
  },
  brandLetter: { color: '#ffffff', fontSize: 17, fontWeight: '800' },
  brandName: { color: '#17233b', fontSize: 22, fontWeight: '800', letterSpacing: -0.5 },
  brandPeriod: { color: '#b8741a' },
  eyebrow: { marginBottom: 7, color: '#b8741a', fontSize: 10, fontWeight: '800', letterSpacing: 1.4 },
  loginTitle: { color: '#17233b', fontSize: 27, fontWeight: '800', letterSpacing: -0.6 },
  loginSubtitle: { marginTop: 6, marginBottom: 22, color: '#778196', fontSize: 14, lineHeight: 20 },
  fieldLabel: { marginTop: 14, marginBottom: 7, color: '#394559', fontSize: 12, fontWeight: '700' },
  input: {
    minHeight: 46,
    paddingHorizontal: 13,
    borderWidth: 1,
    borderColor: '#dce1e8',
    borderRadius: 8,
    backgroundColor: '#ffffff',
    color: '#17233b',
    fontSize: 14,
  },
  fieldHint: { marginTop: 5, color: '#8a94a4', fontSize: 10, lineHeight: 15 },
  passwordRow: { flexDirection: 'row', alignItems: 'center' },
  passwordInput: { flex: 1, paddingRight: 60 },
  passwordToggle: { position: 'absolute', right: 12, padding: 6 },
  passwordToggleText: { color: '#7c8798', fontSize: 11, fontWeight: '700' },
  button: {
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 22,
    paddingHorizontal: 16,
    borderRadius: 8,
    backgroundColor: '#17233b',
  },
  buttonText: { color: '#ffffff', fontSize: 13, fontWeight: '700' },
  buttonDisabled: { opacity: 0.7 },
  secondaryButton: { backgroundColor: '#f2f4f7' },
  secondaryButtonText: { color: '#394559' },
  errorBox: {
    marginBottom: 8,
    padding: 11,
    borderWidth: 1,
    borderColor: '#f0c4bf',
    borderRadius: 8,
    backgroundColor: '#fff5f4',
  },
  errorText: { color: '#a43b32', fontSize: 12, lineHeight: 18 },
  loginFootnote: { marginTop: 17, color: '#929baa', fontSize: 10, lineHeight: 16, textAlign: 'center' },
  loadingScreen: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  loadingText: { color: '#778196', fontSize: 12 },
  homeScroll: { flexGrow: 1, paddingBottom: 28 },
  homeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 10,
  },
  homeHeaderBrand: { marginBottom: 0 },
  signOutButton: { paddingVertical: 9, paddingHorizontal: 12 },
  signOutText: { color: '#536078', fontSize: 12, fontWeight: '700' },
  homeContent: { width: '100%', maxWidth: 560, alignSelf: 'center', padding: 20 },
  homeTitle: { color: '#17233b', fontSize: 29, fontWeight: '800', letterSpacing: -0.7 },
  homeSubtitle: { marginTop: 6, color: '#778196', fontSize: 13, lineHeight: 19 },
  dashboardLoading: { alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 32, minHeight: 100 },
  summaryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 22 },
  summaryCard: { width: '48%', minHeight: 112, padding: 14, borderWidth: 1, borderColor: '#e5e8ed', borderRadius: 11, backgroundColor: '#ffffff' },
  summaryCardWarning: { borderColor: '#ead2a7', backgroundColor: '#fffaf1' },
  summaryLabel: { color: '#7d8899', fontSize: 10, fontWeight: '700' },
  summaryValue: { marginTop: 9, color: '#17233b', fontSize: 26, fontWeight: '800' },
  summaryValueSmall: { marginTop: 10, color: '#17233b', fontSize: 17, fontWeight: '800' },
  summaryHint: { marginTop: 5, color: '#98a1af', fontSize: 9 },
  dashboardSection: { marginTop: 18, overflow: 'hidden', borderWidth: 1, borderColor: '#e5e8ed', borderRadius: 11, backgroundColor: '#ffffff' },
  dashboardSectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#edf0f3' },
  dashboardSectionTitle: { color: '#17233b', fontSize: 12, fontWeight: '800' },
  dashboardSectionCount: { minWidth: 24, paddingVertical: 3, paddingHorizontal: 7, borderRadius: 12, backgroundColor: '#eef1f5', color: '#657187', fontSize: 9, textAlign: 'center', fontWeight: '700' },
  lowStockRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: '#f0f2f5' },
  lowStockCopy: { flex: 1, paddingRight: 10 },
  lowStockName: { color: '#263248', fontSize: 11, fontWeight: '700' },
  lowStockCode: { marginTop: 3, color: '#929baa', fontSize: 9 },
  lowStockAmount: { alignItems: 'flex-end' },
  lowStockQuantity: { color: '#b65d35', fontSize: 15, fontWeight: '800' },
  lowStockLevel: { marginTop: 2, color: '#929baa', fontSize: 8 },
  transactionRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#f0f2f5' },
  transactionType: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', marginRight: 9, borderRadius: 8 },
  transactionIn: { backgroundColor: '#edf7f1' },
  transactionOut: { backgroundColor: '#fff0ee' },
  transactionAdjust: { backgroundColor: '#eef1f7' },
  transactionTypeText: { color: '#536078', fontSize: 8, fontWeight: '800' },
  transactionCopy: { flex: 1, paddingRight: 8 },
  transactionName: { color: '#263248', fontSize: 10, fontWeight: '700' },
  transactionMeta: { marginTop: 3, color: '#929baa', fontSize: 8 },
  transactionBalance: { alignItems: 'flex-end' },
  transactionQuantity: { color: '#263248', fontSize: 11, fontWeight: '800' },
  transactionBalanceText: { marginTop: 3, color: '#929baa', fontSize: 8 },
  emptySectionText: { padding: 16, color: '#929baa', fontSize: 10, lineHeight: 16, textAlign: 'center' },
  accountFooter: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 18, paddingHorizontal: 2 },
  accountFooterName: { color: '#929baa', fontSize: 9 },
  accountFooterRole: { color: '#929baa', fontSize: 9, fontWeight: '700' },
  accountCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
    marginTop: 23,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e5e8ed',
    borderRadius: 12,
    backgroundColor: '#ffffff',
  },
  accountAvatar: {
    width: 45,
    height: 45,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 23,
    backgroundColor: '#fbf2e4',
  },
  accountInitial: { color: '#b8741a', fontSize: 18, fontWeight: '800' },
  accountDetails: { flex: 1 },
  accountName: { color: '#17233b', fontSize: 15, fontWeight: '700' },
  accountEmail: { marginTop: 3, color: '#8490a1', fontSize: 11 },
  roleBadge: { alignSelf: 'flex-start', overflow: 'hidden', marginTop: 8, paddingVertical: 4, paddingHorizontal: 8, borderRadius: 12, backgroundColor: '#eef1f7', color: '#435572', fontSize: 9, fontWeight: '700' },
  statusCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    marginTop: 12,
    padding: 15,
    borderWidth: 1,
    borderColor: '#d8eadf',
    borderRadius: 11,
    backgroundColor: '#f2faf5',
  },
  statusDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: '#3b9967' },
  statusCopy: { flex: 1 },
  statusTitle: { color: '#276f4a', fontSize: 12, fontWeight: '700' },
  statusDescription: { marginTop: 3, color: '#5d8870', fontSize: 10, lineHeight: 15 },
  toolsSection: { marginTop: 27 },
  toolsTitle: { color: '#17233b', fontSize: 16, fontWeight: '800' },
  toolsSubtitle: { marginTop: 4, color: '#778196', fontSize: 11, lineHeight: 16 },
  toolList: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 13 },
  toolChip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 8, paddingHorizontal: 10, borderWidth: 1, borderColor: '#e3e7ed', borderRadius: 18, backgroundColor: '#ffffff' },
  toolCheck: { color: '#3b9967', fontSize: 10, fontWeight: '800' },
  toolText: { color: '#4d5a70', fontSize: 10, fontWeight: '600' },
  buildNote: { marginTop: 22, padding: 15, borderRadius: 10, backgroundColor: '#17233b' },
  buildNoteTitle: { color: '#ffffff', fontSize: 12, fontWeight: '700' },
  buildNoteText: { marginTop: 5, color: '#c4ccda', fontSize: 10, lineHeight: 15 },
});
