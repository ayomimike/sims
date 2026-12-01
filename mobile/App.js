import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import * as SecureStore from 'expo-secure-store';
import { apiRequest, isValidUser, normalizeApiBaseUrl } from './src/api';
import NativePages from './src/NativePages';

const DEFAULT_API_URL = 'https://smart-inventory-server-production.up.railway.app/api';
const TOKEN_KEY = 'sims_mobile_token';
const MINIMUM_SPLASH_DURATION_MS = 1400;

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

const mobileNavigation = [
  { route: 'dashboard', label: 'Dashboard', roles: ['admin', 'storekeeper', 'cashier'] },
  { route: 'products', label: 'Products', roles: ['admin', 'storekeeper', 'cashier'] },
  { route: 'scan', label: 'Scan', roles: ['admin', 'storekeeper'] },
  { route: 'stock-in', label: 'Stock in', roles: ['admin', 'storekeeper'] },
  { route: 'stock-out', label: 'Stock out', roles: ['admin', 'storekeeper'] },
  { route: 'sales', label: 'Sales', roles: ['admin', 'storekeeper', 'cashier'] },
  { route: 'labels', label: 'Labels', roles: ['admin', 'storekeeper'] },
  { route: 'reports', label: 'Reports', roles: ['admin', 'storekeeper'] },
  { route: 'alerts', label: 'Alerts', roles: ['admin', 'storekeeper', 'cashier'] },
  { route: 'suppliers', label: 'Suppliers', roles: ['admin', 'storekeeper'] },
  { route: 'users', label: 'Users', roles: ['admin'] },
  { route: 'settings', label: 'Settings', roles: ['admin', 'storekeeper', 'cashier'] },
];

