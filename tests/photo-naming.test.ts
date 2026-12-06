import test from 'node:test';
import assert from 'node:assert/strict';
import { folderName, namePart, nepalParts, photoFileName, splitInlineFile, trustedCaptureTime, withPhotoStamp } from '../src/lib/photo-naming.ts';
import { isInlineFile } from '../src/lib/photo-links.ts';
import { replaceInlineFiles, photoFolder, savePhotoToDrive } from '../src/lib/drive-photos.ts';
import { setTestDatabaseClient } from '../src/lib/db/supabase-server.ts';

const at = Date.parse('2026-12-06T09:05:07Z'); // 14:50:07 in Nepal (UTC+5:45)

test('a photo is named by store, Nepal date and time it was taken, and who took it', () => {
  assert.deepEqual(nepalParts(at), { date: '2026-12-06', time: '14-50-07' });
  assert.equal(photoFileName({ store: 'Shree Pharmacy, Kalanki', at, exact: true, rider: 'Ramesh Thapa', ext: 'jpg' }), 'Shree_Pharmacy_Kalanki_2026-12-06_14-50-07_Ramesh_Thapa.jpg');
  // Just after midnight UTC is already the next morning in Nepal.
  assert.equal(nepalParts(Date.parse('2026-12-06T19:00:00Z')).date, '2026-12-07');
  // Nepali store names and awkward characters survive; slashes never reach a file name.
  assert.equal(namePart('श्री फार्मेसी'), 'श्री_फार्मेसी');
  assert.equal(namePart('A/B\\C: "D"'), 'A_B_C_D');
  assert.equal(folderName('  A/B   C  '), 'A B C');
  // No store: the kind of photo leads. No rider: that part is left out. Two in the same second are told apart.
  assert.equal(photoFileName({ label: 'Online orders', at, exact: true, ext: 'png' }), 'Online_orders_2026-12-06_14-50-07.png');
  assert.equal(photoFileName({ store: 'Shop', at, exact: true, rider: 'Sita', ext: 'jpg', index: 2 }), 'Shop_2026-12-06_14-50-07_Sita_2.jpg');
  assert.ok(namePart('x'.repeat(200)).length <= 40);
});

test('a capture time is trusted only when it is believable', () => {
  const now = Date.parse('2026-12-06T10:00:00Z');
  assert.equal(trustedCaptureTime(now - 60_000, now), now - 60_000);
  assert.equal(trustedCaptureTime(String(now - 5 * 3600_000), now), now - 5 * 3600_000);
  assert.equal(trustedCaptureTime(now + 3600_000, now), now); // a wrong phone clock
  assert.equal(trustedCaptureTime(now - 90 * 24 * 3600_000, now), now); // an old gallery photo
  assert.equal(trustedCaptureTime('nonsense', now), now);
  assert.equal(trustedCaptureTime(undefined, now), now);
});

test('a photo kept on a record while offline carries its store, time and person, and still reads as a photo', () => {
  const plain = 'data:image/jpeg;base64,/9j/AAAA';
  const stamped = withPhotoStamp(plain, { store: 'Shree Pharmacy; Kalanki, KTM', at, by: 'Ramesh Thapa' });
  assert.equal(isInlineFile(stamped), true); assert.equal(isInlineFile(plain), true); assert.equal(isInlineFile('/api/drive/files/abc1234567'), false);
  assert.match(stamped, /^data:image\/jpeg;bbstore=[^;,]+;bbat=\d+;bbby=[^;,]+;base64,\/9j\/AAAA$/);
  assert.deepEqual(splitInlineFile(stamped), { mimeType: 'image/jpeg', base64: '/9j/AAAA', stamp: { store: 'Shree Pharmacy; Kalanki, KTM', by: 'Ramesh Thapa', at } });
  assert.deepEqual(splitInlineFile(plain), { mimeType: 'image/jpeg', base64: '/9j/AAAA', stamp: {} });
  assert.equal(withPhotoStamp(plain, {}), plain);
  assert.equal(splitInlineFile('https://example.test/a.jpg'), null);
});

test('stamped photos on a record are found and swapped for Drive links, once per distinct photo', async () => {
  const photo = withPhotoStamp('data:image/png;base64,iVBORw0KGgo=', { store: 'Shop', at, by: 'Sita' });
  const seen: string[] = [];
  const { value, changed } = await replaceInlineFiles({ storeName: 'Shop', photoUrl: photo, photos: [photo, '/api/drive/files/keepme12345'] }, async (url) => { seen.push(url); return '/api/drive/files/new1234567'; });
  assert.equal(changed, 2); assert.equal(seen.length, 1);
  assert.deepEqual(value, { storeName: 'Shop', photoUrl: '/api/drive/files/new1234567', photos: ['/api/drive/files/new1234567', '/api/drive/files/keepme12345'] });
});

