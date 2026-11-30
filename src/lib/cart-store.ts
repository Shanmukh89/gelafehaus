import { create } from 'zustand';
import type { CartItem, MenuItem, OrderSource, SelectedOption } from './types';
import { getOfferStatus } from './types';
import { cartTotal } from './utils';

export interface CartState {
  tableNumber: string;
  orderSource: OrderSource;
  items: CartItem[];
  idempotencyKey: string | null;

  // Table & Source
  setTable: (table: string) => void;
  startWebsiteOrder: () => void;

  // Actions
  addItem: (item: Omit<CartItem, 'cartItemId'>) => void;
  updateQty: (cartItemId: string, quantity: number) => void;
  updateQuantity: (cartItemId: string, quantity: number) => void;
  removeItem: (cartItemId: string) => void;
  clear: () => void;
  clearCart: () => void;

  // Selectors/methods
  itemCount: () => number;
  total: () => number;

  // Order idempotency & cart validation
  getIdempotencyKey: () => string;
  resetIdempotencyKey: () => void;
  validateCart: (menuItems: MenuItem[]) => void;
}

const SESSION_TABLE_KEY = 'gelafehaus-table';
const SESSION_SOURCE_KEY = 'gelafehaus-order-source';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function generateUUID(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function storageKey(table: string, source: OrderSource = 'qr') {
  if (source === 'website') return 'gelafehaus-cart-website';
  return `gelafehaus-cart-${table || 'default'}`;
}

function loadCart(table: string, source: OrderSource = 'qr'): CartItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(storageKey(table, source));
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveCart(table: string, items: CartItem[], source: OrderSource = 'qr') {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(storageKey(table, source), JSON.stringify(items));
  } catch {
    // Quota exceeded or private browsing: fail silently
  }
}

function getStoredTable(): string {
  if (typeof window === 'undefined') return '';
  try {
    return sessionStorage.getItem(SESSION_TABLE_KEY) || '';
  } catch {
    return '';
  }
}

function getStoredSource(initialTable: string): OrderSource {
  if (initialTable) return 'qr';
  if (typeof window === 'undefined') return 'qr';
  try {
    return sessionStorage.getItem(SESSION_SOURCE_KEY) === 'website' ? 'website' : 'qr';
  } catch {
    return 'qr';
  }
}

function optionsMatch(a: SelectedOption[], b: SelectedOption[]): boolean {
  if (a.length !== b.length) return false;
  const aIds = a.map(o => o.optionId).sort();
  const bIds = b.map(o => o.optionId).sort();
  return aIds.every((id, i) => id === bIds[i]);
}

