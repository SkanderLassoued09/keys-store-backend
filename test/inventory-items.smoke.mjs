// ArticleUnique + ShopSupply API check. CREATES DATA — throwaway DB only:
//   PORT=3100 MONGO_URI=mongodb://127.0.0.1:27017/keysstore_test npm run start
//   API=http://127.0.0.1:3100 node test/inventory-items.smoke.mjs
import assert from 'node:assert/strict';

const API = process.env.API ?? 'http://127.0.0.1:3100';
const call = async (token, method, path, body) => {
  const res = await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) });
  const t = await res.text();
  return { status: res.status, body: t ? JSON.parse(t) : null };
};
const login = async (username, password) => (await call('', 'POST', '/auth/login', { username, password })).body.token;
const admin = await login('admin', 'admin123');
const ok = async (tok, m, p, b) => { const r = await call(tok, m, p, b); assert.ok(r.status < 300, `${m} ${p} → ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const status = async (tok, m, p, b) => (await call(tok, m, p, b)).status;

// ArticleUnique
const img = 'data:image/png;base64,iVBORw0KGgo=';
const lock = await ok(admin, 'POST', '/article-unique', { name: ' Serrure Vachette ', category: 'Serrure maison', image: img, price: 120.5, emplacements: 'A1, A1, Vitrine', hack: 1 });
assert.equal(lock.name, 'Serrure Vachette');
assert.deepEqual(lock.emplacements, ['A1', 'Vitrine']);
assert.equal(lock.hack, undefined, 'unknown fields dropped');
await ok(admin, 'POST', '/article-unique', { name: 'Neiman Clio 2', category: 'Neiman', price: 80 });
assert.equal(await status(admin, 'POST', '/article-unique', { name: '' }), 400);
assert.equal(await status(admin, 'POST', '/article-unique', { name: 'x', price: -1 }), 400);
assert.equal(await status(admin, 'POST', '/article-unique', { name: 'x', image: 'javascript:alert(1)' }), 400);
assert.equal((await ok(admin, 'PUT', `/article-unique/${lock._id}`, { price: 100 })).price, 100);

// ShopSupply
const m20 = await ok(admin, 'POST', '/shop-supply', { name: 'Mèche 2.0mm', category: 'Mèches', price: 1.5, quantity: 10 });
assert.equal(m20.status, 'INVENTORY');
assert.equal(await status(admin, 'POST', '/shop-supply', { name: 'Mèche 2.0mm', category: 'Mèches', quantity: 1 }), 409, 'same row twice');
assert.equal(await status(admin, 'POST', '/shop-supply', { name: 'x', quantity: 1.5 }), 400);
assert.equal(await status(admin, 'POST', '/shop-supply', { name: 'x', status: 'GARAGE' }), 400);

// move 4 to the shop → creates the SHOP row
const mv = await ok(admin, 'PATCH', `/shop-supply/${m20._id}/move`, { quantity: 4 });
assert.equal(mv.source.quantity, 6);
assert.equal(mv.target.status, 'SHOP');
assert.equal(mv.target.quantity, 4);
assert.equal(mv.target.price, 1.5, 'price carried over');
assert.equal(await status(admin, 'PATCH', `/shop-supply/${m20._id}/move`, { quantity: 7 }), 400, 'not enough');
// move 1 back → reuses the INVENTORY row
const back = await ok(admin, 'PATCH', `/shop-supply/${mv.target._id}/move`, { quantity: 1 });
assert.equal(back.target._id, m20._id);
assert.equal(back.target.quantity, 7);
// adjust
assert.equal((await ok(admin, 'PATCH', `/shop-supply/${mv.target._id}/adjust`, { delta: -3 })).quantity, 0);
assert.equal(await status(admin, 'PATCH', `/shop-supply/${mv.target._id}/adjust`, { delta: -1 }), 400, 'never below 0');
await ok(admin, 'PATCH', `/shop-supply/${mv.target._id}/adjust`, { delta: 2 });
assert.equal((await ok(admin, 'GET', '/shop-supply?status=SHOP')).length, 1);

// worth: uniques 100 + 80; supplies inventory 7×1.5, shop 2×1.5
const w = await ok(admin, 'GET', '/shop-supply/worth');
assert.equal(w.uniques.value, 180);
assert.equal(w.supplies.inventory.value, 10.5);
assert.equal(w.supplies.shop.value, 3);
assert.equal(w.total, 193.5);

// roles: employee reads and moves, cannot create/edit/delete
const uname = 'emp' + Date.now();
await ok(admin, 'POST', '/auth/users', { username: uname, password: 'pass1234', role: 'employee' });
const emp = await login(uname, 'pass1234');
assert.equal(await status(emp, 'GET', '/article-unique'), 200);
assert.equal(await status(emp, 'PATCH', `/shop-supply/${m20._id}/move`, { quantity: 1 }), 200);
assert.equal(await status(emp, 'POST', '/article-unique', { name: 'x' }), 403);
assert.equal(await status(emp, 'PUT', `/shop-supply/${m20._id}`, { price: 0 }), 403);
assert.equal(await status(emp, 'DELETE', `/article-unique/${lock._id}`), 403);

await ok(admin, 'DELETE', `/article-unique/${lock._id}`);
assert.equal(await status(admin, 'DELETE', `/article-unique/${lock._id}`), 404);
console.log('inventory-items: all checks passed');
