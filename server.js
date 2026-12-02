const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');

const PORT = Number(process.env.PORT) || 3000;
const PAYPAL_ENV = process.env.PAYPAL_ENV || 'sandbox';
const PAYPAL_CLIENT_ID = process.env.PAYPAL_CLIENT_ID || '';
const PAYPAL_CLIENT_SECRET = process.env.PAYPAL_CLIENT_SECRET || '';
const PAYPAL_API = PAYPAL_ENV === 'live'
  ? 'https://api-m.paypal.com'
  : 'https://api-m.sandbox.paypal.com';
const PRODUCT_PRICES_CENTS = Object.freeze({
  1:96900, 2:91900, 3:84900, 4:39900, 5:112900, 6:99900, 7:24900,
  8:7999, 9:13900, 10:24900, 11:82900, 12:4499, 13:10999, 14:49999
});
const MAX_BODY_BYTES = 8192;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

if (!['sandbox', 'live'].includes(PAYPAL_ENV)) {
  throw new Error('PAYPAL_ENV must be "sandbox" or "live".');
}

function shippingCents(subtotalCents) {
  return subtotalCents > 0 && subtotalCents < 5000 ? 100 : 0;
}

function calculateOrder(items) {
  if (!Array.isArray(items) || items.length === 0 || items.length > 14) {
    throw new HttpError(400, 'Le panier est vide ou invalide.');
  }

  const seen = new Set();
  let subtotalCents = 0;

  for (const item of items) {
    if (!item || !Number.isInteger(item.id) || !Object.hasOwn(PRODUCT_PRICES_CENTS, item.id)) {
      throw new HttpError(400, 'Le panier contient un produit invalide.');
    }
    if (!Number.isInteger(item.qty) || item.qty < 1 || item.qty > 99 || seen.has(item.id)) {
      throw new HttpError(400, 'La quantité de produits est invalide.');
    }
    seen.add(item.id);
    subtotalCents += PRODUCT_PRICES_CENTS[item.id] * item.qty;
  }

  const deliveryCents = shippingCents(subtotalCents);
  return {
    subtotalCents,
    deliveryCents,
    totalCents:subtotalCents + deliveryCents
  };
}

function sendJson(response, status, value) {
  response.writeHead(status, {
    'Content-Type':'application/json; charset=utf-8',
    'Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff'
  });
  response.end(JSON.stringify(value));
}

async function readJson(request) {
  if (!request.headers['content-type']?.startsWith('application/json')) {
    throw new HttpError(415, 'Le format de la requête est invalide.');
  }

  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) {
      throw new HttpError(413, 'La requête est trop volumineuse.');
    }
  }

  try {
    return JSON.parse(body);
  } catch {
    throw new HttpError(400, 'La requête JSON est invalide.');
  }
}

function requirePayPalCredentials() {
  if (!PAYPAL_CLIENT_ID || !PAYPAL_CLIENT_SECRET) {
    throw new HttpError(503, 'Le paiement PayPal n’est pas encore configuré.');
  }
}

async function paypalRequest(endpoint, options = {}) {
  requirePayPalCredentials();

  let tokenResponse;
  try {
    tokenResponse = await fetch(`${PAYPAL_API}/v1/oauth2/token`, {
      method:'POST',
      headers:{
        'Authorization':`Basic ${Buffer.from(`${PAYPAL_CLIENT_ID}:${PAYPAL_CLIENT_SECRET}`).toString('base64')}`,
        'Content-Type':'application/x-www-form-urlencoded'
      },
      body:'grant_type=client_credentials'
    });
  } catch (error) {
    console.error('PayPal authentication request failed:', error.message);
    throw new HttpError(502, 'PayPal est momentanément indisponible.');
  }

  if (!tokenResponse.ok) {
    console.error('PayPal authentication failed with status:', tokenResponse.status);
    throw new HttpError(502, 'La connexion à PayPal a échoué.');
  }
  const tokenData = await tokenResponse.json();
  if (typeof tokenData.access_token !== 'string') {
    console.error('PayPal authentication returned no access token.');
    throw new HttpError(502, 'La connexion à PayPal a échoué.');
  }

  let response;
  try {
    response = await fetch(`${PAYPAL_API}${endpoint}`, {
      ...options,
      headers:{
        ...options.headers,
        'Authorization':`Bearer ${tokenData.access_token}`
      }
    });
  } catch (error) {
    console.error('PayPal API request failed:', error.message);
    throw new HttpError(502, 'PayPal est momentanément indisponible.');
  }

  if (!response.ok) {
    console.error('PayPal API request returned status:', response.status);
    throw new HttpError(502, 'PayPal n’a pas pu traiter la demande.');
  }
  return response.json();
}