function Brand({ compact = false }) {
  return (
    <View style={[styles.brand, compact && styles.homeHeaderBrand]}>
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

function AppContent() {
  const apiUrl = DEFAULT_API_URL;
  const { width: screenWidth } = useWindowDimensions();
  const cartPosition = useRef(new Animated.Value(0)).current;
  const splashStartedAt = useRef(Date.now());
  const cartTrackWidth = Math.max(170, Math.min(300, screenWidth - 80));
  const cartTravel = cartTrackWidth - 50;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(null);
  const [dashboard, setDashboard] = useState(null);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [dashboardError, setDashboardError] = useState('');
  const [activeScreen, setActiveScreen] = useState('dashboard');
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [pageRefreshKey, setPageRefreshKey] = useState(0);
  const [productToOpen, setProductToOpen] = useState(null);
  const [products, setProducts] = useState([]);
  const [productsLoading, setProductsLoading] = useState(false);
  const [productsError, setProductsError] = useState('');
  const [productSearch, setProductSearch] = useState('');
  const [selectedProduct, setSelectedProduct] = useState(null);
  const [productDetailLoading, setProductDetailLoading] = useState(false);
  const [scannerVisible, setScannerVisible] = useState(false);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const productRequestId = useRef(0);
  const barcodeHandled = useRef(false);
  const [loading, setLoading] = useState(true);
  const [signingIn, setSigningIn] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    if (!loading) return undefined;

    cartPosition.setValue(0);
    const animation = Animated.loop(Animated.timing(cartPosition, {
      toValue: cartTravel,
      duration: 1600,
      easing: Easing.linear,
      useNativeDriver: true,
    }));
    animation.start();
    return () => animation.stop();
  }, [cartPosition, cartTravel, loading]);

  useEffect(() => {
    let active = true;

    async function restoreSession() {
      try {
        const token = await readStoredValue(TOKEN_KEY);

        if (token) {
          try {
            const result = await apiRequest(apiUrl, '/auth/me', { token });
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
        const splashTimeRemaining = Math.max(
          0,
          MINIMUM_SPLASH_DURATION_MS - (Date.now() - splashStartedAt.current),
        );
        if (splashTimeRemaining) {
          await new Promise((resolve) => setTimeout(resolve, splashTimeRemaining));
        }
        if (active) setLoading(false);
      }
    }

    restoreSession();
    return () => { active = false; };
  }, []);

  async function signIn() {
    setErrorMessage('');
    const emailAddress = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailAddress) || !password) {
      setErrorMessage('Enter a valid email address and password.');
      return;
    }

    setSigningIn(true);
    try {
      const result = await apiRequest(apiUrl, '/auth/login', {
        method: 'POST',
        body: { email: emailAddress, password },
      });
      if (typeof result.token !== 'string' || !isValidUser(result.user)) {
        throw new Error('The SIMS server returned an invalid sign-in response.');
      }

      await writeStoredValue(TOKEN_KEY, result.token);
      setToken(result.token);
      setUser(result.user);
      setPassword('');
    } catch (error) {
      setErrorMessage(error.message);
    } finally {
      setSigningIn(false);
    }
  }

  const signOut = useCallback(async () => {
    try {
      await deleteStoredValue(TOKEN_KEY);
      setUser(null);
      setToken(null);
      setDashboard(null);
      setProducts([]);
      setSelectedProduct(null);
      setActiveScreen('dashboard');
      setProductToOpen(null);
      setProductSearch('');
      setProductsError('');
      setScannerVisible(false);
      setPassword('');
      setErrorMessage('');
    } catch {
      setErrorMessage('Could not clear the saved sign-in. Please try again.');
    }
  }, []);

  const clearProductToOpen = useCallback(() => setProductToOpen(null), []);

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
        setActiveScreen('dashboard');
        setScannerVisible(false);
      }
    } finally {
      setDashboardLoading(false);
    }
  }

  useEffect(() => {
    if (user && token) refreshDashboard(true);
  }, [user, token, apiUrl]);

  async function refreshProducts(showSpinner = true) {
    const requestId = ++productRequestId.current;
    if (showSpinner) setProductsLoading(true);
    setProductsError('');
    try {
      const query = productSearch.trim()
        ? `?search=${encodeURIComponent(productSearch.trim())}`
        : '';
      const result = await apiRequest(apiUrl, `/products${query}`, { token });
      if (requestId === productRequestId.current) {
        setProducts(Array.isArray(result.products) ? result.products : []);
      }
    } catch (error) {
      if (requestId === productRequestId.current) {
        setProductsError(error.message);
        if (error.status === 401) {
          await deleteStoredValue(TOKEN_KEY);
          setToken(null);
          setUser(null);
          setDashboard(null);
        }
      }
    } finally {
      if (requestId === productRequestId.current) setProductsLoading(false);
    }
  }

  useEffect(() => {
    if (!user || !token || activeScreen !== 'legacy-products' || selectedProduct) return undefined;
    const timeout = setTimeout(() => refreshProducts(), 250);
    return () => {
      clearTimeout(timeout);
      productRequestId.current += 1;
    };
  }, [activeScreen, productSearch, selectedProduct, user, token, apiUrl]);

  async function openProduct(productId) {
    setProductDetailLoading(true);
    setProductsError('');
    try {
      const result = await apiRequest(apiUrl, `/products/${encodeURIComponent(productId)}`, { token });
      setSelectedProduct(result.product);
    } catch (error) {
      setProductsError(error.message);
    } finally {
      setProductDetailLoading(false);
    }
  }

  async function startScanner() {
    setProductsError('');
    try {
      if (!cameraPermission?.granted) {
        const permission = await requestCameraPermission();
        if (!permission.granted) {
          setProductsError('Camera access is needed to scan. You can still search by name, SKU, or barcode.');
          return;
        }
      }
      barcodeHandled.current = false;
      setScannerVisible(true);
    } catch (error) {
      setProductsError(error.message || 'Camera permission could not be requested.');
    }
  }

  async function handleBarcodeScanned({ data }) {
    if (barcodeHandled.current) return;
    barcodeHandled.current = true;
    setScannerVisible(false);
    setProductsLoading(true);
    setProductsError('');
    try {
      const result = await apiRequest(
        apiUrl,
        `/products/barcode/${encodeURIComponent(data)}`,
        { token },
      );
      const details = await apiRequest(
        apiUrl,
        `/products/${encodeURIComponent(result.product.product_id)}`,
        { token },
      );
      setSelectedProduct(details.product);
      setProductSearch('');
    } catch (error) {
      setProductsError(error.message);
    } finally {
      setProductsLoading(false);
    }
  }

  function closeProductDetails() {
    setSelectedProduct(null);
    setProductsError('');
  }

  function productImageUri(imagePath) {
    if (!imagePath) return null;
    const serverUrl = normalizeApiBaseUrl(apiUrl).replace(/\/api\/?$/, '');
    return `${serverUrl}/product-images/${encodeURIComponent(imagePath)}`;
  }

  const availableNavigation = mobileNavigation.filter((item) => item.roles.includes(user?.role));

  if (loading) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <StatusBar barStyle="dark-content" />
        <View style={styles.loadingScreen}>
          <View style={styles.splashBrand}>
            <View style={styles.splashMark}><Text style={styles.splashMarkLetter}>S</Text></View>
            <Text style={styles.splashBrandName}>SIMS<Text style={styles.splashBrandPeriod}>.</Text></Text>
            <Text style={styles.splashTagline}>SMART INVENTORY MANAGEMENT</Text>
          </View>
          <View style={[styles.cartTrack, { width: cartTrackWidth }]}>
            <View style={styles.cartTrackLine} />
            <Animated.View style={[styles.loadingCart, { transform: [{ translateX: cartPosition }] }]}>
              <View style={styles.cartHandle} />
              <View style={styles.cartBasket} />
              <View style={styles.cartWheelLeft} />
              <View style={styles.cartWheelRight} />
            </Animated.View>
          </View>
          <Text style={styles.loadingText}>Checking your SIMS session…</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" />
      {user ? (
      <>
        <View style={styles.homeScreen}>
          <View style={styles.homeHeader}>
            <View style={styles.homeHeaderBrand}>
              <TouchableOpacity
                accessibilityLabel="Open navigation"
                accessibilityRole="button"
                onPress={() => setNavigationOpen(true)}
                style={styles.menuButton}
              >
                <View style={styles.menuLine} />
                <View style={styles.menuLine} />
                <View style={styles.menuLine} />
              </TouchableOpacity>
              <Brand compact />
            </View>
            <View style={styles.homeHeaderActions}>
              <TouchableOpacity accessibilityRole="button" onPress={signOut} style={styles.signOutButton}>
                <Text style={styles.signOutText}>Sign out</Text>
              </TouchableOpacity>
            </View>
          </View>

          <ScrollView
            style={styles.homeContentScroll}
            contentContainerStyle={styles.homeScroll}
            refreshControl={
              <RefreshControl
                refreshing={activeScreen === 'dashboard' && dashboardLoading}
                onRefresh={() => activeScreen === 'dashboard'
                  ? refreshDashboard(false)
                  : setPageRefreshKey((current) => current + 1)}
                colors={["#b8741a"]}
                tintColor="#b8741a"
              />
            }
          >
          {activeScreen === 'dashboard' ? (
          <View style={styles.homeContent}>
            {activeScreen === 'dashboard' ? (
              <>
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
                </>
              ) : (
                <>
                  <Text style={styles.eyebrow}>PRODUCT INVENTORY</Text>
                  <Text style={styles.homeTitle}>Products</Text>
                  <Text style={styles.homeSubtitle}>Search by product name, brand, SKU, or barcode.</Text>

                  {selectedProduct ? (
                    <View style={styles.productDetails}>
                      <TouchableOpacity
                        accessibilityRole="button"
                        onPress={closeProductDetails}
                        style={styles.backToProducts}
                      >
                        <Text style={styles.backToProductsText}>‹  Back to products</Text>
                      </TouchableOpacity>
                      {productDetailLoading ? (
                        <ActivityIndicator color="#b8741a" style={styles.productDetailLoading} />
                      ) : (
                        <>
                          {productImageUri(selectedProduct.image_path) ? (
                            <Image
                              source={{ uri: productImageUri(selectedProduct.image_path) }}
                              style={styles.productImage}
                              resizeMode="cover"
                            />
                          ) : null}
                          <Text style={styles.productTitle}>{selectedProduct.name}</Text>
                          <Text style={styles.productCode}>
                            {selectedProduct.barcode_value || selectedProduct.sku || 'No barcode or SKU'}
                          </Text>
                          <View style={styles.productFacts}>
                            <View style={styles.productFact}>
                              <Text style={styles.productFactLabel}>In stock</Text>
                              <Text style={styles.productFactValue}>{selectedProduct.quantity}</Text>
                            </View>
                            <View style={styles.productFact}>
                              <Text style={styles.productFactLabel}>Reorder level</Text>
                              <Text style={styles.productFactValue}>{selectedProduct.reorder_level}</Text>
                            </View>
                            <View style={styles.productFact}>
                              <Text style={styles.productFactLabel}>Unit price</Text>
                              <Text style={styles.productFactValue}>{formatNaira(selectedProduct.unit_price)}</Text>
                            </View>
                          </View>
                          {selectedProduct.category_name ? (
                            <Text style={styles.productMetadata}>Category: {selectedProduct.category_name}</Text>
                          ) : null}
                          {selectedProduct.brand ? (
                            <Text style={styles.productMetadata}>Brand: {selectedProduct.brand}</Text>
                          ) : null}
                          {selectedProduct.description ? (
                            <Text style={styles.productDescription}>{selectedProduct.description}</Text>
                          ) : null}
                          {selectedProduct.production_date ? (
                            <Text style={styles.productMetadata}>Production date: {selectedProduct.production_date}</Text>
                          ) : null}
                          {selectedProduct.expiry_date ? (
                            <Text style={styles.productMetadata}>Expiry date: {selectedProduct.expiry_date}</Text>
                          ) : null}
                        </>
                      )}
                    </View>
                  ) : (
                    <>
                      <TextInput
                        accessibilityLabel="Search products"
                        autoCapitalize="none"
                        onChangeText={setProductSearch}
                        placeholder="Search products..."
                        returnKeyType="search"
                        style={styles.productSearchInput}
                        value={productSearch}
                      />
                      <View style={styles.productActions}>
                        <TouchableOpacity
                          accessibilityRole="button"
                          onPress={startScanner}
                          style={styles.scanButton}
                        >
                          <Text style={styles.scanButtonText}>Scan barcode / QR</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          accessibilityRole="button"
                          onPress={() => refreshProducts()}
                          style={styles.refreshProductsButton}
                        >
                          <Text style={styles.refreshProductsText}>Refresh</Text>
                        </TouchableOpacity>
                      </View>

                      {productsError ? (
                        <View accessibilityRole="alert" style={styles.errorBox}>
                          <Text style={styles.errorText}>{productsError}</Text>
                        </View>
                      ) : null}
                      {productDetailLoading ? (
                        <View style={styles.productLookupLoading}>
                          <ActivityIndicator color="#b8741a" size="small" />
                          <Text style={styles.loadingText}>Opening product…</Text>
                        </View>
                      ) : null}
                      {productsLoading && products.length ? (
                        <ActivityIndicator color="#b8741a" style={styles.productRefreshLoading} size="small" />
                      ) : null}
                      {productsLoading && !products.length ? (
                        <View style={styles.dashboardLoading}>
                          <ActivityIndicator color="#b8741a" />
                          <Text style={styles.loadingText}>Loading products…</Text>
                        </View>
                      ) : products.length ? (
                        <View style={styles.productList}>
                          {products.map((product) => (
                            <TouchableOpacity
                              accessibilityRole="button"
                              key={product.product_id}
                              onPress={() => openProduct(product.product_id)}
                              style={styles.productRow}
                            >
                              <View style={styles.productRowCopy}>
                                <Text style={styles.productRowName}>{product.name}</Text>
                                <Text style={styles.productRowCode}>
                                  {product.barcode_value || product.sku || 'No barcode or SKU'}
                                </Text>
                              </View>
                              <View style={styles.productRowStock}>
                                <Text style={[
                                  styles.productRowQuantity,
                                  Number(product.quantity) <= Number(product.reorder_level) && styles.productRowLow,
                                ]}>{product.quantity} in stock</Text>
                                <Text style={styles.productRowPrice}>{formatNaira(product.unit_price)}</Text>
                              </View>
                            </TouchableOpacity>
                          ))}
                        </View>
                      ) : !productsLoading && !productsError ? (
                        <Text style={styles.productEmpty}>
                          {productSearch ? 'No products match your search.' : 'No active products found.'}
                        </Text>
                      ) : null}
                    </>
                  )}
                </>
              )}
            </View>
          ) : (
            <NativePages
              apiUrl={apiUrl}
              initialProductId={productToOpen}
              onNavigate={setActiveScreen}
              onProductFound={(productId) => {
                setProductToOpen(productId);
                setActiveScreen('products');
              }}
              onProductOpened={clearProductToOpen}
              onUnauthorized={signOut}
              screen={activeScreen}
              refreshKey={pageRefreshKey}
              token={token}
              user={user}
            />
          )}
          </ScrollView>
        </View>

          <Modal
            animationType="fade"
            onRequestClose={() => setNavigationOpen(false)}
            transparent
            visible={navigationOpen}
          >
            <View style={styles.navigationOverlay}>
              <TouchableOpacity
                accessibilityLabel="Close navigation"
                accessibilityRole="button"
                activeOpacity={1}
                onPress={() => setNavigationOpen(false)}
                style={styles.navigationBackdrop}
              />
              <SafeAreaView style={styles.navigationDrawer}>
                <View style={styles.navigationDrawerHeader}>
                  <View style={styles.navigationBrand}>
                    <View style={styles.brandMark}><Text style={styles.brandLetter}>S</Text></View>
                    <Text style={styles.navigationBrandName}>SIMS<Text style={styles.brandPeriod}>.</Text></Text>
                  </View>
                  <TouchableOpacity
                    accessibilityLabel="Close navigation"
                    accessibilityRole="button"
                    onPress={() => setNavigationOpen(false)}
                    style={styles.navigationClose}
                  >
                    <Text style={styles.navigationCloseText}>×</Text>
                  </TouchableOpacity>
                </View>
                <Text style={styles.navigationCaption}>WORKSPACE</Text>
                <ScrollView style={styles.navigationList}>
                  {availableNavigation.map((item) => {
                    const selected = activeScreen === item.route;
                    return (
                      <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        key={item.route}
                        onPress={() => {
                          setActiveScreen(item.route);
                          setNavigationOpen(false);
                        }}
                        style={[styles.navigationItem, selected && styles.navigationItemActive]}
                      >
                        <Text style={[styles.navigationText, selected && styles.navigationTextActive]}>
                          {item.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
                <View style={styles.navigationFooter}>
                  <Text style={styles.navigationUser}>{user.name}</Text>
                  <Text style={styles.navigationRole}>{roleLabels[user.role]}</Text>
                </View>
              </SafeAreaView>
            </View>
          </Modal>

          <Modal
            animationType="slide"
            onRequestClose={() => {
              barcodeHandled.current = false;
              setScannerVisible(false);
            }}
            visible={scannerVisible}
          >
            <SafeAreaView style={styles.scannerPage}>
              <View style={styles.scannerHeader}>
                <Text style={styles.scannerTitle}>Scan a product code</Text>
                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={() => {
                    barcodeHandled.current = false;
                    setScannerVisible(false);
                  }}
                  style={styles.scannerClose}
                >
                  <Text style={styles.scannerCloseText}>Close</Text>
                </TouchableOpacity>
              </View>
              {scannerVisible ? (
                <CameraView
                  onBarcodeScanned={handleBarcodeScanned}
                  onMountError={(event) => {
                    setProductsError(event.message || 'The camera could not start.');
                    setScannerVisible(false);
                  }}
                  style={styles.cameraPreview}
                />
              ) : null}
              <Text style={styles.scannerHint}>Hold the barcode or QR code inside the camera view.</Text>
            </SafeAreaView>
          </Modal>
        </>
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
                  autoComplete="current-password"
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

export default function App() {
  return (
    <SafeAreaProvider>
      <AppContent />
    </SafeAreaProvider>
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
  loadingScreen: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18, backgroundColor: '#f5f6f8' },
  splashBrand: { alignItems: 'center' },
  splashMark: { width: 52, height: 52, alignItems: 'center', justifyContent: 'center', marginBottom: 8, borderRadius: 16, backgroundColor: '#17233b' },
  splashMarkLetter: { color: '#ffffff', fontSize: 30, fontWeight: '800' },
  splashBrandName: { color: '#17233b', fontSize: 32, fontWeight: '800', letterSpacing: -0.8 },
  splashBrandPeriod: { color: '#b8741a' },
  splashTagline: { marginTop: 6, color: '#778196', fontSize: 9, fontWeight: '700', letterSpacing: 1.4 },
  cartTrack: { height: 42, justifyContent: 'center', marginTop: 8 },
  cartTrackLine: { position: 'absolute', right: 0, left: 0, top: 21, height: 2, borderRadius: 1, backgroundColor: '#e5e8ed' },
  loadingCart: { position: 'absolute', left: 0, top: 3, width: 50, height: 34 },
  cartHandle: { position: 'absolute', left: 0, top: 6, width: 18, height: 2, borderRadius: 1, backgroundColor: '#17233b', transform: [{ rotate: '52deg' }] },
  cartBasket: { position: 'absolute', left: 13, top: 8, width: 29, height: 16, borderWidth: 2, borderColor: '#b8741a', borderRadius: 3 },
  cartWheelLeft: { position: 'absolute', left: 18, top: 26, width: 6, height: 6, borderRadius: 3, backgroundColor: '#17233b' },
  cartWheelRight: { position: 'absolute', left: 34, top: 26, width: 6, height: 6, borderRadius: 3, backgroundColor: '#17233b' },
  loadingText: { color: '#778196', fontSize: 12 },
  homeScreen: { flex: 1 },
  homeContentScroll: { flex: 1 },
  homeScroll: { flexGrow: 1, paddingBottom: 28 },
  homeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 10,
  },
  homeHeaderActions: { flexDirection: 'row', alignItems: 'center' },
  homeHeaderBrand: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 0 },
  menuButton: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#e5e8ed', borderRadius: 8, backgroundColor: '#ffffff' },
  menuLine: { width: 18, height: 2, marginVertical: 2, borderRadius: 1, backgroundColor: '#17233b' },
  navigationOverlay: { flex: 1, justifyContent: 'flex-start' },
  navigationBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(9, 17, 30, 0.48)' },
  navigationDrawer: { width: '84%', maxWidth: 280, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 16, backgroundColor: '#17233b', elevation: 22 },
  navigationDrawerHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 32 },
  navigationBrand: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  navigationBrandName: { color: '#ffffff', fontSize: 22, fontWeight: '800', letterSpacing: -0.5 },
  navigationClose: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: 'rgba(255,255,255,0.08)' },
  navigationCloseText: { color: '#ffffff', fontSize: 24, lineHeight: 26 },
  navigationCaption: { marginHorizontal: 10, marginBottom: 12, color: '#8995a8', fontSize: 10, fontWeight: '700', letterSpacing: 1.1 },
  navigationList: { flex: 1 },
  navigationItem: { minHeight: 44, justifyContent: 'center', marginBottom: 4, paddingHorizontal: 12, borderLeftWidth: 3, borderLeftColor: 'transparent', borderRadius: 7 },
  navigationItemActive: { borderLeftColor: '#d6963e', backgroundColor: 'rgba(255,255,255,0.09)' },
  navigationText: { color: '#c0c8d4', fontSize: 13, fontWeight: '500' },
  navigationTextActive: { color: '#ffffff' },
  navigationFooter: { marginTop: 'auto', paddingTop: 14, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.11)' },
  navigationUser: { color: '#e4e8ee', fontSize: 12, fontWeight: '700' },
  navigationRole: { marginTop: 3, color: '#8e9aae', fontSize: 10 },
  screenSwitch: { paddingVertical: 9, paddingHorizontal: 10 },
  screenSwitchText: { color: '#b8741a', fontSize: 12, fontWeight: '700' },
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
  productSearchInput: {
    minHeight: 46,
    marginTop: 20,
    paddingHorizontal: 13,
    borderWidth: 1,
    borderColor: '#dce1e8',
    borderRadius: 8,
    backgroundColor: '#ffffff',
    color: '#17233b',
    fontSize: 14,
  },
  productActions: { flexDirection: 'row', gap: 9, marginTop: 10 },
  scanButton: {
    flex: 1,
    minHeight: 43,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: '#17233b',
  },
  scanButtonText: { color: '#ffffff', fontSize: 12, fontWeight: '700' },
  refreshProductsButton: {
    minHeight: 43,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 15,
    borderWidth: 1,
    borderColor: '#dce1e8',
    borderRadius: 8,
    backgroundColor: '#ffffff',
  },
  refreshProductsText: { color: '#536078', fontSize: 11, fontWeight: '700' },
  productList: { marginTop: 14, overflow: 'hidden', borderWidth: 1, borderColor: '#e5e8ed', borderRadius: 11, backgroundColor: '#ffffff' },
  productRow: { flexDirection: 'row', alignItems: 'center', minHeight: 68, paddingHorizontal: 13, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: '#f0f2f5' },
  productRowCopy: { flex: 1, paddingRight: 10 },
  productRowName: { color: '#263248', fontSize: 12, fontWeight: '700' },
  productRowCode: { marginTop: 4, color: '#929baa', fontSize: 9 },
  productRowStock: { alignItems: 'flex-end' },
  productRowQuantity: { color: '#3b9967', fontSize: 10, fontWeight: '700' },
  productRowLow: { color: '#b65d35' },
  productRowPrice: { marginTop: 4, color: '#778196', fontSize: 9 },
  productEmpty: { marginTop: 14, padding: 18, borderWidth: 1, borderColor: '#e5e8ed', borderRadius: 10, backgroundColor: '#ffffff', color: '#929baa', fontSize: 11, textAlign: 'center' },
  productDetails: { marginTop: 18, padding: 16, borderWidth: 1, borderColor: '#e5e8ed', borderRadius: 11, backgroundColor: '#ffffff' },
  backToProducts: { alignSelf: 'flex-start', marginBottom: 14 },
  backToProductsText: { color: '#b8741a', fontSize: 11, fontWeight: '700' },
  productDetailLoading: { marginVertical: 30 },
  productLookupLoading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 16 },
  productRefreshLoading: { marginTop: 12 },
  productImage: { width: '100%', height: 190, marginBottom: 14, borderRadius: 8, backgroundColor: '#f2f4f7' },
  productTitle: { color: '#17233b', fontSize: 20, fontWeight: '800' },
  productCode: { marginTop: 5, color: '#8993a2', fontSize: 10 },
  productFacts: { flexDirection: 'row', gap: 8, marginTop: 16 },
  productFact: { flex: 1, minHeight: 65, justifyContent: 'center', padding: 9, borderRadius: 8, backgroundColor: '#f5f6f8' },
  productFactLabel: { color: '#8993a2', fontSize: 8, fontWeight: '600' },
  productFactValue: { marginTop: 5, color: '#263248', fontSize: 11, fontWeight: '800' },
  productMetadata: { marginTop: 11, color: '#536078', fontSize: 10, lineHeight: 16 },
  productDescription: { marginTop: 14, color: '#536078', fontSize: 11, lineHeight: 17 },
  scannerPage: { flex: 1, backgroundColor: '#101828' },
  scannerHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, paddingVertical: 12 },
  scannerTitle: { color: '#ffffff', fontSize: 15, fontWeight: '700' },
  scannerClose: { paddingVertical: 8, paddingHorizontal: 10 },
  scannerCloseText: { color: '#ffffff', fontSize: 12, fontWeight: '700' },
  cameraPreview: { flex: 1 },
  scannerHint: { paddingHorizontal: 20, paddingVertical: 16, color: '#d0d5dd', fontSize: 11, textAlign: 'center' },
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
