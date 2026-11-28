(() => {
  const shop = 'q1pyf1-gh.myshopify.com';
  // Shopify's Buy Button channel issues this public, browser-facing token.
  const storefrontToken = 'ca33f0ac9fafed4b7a511fa9479579d6';
  const products = [...document.querySelectorAll('[data-shopify-product]')];
  const detail = document.querySelector('[data-shopify-checkout]');

  async function storefront(query, variables) {
    const response = await fetch(`https://${shop}/api/2026-10/graphql.json`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Storefront-Access-Token': storefrontToken,
      },
      body: JSON.stringify({ query, variables }),
    });
    const { data, errors } = await response.json();
    if (!response.ok || errors?.length || !data) throw new Error('Shopify request failed');
    return data;
  }

  function formatPrice({ amount, currencyCode }) {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: currencyCode }).format(amount);
  }

  function renderCheckout(product, price) {
    const status = detail.querySelector('[role="status"]');
    const button = detail.querySelector('button');
    const options = detail.querySelector('select');
    const variants = product.variants.nodes.filter(variant => variant.availableForSale && Number(variant.price.amount) > 0);
    if (!variants.length) {
      status.textContent = Number(product.priceRange.minVariantPrice.amount) > 0 ? 'Out of stock' : 'Coming soon';
      return;
    }

    for (const variant of variants) {
      options.add(new Option(variant.title, variant.id));
    }
    detail.querySelector('label').hidden = product.variants.nodes.length === 1 && variants[0].title === 'Default Title';
    options.hidden = detail.querySelector('label').hidden;
    const showPrice = () => {
      price.textContent = formatPrice(variants.find(variant => variant.id === options.value).price);
    };
    options.addEventListener('change', showPrice);
    showPrice();
    status.textContent = '';
    button.hidden = false;

    detail.addEventListener('submit', async event => {
      event.preventDefault();
      if (button.disabled) return;
      button.disabled = true;
      status.textContent = 'Opening Shopify checkout…';

      try {
        const { cartCreate } = await storefront(`
          mutation StartCheckout($variant: ID!) {
            cartCreate(input: { lines: [{ merchandiseId: $variant, quantity: 1 }] }) {
              cart { checkoutUrl totalQuantity cost { totalAmount { amount } } }
              userErrors { message }
            }
          }
        `, { variant: options.value });
        const { cart, userErrors } = cartCreate;
        if (userErrors.length || cart?.totalQuantity !== 1 || Number(cart.cost.totalAmount.amount) <= 0) {
          status.textContent = 'This option is no longer available. Refresh the page to check stock.';
          return;
        }
        const checkout = new URL(cart.checkoutUrl);
        if (checkout.protocol !== 'https:') throw new Error('Invalid checkout address');
        window.location.assign(checkout.href);
      } catch {
        status.textContent = 'Checkout is temporarily unavailable. Please try again.';
      } finally {
        button.disabled = false;
      }
    });
  }

  const ids = products.map(element => `gid://shopify/Product/${element.dataset.shopifyProduct}`);
  storefront(`
    query StorefrontProducts($ids: [ID!]!, $detail: Boolean!) {
      nodes(ids: $ids) {
        ... on Product {
          id
          title
          description
          featuredImage { url altText }
          priceRange { minVariantPrice { amount currencyCode } }
          images(first: 12) @include(if: $detail) { nodes { url altText } }
          variants(first: 250) @include(if: $detail) {
            nodes { id title availableForSale price { amount currencyCode } }
          }
        }
      }
    }
  `, { ids, detail: Boolean(detail) }).then(({ nodes }) => {
    const catalog = new Map(nodes.filter(Boolean).map(product => [product.id, product]));
    for (const [index, element] of products.entries()) {
      const product = catalog.get(ids[index]);
      if (!product) continue;
      const title = element.querySelector('[data-product-title]');
      const description = element.querySelector('[data-product-description]');
      const price = element.querySelector('[data-product-price]');
      const portrait = element.querySelector('[data-product-image]');

      title.textContent = product.title;
      if (description && product.description) description.textContent = product.description;
      if (price && Number(product.priceRange.minVariantPrice.amount) > 0) {
        price.textContent = formatPrice(product.priceRange.minVariantPrice);
      }
      if (portrait && product.featuredImage) {
        const images = detail ? product.images.nodes : [product.featuredImage];
        for (const [imageIndex, image] of images.entries()) {
          const img = document.createElement('img');
          img.src = image.url;
          img.alt = image.altText || product.title;
          img.decoding = 'async';
          if (imageIndex === 0) {
            portrait.replaceChildren(img);
          } else {
            const frame = document.createElement('figure');
            frame.className = portrait.className;
            frame.append(img);
            portrait.parentElement.append(frame);
          }
        }
      }
      if (detail) {
        document.title = `${product.title} | Willow’s Diary`;
        renderCheckout(product, price);
      }
    }
    document.dispatchEvent(new Event('shopify-products-loaded'));
  }).catch(() => {
    if (detail) detail.querySelector('[role="status"]').textContent = 'Ordering is temporarily unavailable.';
  });
})();