function captureTokenFor(orderId) {
  return crypto.createHmac('sha256', PAYPAL_CLIENT_SECRET).update(orderId).digest('hex');
}

function isValidCaptureToken(orderId, providedToken) {
  if (typeof providedToken !== 'string' || !/^[a-f0-9]{64}$/.test(providedToken)) return false;
  const expected = Buffer.from(captureTokenFor(orderId), 'hex');
  const provided = Buffer.from(providedToken, 'hex');
  return crypto.timingSafeEqual(expected, provided);
}

async function handleApi(request, response, url) {
  if (request.method === 'GET' && url.pathname === '/api/paypal/config') {
    const enabled = Boolean(PAYPAL_CLIENT_ID && PAYPAL_CLIENT_SECRET);
    sendJson(response, 200, {
      enabled,
      clientId:enabled ? PAYPAL_CLIENT_ID : null
    });
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/paypal/orders') {
    const body = await readJson(request);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new HttpError(400, 'Le panier est vide ou invalide.');
    }
    const totals = calculateOrder(body.items);
    const order = await paypalRequest('/v2/checkout/orders', {
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({
        intent:'CAPTURE',
        purchase_units:[{
          amount:{
            currency_code:'EUR',
            value:(totals.totalCents / 100).toFixed(2)
          },
          description:'Commande TechShop'
        }],
        application_context:{
          shipping_preference:'GET_FROM_FILE',
          user_action:'PAY_NOW'
        }
      })
    });

    if (typeof order.id !== 'string' || !/^[A-Za-z0-9-]{10,64}$/.test(order.id)) {
      console.error('PayPal created an order with an invalid identifier.');
      throw new HttpError(502, 'PayPal a renvoyé une commande invalide.');
    }
    sendJson(response, 201, {
      id:order.id,
      captureToken:captureTokenFor(order.id)
    });
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/paypal/orders/capture') {
    const body = await readJson(request);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new HttpError(400, 'La référence de commande est invalide.');
    }
    if (typeof body.id !== 'string' || !/^[A-Za-z0-9-]{10,64}$/.test(body.id)) {
      throw new HttpError(400, 'La référence de commande est invalide.');
    }
    requirePayPalCredentials();
    if (!isValidCaptureToken(body.id, body.captureToken)) {
      throw new HttpError(403, 'La vérification de commande a échoué.');
    }

    const order = await paypalRequest(`/v2/checkout/orders/${encodeURIComponent(body.id)}/capture`, {
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:'{}'
    });
    const captureStatus = order.purchase_units?.[0]?.payments?.captures?.[0]?.status;
    if (captureStatus !== 'COMPLETED') {
      throw new HttpError(502, 'PayPal n’a pas confirmé le paiement.');
    }
    sendJson(response, 200, {status:captureStatus});
    return;
  }

  sendJson(response, 404, {error:'Route introuvable.'});
}

async function handleRequest(request, response) {
  const url = new URL(request.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) {
      await handleApi(request, response, url);
      return;
    }
    if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname === '/') {
      const page = await fs.readFile(path.join(__dirname, 'index.html'));
      response.writeHead(200, {
        'Content-Type':'text/html; charset=utf-8',
        'Cache-Control':'no-store',
        'X-Content-Type-Options':'nosniff',
        'Referrer-Policy':'strict-origin-when-cross-origin'
      });
      response.end(request.method === 'HEAD' ? undefined : page);
      return;
    }
    if (request.method === 'GET' && url.pathname === '/health') {
      sendJson(response, 200, {status:'ok'});
      return;
    }
    sendJson(response, 404, {error:'Page introuvable.'});
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : 500;
    if (status >= 500) console.error('Request failed:', error.message);
    if (!response.headersSent) {
      sendJson(response, status, {
        error:status >= 500 ? 'Le service est momentanément indisponible.' : error.message
      });
    } else {
      response.destroy();
    }
  }
}

function createServer() {
  return http.createServer((request, response) => {
    handleRequest(request, response).catch(error => {
      console.error('Unhandled request error:', error.message);
      if (!response.headersSent) sendJson(response, 500, {error:'Erreur interne du serveur.'});
      else response.destroy();
    });
  });
}

if (require.main === module) {
  createServer().listen(PORT, '0.0.0.0', () => {
    console.log(`TechShop server listening on port ${PORT}`);
  });
}

module.exports = {calculateOrder, createServer, shippingCents};
