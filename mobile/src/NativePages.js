import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import * as Print from 'expo-print';
import { qrcode } from 'qrcode-generator';
import { apiRequest } from './api';
import { hasPermission, roleLabel } from './permissions';

const money = (value) => `₦${(Number(value) || 0).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`;
const dateTime = (value) => {
  if (!value) return 'Not recorded';
  const date = new Date(value.includes('T') ? value : `${value.replace(' ', 'T')}Z`);
  return Number.isNaN(date.getTime()) ? 'Date unavailable' : date.toLocaleString('en-NG');
};
function createQrSvg(value) {
  const code = qrcode(0, 'M');
  code.addData(value);
  code.make();
  const size = code.getModuleCount();
  const paths = [];
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      if (code.isDark(row, column)) paths.push(`M${column} ${row}h1v1h-1z`);
    }
  }
  const quietZone = 4;
  const fullSize = size + quietZone * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${fullSize} ${fullSize}" shape-rendering="crispEdges"><rect width="${fullSize}" height="${fullSize}" fill="#ffffff"/><path transform="translate(${quietZone} ${quietZone})" fill="#17233b" d="${paths.join('')}"/></svg>`;
}

function Field({ label, value, onChangeText, placeholder, keyboardType, multiline, secureTextEntry }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        autoCapitalize={keyboardType === 'email-address' ? 'none' : undefined}
        keyboardType={keyboardType}
        multiline={multiline}
        onChangeText={onChangeText}
        placeholder={placeholder || label}
        secureTextEntry={secureTextEntry}
        style={[styles.input, multiline && styles.multiline]}
        value={value}
      />
    </View>
  );
}

function Button({ label, onPress, disabled, secondary, danger }) {
  return (
    <TouchableOpacity
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={[styles.button, secondary && styles.secondaryButton, danger && styles.dangerButton, disabled && styles.disabled]}
    >
      {disabled ? <ActivityIndicator color={secondary ? '#17233b' : '#ffffff'} /> : (
        <Text style={[styles.buttonText, secondary && styles.secondaryText]}>{label}</Text>
      )}
    </TouchableOpacity>
  );
}

