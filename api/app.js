// Server data Aplikasi Ayam Petelur (Vercel Function + Upstash Redis dari menu Storage Vercel)
const crypto = require('crypto');

const net = require('net'), tls = require('tls');

// Koneksi database diisi otomatis oleh Vercel saat Redis dihubungkan di menu Storage.
// Mendukung Upstash (REST) maupun Redis biasa (REDIS_URL), apa pun awalan namanya.
const ENV = process.env;
const cariEnv = (...akhir) => { const k = Object.keys(ENV).find(n => akhir.some(a => n === a || n.endsWith('_' + a)) && !n.includes('READ_ONLY') && ENV[n]); return k && ENV[k]; };
const DB_URL = cariEnv('KV_REST_API_URL', 'UPSTASH_REDIS_REST_URL', 'REST_API_URL', 'REDIS_REST_URL');
const DB_TOKEN = cariEnv('KV_REST_API_TOKEN', 'UPSTASH_REDIS_REST_TOKEN', 'REST_API_TOKEN', 'REDIS_REST_TOKEN');
const REDIS_TCP = !(DB_URL && DB_TOKEN) && cariEnv('REDIS_URL', 'KV_URL');
const ADA_DB = !!((DB_URL && DB_TOKEN) || REDIS_TCP);
const P = 'ayam:';
const SESI_DETIK = 60 * 60 * 24 * 365; // login berlaku 1 tahun (diperpanjang otomatis setiap dipakai)

// Akun awal (dibuat otomatis saat pertama kali aplikasi dipakai)
const AKUN_AWAL = [
  ['owner', 'rr12345', 'Owner', 'owner'],
  ['spv', '123456', 'Supervisor', 'supervisor'],
  ['abk', '12345', 'Anak Kandang', 'anak_kandang']
];
const ROLES = ['anak_kandang', 'supervisor', 'owner'];

class Err extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }

async function redis(cmds) { return REDIS_TCP ? redisTcp(cmds) : redisRest(cmds); }

async function redisRest(cmds) {
  const r = await fetch(DB_URL.replace(/\/$/, '') + '/pipeline', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + DB_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds)
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || !Array.isArray(j)) throw new Err('Database error: ' + ((j && j.error) || r.status), 500);
  return j.map(x => { if (x.error) throw new Err('Database error: ' + x.error, 500); return x.result; });
}

// Klien Redis mini (protokol RESP) tanpa library tambahan
function redisTcp(cmds) {
  return new Promise((resolve, reject) => {
    const u = new URL(REDIS_TCP);
    const pre = [];
    if (u.password) pre.push(u.username ? ['AUTH', decodeURIComponent(u.username), decodeURIComponent(u.password)] : ['AUTH', decodeURIComponent(u.password)]);
    const db = (u.pathname || '').replace('/', ''); if (db) pre.push(['SELECT', db]);
    const semua = pre.concat(cmds);
    const opt = { host: u.hostname, port: Number(u.port) || 6379 };
    const sock = u.protocol === 'rediss:' ? tls.connect({ ...opt, servername: u.hostname }) : net.connect(opt);
    let buf = Buffer.alloc(0); const hasil = []; let selesai = false;
    const akhiri = (err, val) => { if (selesai) return; selesai = true; clearTimeout(t); sock.destroy(); err ? reject(err) : resolve(val); };
    const t = setTimeout(() => akhiri(new Err('Database tidak merespons', 500)), 10000);
    sock.on('error', e => akhiri(new Err('Database error: ' + e.message, 500)));
    sock.on('connect', () => {}); sock.on('secureConnect', () => {});
    sock.write(semua.map(c => '*' + c.length + '\r\n' + c.map(a => { a = String(a); return '$' + Buffer.byteLength(a) + '\r\n' + a + '\r\n'; }).join('')).join(''));
    const baca = pos => {
      const nl = buf.indexOf('\r\n', pos); if (nl < 0) return null;
      const tipe = String.fromCharCode(buf[pos]), isi = buf.toString('utf8', pos + 1, nl), lanjut = nl + 2;
      if (tipe === '+') return [isi, lanjut];
      if (tipe === '-') return [{ error: isi }, lanjut];
      if (tipe === ':') return [Number(isi), lanjut];
      if (tipe === '$') { const n = Number(isi); if (n < 0) return [null, lanjut]; if (buf.length < lanjut + n + 2) return null; return [buf.toString('utf8', lanjut, lanjut + n), lanjut + n + 2]; }
      if (tipe === '*') { const n = Number(isi); if (n < 0) return [null, lanjut]; const arr = []; let p = lanjut; for (let i = 0; i < n; i++) { const r = baca(p); if (!r) return null; arr.push(r[0]); p = r[1]; } return [arr, p]; }
      throw new Error('Balasan database tidak dikenal');
    };
    sock.on('data', d => {
      buf = Buffer.concat([buf, d]);
      try {
        let r; while (hasil.length < semua.length && (r = baca(0))) { hasil.push(r[0]); buf = buf.subarray(r[1]); }
      } catch (e) { return akhiri(new Err(e.message, 500)); }
      if (hasil.length === semua.length) {
        const pr = hasil.slice(0, pre.length).find(x => x && x.error);
        if (pr) return akhiri(new Err('Database menolak login: ' + pr.error, 500));
        const out = hasil.slice(pre.length);
        const e = out.find(x => x && x.error);
        return e ? akhiri(new Err('Database error: ' + e.error, 500)) : akhiri(null, out);
      }
    });
  });
}
const one = async (...c) => (await redis([c]))[0];
const all = async t => ((await one('HVALS', P + t)) || []).map(s => JSON.parse(s));
const put = (t, field, obj) => ['HSET', P + t, String(field), JSON.stringify(obj)];
const newId = () => one('INCR', P + 'seq');

