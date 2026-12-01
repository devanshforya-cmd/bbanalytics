import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DatabaseService } from '../src/lib/db/db-service.ts';
import { DATASETS } from '../src/lib/export/datasets.ts';
import { replaceInlineFiles } from '../src/lib/drive-photos.ts';
import { challanPhotoFields, dispatchPhotos, DELIVERY_PHOTO_LIMIT } from '../src/lib/dispatch-photos.ts';
import { limitShelfPhotos, SHELF_PHOTO_LIMIT } from '../src/lib/shelf-photos.ts';
import { photoThumbUrl, prefetchPhoto, thumbWidthFor, THUMB_WIDTHS } from '../src/lib/photo-thumb.ts';

(globalThis as any).React = React;
const ID = '1AbCdEfGhIjKlMnOpQrStUv';
const admin: any = { id: 'admin', fullName: 'Devansh', email: '', phone: '', role: 'SUPER_ADMIN', isSuperAdmin: true, active: true, assignedBrands: ['ALL'], permissions: {}, customPermissions: {} };

test('tiles ask for a small copy of a saved photo; other links are left alone', () => {
  assert.equal(photoThumbUrl(`/api/drive/files/${ID}`), `/api/drive/files/${ID}?w=640`);
  assert.equal(photoThumbUrl(`/api/drive/files/${ID}`, 320), `/api/drive/files/${ID}?w=320`);
  assert.equal(photoThumbUrl(`https://bbanalytics-three.vercel.app/api/drive/files/${ID}`), `https://bbanalytics-three.vercel.app/api/drive/files/${ID}?w=640`);
  // Downloads, retries and anything that is not a Drive photo keep their own address.
  assert.equal(photoThumbUrl(`/api/drive/files/${ID}?download=1`), `/api/drive/files/${ID}?download=1`);
  assert.equal(photoThumbUrl('data:image/jpeg;base64,/9j/4AAQ'), 'data:image/jpeg;base64,/9j/4AAQ');
  assert.equal(photoThumbUrl('blob:https://x/1'), 'blob:https://x/1');
  assert.equal(photoThumbUrl('https://example.com/a.jpg'), 'https://example.com/a.jpg');
});

test('the server only makes the small copies it knows: 320, 640 or 960 wide', () => {
  assert.deepEqual([...THUMB_WIDTHS], [320, 640, 960]);
  assert.equal(thumbWidthFor(null), null);
  assert.equal(thumbWidthFor(''), null);
  assert.equal(thumbWidthFor('abc'), null);
  assert.equal(thumbWidthFor('-5'), null);
  assert.equal(thumbWidthFor('200'), 320);
  assert.equal(thumbWidthFor('640'), 640);
  assert.equal(thumbWidthFor('641'), 960);
  assert.equal(thumbWidthFor('5000'), 960);
});

test('prefetching is safe where there is no browser, and ignores photos that are already inline', () => {
  assert.doesNotThrow(() => prefetchPhoto(`/api/drive/files/${ID}`));
  assert.doesNotThrow(() => prefetchPhoto(undefined));
});

test('a saved photo opens at once: the viewer shows the small copy while the full photo arrives', async () => {
  const { FullPhoto } = await import('../src/components/common/PhotoLightbox.tsx');
  const saved = renderToStaticMarkup(React.createElement(FullPhoto, { src: `/api/drive/files/${ID}`, alt: 'Shelf' }));
  assert.match(saved, new RegExp(`src="/api/drive/files/${ID}\\?w=640"`), 'starts with the small copy that the tile already loaded');
  assert.match(saved, /Loading full photo/);
  // A photo that is not a Drive link has no small copy: it is shown directly, with nothing to wait for.
  const inline = renderToStaticMarkup(React.createElement(FullPhoto, { src: 'blob:https://x/1', alt: 'New photo' }));
  assert.match(inline, /src="blob:https:\/\/x\/1"/);
  assert.doesNotMatch(inline, /Loading full photo/);
});