// ─── One Zustand Store Instance ───
export const useCartStore = create<CartState>((set, get) => {
  const initialTable = getStoredTable();
  const initialSource = getStoredSource(initialTable);

  const updateQtyHandler = (cartItemId: string, quantity: number) => {
    set(state => {
      const newItems =
        quantity <= 0
          ? state.items.filter(ci => ci.cartItemId !== cartItemId)
          : state.items.map(ci =>
              ci.cartItemId === cartItemId ? { ...ci, quantity } : ci
            );
      saveCart(state.tableNumber, newItems, state.orderSource);
      return { items: newItems };
    });
  };

  const clearHandler = () => {
    set(state => {
      if (typeof window !== 'undefined') {
        try {
          localStorage.removeItem(storageKey(state.tableNumber, state.orderSource));
        } catch {
          // Silent
        }
      }
      return { items: [], idempotencyKey: null };
    });
  };

  return {
    tableNumber: initialTable,
    orderSource: initialSource,
    items: initialTable || initialSource === 'website' ? loadCart(initialTable, initialSource) : [],
    idempotencyKey: null,

    setTable: (table: string) => {
      try {
        if (typeof window !== 'undefined') {
          if (table) {
            sessionStorage.setItem(SESSION_TABLE_KEY, table);
            sessionStorage.setItem(SESSION_SOURCE_KEY, 'qr');
          } else {
            sessionStorage.removeItem(SESSION_TABLE_KEY);
          }
        }
      } catch {
        // Silent
      }
      const source: OrderSource = table ? 'qr' : get().orderSource;
      const items = loadCart(table, source);
      set({ tableNumber: table, orderSource: source, items });
    },

    startWebsiteOrder: () => {
      try {
        if (typeof window !== 'undefined') {
          sessionStorage.removeItem(SESSION_TABLE_KEY);
          sessionStorage.setItem(SESSION_SOURCE_KEY, 'website');
        }
      } catch {
        // Silent
      }
      const items = loadCart('', 'website');
      set({ tableNumber: '', orderSource: 'website', items });
    },

    addItem: item => {
      const cartItemId = generateUUID();

      set(state => {
        const existing = state.items.find(
          ci =>
            ci.menuItemId === item.menuItemId &&
            optionsMatch(ci.selectedOptions, item.selectedOptions)
        );

        let newItems: CartItem[];
        if (existing) {
          newItems = state.items.map(ci =>
            ci.cartItemId === existing.cartItemId
              ? { ...ci, quantity: ci.quantity + item.quantity }
              : ci
          );
        } else {
          newItems = [...state.items, { ...item, cartItemId }];
        }

        saveCart(state.tableNumber, newItems, state.orderSource);
        return { items: newItems };
      });
    },

    updateQty: updateQtyHandler,
    updateQuantity: updateQtyHandler,

    removeItem: (cartItemId: string) => {
      set(state => {
        const newItems = state.items.filter(ci => ci.cartItemId !== cartItemId);
        saveCart(state.tableNumber, newItems, state.orderSource);
        return { items: newItems };
      });
    },

    clear: clearHandler,
    clearCart: clearHandler,

    itemCount: () => get().items.reduce((sum, item) => sum + item.quantity, 0),
    total: () => cartTotal(get().items),

    getIdempotencyKey: () => {
      const existing = get().idempotencyKey;
      if (existing && UUID_REGEX.test(existing)) return existing;
      const newKey = generateUUID();
      set({ idempotencyKey: newKey });
      return newKey;
    },

    resetIdempotencyKey: () => {
      set({ idempotencyKey: null });
    },

    validateCart: (menuItems: MenuItem[]) => {
      const currentItems = get().items;
      if (currentItems.length === 0 || menuItems.length === 0) return;

      const menuMap = new Map(menuItems.map(m => [m.id, m]));
      const validItems: CartItem[] = [];
      const expiredOffers: { name: string; oldPrice: number; newPrice: number }[] = [];

      for (const cartItem of currentItems) {
        const liveItem = menuMap.get(cartItem.menuItemId);
        if (!liveItem || !liveItem.available || liveItem.deletedAt) {
          continue;
        }

        const updatedItem = { ...cartItem };
        const activeOffer =
          liveItem.offer && getOfferStatus(liveItem.offer) === 'active'
            ? liveItem.offer
            : null;

        if (activeOffer) {
          updatedItem.basePrice = activeOffer.offerPrice;
          updatedItem.originalPrice = liveItem.price;
          updatedItem.offerId = activeOffer.id;
        } else {
          // If item was held at offer price but offer is now inactive/expired
          if (
            cartItem.offerId ||
            (cartItem.originalPrice && cartItem.basePrice < liveItem.price)
          ) {
            expiredOffers.push({
              name: liveItem.name,
              oldPrice: cartItem.basePrice,
              newPrice: liveItem.price,
            });
          }
          updatedItem.basePrice = liveItem.price;
          updatedItem.originalPrice = undefined;
          updatedItem.offerId = undefined;
        }

        const validOptions: SelectedOption[] = [];
        const liveOptionMap = new Map<string, { price: number }>();
        for (const og of liveItem.optionGroups || []) {
          for (const opt of og.options || []) {
            liveOptionMap.set(opt.id, { price: opt.price });
          }
        }

        for (const opt of cartItem.selectedOptions || []) {
          const liveOpt = liveOptionMap.get(opt.optionId);
          if (liveOpt) {
            validOptions.push({
              ...opt,
              price: liveOpt.price,
            });
          }
        }

        updatedItem.selectedOptions = validOptions;
        validItems.push(updatedItem);
      }

      set({ items: validItems });
      saveCart(get().tableNumber, validItems, get().orderSource);

      if (expiredOffers.length > 0 && typeof window !== 'undefined') {
        expiredOffers.forEach(eo => {
          window.dispatchEvent(
            new CustomEvent('gelafehaus:offer_expired', {
              detail: eo,
            })
          );
        });
      }
    },
  };
});

// ─── Selectors ───
export const selectCartCount = (state: CartState): number =>
  state.items.reduce((sum, item) => sum + item.quantity, 0);

export const selectCartTotal = (state: CartState): number =>
  cartTotal(state.items);

export const selectCartItems = (state: CartState): CartItem[] => state.items;
