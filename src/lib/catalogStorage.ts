/**
 * Typy katalogu zařízení a skladu, jak je používá detail zakázky.
 *
 * Pozor: tvary tady NEJSOU totožné s těmi v devicesDb.ts / inventoryDb.ts.
 * Zařízení sedí strukturálně (jen jiné názvy), ale InventoryData je jinde
 * { productCategories, products }, kdežto tady { brands, categories, models,
 * products }.
 */

export type DeviceRepair = {
  id: string;
  modelIds: string[]; // může být u více modelů
  name: string;
  price: number;
  estimatedTime: number;
  details: string;
  costs?: number; // náklady
  productIds?: string[]; // produkty používané u této opravy
  createdAt: string;
};

export type DeviceBrand = {
  id: string;
  name: string;
  createdAt: string;
};

export type DeviceCategory = {
  id: string;
  brandId: string;
  name: string;
  createdAt: string;
};

export type DeviceModel = {
  id: string;
  categoryId: string;
  name: string;
  createdAt: string;
};

export type DevicesData = {
  brands: DeviceBrand[];
  categories: DeviceCategory[];
  models: DeviceModel[];
  repairs: DeviceRepair[];
};

export type InventoryProduct = {
  id: string;
  name: string;
  modelIds: string[];
  stock: number;
  price: number;
  sku?: string;
  description?: string;
  imageUrl?: string;
  repairIds?: string[];
  createdAt: string;
};

export type InventoryData = {
  brands: DeviceBrand[];
  categories: DeviceCategory[];
  models: DeviceModel[];
  products: InventoryProduct[];
};