test('tiles load the small copy, and Drive links are only fetched in full when asked for', async () => {
  const StoredPhoto = (await import('../src/components/common/StoredPhoto.tsx')).default;
  assert.match(renderToStaticMarkup(React.createElement(StoredPhoto, { src: `/api/drive/files/${ID}`, alt: 'Shelf' })), new RegExp(`src="/api/drive/files/${ID}\\?w=640"`));
  assert.match(renderToStaticMarkup(React.createElement(StoredPhoto, { src: `/api/drive/files/${ID}`, alt: 'Shelf', full: true })), new RegExp(`src="/api/drive/files/${ID}"`));
});

test('the photo route lets the browser keep a saved photo and makes small copies', async () => {
  const { readFileSync } = await import('node:fs');
  const route = readFileSync('src/app/api/drive/files/[id]/route.ts', 'utf8');
  assert.doesNotMatch(route, /no-store/, 'a photo that is kept by the browser opens instantly the second time');
  assert.match(route, /private, max-age=/);
  assert.match(route, /Vary': 'Cookie'/, 'a kept photo is tied to the signed-in session');
  assert.match(route, /thumbWidthFor/);
  // Details and bytes are asked for together, not one after the other.
  assert.ok(route.indexOf('const contentRequest') < route.indexOf('await metadataRequest'));
});

test('a rider can attach two challan photos; the first is also kept as the main one', () => {
  assert.equal(DELIVERY_PHOTO_LIMIT, 2);
  assert.deepEqual(challanPhotoFields(['/a', '/b', '/c']), { documentUrl: '/a', documentUrls: ['/a', '/b'] });
  assert.deepEqual(challanPhotoFields('/a'), { documentUrl: '/a', documentUrls: ['/a'] });
  assert.deepEqual(challanPhotoFields(['', undefined]), {});
  assert.deepEqual(challanPhotoFields(undefined), {});
  assert.deepEqual(challanPhotoFields(['/a', '/a', '/b']), { documentUrl: '/a', documentUrls: ['/a', '/b'] });
  // Older records only have the main photo; newer ones list both. Either way each photo shows once.
  assert.deepEqual(dispatchPhotos({ documentUrl: '/a' }), ['/a']);
  assert.deepEqual(dispatchPhotos({ documentUrl: '/a', documentUrls: ['/a', '/b'] }), ['/a', '/b']);
  assert.deepEqual(dispatchPhotos({ documentUrls: ['/b'] }), ['/b']);
  assert.deepEqual(dispatchPhotos(undefined), []);
});

test('marking an order delivered saves both challan photos, and a single photo still works', () => {
  const db = new DatabaseService({ server: true });
  db.replaceUsers([admin]);
  const dispatch = (id: string) => ({ id, status: 'DISPATCHED', distributorId: 'd', distributorName: 'Store', dispatchDateAd: '2026-12-01', dispatchDateBs: '', items: [], createdBy: 'Office', createdAt: '2026-12-01T00:00:00Z', statusHistory: [] });
  db.hydrateSnapshot({ dispatches: [dispatch('d1'), dispatch('d2'), dispatch('d3')] as any }, admin);
  const two = db.completeDelivery('d1', undefined, ['/api/drive/files/aaaaaaaaaa', '/api/drive/files/bbbbbbbbbb']);
  assert.equal(two.documentUrl, '/api/drive/files/aaaaaaaaaa');
  assert.deepEqual(two.documentUrls, ['/api/drive/files/aaaaaaaaaa', '/api/drive/files/bbbbbbbbbb']);
  const one = db.completeDelivery('d2', undefined, '/api/drive/files/cccccccccc');
  assert.deepEqual(dispatchPhotos(one), ['/api/drive/files/cccccccccc']);
  const none = db.completeDelivery('d3');
  assert.equal(none.documentUrl, undefined);
  assert.deepEqual(dispatchPhotos(none), []);
});

test('the dispatch export has a column for each of the two challan photos', () => {
  const sheet = DATASETS.find((d) => d.key === 'dispatch_orders');
  assert.ok(sheet, 'dispatch export exists');
  const empty: any = { brands: [], products: [], combos: [], orders: [], returns: [], feedback: [], deliveryFailures: [], customers: [], secondaryOrders: [], dispatches: [], stockCounts: [], visits: [], cheques: [], shelfPhotos: [], callLogs: [], documents: [], facingAudits: [], retailers: [], branches: [], distributors: [], tasks: [], influencers: [], marketingSends: [] };
  const one = { id: 'd', status: 'DELIVERED', distributorId: 'x', distributorName: 'Store', dispatchDateAd: '2026-12-01', dispatchDateBs: '', createdBy: 'Office', createdAt: '2026-12-01T00:00:00Z', items: [{ productId: 'p', productName: 'P', brandCode: 'B', quantity: 1 }], documentUrl: `/api/drive/files/${ID}`, documentUrls: [`/api/drive/files/${ID}`, '/api/drive/files/ZZZZZZZZZZ'] };
  const built = sheet!.build({ ...empty, dispatches: [one] }, {});
  const links = built.columns.map((c, i) => ({ c, i })).filter(({ c }) => c.type === 'link');
  assert.deepEqual(links.map(({ c }) => c.header), ['Challan photo 1', 'Challan photo 2']);
  assert.equal(built.rows[0][links[0].i], `https://drive.google.com/file/d/${ID}/view`);
  assert.equal(built.rows[0][links[1].i], 'https://drive.google.com/file/d/ZZZZZZZZZZ/view');
});

test('shelf photos hold 15 before and 15 after', () => {
  assert.equal(SHELF_PHOTO_LIMIT, 15);
  const many = Array.from({ length: 20 }, (_, i) => `/api/drive/files/photo${String(i).padStart(10, '0')}`);
  assert.equal(limitShelfPhotos(many).length, 15);
  assert.deepEqual(limitShelfPhotos(many.slice(0, 3)), many.slice(0, 3));
  assert.deepEqual(limitShelfPhotos(undefined), []);
  const db = new DatabaseService({ server: true });
  db.replaceUsers([admin]);
  const saved = db.recordShelfPhotos({ storeName: 'Store', entityType: 'RETAILER', entityId: 'r1', rackSection: 'Eye level', beforePhotoUrls: many, afterPhotoUrls: many.slice(0, 15), dateAd: '2026-12-01', dateBs: '' } as any);
  assert.equal(saved.beforePhotoUrls.length, 15, 'a list over the limit is cut to 15');
  assert.equal(saved.afterPhotoUrls.length, 15, '15 is kept in full');
});

test('the shelf photos sheet has room for all 15 photos on each side', () => {
  const sheet = DATASETS.find((d) => d.key === 'shelf_photos')!;
  const empty: any = { brands: [], products: [], combos: [], orders: [], returns: [], feedback: [], deliveryFailures: [], customers: [], secondaryOrders: [], dispatches: [], stockCounts: [], visits: [], cheques: [], shelfPhotos: [], callLogs: [], documents: [], facingAudits: [], retailers: [], branches: [], distributors: [], tasks: [], influencers: [], marketingSends: [] };
  const photos = Array.from({ length: 15 }, (_, i) => `/api/drive/files/before${String(i).padStart(9, '0')}`);
  const after = Array.from({ length: 15 }, (_, i) => `/api/drive/files/after${String(i).padStart(10, '0')}`);
  const built = sheet.build({ ...empty, shelfPhotos: [{ id: 's', officerId: 'u', officerName: 'Ram', entityType: 'RETAILER', entityId: 'r', storeName: 'S', beforePhotoUrls: photos, afterPhotoUrls: after, dateAd: '2026-12-01', dateBs: '', createdAt: '2026-12-01T00:00:00Z' }] }, {});
  const links = built.columns.filter((c) => c.type === 'link');
  assert.equal(links.length, 30);
  assert.match(String(built.rows[0][5 + 14]), /before000000014/, 'the 15th before photo has its own cell');
  assert.match(String(built.rows[0][5 + 29]), /after0000000014/, 'and so does the 15th after photo');
});

test('a photo kept on the phone twice in one record is moved to Drive once', async () => {
  const inline = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';
  const other = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==AA';
  let uploads = 0;
  const { value, changed } = await replaceInlineFiles({ documentUrl: inline, documentUrls: [inline, other] }, async () => `/api/drive/files/moved${++uploads}`);
  assert.equal(uploads, 2, 'one upload per different photo');
  assert.equal(changed, 3);
  assert.deepEqual(value, { documentUrl: '/api/drive/files/moved1', documentUrls: ['/api/drive/files/moved1', '/api/drive/files/moved2'] });
});
