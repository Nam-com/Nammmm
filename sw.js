// Sửa file này thì tăng số ở V (v19 → v20…); sửa index.html hay library.json thì không cần.
const V = 'lve-v19', MEDIA = 'lve-media-v1', SHELL = ['./manifest.webmanifest', './icon-v2-192.png', './icon-v2-512.png', './library.json'];
const FONTS = 'https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@500;700;800&display=swap';
const fresh = u => new Request(u, {cache: 'no-cache'}), enc = f => f.split('/').map(encodeURIComponent).join('/');
// Trang bị máy chủ chuyển hướng (vd /index.html → /) thì tạo bản sạch, nếu không trình duyệt sẽ từ chối dùng lại.
const clean = async r => r.redirected ? new Response(await r.blob(), {status: r.status, headers: r.headers}) : r;

async function saveFonts(c){
  const r = await fetch(FONTS, {mode: 'cors'}); if (!r.ok) return;
  const css = await r.clone().text(); await c.put(FONTS, r);
  await Promise.all([...new Set(css.match(/https:\/\/fonts\.gstatic\.com\/[^)'"\s]+/g) || [])].map(u => c.add(u).catch(() => {})));
}
async function savePhotos(c){
  const r = await c.match('./library.json'); if (!r) return;
  await Promise.all(((await r.json()).photos || []).filter(p => p.file).map(p => c.add('./photos/' + enc(p.file)).catch(() => {})));
}
self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(V), r = await fetch(fresh('./index.html')); if (!r.ok) throw new Error('index.html');
    await Promise.all([...SHELL.map(u => c.add(fresh(u)).catch(() => {})), Promise.race([saveFonts(c).catch(() => {}), new Promise(ok => setTimeout(ok, 3000))])]); // thiếu file phụ nào thì bỏ qua; font chậm quá 3 giây thì không chờ
    await savePhotos(c).catch(() => {});
    await c.put('./index.html', await clean(r)); // ghi sau cùng: có index.html nghĩa là đã lưu đủ
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', e => { // xóa các bản cũ (lve-v14…), giữ lại nhạc đã tải trong MEDIA
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => /^lve-(shell-)?v\d+$/.test(k) && k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

// Ưu tiên bản mới trên mạng; mất mạng hoặc mạng quá chậm (3,5 giây) thì dùng bản đã lưu.
async function netFirst(req, key, e){
  const c = await caches.open(V), saved = await c.match(key);
  const net = fetch(req).then(async r => { if (r.ok) await c.put(key, await clean(r.clone())); return r; });
  if (!saved) return net;
  e.waitUntil(net.catch(() => {}));
  return Promise.race([net.then(r => r.status >= 500 ? saved : r, () => saved), new Promise(ok => setTimeout(ok, 3500, saved))]);
}
// Dùng ngay bản đã lưu; refresh = true thì lấy ngầm bản mới cho lần sau.
async function savedFirst(req, e, refresh){
  const c = await caches.open(V), saved = await c.match(req);
  if (saved && !refresh) return saved;
  const net = fetch(req).then(async r => { if (r.ok) await c.put(req, r.clone()); return r; });
  if (!saved) return net;
  e.waitUntil(net.catch(() => {})); return saved;
}
// Phát nhạc đã tải: trình phát (nhất là iPhone) đòi từng đoạn file nên phải trả lời đúng kiểu 206.
async function savedSong(req, u){
  const key = new URL(u); key.searchParams.delete('luu'); // giữ lại ?v= (phiên bản file), chỉ bỏ dấu “luu”
  const r = await (await caches.open(MEDIA)).match(key.href); if (!r) return fetch(req);
  const b = await r.blob(), n = b.size, type = r.headers.get('content-type') || 'audio/mpeg', m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range') || '');
  if (!m || (!m[1] && !m[2])) return new Response(b, {headers: {'Content-Type': type, 'Content-Length': n, 'Accept-Ranges': 'bytes'}});
  const a = m[1] ? +m[1] : Math.max(0, n - m[2]), z = m[1] && m[2] ? Math.min(+m[2], n - 1) : n - 1;
  if (a > z) return new Response(null, {status: 416, headers: {'Content-Range': 'bytes */' + n}});
  return new Response(b.slice(a, z + 1, type), {status: 206, headers: {'Content-Type': type, 'Content-Length': z - a + 1, 'Content-Range': 'bytes ' + a + '-' + z + '/' + n, 'Accept-Ranges': 'bytes'}});
}

self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET') return;
  if (/^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) { e.respondWith(savedFirst(r, e, false)); return; }
  if (u.origin !== location.origin) return;
  const base = new URL('./', location).pathname, path = u.pathname.startsWith(base) ? u.pathname.slice(base.length) : null; // đường dẫn tính từ thư mục web
  if (u.searchParams.has('luu')) { e.respondWith(savedSong(r, u)); return; } // bài đã tải về máy
  if (r.headers.has('range') || /\.(mp3|m4a|aac|wav|ogg|oga|opus|flac)$/i.test(u.pathname)) return; // bài chưa tải: nghe thẳng từ mạng như cũ
  if (/\.(mp4|apk)$/i.test(u.pathname)) return; // video nền do trang tự lưu (lve-wall-v1); file app luôn lấy bản mới nhất
  if (r.mode === 'navigate') { if (['', 'index', 'index.html'].includes(path)) e.respondWith(netFirst(r, './index.html', e)); return; }
  if (path === 'library.json') { e.respondWith(netFirst(r, './library.json', e)); return; }
  e.respondWith(savedFirst(r, e, true));
});
