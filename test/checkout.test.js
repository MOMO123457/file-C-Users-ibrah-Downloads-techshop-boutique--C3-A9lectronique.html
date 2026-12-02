const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const {calculateOrder, createServer, shippingCents} = require('../server');

test('adds 1 EUR delivery below the 50 EUR threshold', () => {
  const order = calculateOrder([{id:12,qty:1}]);
  assert.deepEqual(order, {
    subtotalCents:4499,
    deliveryCents:100,
    totalCents:4599
  });
});

test('makes delivery free at and above 50 EUR', () => {
  assert.equal(shippingCents(4999), 100);
  assert.equal(shippingCents(5000), 0);
  assert.equal(shippingCents(5001), 0);
});

test('rejects invalid carts instead of accepting client-supplied prices', () => {
  assert.throws(() => calculateOrder([]), /vide ou invalide/);
  assert.throws(() => calculateOrder([{id:999,qty:1}]), /produit invalide/);
  assert.throws(() => calculateOrder([{id:1,qty:0}]), /quantité/);
  assert.throws(() => calculateOrder([{id:1,qty:100}]), /quantité/);
  assert.throws(() => calculateOrder([{id:1,qty:1},{id:1,qty:1}]), /quantité/);
});

test('server prices match the displayed storefront catalog', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const products = [...html.matchAll(/\{\s*id:(\d+),\s*name:"[^"]+",\s*cat:"[^"]+",\s*price:([\d.]+)/g)];
  assert.equal(products.length, 14);
  for (const [, idText, priceText] of products) {
    const id = Number(idText);
    const priceCents = Math.round(Number(priceText) * 100);
    const order = calculateOrder([{id,qty:1}]);
    assert.equal(order.totalCents - order.deliveryCents, priceCents, `product ${id}`);
  }
});

test('rejects non-object order payloads with a client error', async t => {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  }));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/paypal/orders`, {
    method:'POST',
    headers:{'content-type':'application/json'},
    body:'null'
  });
  assert.equal(response.status, 400);
});