const hash = (pw, salt) => crypto.scryptSync(String(pw), salt, 32).toString('hex');
function cekSandi(pw, u) {
  const a = Buffer.from(hash(pw, u.salt), 'hex'), b = Buffer.from(u.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function akun(username, pw, nama, role) {
  const salt = crypto.randomBytes(16).toString('hex');
  return { username, nama, role, salt, hash: hash(pw, salt) };
}

let seeded = false;
async function siapkan() {
  if (seeded) return;
  const cmds = AKUN_AWAL.map(([u, p, n, r]) => ['HSETNX', P + 'users', u, JSON.stringify(akun(u, p, n, r))]);
  cmds.push(['HSETNX', P + 'meta', 'pengaturan', JSON.stringify({ id: 1, pengingat_aktif: true, pengingat_hari: 4 })]);
  const n = await one('HLEN', P + 'users');
  if (!n) await redis(cmds); else await redis(cmds.slice(-1));
  seeded = true;
}

// ---------- validasi ----------
const tgl = v => { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw new Err('Tanggal tidak valid'); return String(v); };
const int0 = v => { const n = Math.round(Number(v)); if (!isFinite(n) || n < 0) throw new Err('Angka tidak valid'); return n; };
const num0 = v => { const n = Number(v); if (!isFinite(n) || n < 0) throw new Err('Angka tidak valid'); return n; };
const teks = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const boleh = (me, ...roles) => { if (!roles.includes(me.role)) throw new Err('Tidak diizinkan untuk peran Anda', 403); };
const antara = (a, b) => r => r.tanggal >= a && r.tanggal <= b;
const baru = (x, y) => y.tanggal.localeCompare(x.tanggal) || y.id - x.id;
const publik = u => ({ id: u.username, username: u.username, nama: u.nama, role: u.role });

const ACTIONS = {
  async profile({ me }) { return publik(me); },
  async signOut({ token }) { await one('DEL', P + 'sess:' + token); },
  async changePw({ me }, pw) {
    if (String(pw).length < 5) throw new Err('Kata sandi min. 5 karakter');
    await redis([put('users', me.username, akun(me.username, pw, me.nama, me.role))]);
  },

  async kandang() { return (await all('kandang')).sort((a, b) => a.id - b.id); },
  async saveKandang({ me }, k) {
    const r = {};
    if (k.nama !== undefined) { r.nama = teks(k.nama, 60); if (!r.nama) throw new Err('Isi nama kandang'); }
    if (k.populasi_awal !== undefined) r.populasi_awal = int0(k.populasi_awal);
    if (k.pakan_gram_per_ekor !== undefined) r.pakan_gram_per_ekor = num0(k.pakan_gram_per_ekor);
    if (k.aktif !== undefined) r.aktif = !!k.aktif;
    if (k.id) {
      boleh(me, 'owner', 'supervisor');
      if (me.role === 'supervisor') { for (const f of Object.keys(r)) if (f !== 'pakan_gram_per_ekor') delete r[f]; }
      const lama = JSON.parse((await one('HGET', P + 'kandang', k.id)) || 'null');
      if (!lama) throw new Err('Kandang tidak ditemukan', 404);
      await redis([put('kandang', lama.id, { ...lama, ...r })]);
    } else {
      boleh(me, 'owner');
      if (!r.nama) throw new Err('Isi nama kandang');
      const id = await newId();
      await redis([put('kandang', id, { id, nama: r.nama, populasi_awal: r.populasi_awal || 0, pakan_gram_per_ekor: r.pakan_gram_per_ekor ?? 110, aktif: true })]);
    }
  },
  async delKandang({ me }, id) {
    boleh(me, 'owner');
    const [prod, mati] = await Promise.all([all('produksi'), all('kematian')]);
    const cmds = [['HDEL', P + 'kandang', String(id)]];
    const pf = prod.filter(x => x.kandang_id === id).map(x => x.kandang_id + '|' + x.tanggal);
    const mf = mati.filter(x => x.kandang_id === id).map(x => String(x.id));
    if (pf.length) cmds.push(['HDEL', P + 'produksi', ...pf]);
    if (mf.length) cmds.push(['HDEL', P + 'kematian', ...mf]);
    await redis(cmds);
  },

  async produksi(c, a, b) { return (await all('produksi')).filter(antara(tgl(a), tgl(b))); },
  async saveProduksi({ me }, r) {
    const kandang_id = int0(r.kandang_id), tanggal = tgl(r.tanggal), key = kandang_id + '|' + tanggal;
    const lama = JSON.parse((await one('HGET', P + 'produksi', key)) || 'null');
    const id = lama ? lama.id : await newId();
    await redis([put('produksi', key, {
      id, kandang_id, tanggal,
      normal_butir: int0(r.normal_butir), normal_kg: num0(r.normal_kg),
      abnormal_butir: int0(r.abnormal_butir), abnormal_kg: num0(r.abnormal_kg),
      oleh: me.username, updated_at: new Date().toISOString()
    })]);
  },

  async kematian(c, a, b) { return (await all('kematian')).filter(antara(tgl(a), tgl(b))).sort(baru); },
  async addKematian({ me }, r) {
    const jumlah = int0(r.jumlah); if (jumlah < 1) throw new Err('Isi jumlah mati');
    const id = await newId();
    await redis([put('kematian', id, { id, kandang_id: int0(r.kandang_id), tanggal: tgl(r.tanggal), jumlah, keterangan: teks(r.keterangan), oleh: me.username })]);
  },
  async delKematian({ me }, id) { boleh(me, 'owner', 'supervisor'); await one('HDEL', P + 'kematian', String(id)); },
  async matiSebelum(c, t) {
    t = tgl(t); const m = {};
    (await all('kematian')).filter(x => x.tanggal < t).forEach(x => { m[x.kandang_id] = (m[x.kandang_id] || 0) + x.jumlah; });
    return m;
  },

  async pakan(c, a, b) { return (await all('pakan')).filter(antara(tgl(a), tgl(b))).sort(baru); },
  async addPakan({ me }, r) {
    const jenis = r.jenis === 'masuk' ? 'masuk' : 'keluar';
    if (jenis === 'masuk') boleh(me, 'owner', 'supervisor');
    const jumlah_kg = num0(r.jumlah_kg); if (!jumlah_kg) throw new Err('Isi jumlah kg');
    const id = await newId();
    await redis([put('pakan', id, { id, tanggal: tgl(r.tanggal), jenis, kandang_id: jenis === 'keluar' ? int0(r.kandang_id) : null, jumlah_kg, keterangan: teks(r.keterangan), oleh: me.username })]);
  },
  async delPakan({ me }, id) { boleh(me, 'owner', 'supervisor'); await one('HDEL', P + 'pakan', String(id)); },
  async stok() { return (await all('pakan')).reduce((s, x) => s + (x.jenis === 'masuk' ? 1 : -1) * x.jumlah_kg, 0); },

  async pengaturan() { return JSON.parse((await one('HGET', P + 'meta', 'pengaturan')) || '{"id":1,"pengingat_aktif":true,"pengingat_hari":4}'); },
  async savePengaturan({ me }, r) {
    boleh(me, 'owner', 'supervisor');
    const hari = Math.min(60, Math.max(1, int0(r.pengingat_hari)));
    await one('HSET', P + 'meta', 'pengaturan', JSON.stringify({ id: 1, pengingat_aktif: !!r.pengingat_aktif, pengingat_hari: hari }));
  },

  async users({ me }) { boleh(me, 'owner'); return (await all('users')).map(publik).sort((a, b) => ROLES.indexOf(b.role) - ROLES.indexOf(a.role) || a.username.localeCompare(b.username)); },
  async setRole({ me }, username, role) {
    boleh(me, 'owner');
    if (![...ROLES, 'menunggu'].includes(role)) throw new Err('Peran tidak valid');
    if (username === me.username) throw new Err('Tidak bisa mengubah peran sendiri');
    const u = JSON.parse((await one('HGET', P + 'users', username)) || 'null');
    if (!u) throw new Err('Pengguna tidak ditemukan', 404);
    await redis([put('users', username, { ...u, role })]);
  },
  async buatAkun({ me }, username, pw, nama, role) {
    boleh(me, 'owner');
    username = teks(username, 40).toLowerCase();
    if (!/^[a-z0-9._-]{3,}$/.test(username)) throw new Err('Nama pengguna min. 3 huruf/angka tanpa spasi');
    if (String(pw).length < 5) throw new Err('Kata sandi min. 5 karakter');
    if (!ROLES.includes(role)) throw new Err('Peran tidak valid');
    if (username === me.username && role !== 'owner') throw new Err('Tidak bisa menurunkan peran sendiri');
    await redis([put('users', username, akun(username, pw, teks(nama, 60) || username, role))]);
  },
  async hapusAkun({ me }, username) {
    boleh(me, 'owner');
    if (username === me.username) throw new Err('Tidak bisa menghapus akun sendiri');
    await one('HDEL', P + 'users', String(username));
  }
};

async function bacaBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  const chunks = []; for await (const c of req) chunks.push(c);
  return JSON.parse(Buffer.concat(chunks).toString() || '{}');
}

module.exports = async (req, res) => {
  const kirim = (code, obj) => {
    res.statusCode = code;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(obj));
  };
  try {
    if (!ADA_DB) {
      const nama = Object.keys(ENV).filter(n => /REDIS|KV_|UPSTASH|STORAGE/i.test(n));
      return kirim(503, { error: 'Penyimpanan data belum tersambung ke aplikasi. Di Vercel: tab Storage → Upstash for Redis → Connect Project, lalu Deployments → Redeploy.' + (nama.length ? ' (Terdeteksi: ' + nama.join(', ') + ')' : ' (Belum ada database terdeteksi)') });
    }
    if (req.method !== 'POST') return kirim(405, { error: 'Gunakan POST' });
    const body = await bacaBody(req);
    await siapkan();
    const action = String(body.action || ''), args = Array.isArray(body.args) ? body.args : [];

    if (action === 'signIn') {
      const u = teks(args[0], 40).toLowerCase(), raw = await one('HGET', P + 'users', u);
      const user = raw && JSON.parse(raw);
      if (!user || !cekSandi(args[1], user)) throw new Err('Nama pengguna atau kata sandi salah', 401);
      const token = crypto.randomBytes(32).toString('hex');
      await one('SET', P + 'sess:' + token, u, 'EX', SESI_DETIK);
      return kirim(200, { data: { token } });
    }

    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const [uname] = token ? await redis([['GET', P + 'sess:' + token], ['EXPIRE', P + 'sess:' + token, SESI_DETIK]]) : [null];
    const raw = uname && await one('HGET', P + 'users', uname);
    if (!raw) throw new Err('Sesi berakhir, silakan masuk lagi', 401);
    const me = JSON.parse(raw);
    if (me.role === 'menunggu' && action !== 'profile' && action !== 'signOut') throw new Err('Akun belum aktif', 403);
    const fn = Object.prototype.hasOwnProperty.call(ACTIONS, action) && ACTIONS[action];
    if (!fn) throw new Err('Aksi tidak dikenal');
    const data = await fn({ me, token }, ...args);
    kirim(200, { data: data === undefined ? null : data });
  } catch (e) {
    if (!e.status) console.error(e);
    kirim(e.status || 500, { error: e.message || 'Terjadi kesalahan' });
  }
};