function fakeDrive() {
  const folders: { id: string; name: string; parent: string }[] = []; const uploaded: { id: string; name: string; parent: string; appProperties?: Record<string, string> }[] = [];
  let next = 1;
  const drive: any = { folders, uploaded };
  drive.files = {
    create: async ({ requestBody }: any) => {
      const id = `id${next++}`; const parent = requestBody.parents[0];
      if (requestBody.mimeType === 'application/vnd.google-apps.folder') folders.push({ id, name: requestBody.name, parent }); else uploaded.push({ id, name: requestBody.name, parent, appProperties: requestBody.appProperties });
      return { data: { id, name: requestBody.name } };
    },
    get: async ({ fileId }: any) => ({ data: { id: fileId, trashed: false } }),
    list: async ({ q }: any) => { const parent = /'([^']+)' in parents/.exec(q)![1]; const name = /name = '((?:[^'\\]|\\.)*)'/.exec(q)![1].replace(/\\(.)/g, '$1'); const found = folders.filter((f) => f.parent === parent && f.name === name); return { data: { files: found.map((f) => ({ id: f.id })) } }; },
  };
  return drive as { folders: typeof folders; uploaded: typeof uploaded } & Record<string, any>;
}

test('photos are filed in a folder per store inside the kind folder, made once and reused', async () => {
  const settings = new Map<string, unknown>();
  setTestDatabaseClient({ from: () => ({
    select: () => ({ eq: (_column: string, key: string) => ({ maybeSingle: async () => ({ data: settings.has(key) ? { value: settings.get(key) } : null }) }) }),
    upsert: async (row: { key: string; value: unknown }) => { settings.set(row.key, structuredClone(row.value)); return { error: null }; },
  }) } as any);
  const drive = fakeDrive();
  const file = (name: string, store?: string) => ({ name, mimeType: 'image/jpeg', bytes: Buffer.from('x'), uploaderId: 'u1', store });
  await savePhotoToDrive(drive as any, 'root', 'shelf_photos', file('a.jpg', 'Shree Pharmacy'));
  assert.deepEqual(drive.folders.map((f) => f.name), ['Photos', 'Shelf photos', 'Shree Pharmacy']);
  const shelf = drive.folders.find((f) => f.name === 'Shelf photos')!; const store = drive.folders.find((f) => f.name === 'Shree Pharmacy')!;
  assert.equal(store.parent, shelf.id); assert.equal(drive.uploaded[0].parent, store.id); assert.equal(drive.uploaded[0].appProperties?.store, 'Shree Pharmacy');
  // The same store again, even written differently, reuses its folder.
  await savePhotoToDrive(drive as any, 'root', 'shelf_photos', file('b.jpg', 'shree pharmacy'));
  assert.equal(drive.folders.length, 3); assert.equal(drive.uploaded[1].parent, store.id);
  // Another store gets its own folder beside it; a photo with no store stays in the kind folder.
  await savePhotoToDrive(drive as any, 'root', 'shelf_photos', file('c.jpg', 'Ganesh Mart'));
  assert.equal(drive.folders.length, 4); assert.equal(drive.folders[3].parent, shelf.id);
  await savePhotoToDrive(drive as any, 'root', 'shelf_photos', file('d.jpg'));
  assert.equal(drive.folders.length, 4); assert.equal(drive.uploaded[3].parent, shelf.id);
  // The same store under another kind of photo is a separate folder.
  await savePhotoToDrive(drive as any, 'root', 'cheque_tracker', file('e.jpg', 'Shree Pharmacy'));
  assert.deepEqual(drive.folders.slice(4).map((f) => f.name), ['Cheques', 'Shree Pharmacy']);
  // If the remembered list of store folders is lost, the folder that already exists in Drive is found, not duplicated.
  const remembered = settings.get('drive_photo_folders_v1') as { byStore?: unknown }; delete remembered.byStore;
  const ganesh = drive.folders.find((f) => f.name === 'Ganesh Mart')!;
  assert.equal(await photoFolder(drive as any, 'root', 'shelf_photos', false, 'Ganesh Mart'), ganesh.id);
  assert.equal(drive.folders.length, 6);
});
