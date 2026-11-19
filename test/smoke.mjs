// End-to-end smoke check for global commission, machine removal and
// client/supplier document tracking. It CREATES DATA — run it only against a
// throwaway database, never production:
//
//   PORT=3100 MONGO_URI=mongodb://127.0.0.1:27017/keysstore_test npm run start   (in another shell)
//   API=http://127.0.0.1:3100 node test/smoke.mjs
import assert from 'node:assert/strict';

const API = process.env.API ?? 'http://127.0.0.1:3100';
let token = '';

async function call(method, path, body) {
  const res = await fetch(API + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const ok = async (method, path, body) => {
  const r = await call(method, path, body);
  assert.ok(
    r.status < 300,
    `${method} ${path} → ${r.status} ${JSON.stringify(r.body)}`,
  );
  return r.body;
};

const login = await ok('POST', '/auth/login', {
  username: 'admin',
  password: process.env.ADMIN_PASSWORD ?? 'admin123',
});
token = login.accessToken ?? login.token ?? login.access_token;
assert.ok(token, 'login returned a token');

// --- 1. Global commission (articles 5%, services 10%; client values ignored)
const settings = await ok('PATCH', '/settings', {
  articleCommissionPercent: 5,
  serviceCommissionPercent: 10,
});
assert.equal(settings.articleCommissionPercent, 5);
assert.equal(settings.serviceCommissionPercent, 10);

const emp = await ok('POST', '/employee', {
  firstName: 'Smoke',
  lastName: 'Test',
});
const art = await ok('POST', '/article', {
  name: 'Smoke key',
  purchasePrice: 10,
  sellingPrice: 40,
  stockQuantity: 0,
  shopQuantity: 3,
});
const sale = await ok('POST', '/work-order/bulk', {
  orderServices: [
    {
      name: 'Smoke key',
      article: art._id,
      quantity: 2,
      price: 80,
      employee: emp._id,
      commissionPercent: 99,
      calculatedPrime: 999,
    },
    {
      name: 'Gravure',
      entryType: 'service',
      price: 30,
      quantity: 1,
      duration: 10,
      employee: emp._id,
      commissionPercent: 99,
    },
  ],
});
const [articleLine, serviceLine] = sale;
assert.equal(
  articleLine.commissionPercent,
  5,
  'article line uses global article rate',
);
assert.equal(articleLine.calculatedPrime, 4, '80 × 5% = 4');
assert.equal(
  serviceLine.commissionPercent,
  10,
  'service line uses global service rate',
);
assert.equal(serviceLine.calculatedPrime, 3, '30 × 10% = 3');
const artAfter = await ok('GET', `/article/${art._id}`);
assert.equal(artAfter.shopQuantity, 1, 'shop stock decremented by 2');

// --- 3. Machine entity is gone
assert.equal((await call('GET', '/machine')).status, 404, '/machine removed');

// --- 4. Documents on clients / suppliers
const client = await ok('POST', '/client', {
  firstName: 'Doc',
  lastName: 'Client',
});
const provider = await ok('POST', '/provider', { name: 'Doc Supplier' });
const file =
  'data:application/pdf;base64,' +
  Buffer.from('%PDF-1.4 smoke').toString('base64');

const facture = await ok('POST', '/document', {
  type: 'FACTURE',
  number: 'FA-1',
  amount: 120.5,
  client: client._id,
  fileName: 'fa1.pdf',
  fileData: file,
});
assert.equal(facture.hasFile, true);
assert.equal(facture.fileData, undefined, 'create response omits file data');
await ok('POST', '/document', {
  type: 'BL',
  number: 'BL-7',
  provider: provider._id,
});
await ok('POST', '/document', { type: 'BC', provider: provider._id });

const clientDocs = await ok('GET', `/document?client=${client._id}`);
assert.equal(clientDocs.length, 1);
assert.equal(clientDocs[0].hasFile, true);
assert.equal(clientDocs[0].fileData, undefined, 'list omits file data');
const providerDocs = await ok('GET', `/document?provider=${provider._id}`);
assert.deepEqual(providerDocs.map((d) => d.type).sort(), ['BC', 'BL']);
assert.ok(providerDocs.every((d) => d.hasFile === false));

const full = await ok('GET', `/document/${facture._id}`);
assert.equal(full.fileData, file, 'single fetch returns the file');

assert.equal(
  (await call('POST', '/document', { type: 'XX', client: client._id })).status,
  400,
  'bad type rejected',
);
assert.equal(
  (
    await call('POST', '/document', {
      type: 'BL',
      client: client._id,
      provider: provider._id,
    })
  ).status,
  400,
  'two owners rejected',
);
assert.equal(
  (await call('POST', '/document', { type: 'BL' })).status,
  400,
  'no owner rejected',
);
assert.equal(
  (await call('GET', '/document?client=nope')).status,
  400,
  'bad id rejected',
);

// ~1MB upload passes the raised body limit
const big =
  'data:application/pdf;base64,' + Buffer.alloc(1024 * 1024).toString('base64');
const bigDoc = await ok('POST', '/document', {
  type: 'FACTURE',
  client: client._id,
  fileName: 'big.pdf',
  fileData: big,
});

await ok('DELETE', `/document/${bigDoc._id}`);
assert.equal(
  (await call('GET', `/document/${bigDoc._id}`)).status,
  404,
  'deleted',
);

console.log('smoke: all checks passed');
