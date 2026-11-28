(() => {
  const shop = 'q1pyf1-gh.myshopify.com';
  // Shopify's Buy Button channel issues this public, browser-facing token.
  const storefrontToken = 'ca33f0ac9fafed4b7a511fa9479579d6';
  const products = [...document.querySelectorAll('[data-shopify-product]')];
  const detail = document.querySelector('[data-shopify-checkout]');
  const cartPage = document.querySelector('[data-shopify-cart]');
  const cartKey = 'willows-diary-shopify-cart';
  const cartFields = `
    id checkoutUrl totalQuantity
    cost { subtotalAmount { amount currencyCode } totalAmount { amount } }
    lines(first: 100) {
      nodes {
        id quantity
        cost { totalAmount { amount currencyCode } }
        merchandise {
          ... on ProductVariant {
            id title availableForSale price { amount }
            product { title }
          }
        }
      }
    }
  `;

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

  function checkoutAddress(url) {
    const checkout = new URL(url);
    if (checkout.protocol !== 'https:') throw new Error('Invalid checkout address');
    return checkout.href;
  }

  function withCartLock(action) {
    return navigator.locks ? navigator.locks.request(cartKey, action) : action();
  }

  async function loadCart() {
    const id = localStorage.getItem(cartKey);
    if (!id) return null;
    const { cart } = await storefront(`query ShoppingBag($id: ID!) { cart(id: $id) { ${cartFields} } }`, { id });
    if (!cart) localStorage.removeItem(cartKey);
    return cart;
  }

  async function createCart(variant) {
    const { cartCreate } = await storefront(`
      mutation CreateCart($variant: ID!) {
        cartCreate(input: { lines: [{ merchandiseId: $variant, quantity: 1 }] }) {
          cart { ${cartFields} }
          userErrors { message }
          warnings { message }
        }
      }
    `, { variant });
    return cartCreate;
  }

  async function addToCart(variant) {
    const current = await loadCart();
    const previousQuantity = current?.lines.nodes.find(line => line.merchandise.id === variant)?.quantity ?? 0;
    let result;
    if (current) {
      ({ cartLinesAdd: result } = await storefront(`
        mutation AddToCart($cart: ID!, $variant: ID!) {
          cartLinesAdd(cartId: $cart, lines: [{ merchandiseId: $variant, quantity: 1 }]) {
            cart { ${cartFields} }
            userErrors { message }
            warnings { message }
          }
        }
      `, { cart: current.id, variant }));
    } else {
      result = await createCart(variant);
    }

    const { cart, userErrors, warnings } = result;
    if (cart) localStorage.setItem(cartKey, cart.id);
    const addedQuantity = cart?.lines.nodes.find(line => line.merchandise.id === variant)?.quantity ?? 0;
    const message = userErrors[0]?.message || warnings[0]?.message;
    return addedQuantity > previousQuantity
      ? message || 'Added to your cart.'
      : message || 'This item could not be added. Check the available stock.';
  }

  if (cartPage) {
    const status = cartPage.querySelector('[role="status"]');
    const items = cartPage.querySelector('.cart-items');
    const summary = cartPage.querySelector('.cart-summary');
    const checkout = cartPage.querySelector('.cart-checkout');

    function canCheckout(cart) {
      const lines = cart?.lines.nodes ?? [];
      return lines.length > 0 && Number(cart.cost.totalAmount.amount) > 0 && lines.every(
        ({ merchandise }) => merchandise.availableForSale && Number(merchandise.price.amount) > 0,
      );
    }

    function renderCart(cart, message = '') {
      const lines = cart?.lines.nodes ?? [];
      const isReady = canCheckout(cart);

      const rows = lines.map(({ id, quantity, cost, merchandise }) => {
        const row = document.createElement('li');
        const text = document.createElement('p');
        const title = document.createElement('strong');
        const option = merchandise.title === 'Default Title' ? '' : ` · ${merchandise.title}`;
        title.textContent = merchandise.product.title;
        text.append(title, `${option} · Qty ${quantity} · ${formatPrice(cost.totalAmount)}`);
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.dataset.cartLine = id;
        remove.setAttribute('aria-label', `Remove ${merchandise.product.title}${option}`);
        remove.textContent = 'Remove';
        row.append(text, remove);
        return row;
      });

      items.replaceChildren(...rows);
      summary.hidden = !lines.length;
      checkout.hidden = !isReady;
      checkout.removeAttribute('href');
      if (lines.length) summary.querySelector('[data-cart-subtotal]').textContent = formatPrice(cart.cost.subtotalAmount);
      if (isReady) checkout.href = checkoutAddress(cart.checkoutUrl);
      const availability = !lines.length ? 'Your shopping bag is empty.' :
        isReady ? '' : 'Remove unavailable items before checking out.';
      status.textContent = [message, availability].filter(Boolean).join(' ');
    }

    items.addEventListener('click', async event => {
      const remove = event.target.closest('button[data-cart-line]');
      if (!remove || items.getAttribute('aria-busy') === 'true') return;
      items.setAttribute('aria-busy', 'true');
      status.textContent = 'Updating your bag…';
      try {
        await withCartLock(async () => {
          const cart = await loadCart();
          if (!cart?.lines.nodes.some(line => line.id === remove.dataset.cartLine)) {
            renderCart(cart, 'Your bag has been updated.');
            return;
          }
          const { cartLinesRemove: result } = await storefront(`
            mutation RemoveFromCart($cart: ID!, $line: ID!) {
              cartLinesRemove(cartId: $cart, lineIds: [$line]) {
                cart { ${cartFields} }
                userErrors { message }
                warnings { message }
              }
            }
          `, { cart: cart.id, line: remove.dataset.cartLine });
          renderCart(result.cart ?? cart, result.userErrors[0]?.message || result.warnings[0]?.message || 'Item removed.');
        });
      } catch {
        status.textContent = 'The item could not be removed. Please try again.';
      } finally {
        items.removeAttribute('aria-busy');
        status.focus();
      }
    });

    let openingCheckout = false;
    checkout.addEventListener('click', async event => {
      event.preventDefault();
      if (openingCheckout) return;
      openingCheckout = true;
      status.textContent = 'Opening Shopify checkout…';
      try {
        await withCartLock(async () => {
          const cart = await loadCart();
          if (canCheckout(cart)) {
            window.location.assign(checkoutAddress(cart.checkoutUrl));
          } else {
            renderCart(cart);
            status.focus();
          }
        });
      } catch {
        status.textContent = 'Checkout is temporarily unavailable. Please try again.';
      } finally {
        openingCheckout = false;
      }
    });

    const refresh = async () => {
      status.textContent = 'Loading your shopping bag…';
      try {
        const cart = await loadCart();
        renderCart(cart);
      } catch {
        status.textContent = 'Your shopping bag could not be loaded. Refresh the page to try again.';
      }
    };
    void refresh();
    window.addEventListener('pageshow', event => {
      if (event.persisted) void refresh();
    });
    return;
  }

  function renderCheckout(product, price) {
    const status = detail.querySelector('[role="status"]');
    const actions = detail.querySelector('.purchase-actions');
    const buttons = [...actions.querySelectorAll('button')];
    const viewCart = detail.querySelector('.cart-feedback');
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
    actions.hidden = false;

    detail.addEventListener('submit', async event => {
      event.preventDefault();
      if (buttons[0].disabled) return;
      const buyNow = event.submitter?.value === 'buy';
      const variant = options.value;
      buttons.forEach(button => { button.disabled = true; });
      status.textContent = buyNow ? 'Opening Shopify checkout…' : 'Adding to your cart…';

      try {
        if (buyNow) {
          const { cart, userErrors } = await createCart(variant);
          if (userErrors.length || cart?.totalQuantity !== 1 || Number(cart.cost.totalAmount.amount) <= 0) {
            status.textContent = 'This option is no longer available. Refresh the page to check stock.';
            return;
          }
          window.location.assign(checkoutAddress(cart.checkoutUrl));
        } else {
          status.textContent = await withCartLock(() => addToCart(variant));
          viewCart.hidden = !localStorage.getItem(cartKey);
        }
      } catch {
        status.textContent = buyNow ? 'Checkout is temporarily unavailable. Please try again.' : 'Your cart could not be updated. Please try again.';
      } finally {
        buttons.forEach(button => { button.disabled = false; });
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