function Section({ title, children }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

function ChoiceList({ items, selected, onSelect, labelFor, valueFor }) {
  return (
    <View style={styles.choiceList}>
      {items.map((item) => {
        const value = valueFor(item);
        const active = String(value) === String(selected);
        return (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            key={value}
            onPress={() => onSelect(value)}
            style={[styles.choice, active && styles.choiceSelected]}
          >
            <Text style={[styles.choiceText, active && styles.choiceTextSelected]}>{labelFor(item)}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

function Message({ text, error }) {
  if (!text) return null;
  return (
    <View accessibilityRole="alert" style={[styles.message, error ? styles.errorMessage : styles.successMessage]}>
      <Text style={[styles.messageText, error ? styles.errorText : styles.successText]}>{text}</Text>
    </View>
  );
}

function DataRow({ title, detail, trailing, onPress }) {
  const contents = (
    <>
      <View style={styles.rowCopy}>
        <Text style={styles.rowTitle}>{title}</Text>
        {detail ? <Text style={styles.rowDetail}>{detail}</Text> : null}
      </View>
      {trailing ? <Text style={styles.rowTrailing}>{trailing}</Text> : null}
    </>
  );
  return onPress ? (
    <TouchableOpacity accessibilityRole="button" onPress={onPress} style={styles.dataRow}>{contents}</TouchableOpacity>
  ) : (
    <View style={styles.dataRow}>{contents}</View>
  );
}

const reportFields = {
  stock: ['name', 'sku', 'barcode_value', 'category', 'quantity', 'reorder_level', 'unit_price', 'stock_value'],
  'low-stock': ['name', 'sku', 'barcode_value', 'quantity', 'reorder_level'],
  transactions: ['created_at', 'product_name', 'type', 'quantity', 'balance_after', 'user_name', 'note'],
  sales: ['sale_id', 'created_at', 'user_name', 'item_count', 'total'],
};

const reportLabels = {
  name: 'Product',
  sku: 'SKU',
  barcode_value: 'Barcode',
  category: 'Category',
  quantity: 'Quantity',
  reorder_level: 'Reorder level',
  unit_price: 'Unit price',
  stock_value: 'Stock value',
  created_at: 'Date',
  product_name: 'Product',
  type: 'Movement',
  balance_after: 'Balance',
  user_name: 'Recorded by',
  note: 'Note',
  sale_id: 'Sale',
  item_count: 'Line items',
  total: 'Total',
};

const rolePageLabels = {
  dashboard: 'Dashboard',
  products: 'Products',
  scan: 'Scan',
  'stock-in': 'Stock in',
  'stock-out': 'Stock out',
  sales: 'Sales',
  labels: 'Labels',
  reports: 'Reports',
  alerts: 'Alerts',
  suppliers: 'Suppliers',
  users: 'Team accounts',
  settings: 'Settings',
};

export default function NativePages({
  screen,
  apiUrl,
  token,
  user,
  initialProductId,
  refreshKey,
  onNavigate,
  onProductFound,
  onProductOpened,
  onUnauthorized,
}) {
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [scannerActive, setScannerActive] = useState(false);
  const barcodeHandled = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [products, setProducts] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [sales, setSales] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [alertStatus, setAlertStatus] = useState('new');
  const [suppliers, setSuppliers] = useState([]);
  const [users, setUsers] = useState([]);
  const [auditEvents, setAuditEvents] = useState([]);
  const [reportType, setReportType] = useState('stock');
  const [reportRows, setReportRows] = useState([]);
  const [reportTotals, setReportTotals] = useState({});
  const [reportSearch, setReportSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const dateFromRef = useRef('');
  const dateToRef = useRef('');
  const [productSearch, setProductSearch] = useState('');
  const [productId, setProductId] = useState('');
  const [barcode, setBarcode] = useState('');
  const [quantity, setQuantity] = useState('');
  const [note, setNote] = useState('');
  const [cart, setCart] = useState([]);
  const [supplierForm, setSupplierForm] = useState(null);
  const [supplierSearch, setSupplierSearch] = useState('');
  const [userForm, setUserForm] = useState(null);
  const [customRoles, setCustomRoles] = useState([]);
  const [availableRolePages, setAvailableRolePages] = useState([]);
  const [roleForm, setRoleForm] = useState(null);
  const [userSearch, setUserSearch] = useState('');
  const [userStatus, setUserStatus] = useState('active');
  const [selectedAuditUser, setSelectedAuditUser] = useState(null);
  const [passwordForm, setPasswordForm] = useState({ current: '', next: '', confirm: '' });
  const [passwordMessage, setPasswordMessage] = useState('');
  const [selectedNativeProduct, setSelectedNativeProduct] = useState(null);
  const [categoryName, setCategoryName] = useState('');
  const [categoryFormOpen, setCategoryFormOpen] = useState(false);
  const [imageAsset, setImageAsset] = useState(null);
  const [removeProductImage, setRemoveProductImage] = useState(false);
  const [labelSelection, setLabelSelection] = useState([]);
  const [labelCopies, setLabelCopies] = useState(1);
  const [categoryList, setCategoryList] = useState([]);
  const [supplierList, setSupplierList] = useState([]);
  const [productForm, setProductForm] = useState(null);

  const request = useCallback(async (path, options) => {
    try {
      return await apiRequest(apiUrl, path, { token, ...options });
    } catch (requestError) {
      if (requestError.status === 401) onUnauthorized();
      throw requestError;
    }
  }, [apiUrl, token, onUnauthorized]);

  const loadScreen = useCallback(async () => {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      if (screen === 'products') {
        const [productResult, categoryResult, supplierResult] = await Promise.all([
          request('/products'),
          request('/categories'),
          hasPermission(user, 'suppliers') ? request('/suppliers') : Promise.resolve({ suppliers: [] }),
        ]);
        setProducts(productResult.products || []);
        setCategoryList(categoryResult.categories || []);
        setSupplierList(supplierResult.suppliers || []);
      } else if (screen === 'stock-in' || screen === 'stock-out') {
        const [productResult, transactionResult] = await Promise.all([
          request('/products'),
          request('/transactions?limit=100'),
        ]);
        setProducts(productResult.products || []);
        setTransactions(transactionResult.transactions || []);
      } else if (screen === 'sales') {
        const [productResult, salesResult] = await Promise.all([
          request('/products'),
          request('/sales'),
        ]);
        setProducts(productResult.products || []);
        setSales(salesResult.sales || []);
      } else if (screen === 'alerts') {
        const result = await request(`/alerts?status=${alertStatus}`);
        setAlerts(result.alerts || []);
      } else if (screen === 'reports') {
        const params = new URLSearchParams();
        if ((reportType === 'transactions' || reportType === 'sales') && dateFromRef.current) params.set('from', dateFromRef.current);
        if ((reportType === 'transactions' || reportType === 'sales') && dateToRef.current) params.set('to', dateToRef.current);
        const query = params.toString();
        const result = await request(`/reports/${reportType}${query ? `?${query}` : ''}`);
        setReportRows(result.rows || []);
        setReportTotals(result.totals || {});
      } else if (screen === 'labels') {
        const result = await request('/products');
        setProducts(result.products || []);
      } else if (screen === 'suppliers') {
        const result = await request('/suppliers');
        setSuppliers(result.suppliers || []);
      } else if (screen === 'users') {
        const [result, roleResult] = await Promise.all([
          request('/users'),
          request('/roles'),
        ]);
        setUsers(result.users || []);
        setCustomRoles(roleResult.roles || []);
        setAvailableRolePages(roleResult.available_pages || []);
      }
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }, [screen, alertStatus, reportType, request, user]);

  useEffect(() => {
    if (screen === 'products' || screen === 'stock-in' || screen === 'stock-out' || screen === 'sales'
      || screen === 'alerts' || screen === 'reports' || screen === 'labels'
      || screen === 'suppliers' || screen === 'users') {
      const timeout = setTimeout(() => { loadScreen(); }, 0);
      return () => clearTimeout(timeout);
    }
    return undefined;
  }, [loadScreen, refreshKey, screen]);

  async function startScanner() {
    setError('');
    try {
      if (!cameraPermission?.granted) {
        const permission = await requestCameraPermission();
        if (!permission.granted) {
          setError('Camera permission is needed to scan. You can enter the code manually.');
          return;
        }
      }
      barcodeHandled.current = false;
      setScannerActive(true);
    } catch (permissionError) {
      setError(permissionError.message || 'Camera permission could not be requested.');
    }
  }

  async function handleBarcode({ data }) {
    if (barcodeHandled.current) return;
    barcodeHandled.current = true;
    setScannerActive(false);
    setBarcode(data);
    if (screen !== 'scan') setProductId('');
    try {
      const result = await request(`/products/barcode/${encodeURIComponent(data)}`);
      if (screen === 'scan') onProductFound(result.product.product_id);
      else setProductId(String(result.product.product_id));
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  async function lookupCode() {
    setError('');
    if (!barcode.trim()) {
      setError('Enter or scan a barcode or SKU.');
      return;
    }
    setProductId('');
    setBusy(true);
    try {
      const result = await request(`/products/barcode/${encodeURIComponent(barcode.trim())}`);
      setProductId(String(result.product.product_id));
      setNotice(`${result.product.name} · ${result.product.quantity} in stock`);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function recordMovement() {
    setError('');
    const selected = products.find((item) => String(item.product_id) === productId);
    const amount = Number(quantity);
    if (!selected) return setError('Choose a product first.');
    if (!Number.isSafeInteger(amount) || amount < 1) return setError('Enter a whole-number quantity greater than zero.');
    if (screen === 'stock-out' && amount > Number(selected.quantity)) {
      return setError(`Only ${selected.quantity} units are available.`);
    }
    setBusy(true);
    try {
      const result = await request('/transactions', {
        method: 'POST',
        body: {
          product_id: Number(productId),
          type: screen === 'stock-in' ? 'IN' : 'OUT',
          quantity: amount,
          note: note.trim() || null,
        },
      });
      setQuantity('');
      setNote('');
      await loadScreen();
      setNotice(`Movement recorded. New balance: ${result.transaction.quantity}.`);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  function addToCart(product) {
    if (Number(product.quantity) < 1) return setError(`${product.name} is out of stock.`);
    setError('');
    const alreadyAdded = cart.find((item) => item.product_id === product.product_id);
    if (alreadyAdded && alreadyAdded.quantity >= Number(product.quantity)) {
      setError(`Only ${product.quantity} units of ${product.name} are available.`);
      return;
    }
    setCart((current) => {
      const existing = current.find((item) => item.product_id === product.product_id);
      if (existing && existing.quantity >= Number(product.quantity)) return current;
      return existing
        ? current.map((item) => item.product_id === product.product_id
          ? { ...item, quantity: item.quantity + 1 }
          : item)
        : [...current, {
          product_id: product.product_id,
          name: product.name,
          unit_price: Number(product.unit_price) || 0,
          quantity: 1,
          available: Number(product.quantity),
        }];
    });
  }

  async function completeSale() {
    if (!cart.length) return setError('Add at least one product to the sale.');
    setError('');
    setBusy(true);
    try {
      const result = await request('/sales', {
        method: 'POST',
        body: { items: cart.map((item) => ({ product_id: item.product_id, quantity: item.quantity })) },
      });
      setCart([]);
      await loadScreen();
      setNotice(`Sale #${result.sale.sale_id} completed · ${money(result.sale.total)}`);
      Alert.alert('Sale completed', `Sale #${result.sale.sale_id}\nTotal: ${money(result.sale.total)}`);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function resolveAlert(alertId) {
    setBusy(true);
    setError('');
    try {
      await request(`/alerts/${alertId}/resolve`, { method: 'PATCH' });
      await loadScreen();
      setNotice('Alert marked as resolved.');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function shareReport() {
    try {
      const params = new URLSearchParams();
      params.set('format', 'csv');
      if ((reportType === 'transactions' || reportType === 'sales') && dateFrom) params.set('from', dateFrom);
      if ((reportType === 'transactions' || reportType === 'sales') && dateTo) params.set('to', dateTo);
      const result = await apiRequest(apiUrl, `/reports/${reportType}?${params}`, {
        token,
        responseType: 'text',
      });
      await Share.share({ title: `${reportType} report`, message: result });
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  async function printLabels() {
    const selected = products.filter((item) => labelSelection.includes(item.product_id));
    if (!selected.length) return setError('Select at least one product to print.');
    const missingCode = selected.find((product) => !String(product.barcode_value || '').trim());
    if (missingCode) return setError(`${missingCode.name} needs a barcode value before it can be labeled.`);
    const labels = selected.flatMap((product) => Array.from({ length: labelCopies }, () => `
      <article class="label">
        <strong>${escapeHtml(product.name)}</strong>
        <p>${escapeHtml(money(product.unit_price))}</p>
        ${createQrSvg(String(product.barcode_value).trim())}
        <div class="code">${escapeHtml(product.barcode_value)}</div>
        <small>SKU ${escapeHtml(product.sku || '—')}</small>
      </article>
    `)).join('');
    try {
      await Print.printAsync({
        html: `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>
          body{font-family:Arial,sans-serif;margin:12px;display:grid;grid-template-columns:repeat(2,1fr);gap:10px}
          .label{border:1px solid #aaa;border-radius:6px;padding:12px;text-align:center;break-inside:avoid}
          .label strong{font-size:15px}.label p{margin:5px}.code{font:700 18px monospace;letter-spacing:1px;margin:12px 0}
          .label svg{width:90px;height:90px;margin:3px auto}
          small{color:#555}
        </style></head><body>${labels}</body></html>`,
      });
    } catch (printError) {
      setError(printError.message);
    }
  }

  const startProductForm = useCallback((product) => {
    if (!product && user.role !== 'admin') {
      setError('Only an administrator can add products.');
      return;
    }
    setImageAsset(null);
    setRemoveProductImage(false);
    setProductForm(product ? {
      product_id: product.product_id,
      name: product.name || '',
      description: product.description || '',
      brand: product.brand || '',
      production_date: product.production_date || '',
      expiry_date: product.expiry_date || '',
      sku: product.sku || '',
      barcode_value: product.barcode_value || '',
      category_id: product.category_id ? String(product.category_id) : '',
      supplier_id: product.supplier_id ? String(product.supplier_id) : '',
      unit_price: String(product.unit_price ?? ''),
      quantity: '0',
      reorder_level: String(product.reorder_level ?? 5),
    } : {
      name: '', description: '', brand: '', production_date: '', expiry_date: '',
      sku: '', barcode_value: '', category_id: '', supplier_id: '',
      unit_price: '', quantity: '0', reorder_level: '5',
    });
  }, [user.role]);

  async function pickProductImage() {
    setError('');
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.8,
      });
      if (!result.canceled) {
        setImageAsset(result.assets[0]);
        setRemoveProductImage(false);
      }
    } catch (pickerError) {
      setError(pickerError.message || 'The photo library could not be opened.');
    }
  }

  async function saveProduct() {
    if (!productForm?.product_id && user.role !== 'admin') {
      setError('Only an administrator can add products.');
      return;
    }
    if (!productForm?.name.trim()) return setError('Product name is required.');
    const imageMimeType = imageAsset?.mimeType || imageAsset?.file?.type;
    if (imageAsset && imageMimeType && !['image/jpeg', 'image/png', 'image/webp'].includes(imageMimeType)) {
      return setError('Choose a JPEG, PNG, or WebP product image.');
    }
    setBusy(true);
    setError('');
    const body = {
      ...productForm,
      category_id: productForm.category_id ? Number(productForm.category_id) : null,
      supplier_id: productForm.supplier_id ? Number(productForm.supplier_id) : null,
      unit_price: Number(productForm.unit_price || 0),
      reorder_level: Number(productForm.reorder_level || 0),
    };
    if (!productForm.product_id) body.quantity = Number(productForm.quantity || 0);
    delete body.product_id;
    if (removeProductImage) body.remove_image = true;
    try {
      const isEditing = Boolean(productForm.product_id);
      let requestBody = body;
      if (imageAsset) {
        const formData = new FormData();
        Object.entries(body).forEach(([field, value]) => {
          if (value !== undefined && value !== null) formData.append(field, String(value));
        });
        if (imageAsset.file) {
          formData.append('image', imageAsset.file);
        } else {
          const mimeType = imageMimeType || 'image/jpeg';
          const extension = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
          formData.append('image', {
            uri: imageAsset.uri,
            name: imageAsset.fileName || `product.${extension}`,
            type: mimeType,
          });
        }
        requestBody = formData;
      }
      await request(isEditing ? `/products/${productForm.product_id}` : '/products', {
        method: isEditing ? 'PUT' : 'POST',
        body: requestBody,
      });
      setProductForm(null);
      setImageAsset(null);
      setRemoveProductImage(false);
      await loadScreen();
      setNotice(isEditing ? 'Product updated.' : 'Product created.');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  const openProduct = useCallback(async (product, edit = false) => {
    setError('');
    setBusy(true);
    try {
      const result = await request(`/products/${product.product_id}`);
      if (edit) startProductForm(result.product);
      else setSelectedNativeProduct({ ...result.product, transactions: result.transactions || [] });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }, [request, startProductForm]);

  useEffect(() => {
    if (screen === 'products' && initialProductId) {
      const timeout = setTimeout(() => {
        openProduct({ product_id: initialProductId }).finally(onProductOpened);
      }, 0);
      return () => clearTimeout(timeout);
    }
    return undefined;
  }, [screen, initialProductId, openProduct, onProductOpened]);

  async function addCategory() {
    if (user.role !== 'admin') {
      setError('Only an administrator can add categories.');
      return;
    }
    if (!categoryName.trim()) return setError('Enter a category name.');
    setBusy(true);
    setError('');
    try {
      const result = await request('/categories', {
        method: 'POST',
        body: { name: categoryName.trim() },
      });
      setCategoryList((current) => [...current, result.category].sort((a, b) => a.name.localeCompare(b.name)));
      setProductForm((current) => current
        ? { ...current, category_id: String(result.category.category_id) }
        : current);
      setCategoryName('');
      setCategoryFormOpen(false);
      setNotice('Category added.');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function archiveProduct(product) {
    Alert.alert('Archive product?', `${product.name} will be hidden from the active product list. Its history will remain.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Archive',
        style: 'destructive',
        onPress: async () => {
          try {
            await request(`/products/${product.product_id}`, { method: 'DELETE' });
            await loadScreen();
            setNotice('Product archived.');
          } catch (requestError) {
            setError(requestError.message);
          }
        },
      },
    ]);
  }

  async function saveSupplier() {
    if (!supplierForm?.name.trim()) return setError('Supplier name is required.');
    setBusy(true);
    setError('');
    try {
      const editing = Boolean(supplierForm.supplier_id);
      await request(editing ? `/suppliers/${supplierForm.supplier_id}` : '/suppliers', {
        method: editing ? 'PUT' : 'POST',
        body: {
          name: supplierForm.name.trim(),
          phone: supplierForm.phone.trim() || null,
          email: supplierForm.email.trim() || null,
        },
      });
      setSupplierForm(null);
      await loadScreen();
      setNotice(editing ? 'Supplier updated.' : 'Supplier added.');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function deleteSupplier(supplier) {
    Alert.alert('Delete supplier?', `${supplier.name} will be removed from supplier contacts.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await request(`/suppliers/${supplier.supplier_id}`, { method: 'DELETE' });
            await loadScreen();
            setNotice('Supplier deleted.');
          } catch (requestError) {
            setError(requestError.message);
          }
        },
      },
    ]);
  }

  async function saveRole() {
    if (!roleForm?.name.trim()) return setError('Enter a role name.');
    if (!roleForm.permissions.length) return setError('Select at least one page.');
    setBusy(true);
    setError('');
    try {
      const editing = Boolean(roleForm.custom_role_id);
      await request(editing ? `/roles/${roleForm.custom_role_id}` : '/roles', {
        method: editing ? 'PUT' : 'POST',
        body: { name: roleForm.name.trim(), permissions: roleForm.permissions },
      });
      setRoleForm(null);
      await loadScreen();
      setNotice(editing ? 'Custom role updated.' : 'Custom role created.');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  function deleteCustomRole(role) {
    Alert.alert('Delete custom role?', `Delete ${role.name}? Roles assigned to team members cannot be deleted.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await request(`/roles/${role.custom_role_id}`, { method: 'DELETE' });
            await loadScreen();
            setNotice('Custom role deleted.');
          } catch (requestError) {
            setError(requestError.message);
          }
        },
      },
    ]);
  }

  async function saveUser() {
    if (!userForm?.name.trim() || !userForm?.email.trim()) return setError('Enter a name and email address.');
    if (!userForm.user_id && userForm.password.length < 8) return setError('Password must be at least 8 characters.');
    if (userForm.password && userForm.password.length < 8) return setError('New password must be at least 8 characters.');
    setBusy(true);
    setError('');
    try {
      const editing = Boolean(userForm.user_id);
      const body = {
        name: userForm.name.trim(),
        email: userForm.email.trim(),
        staff_id: userForm.staff_id.trim() || null,
        phone: userForm.phone.trim() || null,
        role: userForm.role,
        active: userForm.active,
      };
      if (userForm.role === 'custom') body.custom_role_id = Number(userForm.custom_role_id);
      if (userForm.password) body.password = userForm.password;
      await request(editing ? `/users/${userForm.user_id}` : '/users', {
        method: editing ? 'PUT' : 'POST',
        body,
      });
      setUserForm(null);
      await loadScreen();
      setNotice(editing ? 'Account updated.' : 'Account created.');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function loadAudit(targetUser) {
    setSelectedAuditUser(targetUser);
    setAuditEvents([]);
    try {
      const result = await request(`/users/${targetUser.user_id}/audit`);
      setAuditEvents(result.events || []);
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  async function changePassword() {
    setPasswordMessage('');
    if (!passwordForm.current) return setPasswordMessage('Enter your current password.');
    if (passwordForm.next.length < 8) return setPasswordMessage('New password must be at least 8 characters.');
    if (passwordForm.next !== passwordForm.confirm) return setPasswordMessage('The new passwords do not match.');
    setBusy(true);
    try {
      const result = await request('/auth/change-password', {
        method: 'POST',
        body: { current: passwordForm.current, next: passwordForm.next },
      });
      setPasswordForm({ current: '', next: '', confirm: '' });
      setPasswordMessage(result.message || 'Password changed successfully.');
    } catch (requestError) {
      setPasswordMessage(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[character]);
  }

  const pageTitles = {
    products: 'Products',
    scan: 'Scan products',
    'stock-in': 'Stock in',
    'stock-out': 'Stock out',
    sales: 'Sales',
    labels: 'Print labels',
    reports: 'Reports',
    alerts: 'Stock alerts',
    suppliers: 'Suppliers',
    users: 'User management',
    settings: 'Settings',
  };

  if (!pageTitles[screen]) return null;

  const selectedProduct = products.find((item) => String(item.product_id) === productId);
  const filteredProducts = products.filter((item) => (
    `${item.name} ${item.sku || ''} ${item.barcode_value || ''}`.toLowerCase().includes(productSearch.toLowerCase())
  ));
  const total = cart.reduce((sum, item) => sum + item.unit_price * item.quantity, 0);
  const reportQuery = reportSearch.trim().toLowerCase();
  const visibleReportRows = reportRows.filter((row) => (
    !reportQuery || Object.values(row).some((value) => String(value ?? '').toLowerCase().includes(reportQuery))
  ));
  const assignableCustomRoles = user.role === 'custom'
    ? customRoles.filter((role) => Number(role.custom_role_id) === Number(user.custom_role_id))
    : customRoles;
  const assignableRoleOptions = [
    ...(user.role === 'admin' ? [
      { id: 'admin', name: 'Administrator' },
      { id: 'storekeeper', name: 'Storekeeper' },
      { id: 'cashier', name: 'Cashier' },
    ] : []),
    ...assignableCustomRoles.map((role) => ({
      id: `custom:${role.custom_role_id}`,
      name: role.name,
    })),
  ];
  const canManageProducts = user.role === 'admin' || user.role === 'storekeeper'
    || (user.role === 'custom' && hasPermission(user, 'products'));
  const canCreateProducts = user.role === 'admin';

  return (
    <View style={styles.page}>
      <Text style={styles.eyebrow}>SIMS WORKSPACE</Text>
      <Text style={styles.title}>{pageTitles[screen]}</Text>
      <Text style={styles.subtitle}>{user.name} · {roleLabel(user)}</Text>
      <Message text={error} error />
      <Message text={notice} />
      {busy && ['scan', 'settings'].includes(screen) ? <ActivityIndicator color="#b8741a" style={styles.loading} /> : null}

      {screen === 'scan' ? (
        <>
          <Text style={styles.bodyText}>Scan a barcode or QR code to open its product details.</Text>
          {scannerActive ? (
            <View style={styles.scanner}>
              <CameraView
                onBarcodeScanned={handleBarcode}
                onMountError={(event) => {
                  setError(event.message || 'The camera could not start.');
                  setScannerActive(false);
                }}
                style={styles.camera}
              />
              <Button label="Cancel scan" secondary onPress={() => setScannerActive(false)} />
            </View>
          ) : (
            <>
              <Button label="Open camera scanner" onPress={startScanner} />
              <Field label="Or enter barcode / SKU" value={barcode} onChangeText={setBarcode} />
              <Button label="Find product" onPress={lookupCode} disabled={busy} />
            </>
          )}
        </>
      ) : null}

      {screen === 'products' ? (
        selectedNativeProduct ? (
          <Section title={selectedNativeProduct.name}>
            <Button label="‹ Back to products" secondary onPress={() => setSelectedNativeProduct(null)} />
            {selectedNativeProduct.image_path ? (
              <Image
                source={{
                  uri: `${apiUrl.replace(/\/api\/?$/, '')}/product-images/${encodeURIComponent(selectedNativeProduct.image_path)}`,
                  headers: token ? { Authorization: `Bearer ${token}` } : undefined,
                }}
                style={styles.productImage}
                resizeMode="cover"
              />
            ) : null}
            <Text style={styles.bodyText}>{selectedNativeProduct.barcode_value || selectedNativeProduct.sku || 'No barcode or SKU'}</Text>
            <Text style={styles.inlineDetail}>In stock: {selectedNativeProduct.quantity} · Reorder level: {selectedNativeProduct.reorder_level}</Text>
            <Text style={styles.inlineDetail}>Unit price: {money(selectedNativeProduct.unit_price)}</Text>
            {selectedNativeProduct.category_name ? <Text style={styles.inlineDetail}>Category: {selectedNativeProduct.category_name}</Text> : null}
            {selectedNativeProduct.supplier_name ? <Text style={styles.inlineDetail}>Supplier: {selectedNativeProduct.supplier_name}</Text> : null}
            {selectedNativeProduct.brand ? <Text style={styles.inlineDetail}>Brand: {selectedNativeProduct.brand}</Text> : null}
            {selectedNativeProduct.description ? <Text style={styles.bodyText}>{selectedNativeProduct.description}</Text> : null}
            {selectedNativeProduct.production_date ? <Text style={styles.inlineDetail}>Production date: {selectedNativeProduct.production_date}</Text> : null}
            {selectedNativeProduct.expiry_date ? <Text style={styles.inlineDetail}>Expiry date: {selectedNativeProduct.expiry_date}</Text> : null}
            {canManageProducts ? (
              <Button label="Edit product" onPress={() => {
                startProductForm(selectedNativeProduct);
                setSelectedNativeProduct(null);
              }} />
            ) : null}
            <Section title="Recent stock history">
              {selectedNativeProduct.transactions.length
                ? selectedNativeProduct.transactions.map((transaction) => (
                  <DataRow
                    key={transaction.transaction_id}
                    title={`${transaction.type} · ${transaction.quantity}`}
                    detail={`${transaction.user_name} · ${dateTime(transaction.created_at)}${transaction.note ? ` · ${transaction.note}` : ''}`}
                    trailing={`Bal. ${transaction.balance_after}`}
                  />
                ))
                : <Text style={styles.empty}>No stock history recorded.</Text>}
            </Section>
          </Section>
        ) : productForm ? (
          <Section title={productForm.product_id ? 'Edit product' : 'Add product'}>
            <Field label="Product name" value={productForm.name} onChangeText={(value) => setProductForm({ ...productForm, name: value })} />
            <Field label="Description" value={productForm.description} multiline onChangeText={(value) => setProductForm({ ...productForm, description: value })} />
            <Field label="Brand / manufacturer" value={productForm.brand} onChangeText={(value) => setProductForm({ ...productForm, brand: value })} />
            <Field label="Production date (YYYY-MM-DD)" value={productForm.production_date} onChangeText={(value) => setProductForm({ ...productForm, production_date: value })} />
            <Field label="Expiry date (YYYY-MM-DD)" value={productForm.expiry_date} onChangeText={(value) => setProductForm({ ...productForm, expiry_date: value })} />
            {imageAsset ? (
              <Image source={{ uri: imageAsset.uri }} style={styles.productImage} resizeMode="cover" />
            ) : productForm.image_path && !removeProductImage ? (
              <Image
                source={{ uri: `${apiUrl.replace(/\/api\/?$/, '')}/product-images/${encodeURIComponent(productForm.image_path)}` }}
                style={styles.productImage}
                resizeMode="cover"
              />
            ) : null}
            <Button label={imageAsset ? 'Choose a different image' : 'Choose product image'} secondary onPress={pickProductImage} />
            {(imageAsset || productForm.image_path) && !removeProductImage ? (
              <Button label="Remove product image" danger onPress={() => {
                setImageAsset(null);
                setRemoveProductImage(true);
              }} />
            ) : null}
            <Field label="SKU" value={productForm.sku} onChangeText={(value) => setProductForm({ ...productForm, sku: value })} />
            <Field label="Barcode value" value={productForm.barcode_value} onChangeText={(value) => setProductForm({ ...productForm, barcode_value: value })} />
            <Field label="Unit price (₦)" value={productForm.unit_price} keyboardType="decimal-pad" onChangeText={(value) => setProductForm({ ...productForm, unit_price: value })} />
            <Field label="Reorder level" value={productForm.reorder_level} keyboardType="number-pad" onChangeText={(value) => setProductForm({ ...productForm, reorder_level: value })} />
            {!productForm.product_id ? (
              <Field label="Opening stock" value={productForm.quantity} keyboardType="number-pad" onChangeText={(value) => setProductForm({ ...productForm, quantity: value })} />
            ) : null}
            <Text style={styles.label}>Category</Text>
            <ChoiceList
              items={[{ category_id: '', name: 'No category' }, ...categoryList]}
              selected={productForm.category_id}
              onSelect={(value) => setProductForm({ ...productForm, category_id: String(value) })}
              valueFor={(item) => item.category_id}
              labelFor={(item) => item.name}
            />
            {canCreateProducts ? (
              <View style={styles.inlineForm}>
                <Field label="Add a category" value={categoryName} onChangeText={setCategoryName} />
                <Button label="Add new category" secondary onPress={addCategory} disabled={busy} />
              </View>
            ) : null}
            <Text style={styles.label}>Supplier</Text>
            <ChoiceList
              items={[{ supplier_id: '', name: 'No supplier' }, ...supplierList]}
              selected={productForm.supplier_id}
              onSelect={(value) => setProductForm({ ...productForm, supplier_id: String(value) })}
              valueFor={(item) => item.supplier_id}
              labelFor={(item) => item.name}
            />
            <Button label="Save product" onPress={saveProduct} disabled={busy} />
            <Button label="Cancel" secondary onPress={() => setProductForm(null)} />
          </Section>
        ) : (
          <>
            <Field label="Search name, brand, SKU, or barcode" value={productSearch} onChangeText={setProductSearch} />
            {canCreateProducts ? (
              <>
                <Button label="Add product" onPress={() => startProductForm(null)} />
                <Button label="Add new category" secondary onPress={() => setCategoryFormOpen(true)} />
              </>
            ) : null}
            {categoryFormOpen && canCreateProducts ? (
              <Section title="New category">
                <Field label="Category name" value={categoryName} onChangeText={setCategoryName} />
                <Button label="Save category" onPress={addCategory} disabled={busy} />
                <Button label="Cancel" secondary onPress={() => {
                  setCategoryFormOpen(false);
                  setCategoryName('');
                }} />
              </Section>
            ) : null}
            {filteredProducts.map((product) => (
              <Section key={product.product_id} title={product.name}>
                <Text style={styles.bodyText}>{product.barcode_value || product.sku || 'No barcode or SKU'} · {money(product.unit_price)}</Text>
                <Text style={styles.inlineDetail}>
                  {product.quantity} in stock · Reorder level {product.reorder_level}
                  {product.category_name ? ` · ${product.category_name}` : ''}
                </Text>
                <Button label="View details" secondary onPress={() => openProduct(product)} />
                {canManageProducts ? (
                  <Button label="Edit" secondary onPress={() => openProduct(product, true)} />
                ) : null}
                {(user.role === 'admin' || (user.role === 'custom' && hasPermission(user, 'products')))
                  ? <Button label="Archive" danger onPress={() => archiveProduct(product)} />
                  : null}
              </Section>
            ))}
            {!busy && !filteredProducts.length ? <Text style={styles.empty}>No products match your search.</Text> : null}
          </>
        )
      ) : null}

      {screen === 'stock-in' || screen === 'stock-out' ? (
        <>
          <Section title={screen === 'stock-in' ? 'Record goods received' : 'Record stock leaving'}>
            <Text style={styles.label}>Choose product</Text>
            <ChoiceList
              items={products}
              selected={productId}
              onSelect={setProductId}
              valueFor={(item) => item.product_id}
              labelFor={(item) => `${item.name} · ${item.quantity} in stock`}
            />
            <Field label="Barcode or SKU (optional)" value={barcode} onChangeText={setBarcode} />
            <Button label="Find by code" secondary onPress={lookupCode} disabled={busy} />
            {selectedProduct ? (
              <Text style={styles.inlineDetail}>
                Current balance: {selectedProduct.quantity} · Reorder level: {selectedProduct.reorder_level}
                {screen === 'stock-out' && Number(quantity) > Number(selectedProduct.quantity)
                  ? ` · Only ${selectedProduct.quantity} available`
                  : ''}
              </Text>
            ) : null}
            <Field label="Quantity" value={quantity} onChangeText={setQuantity} keyboardType="number-pad" />
            <Field label="Note (optional)" value={note} onChangeText={setNote} multiline placeholder="Explain this movement" />
            <Button label={screen === 'stock-in' ? 'Record stock in' : 'Record stock out'} onPress={recordMovement} disabled={busy} />
          </Section>
          <Section title={`Recent ${screen === 'stock-in' ? 'stock-in' : 'stock-out'} history`}>
            {transactions.filter((item) => item.type === (screen === 'stock-in' ? 'IN' : 'OUT')).length
              ? transactions.filter((item) => item.type === (screen === 'stock-in' ? 'IN' : 'OUT')).slice(0, 30).map((item) => (
                <DataRow
                  key={item.transaction_id}
                  title={`${item.product_name} · ${item.type === 'IN' ? '+' : '-'}${item.quantity}`}
                  detail={`${item.user_name} · ${dateTime(item.created_at)}${item.note ? ` · ${item.note}` : ''}`}
                  trailing={`Bal. ${item.balance_after}`}
                />
              ))
              : <Text style={styles.empty}>No movements recorded yet.</Text>}
          </Section>
        </>
      ) : null}

      {screen === 'sales' ? (
        <>
          <Section title="Add products">
            <Field label="Search name, SKU, or barcode" value={productSearch} onChangeText={setProductSearch} />
            {filteredProducts.filter((item) => Number(item.quantity) > 0).slice(0, 12).map((item) => (
              <DataRow
                key={item.product_id}
                title={item.name}
                detail={`${item.barcode_value || item.sku || 'No code'} · ${item.quantity} available`}
                trailing={money(item.unit_price)}
                onPress={() => addToCart(item)}
              />
            ))}
          </Section>
          <Section title="Current sale">
            {cart.length ? cart.map((item) => (
              <View key={item.product_id} style={styles.cartRow}>
                <View style={styles.rowCopy}>
                  <Text style={styles.rowTitle}>{item.name}</Text>
                  <Text style={styles.rowDetail}>{money(item.unit_price)} each · {item.available} available</Text>
                </View>
                <TouchableOpacity onPress={() => setCart((current) => current.filter((line) => line.product_id !== item.product_id))}>
                  <Text style={styles.remove}>Remove</Text>
                </TouchableOpacity>
                <View style={styles.quantityControl}>
                  <TouchableOpacity onPress={() => setCart((current) => current.map((line) => line.product_id === item.product_id
                    ? { ...line, quantity: Math.max(1, line.quantity - 1) } : line))}><Text style={styles.quantityAction}>−</Text></TouchableOpacity>
                  <Text style={styles.quantityText}>{item.quantity}</Text>
                  <TouchableOpacity onPress={() => setCart((current) => current.map((line) => line.product_id === item.product_id
                    ? { ...line, quantity: Math.min(line.available, line.quantity + 1) } : line))}><Text style={styles.quantityAction}>＋</Text></TouchableOpacity>
                </View>
              </View>
            )) : <Text style={styles.empty}>Your sale is empty. Select an in-stock product above.</Text>}
            <Text style={styles.total}>Total: {money(total)}</Text>
            <Button label="Complete sale" onPress={completeSale} disabled={busy || !cart.length} />
            <Text style={styles.hint}>Stock is checked again by the server, and the sale and stock movements are saved together.</Text>
          </Section>
          <Section title="Recent sales">
            {sales.slice(0, 30).map((sale) => (
              <DataRow
                key={sale.sale_id}
                title={`Sale #${sale.sale_id} · ${money(sale.total)}`}
                detail={`${sale.item_count} line items · ${sale.user_name} · ${dateTime(sale.created_at)}`}
              />
            ))}
            {!sales.length ? <Text style={styles.empty}>Completed sales will appear here.</Text> : null}
          </Section>
        </>
      ) : null}

      {screen === 'alerts' ? (
        <>
          <ChoiceList
            items={[{ id: 'new', name: 'Open alerts' }, { id: 'resolved', name: 'Resolved' }]}
            selected={alertStatus}
            onSelect={setAlertStatus}
            valueFor={(item) => item.id}
            labelFor={(item) => item.name}
          />
          {alerts.map((item) => (
            <Section key={item.alert_id} title={`${item.product_name} · ${item.status === 'new' ? 'Open' : 'Resolved'}`}>
              <Text style={styles.bodyText}>{item.message}</Text>
              <Text style={styles.inlineDetail}>In stock: {item.quantity} · Reorder at: {item.reorder_level}</Text>
              <Text style={styles.hint}>{item.status === 'new' ? 'Created' : 'Resolved'}: {dateTime(item.status === 'new' ? item.created_at : item.resolved_at || item.created_at)}</Text>
              {item.status === 'new' && user.role !== 'cashier' && hasPermission(user, 'alerts') ? (
                <>
                  <Button label="Restock this product" secondary onPress={() => onNavigate('stock-in')} />
                  <Button label="Mark resolved" onPress={() => resolveAlert(item.alert_id)} disabled={busy} />
                </>
              ) : null}
            </Section>
          ))}
          {!busy && !alerts.length ? <Text style={styles.empty}>{alertStatus === 'new' ? 'No open stock alerts.' : 'No resolved alerts yet.'}</Text> : null}
        </>
      ) : null}

      {screen === 'reports' ? (
        <>
          <ChoiceList
            items={[
              { id: 'stock', name: 'Stock overview' },
              { id: 'low-stock', name: 'Low stock' },
              { id: 'transactions', name: 'Movements' },
              { id: 'sales', name: 'Sales' },
            ]}
            selected={reportType}
            onSelect={(value) => { setReportType(value); setReportSearch(''); }}
            valueFor={(item) => item.id}
            labelFor={(item) => item.name}
          />
          {['transactions', 'sales'].includes(reportType) ? (
            <Section title="Date range (optional)">
              <Field label="From (YYYY-MM-DD)" value={dateFrom} onChangeText={(value) => {
                dateFromRef.current = value;
                setDateFrom(value);
              }} />
              <Field label="To (YYYY-MM-DD)" value={dateTo} onChangeText={(value) => {
                dateToRef.current = value;
                setDateTo(value);
              }} />
              <Button label="Apply date range" onPress={loadScreen} disabled={busy} />
            </Section>
          ) : null}
          <Field label="Search report rows" value={reportSearch} onChangeText={setReportSearch} />
          <Button label="Share CSV report" secondary onPress={shareReport} />
          {reportType === 'stock' ? (
            <Text style={styles.total}>Total stock value: {money(reportTotals.stock_value)}</Text>
          ) : null}
          {reportType === 'sales' ? (
            <Text style={styles.total}>Total sales: {money(reportTotals.sales_total)}</Text>
          ) : null}
          {visibleReportRows.map((row, index) => (
            <View key={`${reportType}-${row.sale_id || row.transaction_id || row.product_id || index}`} style={styles.reportRow}>
              {reportFields[reportType].map((field) => {
                let value = row[field];
                if (field === 'unit_price' || field === 'stock_value' || field === 'total') value = money(value);
                if (field === 'created_at') value = dateTime(value);
                if (field === 'type') value = value === 'IN' ? 'Stock in' : value === 'OUT' ? 'Stock out' : 'Adjustment';
                return value === null || value === undefined || value === '' ? null : (
                  <Text key={field} style={styles.reportCell}>
                    <Text style={styles.reportLabel}>{reportLabels[field]}: </Text>{String(value)}
                  </Text>
                );
              })}
            </View>
          ))}
          {!busy && !visibleReportRows.length ? <Text style={styles.empty}>No records in this report.</Text> : null}
        </>
      ) : null}

      {screen === 'labels' ? (
        <>
          <Text style={styles.bodyText}>Select products and copies, then print labels with a QR code, product name, price, barcode value, and SKU. Products need a barcode value before they can be labeled.</Text>
          <Field label="Search products" value={productSearch} onChangeText={setProductSearch} />
          <Field label="Copies per selected product (1–20)" value={String(labelCopies)} keyboardType="number-pad" onChangeText={(value) => setLabelCopies(Math.max(1, Math.min(20, Number(value) || 1)))} />
          <ChoiceList
            items={filteredProducts}
            selected=""
            onSelect={(value) => setLabelSelection((current) => current.includes(Number(value))
              ? current.filter((id) => id !== Number(value))
              : [...current, Number(value)])}
            valueFor={(item) => item.product_id}
            labelFor={(item) => `${labelSelection.includes(item.product_id) ? '✓ ' : ''}${item.name} · ${item.barcode_value || item.sku || 'No code'}`}
          />
          <Text style={styles.inlineDetail}>{labelSelection.length} products · {labelSelection.length * labelCopies} labels</Text>
          <Button label="Print selected labels" onPress={printLabels} />
        </>
      ) : null}

      {screen === 'suppliers' ? (
        <>
          <Field label="Search suppliers" value={supplierSearch} onChangeText={setSupplierSearch} />
          <Button label={supplierForm ? 'Cancel supplier form' : 'Add supplier'} secondary onPress={() => {
            setError('');
            setSupplierForm(supplierForm ? null : { name: '', phone: '', email: '' });
          }} />
          {supplierForm ? (
            <Section title={supplierForm.supplier_id ? 'Edit supplier' : 'New supplier'}>
              <Field label="Supplier name" value={supplierForm.name} onChangeText={(value) => setSupplierForm({ ...supplierForm, name: value })} />
              <Field label="Phone" value={supplierForm.phone} keyboardType="phone-pad" onChangeText={(value) => setSupplierForm({ ...supplierForm, phone: value })} />
              <Field label="Email" value={supplierForm.email} keyboardType="email-address" onChangeText={(value) => setSupplierForm({ ...supplierForm, email: value })} />
              <Button label="Save supplier" onPress={saveSupplier} disabled={busy} />
            </Section>
          ) : null}
          {suppliers.filter((item) => `${item.name} ${item.phone || ''} ${item.email || ''}`.toLowerCase().includes(supplierSearch.toLowerCase())).map((item) => (
            <Section key={item.supplier_id} title={item.name}>
              <Text style={styles.bodyText}>{item.phone || 'No phone'} · {item.email || 'No email'}</Text>
              <Button label="Edit" secondary onPress={() => setSupplierForm({ ...item })} />
              {(user.role === 'admin' || (user.role === 'custom' && hasPermission(user, 'suppliers')))
                ? <Button label="Delete supplier" danger onPress={() => deleteSupplier(item)} />
                : null}
            </Section>
          ))}
          {!busy && !suppliers.length ? <Text style={styles.empty}>No suppliers saved yet.</Text> : null}
        </>
      ) : null}

      {screen === 'users' ? (
        <>
          {selectedAuditUser ? (
            <>
              <Button label="‹ Back to users" secondary onPress={() => setSelectedAuditUser(null)} />
              <Section title={`Security history: ${selectedAuditUser.name}`}>
                {auditEvents.map((event) => (
                  <DataRow
                    key={event.audit_id}
                    title={`${event.action.replace('_', ' ')} · ${dateTime(event.created_at)}`}
                    detail={`By ${event.actor_name} · ${Array.isArray(event.changed_fields) ? event.changed_fields.join(', ') : ''}`}
                  />
                ))}
                {!auditEvents.length ? <Text style={styles.empty}>No account changes recorded yet.</Text> : null}
                <Text style={styles.hint}>Password values are never stored. Audit history starts when this feature was deployed.</Text>
              </Section>
            </>
          ) : (
            <>
              <Field label="Search name, email, staff ID, or phone" value={userSearch} onChangeText={setUserSearch} />
              <ChoiceList
                items={[
                  { id: 'active', name: 'Active' },
                  { id: 'inactive', name: 'Inactive' },
                  { id: 'all', name: 'All' },
                ]}
                selected={userStatus}
                onSelect={setUserStatus}
                valueFor={(item) => item.id}
                labelFor={(item) => item.name}
              />
              {user.role === 'admin' ? (
                <Section title="Custom roles">
                  <Text style={styles.hint}>Choose the pages each custom role can use. Team-account access also lets that role manage accounts assigned to itself.</Text>
                  <Button label={roleForm ? 'Cancel role form' : 'Create custom role'} secondary onPress={() => {
                    setError('');
                    setRoleForm(roleForm ? null : { name: '', permissions: [] });
                  }} />
                  {roleForm ? (
                    <View style={styles.inlineForm}>
                      <Field label="Role name" value={roleForm.name} onChangeText={(value) => setRoleForm({ ...roleForm, name: value })} />
                      <Text style={styles.label}>Page access</Text>
                      {availableRolePages.map((page) => {
                        const selected = roleForm.permissions.includes(page);
                        return (
                          <Button
                            key={page}
                            label={`${selected ? '✓ ' : ''}${rolePageLabels[page] || page}`}
                            secondary
                            onPress={() => setRoleForm({
                              ...roleForm,
                              permissions: selected
                                ? roleForm.permissions.filter((permission) => permission !== page)
                                : [...roleForm.permissions, page],
                            })}
                          />
                        );
                      })}
                      <Button label="Save custom role" onPress={saveRole} disabled={busy} />
                    </View>
                  ) : null}
                  {customRoles.map((role) => (
                    <View key={role.custom_role_id} style={styles.inlineForm}>
                      <DataRow
                        title={role.name}
                        detail={(Array.isArray(role.permissions) ? role.permissions : []).map((page) => rolePageLabels[page] || page).join(', ')}
                      />
                      <Button label="Edit role" secondary onPress={() => {
                        setError('');
                        setRoleForm({
                          ...role,
                          name: role.name,
                          permissions: Array.isArray(role.permissions) ? role.permissions : [],
                        });
                      }} />
                      <Button label="Delete role" danger onPress={() => deleteCustomRole(role)} />
                    </View>
                  ))}
                  {!customRoles.length ? <Text style={styles.empty}>No custom roles created.</Text> : null}
                </Section>
              ) : null}
              <Button label={userForm ? 'Cancel account form' : 'Add team member'} secondary onPress={() => {
                setError('');
                setUserForm(userForm ? null : {
                  name: '', email: '', staff_id: '', phone: '',
                  role: user.role === 'custom' ? 'custom' : 'cashier',
                  custom_role_id: user.role === 'custom' ? user.custom_role_id : '',
                  password: '', active: true,
                });
              }} />
              {userForm ? (
                <Section title={userForm.user_id ? 'Edit team member' : 'New team member'}>
                  <Field label="Full name" value={userForm.name} onChangeText={(value) => setUserForm({ ...userForm, name: value })} />
                  <Field label="Email" value={userForm.email} keyboardType="email-address" onChangeText={(value) => setUserForm({ ...userForm, email: value })} />
                  <Field label="Staff ID" value={userForm.staff_id} onChangeText={(value) => setUserForm({ ...userForm, staff_id: value })} />
                  <Field label="Phone" value={userForm.phone} keyboardType="phone-pad" onChangeText={(value) => setUserForm({ ...userForm, phone: value })} />
                  <Text style={styles.label}>Role</Text>
                  <ChoiceList
                    items={assignableRoleOptions}
                    selected={userForm.role === 'custom' ? `custom:${userForm.custom_role_id}` : userForm.role}
                    onSelect={(value) => {
                      if (String(value).startsWith('custom:')) {
                        setUserForm({ ...userForm, role: 'custom', custom_role_id: String(value).slice(7) });
                      } else {
                        setUserForm({ ...userForm, role: value, custom_role_id: '' });
                      }
                    }}
                    valueFor={(item) => item.id}
                    labelFor={(item) => item.name}
                  />
                  <Field label={userForm.user_id ? 'New password (optional)' : 'Temporary password'} value={userForm.password} secureTextEntry onChangeText={(value) => setUserForm({ ...userForm, password: value })} />
                  {userForm.user_id ? (
                    <Button label={userForm.active ? 'Deactivate account' : 'Reactivate account'} secondary onPress={() => setUserForm({ ...userForm, active: !userForm.active })} />
                  ) : null}
                  <Button label="Save account" onPress={saveUser} disabled={busy} />
                </Section>
              ) : null}
              {users.filter((item) => (userStatus === 'all' || (Number(item.active) === 1) === (userStatus === 'active'))
                && `${item.name} ${item.email} ${item.staff_id || ''} ${item.phone || ''}`.toLowerCase().includes(userSearch.toLowerCase())).map((item) => (
                <Section key={item.user_id} title={`${item.name}${item.user_id === user.user_id ? ' (you)' : ''}`}>
                  <Text style={styles.bodyText}>{item.email} · {roleLabel(item)}</Text>
                  <Text style={styles.hint}>Account #{item.user_id} · {item.staff_id || 'No staff ID'} · {item.phone || 'No phone'}</Text>
                  <Text style={styles.hint}>Last sign-in: {dateTime(item.last_login_at)} · Joined: {dateTime(item.created_at)}</Text>
                  <Button label="Edit account" secondary onPress={() => setUserForm({
                    ...item,
                    password: '',
                    active: Number(item.active) === 1,
                  })} />
                  {user.role === 'admin'
                    ? <Button label="View security history" secondary onPress={() => loadAudit(item)} />
                    : null}
                </Section>
              ))}
              {!busy && !users.length ? <Text style={styles.empty}>No team accounts found.</Text> : null}
            </>
          )}
        </>
      ) : null}

      {screen === 'settings' ? (
        <>
          <Section title="Signed-in account">
            <DataRow title={user.name} detail={user.email} trailing={roleLabel(user)} />
            <Text style={styles.hint}>One store · Staff accounts and permissions are managed by an administrator.</Text>
          </Section>
          <Section title="Change password">
            <Field label="Current password" value={passwordForm.current} secureTextEntry onChangeText={(value) => setPasswordForm({ ...passwordForm, current: value })} />
            <Field label="New password (at least 8 characters)" value={passwordForm.next} secureTextEntry onChangeText={(value) => setPasswordForm({ ...passwordForm, next: value })} />
            <Field label="Confirm new password" value={passwordForm.confirm} secureTextEntry onChangeText={(value) => setPasswordForm({ ...passwordForm, confirm: value })} />
            <Message text={passwordMessage} error={Boolean(passwordMessage && !passwordMessage.toLowerCase().includes('success'))} />
            <Button label="Update password" onPress={changePassword} disabled={busy} />
          </Section>
        </>
      ) : null}

      {busy && !['scan', 'settings'].includes(screen) ? <ActivityIndicator color="#b8741a" style={styles.loading} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { width: '100%', maxWidth: 560, alignSelf: 'center', padding: 20, paddingBottom: 36 },
  eyebrow: { marginBottom: 7, color: '#b8741a', fontSize: 10, fontWeight: '800', letterSpacing: 1.3 },
  title: { color: '#17233b', fontSize: 27, fontWeight: '800' },
  subtitle: { marginTop: 5, marginBottom: 16, color: '#778196', fontSize: 11 },
  section: { marginTop: 14, padding: 14, borderWidth: 1, borderColor: '#e5e8ed', borderRadius: 11, backgroundColor: '#ffffff' },
  inlineForm: { marginTop: 6 },
  productImage: { width: '100%', height: 190, marginTop: 12, borderRadius: 8, backgroundColor: '#f1f3f6' },
  sectionTitle: { marginBottom: 8, color: '#17233b', fontSize: 13, fontWeight: '800' },
  label: { marginTop: 11, marginBottom: 6, color: '#394559', fontSize: 10, fontWeight: '700' },
  field: { marginTop: 2 },
  input: { minHeight: 42, paddingHorizontal: 11, borderWidth: 1, borderColor: '#dce1e8', borderRadius: 7, backgroundColor: '#ffffff', color: '#17233b', fontSize: 12 },
  multiline: { minHeight: 76, paddingTop: 10, textAlignVertical: 'top' },
  button: { minHeight: 42, alignItems: 'center', justifyContent: 'center', marginTop: 9, paddingHorizontal: 14, borderRadius: 7, backgroundColor: '#17233b' },
  secondaryButton: { backgroundColor: '#f1f3f6' },
  dangerButton: { backgroundColor: '#a43b32' },
  disabled: { opacity: 0.62 },
  buttonText: { color: '#ffffff', fontSize: 11, fontWeight: '700' },
  secondaryText: { color: '#394559' },
  choiceList: { gap: 7, marginTop: 5 },
  choice: { minHeight: 39, justifyContent: 'center', paddingHorizontal: 11, borderWidth: 1, borderColor: '#e0e4ea', borderRadius: 7, backgroundColor: '#ffffff' },
  choiceSelected: { borderColor: '#b8741a', backgroundColor: '#fff8ee' },
  choiceText: { color: '#536078', fontSize: 10 },
  choiceTextSelected: { color: '#8b5513', fontWeight: '700' },
  message: { marginTop: 9, padding: 10, borderWidth: 1, borderRadius: 7 },
  errorMessage: { borderColor: '#f0c4bf', backgroundColor: '#fff5f4' },
  successMessage: { borderColor: '#d8eadf', backgroundColor: '#f2faf5' },
  messageText: { fontSize: 10, lineHeight: 15 },
  errorText: { color: '#a43b32' },
  successText: { color: '#276f4a' },
  dataRow: { flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingVertical: 9, borderTopWidth: 1, borderTopColor: '#f0f2f5' },
  rowCopy: { flex: 1, paddingRight: 8 },
  rowTitle: { color: '#263248', fontSize: 11, fontWeight: '700' },
  rowDetail: { marginTop: 3, color: '#8993a2', fontSize: 9, lineHeight: 14 },
  rowTrailing: { color: '#536078', fontSize: 10, fontWeight: '700' },
  bodyText: { marginTop: 5, color: '#536078', fontSize: 10, lineHeight: 16 },
  inlineDetail: { marginTop: 9, color: '#536078', fontSize: 10, lineHeight: 16 },
  hint: { marginTop: 8, color: '#929baa', fontSize: 9, lineHeight: 14 },
  empty: { padding: 16, color: '#929baa', fontSize: 10, textAlign: 'center' },
  loading: { marginVertical: 15 },
  cartRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', paddingVertical: 9, borderTopWidth: 1, borderTopColor: '#f0f2f5' },
  remove: { color: '#a43b32', fontSize: 9, fontWeight: '700' },
  quantityControl: { flexDirection: 'row', alignItems: 'center', gap: 14, marginLeft: 'auto', padding: 7 },
  quantityAction: { color: '#b8741a', fontSize: 18, fontWeight: '700' },
  quantityText: { color: '#17233b', fontSize: 12, fontWeight: '700' },
  total: { marginTop: 14, color: '#17233b', fontSize: 15, fontWeight: '800', textAlign: 'right' },
  reportRow: { marginTop: 9, padding: 11, borderWidth: 1, borderColor: '#e7eaef', borderRadius: 7, backgroundColor: '#ffffff' },
  reportCell: { marginTop: 3, color: '#536078', fontSize: 9, lineHeight: 14 },
  reportLabel: { color: '#263248', fontWeight: '700' },
  scanner: { flex: 1, height: 440, marginTop: 12, overflow: 'hidden', borderRadius: 10, backgroundColor: '#101828' },
  camera: { flex: 1 },
});
