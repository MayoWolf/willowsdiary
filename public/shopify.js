(() => {
  const shop = 'q1pyf1-gh.myshopify.com';
  // Shopify's Buy Button channel issues this public, browser-facing token.
  const storefrontToken = 'ca33f0ac9fafed4b7a511fa9479579d6';
  const products = [...document.querySelectorAll('[data-shopify-product]')];
  const detail = document.querySelector('[data-shopify-checkout]');
  const cartPage = document.querySelector('[data-shopify-cart]');
  const cartKey = 'willows-diary-shopify-cart';
  const countKey = 'willows-diary-bag-count';
  const bagLink = document.querySelector('.bag-link');
  const badge = bagLink.querySelector('.bag-count');
  const productRoutes = {
    'gid://shopify/Product/15523385737512': 'midnight-lace',
    'gid://shopify/Product/15523385770280': 'wild-hour',
    'gid://shopify/Product/15523385803048': 'last-dance',
    'gid://shopify/Product/15523385835816': 'coming-soon',
  };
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
            image { url(transform: { maxWidth: 240 }) }
            product { id title featuredImage { url(transform: { maxWidth: 240 }) } }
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

  function renderBagCount(count) {
    badge.textContent = count;
    bagLink.setAttribute('aria-label', `Shopping bag, ${count} ${count === 1 ? 'item' : 'items'}`);
  }

  function saveBagCount(cart) {
    const count = cart?.totalQuantity ?? 0;
    renderBagCount(count);
    localStorage.setItem(countKey, String(count));
  }

  async function refreshBagCount() {
    try {
      await withCartLock(async () => {
        const id = localStorage.getItem(cartKey);
        if (!id) {
          saveBagCount(null);
          return;
        }
        const { cart } = await storefront('query BagCount($id: ID!) { cart(id: $id) { totalQuantity } }', { id });
        if (localStorage.getItem(cartKey) !== id) return;
        if (!cart) localStorage.removeItem(cartKey);
        saveBagCount(cart);
      });
    } catch {
      // Keep the last known count if Shopify or browser storage is temporarily unavailable.
    }
  }

  function showSavedBagCount() {
    try {
      renderBagCount(localStorage.getItem(cartKey) ? Number(localStorage.getItem(countKey)) || 0 : 0);
    } catch {
      renderBagCount(0);
    }
  }

  showSavedBagCount();
  window.addEventListener('storage', event => {
    if (event.key === countKey || event.key === cartKey || event.key === null) showSavedBagCount();
  });
  if (!cartPage) {
    void refreshBagCount();
    window.addEventListener('pageshow', event => {
      if (event.persisted) void refreshBagCount();
    });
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
    saveBagCount(cart ?? current);
    const addedQuantity = cart?.lines.nodes.find(line => line.merchandise.id === variant)?.quantity ?? 0;
    const message = userErrors[0]?.message || warnings[0]?.message;
    const added = addedQuantity > previousQuantity;
    return { added, message: message || (added ? '' : 'This item could not be added. Check the available stock.') };
  }

  if (cartPage) {
    const status = cartPage.querySelector('[role="status"]');
    const items = cartPage.querySelector('.cart-items');
    const layout = cartPage.querySelector('.cart-layout');
    const empty = cartPage.querySelector('.cart-empty');
    const summary = cartPage.querySelector('.cart-summary');
    const checkout = summary.querySelector('.cart-checkout');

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
        const { product } = merchandise;
        const route = productRoutes[product.id];
        const thumbnail = merchandise.image?.url ?? product.featuredImage?.url;
        const row = document.createElement('li');

        const frame = document.createElement('div');
        frame.className = 'cart-thumbnail';
        if (thumbnail) {
          const image = document.createElement('img');
          image.src = thumbnail;
          image.alt = '';
          image.width = 96;
          image.height = 128;
          frame.append(image);
        } else {
          frame.textContent = 'Photo coming soon';
        }

        const details = document.createElement('div');
        details.className = 'cart-details';
        const title = document.createElement(route ? 'a' : 'strong');
        title.className = 'cart-product-name';
        if (route) title.href = `/products/${route}/`;
        title.textContent = product.title;
        const variation = document.createElement('p');
        const option = merchandise.title === 'Default Title' ? '' : `${merchandise.title} · `;
        variation.textContent = `${option}Qty ${quantity}`;

        const remove = document.createElement('button');
        remove.type = 'button';
        remove.dataset.cartLine = id;
        remove.setAttribute('aria-label', `Remove ${product.title}${option ? ` (${merchandise.title})` : ''}`);
        remove.textContent = 'Remove';
        details.append(title, variation, remove);

        const price = document.createElement('p');
        price.className = 'cart-line-price';
        price.textContent = formatPrice(cost.totalAmount);
        row.append(frame, details, price);
        return row;
      });

      items.replaceChildren(...rows);
      saveBagCount(cart);
      layout.hidden = !lines.length;
      empty.hidden = Boolean(lines.length);
      checkout.hidden = !isReady;
      checkout.removeAttribute('href');
      if (lines.length) summary.querySelector('[data-cart-subtotal]').textContent = formatPrice(cart.cost.subtotalAmount);
      if (isReady) checkout.href = checkoutAddress(cart.checkoutUrl);
      status.textContent = message || (lines.length && !isReady ? 'Remove unavailable items before checking out.' : '');
    }

    items.addEventListener('click', async event => {
      const remove = event.target.closest('button[data-cart-line]');
      if (!remove || items.getAttribute('aria-busy') === 'true') return;
      items.setAttribute('aria-busy', 'true');
      remove.disabled = true;
      status.textContent = '';
      try {
        await withCartLock(async () => {
          const cart = await loadCart();
          if (!cart?.lines.nodes.some(line => line.id === remove.dataset.cartLine)) {
            renderCart(cart);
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
          renderCart(result.cart ?? cart, result.userErrors[0]?.message || result.warnings[0]?.message);
        });
      } catch {
        status.textContent = 'The item could not be removed. Please try again.';
      } finally {
        items.removeAttribute('aria-busy');
        remove.disabled = false;
        const focusTarget = status.textContent ? status : items.querySelector('button') || empty.querySelector('a');
        focusTarget.focus();
      }
    });

    let openingCheckout = false;
    checkout.addEventListener('click', async event => {
      event.preventDefault();
      if (openingCheckout) return;
      openingCheckout = true;
      checkout.setAttribute('aria-disabled', 'true');
      status.textContent = '';
      try {
        await withCartLock(async () => {
          const cart = await loadCart();
          if (canCheckout(cart)) {
            window.location.assign(checkoutAddress(cart.checkoutUrl));
          } else {
            renderCart(cart);
            (status.textContent ? status : empty.querySelector('a')).focus();
          }
        });
      } catch {
        status.textContent = 'Checkout is temporarily unavailable. Please try again.';
      } finally {
        openingCheckout = false;
        checkout.removeAttribute('aria-disabled');
      }
    });

    const refresh = async () => {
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
    const picker = detail.querySelector('.product-variant');
    const options = picker.querySelector('select');
    const variants = product.variants.nodes;
    const available = new Map(variants
      .filter(variant => variant.availableForSale && Number(variant.price.amount) > 0)
      .map(variant => [variant.id, variant]));
    const hasOptions = variants.some(variant => variant.title !== 'Default Title');
    const hasSize = product.options.some(option => option.name.toLowerCase() === 'size');

    if (hasOptions) {
      const label = picker.querySelector('label');
      label.textContent = product.options.length === 1 ? product.options[0].name : 'Options';
      picker.querySelector('a').hidden = !hasSize;
      picker.hidden = false;
      options.required = true;
      const prompt = new Option(hasSize ? 'Choose a size' : 'Choose an option', '');
      prompt.disabled = true;
      options.add(prompt);
    }
    for (const variant of variants) {
      const selectable = available.has(variant.id);
      const name = selectable ? variant.title : `${variant.title} — Sold out`;
      const option = new Option(name, variant.id);
      option.disabled = !selectable;
      options.add(option);
    }
    if (hasOptions) options.selectedIndex = 0;
    if (!available.size) {
      options.disabled = true;
      status.textContent = Number(product.priceRange.minVariantPrice.amount) > 0 ? 'Out of stock' : 'Coming soon';
      return;
    }

    options.addEventListener('change', () => {
      const selection = available.get(options.value);
      if (selection) price.textContent = formatPrice(selection.price);
      status.textContent = '';
    });
    status.textContent = '';
    actions.hidden = false;

    let feedbackTimer;
    const addButton = buttons[0];
    const addLabel = addButton.textContent;
    detail.addEventListener('submit', async event => {
      event.preventDefault();
      if (addButton.disabled || !available.has(options.value)) return;
      clearTimeout(feedbackTimer);
      addButton.textContent = addLabel;
      const buyNow = event.submitter?.value === 'buy';
      const variant = options.value;
      buttons.forEach(button => { button.disabled = true; });
      status.textContent = '';

      try {
        if (buyNow) {
          const { cart, userErrors } = await createCart(variant);
          if (userErrors.length || cart?.totalQuantity !== 1 || Number(cart.cost.totalAmount.amount) <= 0) {
            status.textContent = 'This option is no longer available. Refresh the page to check stock.';
            return;
          }
          window.location.assign(checkoutAddress(cart.checkoutUrl));
        } else {
          const { added, message } = await withCartLock(() => addToCart(variant));
          status.textContent = message;
          if (added) {
            addButton.textContent = 'Added to cart';
            feedbackTimer = setTimeout(() => { addButton.textContent = addLabel; }, 1600);
          }
        }
      } catch {
        status.textContent = buyNow ? 'Checkout is temporarily unavailable. Please try again.' : 'Your cart could not be updated. Please try again.';
      } finally {
        buttons.forEach(button => { button.disabled = false; });
      }
    });
  }

  function renderGallery(portrait, images, title) {
    const gallery = portrait.parentElement;
    const viewer = document.createElement('dialog');
    viewer.className = 'image-viewer';
    viewer.setAttribute('aria-labelledby', 'product-viewer-title');
    viewer.innerHTML = `
      <div class="image-viewer-content">
        <h2 class="sr-only" id="product-viewer-title"></h2>
        <button class="image-viewer-close" type="button" aria-label="Close image viewer" autofocus>×</button>
        <img alt="">
      </div>
    `;
    const heading = viewer.querySelector('h2');
    const enlarged = viewer.querySelector('img');
    const close = viewer.querySelector('button');
    let opener;
    close.addEventListener('click', () => viewer.close());
    viewer.addEventListener('close', () => {
      enlarged.removeAttribute('src');
      opener?.focus();
    });
    document.body.append(viewer);

    for (const [index, image] of images.entries()) {
      const frame = index === 0 ? portrait : document.createElement('figure');
      frame.className = portrait.className;
      const thumbnail = document.createElement('img');
      thumbnail.src = image.url;
      thumbnail.alt = '';
      thumbnail.decoding = 'async';
      if (image.width && image.height) {
        thumbnail.width = image.width;
        thumbnail.height = image.height;
      }
      const trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'product-image-zoom';
      trigger.setAttribute('aria-haspopup', 'dialog');
      trigger.setAttribute('aria-label', `Enlarge photo ${index + 1} of ${images.length}: ${image.altText || title}`);
      trigger.append(thumbnail);
      trigger.addEventListener('click', () => {
        opener = trigger;
        heading.textContent = `${title}, photo ${index + 1} of ${images.length}`;
        enlarged.alt = image.altText || title;
        enlarged.src = image.fullUrl || image.url;
        viewer.showModal();
        close.focus();
      });
      frame.replaceChildren(trigger);
      if (index !== 0) gallery.append(frame);
    }
  }

  if (!products.length) return;
  const ids = products.map(element => `gid://shopify/Product/${element.dataset.shopifyProduct}`);
  storefront(`
    query StorefrontProducts($ids: [ID!]!, $detail: Boolean!) {
      nodes(ids: $ids) {
        ... on Product {
          id
          title
          description
          options @include(if: $detail) { name }
          featuredImage { url(transform: { maxWidth: 840 }) altText width height }
          priceRange { minVariantPrice { amount currencyCode } maxVariantPrice { amount } }
          images(first: 250) @include(if: $detail) { nodes { url(transform: { maxWidth: 840 }) fullUrl: url altText width height } }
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
      if (description) description.textContent = product.description;
      if (price) {
        const { minVariantPrice, maxVariantPrice } = product.priceRange;
        if (Number(minVariantPrice.amount) > 0) {
          const prefix = Number(maxVariantPrice.amount) > Number(minVariantPrice.amount) ? 'From ' : '';
          price.textContent = prefix + formatPrice(minVariantPrice);
        } else {
          price.textContent = 'Price coming soon';
        }
      }
      if (portrait && detail && product.images.nodes.length) {
        renderGallery(portrait, product.images.nodes, product.title);
      } else if (portrait && product.featuredImage) {
        const image = product.featuredImage;
        const img = document.createElement('img');
        img.src = image.url;
        img.alt = image.altText || product.title;
        img.decoding = 'async';
        if (image.width && image.height) {
          img.width = image.width;
          img.height = image.height;
        }
        portrait.replaceChildren(img);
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
