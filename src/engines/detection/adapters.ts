export interface PlatformAdapter {
  id: string;
  matches: (document: Document) => boolean;
  selectors: string[];
}
// Independently registered hints. No adapter owns the crawler, images or persistence.
export const adapters: PlatformAdapter[] = [
  {
    id: 'Isaco',
    matches: (d) =>
      Boolean(
        d.location?.hostname?.includes('isaco.ir') ||
          d.querySelector(
            'meta[content*="isaco"], [class*="isaco"], [id*="isaco"], script[src*="isaco"], a[href*="isaco.ir"], .epc-container, .isaco-catalog, [data-isaco-part]',
          ),
      ),
    selectors: [
      '.part-item',
      '.parts-row',
      '.part-list-item',
      '[data-part-number]',
      '.epc-grid-item',
      '.product-card',
      'table.parts-table tbody tr',
      '.epc-table tbody tr',
      'table tbody tr:has(td)',
    ],
  },
  {
    id: 'Digikala',
    matches: (d) =>
      Boolean(
        d.location?.hostname?.includes('digikala.com') ||
          d.querySelector(
            'meta[property*="digikala"], [data-cro*="product-card"], a[href*="/product/dkp-"]',
          ),
      ),
    selectors: [
      '[data-cro="product-card"]',
      'article:has(a[href*="/product/dkp-"])',
      'div:has(> a[href*="/product/dkp-"])',
      '.product-list_ProductList__item__',
    ],
  },
  {
    id: 'Torob',
    matches: (d) =>
      Boolean(
        d.location?.hostname?.includes('torob.com') ||
          d.querySelector(
            'meta[content*="torob"], script[src*="torob"], [class*="ProductCard_card"], [class*="Torob"]',
          ),
      ),
    selectors: [
      '[class*="ProductCard_card"]',
      'a[href*="/p/"]:has(h2,h3,img)',
      'div[class*="product-card"]',
    ],
  },
  {
    id: 'IranianShop',
    matches: (d) =>
      Boolean(
        d.querySelector(
          '.c-product-box, .c-price, .c-product-list, [class*="c-listing__items"]',
        ),
      ),
    selectors: [
      '.c-product-box',
      '.c-product-list__item',
      '.c-listing__items > li',
      '[class*="product-box"]:has([class*="price"])',
    ],
  },
  {
    id: 'Shopify',
    matches: (d) =>
      !!d.querySelector(
        'script[src*="cdn.shopify.com"],link[href*="cdn.shopify.com"],meta[content*="Shopify"]',
      ),
    selectors: ['.product-card', '.grid__item:has([href*="/products/"])'],
  },
  {
    id: 'WooCommerce',
    matches: (d) => !!d.querySelector('body.woocommerce,.woocommerce,link[href*="woocommerce"]'),
    selectors: ['ul.products > li.product'],
  },
  {
    id: 'Magento',
    matches: (d) =>
      !!d.querySelector('script[src*="mage/"],[data-mage-init],body.catalog-category-view'),
    selectors: ['.products-grid .product-item'],
  },
  {
    id: 'PrestaShop',
    matches: (d) =>
      !!d.querySelector('meta[name="generator"][content*="PrestaShop"],script[src*="prestashop"]'),
    selectors: ['.product-miniature'],
  },
  {
    id: 'OpenCart',
    matches: (d) => !!d.querySelector('a[href*="route=product/"],script[src*="catalog/view/"]'),
    selectors: ['.product-thumb'],
  },
];
