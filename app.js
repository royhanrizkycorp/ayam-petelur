/* Aplikasi Ayam Petelur - ringkas */
(function () {
'use strict';
const $ = s => document.querySelector(s);
const ROLES = { anak_kandang: 'Anak Kandang', supervisor: 'Supervisor', owner: 'Owner', menunggu: 'Menunggu' };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v, d = 0) => Number(v || 0).toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d });
const kg = v => num(v, Number(v) % 1 ? 1 : 0);
const pct = v => (isFinite(v) ? num(v, 1) : '0') + '%';
const pad = n => String(n).padStart(2, '0');
const iso = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const today = () => iso(new Date());
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return iso(d); };
const tglID = s => new Date(s + 'T00:00:00').toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
const hariID = s => new Date(s + 'T00:00:00').toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2600); };
const val = id => document.getElementById(id).value;
const nval = id => Number(String(val(id)).replace(',', '.')) || 0;

/* ================= DATA: server (Vercel) ================= */
function serverApi() {
  let token = null;
  try { token = localStorage.getItem('ayam_token'); } catch (e) {}
  const simpan = t => { token = t; try { t ? localStorage.setItem('ayam_token', t) : localStorage.removeItem('ayam_token'); } catch (e) {} };
  async function call(action, args) {
    let r;
    try {
      r = await fetch('/api/app', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify({ action, args }) });
    } catch (e) { throw new Error('Tidak ada koneksi internet'); }
    const d = await r.json().catch(() => ({}));
    if (r.status === 401 && action !== 'signIn') { simpan(null); setTimeout(() => location.reload(), 1500); }
    if (r.status === 404 || r.status === 405) throw new Error('Server data tidak ditemukan (' + r.status + '). Pastikan folder "api" ada di halaman utama repo GitHub, sejajar dengan index.html, lalu Redeploy.');
    if (!r.ok) throw new Error(d.error || 'Server bermasalah (' + r.status + ')');
    return d.data;
  }
  const khusus = {
    async hasSession() { return !!token; },
    async signIn(u, p) { simpan((await call('signIn', [u, p])).token); },
    async signOut() { try { await call('signOut', []); } catch (e) {} simpan(null); }
  };
  return new Proxy({}, { get: (_, k) => khusus[k] || ((...args) => call(k, args)) });
}

/* ================= STATE ================= */
let api = null;
const S = { me: null, view: 'beranda', sub: {}, kandang: [], set: { pengingat_aktif: true, pengingat_hari: 4 } };
const isRole = (...r) => S.me && r.includes(S.me.role);
const aktif = () => S.kandang.filter(k => k.aktif !== false);
const namaK = id => (S.kandang.find(k => k.id === id) || {}).nama || '—';


/* Ringkasan pakan: stok, kebutuhan harian (rencana), perkiraan habis */
async function ringkasPakan() {
  const t = today();
  const [stok, mati, kel] = await Promise.all([api.stok(), api.matiSebelum(addDays(t, 1)), api.pakan(addDays(t, -6), t)]);
  let rencana = 0;
  aktif().forEach(k => { rencana += Math.max(0, k.populasi_awal - (mati[k.id] || 0)) * Number(k.pakan_gram_per_ekor || 0) / 1000; });
  const rata7 = kel.filter(x => x.jenis === 'keluar').reduce((s, x) => s + Number(x.jumlah_kg), 0) / 7;
  const harian = rencana > 0 ? rencana : rata7;
  const sisaHari = harian > 0 ? Math.max(0, stok) / harian : Infinity;
  const habis = isFinite(sisaHari) ? addDays(t, Math.floor(sisaHari)) : null;
  const orderTgl = habis ? addDays(habis, -S.set.pengingat_hari) : null;
  const harusOrder = S.set.pengingat_aktif && isFinite(sisaHari) && sisaHari <= S.set.pengingat_hari;
  return { stok, rencana, rata7, harian, sisaHari, habis, orderTgl, harusOrder, mati };
}

async function cekPengingat(rp) {
  const b = $('#banner');
  if (!rp.harusOrder) { b.innerHTML = ''; return; }
  const msg = `⚠️ Pakan tinggal ±${num(rp.sisaHari, 1)} hari (${kg(rp.stok)} kg). Segera ORDER pakan!`;
  b.innerHTML = `<div class="alert">${esc(msg)}</div>`;
  const key = 'ayam_notif_' + today();
  try {
    if ('Notification' in window && Notification.permission === 'granted' && !localStorage.getItem(key)) {
      localStorage.setItem(key, '1');
      const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
      const opt = { body: msg, icon: 'icon-192.png', tag: 'pakan' };
      if (reg) reg.showNotification('Pengingat Pakan', opt); else new Notification('Pengingat Pakan', opt);
    }
  } catch (e) {}
}

/* ================= TAMPILAN ================= */
const NAV = [
  ['beranda', '🏠', 'Beranda'], ['input', '📝', 'Input'], ['pakan', '🌾', 'Pakan'], ['laporan', '📊', 'Laporan'], ['kelola', '⚙️', 'Kelola']
];
function drawNav() {
  $('#nav').innerHTML = S.me && S.me.role !== 'menunggu' ? NAV.filter(n => n[0] !== 'kelola' || isRole('owner'))
    .map(n => `<button data-go="${n[0]}" class="${S.view === n[0] ? 'on' : ''}"><b>${n[1]}</b>${n[2]}</button>`).join('') : '';
  let who = '';
  if (S.me) {
    who = (S.me.nama && S.me.nama !== ROLES[S.me.role] ? esc(S.me.nama) + ' · ' : '') + `<span>${ROLES[S.me.role]}</span>`;
    who += ` <button id="logout">Keluar</button>`;
  }
  $('#who').innerHTML = who;
}
async function go(v, sub) {
  if (v) S.view = v;
  if (sub) S.sub[S.view] = sub;
  drawNav();
  const view = $('#view');
  try {
    view.innerHTML = '<p class="muted center">Memuat…</p>';
    await VIEWS[S.view]();
  } catch (e) { console.error(e); view.innerHTML = `<div class="card warn">Gagal memuat: ${esc(e.message)}</div><button class="btn sec" data-go="${S.view}">Coba lagi</button>`; }
}
const seg = (name, opts) => `<div class="seg">${opts.map(([k, l]) => `<button data-sub="${k}" class="${(S.sub[name] || opts[0][0]) === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
const kandangOpts = (sel, semua) => (semua ? `<option value="">Semua kandang</option>` : '') + aktif().map(k => `<option value="${k.id}" ${String(sel) === String(k.id) ? 'selected' : ''}>${esc(k.nama)}</option>`).join('');
const noKandang = () => `<div class="card">Belum ada kandang. ${isRole('owner') ? 'Tambahkan di menu <b>Kelola</b>.' : 'Minta owner menambahkan kandang.'}</div>`;

const VIEWS = {
  async beranda() {
    S.kandang = await api.kandang();
    const t = today();
    const [rp, prod] = await Promise.all([ringkasPakan(), api.produksi(t, t)]);
    cekPengingat(rp);
    let pop = 0, btr = 0, kgs = 0, rows = '';
    aktif().forEach(k => {
      const p = Math.max(0, k.populasi_awal - (rp.mati[k.id] || 0));
      const r = prod.find(x => x.kandang_id === k.id);
      const b = r ? r.normal_butir + r.abnormal_butir : 0, w = r ? Number(r.normal_kg) + Number(r.abnormal_kg) : 0;
      pop += p; btr += b; kgs += w;
      rows += `<tr><td>${esc(k.nama)}</td><td>${num(p)}</td><td>${r ? num(b) : '<span class="muted">belum</span>'}</td><td>${r ? kg(w) : '-'}</td><td>${r ? pct(p ? b / p * 100 : 0) : '-'}</td></tr>`;
    });
    $('#view').innerHTML = `
      <p class="muted small">${hariID(t)}</p>
      <div class="grid">
        <div class="stat"><div class="l">Populasi</div><div class="v">${num(pop)}</div><div class="s">ekor</div></div>
        <div class="stat"><div class="l">HDP hari ini</div><div class="v">${pct(pop ? btr / pop * 100 : 0)}</div><div class="s">Hen Day Production</div></div>
        <div class="stat"><div class="l">Telur hari ini</div><div class="v">${num(btr)}</div><div class="s">butir · ${kg(kgs)} kg</div></div>
        <div class="stat"><div class="l">Stok pakan</div><div class="v ${rp.harusOrder ? 'warn' : ''}">${kg(rp.stok)}<span class="small"> kg</span></div>
          <div class="s">${rp.habis ? 'habis ±' + tglID(rp.habis) : '—'}</div></div>
      </div>
      <h2>Per kandang (hari ini)</h2>
      ${aktif().length ? `<div class="tbl"><table><tr><th>Kandang</th><th>Populasi</th><th>Telur (btr)</th><th>Kg</th><th>HDP</th></tr>${rows}</table></div>` : noKandang()}
      <button class="btn" data-go="input">📝 Input laporan hari ini</button>
      <button class="btn sec" id="gantiPw">🔑 Ganti kata sandi saya</button>`;
    $('#gantiPw').onclick = guard(async () => {
      const p = prompt('Kata sandi baru (min. 5 karakter):'); if (p === null) return;
      if (p.length < 5) return toast('Kata sandi min. 5 karakter');
      await api.changePw(p); toast('Kata sandi diganti ✔');
    });
  },

  async input() {
    S.kandang = await api.kandang();
    if (!aktif().length) { $('#view').innerHTML = noKandang(); return; }
    const sub = S.sub.input || 'produksi';
    const t = S.sub.inTgl || today(), kid = S.sub.inK || aktif()[0].id;
    let html = seg('input', [['produksi', '🥚 Produksi Telur'], ['kematian', '✝ Kematian']]);
    if (sub === 'produksi') {
      const [prod, mati] = await Promise.all([api.produksi(t, t), api.matiSebelum(addDays(t, 1))]);
      const k = S.kandang.find(x => String(x.id) === String(kid)) || aktif()[0];
      const r = prod.find(x => x.kandang_id === k.id) || {};
      const pop = Math.max(0, k.populasi_awal - (mati[k.id] || 0));
      html += `<div class="card">
        <div class="row"><div><label>Tanggal</label><input type="date" id="pTgl" value="${t}" max="${today()}"></div>
        <div><label>Kandang</label><select id="pK">${kandangOpts(k.id)}</select></div></div>
        <p class="small muted">Populasi ${esc(k.nama)}: <b>${num(pop)} ekor</b>${r.id ? ' · <span class="pill">sudah diisi, bisa diubah</span>' : ''}</p>
        <h3>Telur normal</h3>
        <div class="row"><div><label>Butir</label><input id="nB" inputmode="numeric" type="number" min="0" value="${r.normal_butir ?? ''}"></div>
        <div><label>Kg</label><input id="nK" inputmode="decimal" type="number" step="0.01" min="0" value="${r.normal_kg ?? ''}"></div></div>
        <h3>Telur abnormal <span class="small muted">(retak, kecil, kotor, dll)</span></h3>
        <div class="row"><div><label>Butir</label><input id="aB" inputmode="numeric" type="number" min="0" value="${r.abnormal_butir ?? ''}"></div>
        <div><label>Kg</label><input id="aK" inputmode="decimal" type="number" step="0.01" min="0" value="${r.abnormal_kg ?? ''}"></div></div>
        <p id="hdpPrev" class="small"></p>
        <button class="btn" id="saveProd">Simpan produksi</button></div>`;
      $('#view').innerHTML = html;
      const prev = () => { const b = nval('nB') + nval('aB'); $('#hdpPrev').innerHTML = `Total <b>${num(b)} butir</b> · ${kg(nval('nK') + nval('aK'))} kg · HDP <b>${pct(pop ? b / pop * 100 : 0)}</b>`; };
      ['nB', 'nK', 'aB', 'aK'].forEach(i => document.getElementById(i).addEventListener('input', prev)); prev();
      $('#pTgl').onchange = () => { S.sub.inTgl = val('pTgl'); go(); };
      $('#pK').onchange = () => { S.sub.inK = Number(val('pK')); go(); };
      $('#saveProd').onclick = guard(async () => {
        if (nval('nB') + nval('aB') > pop && !confirm('Jumlah telur melebihi populasi. Tetap simpan?')) return;
        await api.saveProduksi({ kandang_id: k.id, tanggal: val('pTgl'), normal_butir: Math.round(nval('nB')), normal_kg: nval('nK'), abnormal_butir: Math.round(nval('aB')), abnormal_kg: nval('aK') });
        toast('Produksi tersimpan ✔');
        const next = aktif()[aktif().findIndex(x => x.id === k.id) + 1];
        if (next) S.sub.inK = next.id;
        go();
      });
    } else {
      const list = await api.kematian(addDays(today(), -30), today());
      html += `<div class="card">
        <div class="row"><div><label>Tanggal</label><input type="date" id="mTgl" value="${t}" max="${today()}"></div>
        <div><label>Kandang</label><select id="mK">${kandangOpts(kid)}</select></div></div>
        <div class="row"><div><label>Jumlah mati (ekor)</label><input id="mJ" type="number" inputmode="numeric" min="1"></div>
        <div><label>Keterangan</label><input id="mKet" placeholder="opsional"></div></div>
        <button class="btn" id="saveMati">Simpan kematian</button>
        <p class="small muted">Populasi kandang otomatis berkurang.</p></div>
        <h2>Riwayat 30 hari</h2><div class="card list">${list.length ? list.map(x => `<div class="it"><span>${tglID(x.tanggal)} · ${esc(namaK(x.kandang_id))} · <b>${num(x.jumlah)} ekor</b> ${x.keterangan ? '<span class="muted">· ' + esc(x.keterangan) + '</span>' : ''}</span>
          ${isRole('owner', 'supervisor') ? `<button class="link" data-del-mati="${x.id}">Hapus</button>` : ''}</div>`).join('') : '<p class="muted">Belum ada.</p>'}</div>`;
      $('#view').innerHTML = html;
      $('#mTgl').onchange = () => { S.sub.inTgl = val('mTgl'); };
      $('#mK').onchange = () => { S.sub.inK = Number(val('mK')); };
      $('#saveMati').onclick = guard(async () => {
        const j = Math.round(nval('mJ')); if (j < 1) return toast('Isi jumlah mati');
        await api.addKematian({ kandang_id: Number(val('mK')), tanggal: val('mTgl'), jumlah: j, keterangan: val('mKet').trim() });
        toast('Kematian tersimpan ✔'); go();
      });
    }
  },

  async pakan() {
    S.kandang = await api.kandang(); S.set = await api.pengaturan();
    const rp = await ringkasPakan(); cekPengingat(rp);
    const riwayat = await api.pakan(addDays(today(), -30), today());
    const sup = isRole('owner', 'supervisor');
    const status = !isFinite(rp.sisaHari) ? '<span class="muted">Isi rencana pemberian pakan untuk perkiraan.</span>'
      : rp.harusOrder ? `<b class="warn">Harus order sekarang!</b>` : `Order paling lambat <b>${tglID(rp.orderTgl)}</b>`;
    let rencanaRows = '';
    aktif().forEach(k => {
      const p = Math.max(0, k.populasi_awal - (rp.mati[k.id] || 0));
      rencanaRows += `<tr><td>${esc(k.nama)}</td><td>${num(p)}</td><td>${sup ? `<input data-gram="${k.id}" type="number" inputmode="decimal" value="${k.pakan_gram_per_ekor}" style="width:80px;padding:6px;text-align:right">` : num(k.pakan_gram_per_ekor)}</td><td>${kg(p * k.pakan_gram_per_ekor / 1000)}</td></tr>`;
    });
    $('#view').innerHTML = `
      <div class="grid">
        <div class="stat"><div class="l">Stok pakan</div><div class="v ${rp.harusOrder ? 'warn' : ''}">${kg(rp.stok)} kg</div></div>
        <div class="stat"><div class="l">Rencana pemberian</div><div class="v">${kg(rp.harian)} kg</div><div class="s">per hari${rp.rencana ? '' : ' (rata-rata 7 hari)'}</div></div>
        <div class="stat"><div class="l">Perkiraan habis</div><div class="v">${rp.habis ? num(rp.sisaHari, 1) + ' hari' : '—'}</div><div class="s">${rp.habis ? tglID(rp.habis) : ''}</div></div>
        <div class="stat"><div class="l">Pemakaian nyata</div><div class="v">${kg(rp.rata7)} kg</div><div class="s">rata-rata/hari (7 hari)</div></div>
      </div>
      <div class="card small">${status}${S.set.pengingat_aktif ? ` · pengingat ${S.set.pengingat_hari} hari sebelum habis` : ' · pengingat mati'}</div>
      ${seg('pakan', [['keluar', '➖ Pakan keluar'], ...(sup ? [['masuk', '➕ Pakan masuk']] : []), ['rencana', '📋 Rencana']])}
      <div id="pakanSub"></div>
      <h2>Riwayat 30 hari</h2>
      <div class="card list">${riwayat.length ? riwayat.map(x => `<div class="it"><span>${tglID(x.tanggal)} · ${x.jenis === 'masuk' ? '<b class="ok">+' : '<b>−'}${kg(x.jumlah_kg)} kg</b> ${x.jenis === 'keluar' ? esc(namaK(x.kandang_id)) : 'masuk'} ${x.keterangan ? '<span class="muted">· ' + esc(x.keterangan) + '</span>' : ''}</span>
        ${sup ? `<button class="link" data-del-pakan="${x.id}">Hapus</button>` : ''}</div>`).join('') : '<p class="muted">Belum ada.</p>'}</div>`;
    const sub = S.sub.pakan || 'keluar', box = $('#pakanSub');
    if (sub === 'rencana') {
      box.innerHTML = `<div class="card"><p class="small muted">Rencana pakan per ekor per hari (gram). Dipakai untuk menghitung perkiraan habis.</p>
        <div class="tbl"><table><tr><th>Kandang</th><th>Populasi</th><th>g/ekor/hari</th><th>Kg/hari</th></tr>${rencanaRows}<tr class="tot"><td>Total</td><td></td><td></td><td>${kg(rp.rencana)}</td></tr></table></div>
        ${sup ? `<button class="btn" id="saveGram">Simpan rencana</button>
        <h3>Pengingat order pakan</h3>
        <label style="display:flex;align-items:center;color:var(--ink);font-size:15px"><input type="checkbox" id="ingOn" ${S.set.pengingat_aktif ? 'checked' : ''}> Aktifkan pengingat</label>
        <label>Ingatkan berapa hari sebelum habis</label><input id="ingHari" type="number" min="1" max="60" value="${S.set.pengingat_hari}">
        <button class="btn sec" id="saveIng">Simpan pengingat</button>` : ''}
        <button class="btn sec" id="notifBtn">🔔 Izinkan notifikasi di HP ini</button></div>`;
      if (sup) {
        $('#saveGram').onclick = guard(async () => {
          for (const inp of document.querySelectorAll('[data-gram]')) {
            const k = S.kandang.find(x => x.id === Number(inp.dataset.gram)); const g = Number(inp.value) || 0;
            if (k && g !== Number(k.pakan_gram_per_ekor)) await api.saveKandang({ id: k.id, pakan_gram_per_ekor: g });
          }
          toast('Rencana tersimpan ✔'); go();
        });
        $('#saveIng').onclick = guard(async () => { await api.savePengaturan({ pengingat_aktif: $('#ingOn').checked, pengingat_hari: Math.max(1, Math.round(nval('ingHari'))) }); toast('Pengingat tersimpan ✔'); go(); });
      }
      $('#notifBtn').onclick = async () => {
        if (!('Notification' in window)) return toast('HP/browser ini tidak mendukung notifikasi');
        const p = await Notification.requestPermission(); toast(p === 'granted' ? 'Notifikasi aktif ✔' : 'Notifikasi ditolak');
      };
    } else {
      const masuk = sub === 'masuk';
      box.innerHTML = `<div class="card">
        <div class="row"><div><label>Tanggal</label><input type="date" id="fTgl" value="${today()}" max="${today()}"></div>
        ${masuk ? `<div><label>Keterangan</label><input id="fKet" placeholder="supplier / no. nota"></div>` : `<div><label>Kandang</label><select id="fK">${kandangOpts(aktif()[0] && aktif()[0].id)}</select></div>`}</div>
        <label>Jumlah (kg)</label><input id="fKg" type="number" inputmode="decimal" min="0" step="0.1" ${!masuk && aktif()[0] ? `placeholder="rencana: ${kg((Math.max(0, aktif()[0].populasi_awal - (rp.mati[aktif()[0].id] || 0))) * aktif()[0].pakan_gram_per_ekor / 1000)} kg"` : ''}>
        <button class="btn" id="saveF">${masuk ? 'Simpan pakan masuk' : 'Simpan pakan keluar'}</button></div>`;
      if (!masuk) $('#fK').onchange = () => { const k = S.kandang.find(x => x.id === Number(val('fK'))); $('#fKg').placeholder = 'rencana: ' + kg(Math.max(0, k.populasi_awal - (rp.mati[k.id] || 0)) * k.pakan_gram_per_ekor / 1000) + ' kg'; };
      $('#saveF').onclick = guard(async () => {
        const j = nval('fKg'); if (j <= 0) return toast('Isi jumlah kg');
        await api.addPakan({ tanggal: val('fTgl'), jenis: masuk ? 'masuk' : 'keluar', kandang_id: masuk ? null : Number(val('fK')), jumlah_kg: j, keterangan: masuk ? val('fKet').trim() : '' });
        toast('Tersimpan ✔'); go();
      });
    }
  },

  async laporan() {
    S.kandang = await api.kandang();
    const sub = S.sub.laporan || 'harian';
    let html = seg('laporan', [['harian', 'Harian'], ['bulanan', 'Bulanan']]);
    const kosong = !S.kandang.length;
    if (sub === 'harian') {
      const t = S.sub.lapTgl || today();
      const [prod, mati, matiHari, pk] = await Promise.all([api.produksi(t, t), api.matiSebelum(addDays(t, 1)), api.kematian(t, t), api.pakan(t, t)]);
      const T = { pop: 0, m: 0, nb: 0, nk: 0, ab: 0, ak: 0, pk: 0 };
      let rows = '';
      S.kandang.filter(k => k.aktif !== false || prod.some(p => p.kandang_id === k.id)).forEach(k => {
        const r = prod.find(x => x.kandang_id === k.id) || {};
        const pop = Math.max(0, k.populasi_awal - (mati[k.id] || 0));
        const m = matiHari.filter(x => x.kandang_id === k.id).reduce((s, x) => s + x.jumlah, 0);
        const p = pk.filter(x => x.jenis === 'keluar' && x.kandang_id === k.id).reduce((s, x) => s + Number(x.jumlah_kg), 0);
        const nb = r.normal_butir || 0, ab = r.abnormal_butir || 0, nk = Number(r.normal_kg || 0), ak = Number(r.abnormal_kg || 0);
        T.pop += pop; T.m += m; T.nb += nb; T.nk += nk; T.ab += ab; T.ak += ak; T.pk += p;
        rows += `<tr><td>${esc(k.nama)}</td><td>${num(pop)}</td><td>${num(m)}</td><td>${num(nb)}</td><td>${kg(nk)}</td><td>${num(ab)}</td><td>${kg(ak)}</td><td>${num(nb + ab)}</td><td>${kg(nk + ak)}</td><td>${pct(pop ? (nb + ab) / pop * 100 : 0)}</td><td>${kg(p)}</td></tr>`;
      });
      html += `<div class="card"><label>Tanggal</label><input type="date" id="lTgl" value="${t}"></div>
        <p class="small muted">${hariID(t)}</p>
        ${kosong ? noKandang() : `<div class="tbl"><table>
        <tr><th>Kandang</th><th>Populasi</th><th>Mati</th><th>Normal btr</th><th>Normal kg</th><th>Abn. btr</th><th>Abn. kg</th><th>Total btr</th><th>Total kg</th><th>HDP</th><th>Pakan kg</th></tr>
        ${rows}<tr class="tot"><td>Total</td><td>${num(T.pop)}</td><td>${num(T.m)}</td><td>${num(T.nb)}</td><td>${kg(T.nk)}</td><td>${num(T.ab)}</td><td>${kg(T.ak)}</td><td>${num(T.nb + T.ab)}</td><td>${kg(T.nk + T.ak)}</td><td>${pct(T.pop ? (T.nb + T.ab) / T.pop * 100 : 0)}</td><td>${kg(T.pk)}</td></tr></table></div>`}`;
      $('#view').innerHTML = html;
      $('#lTgl').onchange = () => { S.sub.lapTgl = val('lTgl'); go(); };
    } else {
      const bln = S.sub.lapBln || today().slice(0, 7), kf = S.sub.lapK || '';
      const a = bln + '-01', last = new Date(+bln.slice(0, 4), +bln.slice(5, 7), 0).getDate(), b = bln + '-' + pad(last);
      const [prod, base, matiB, pk] = await Promise.all([api.produksi(a, b), api.matiSebelum(a), api.kematian(a, b), api.pakan(a, b)]);
      const ks = S.kandang.filter(k => kf ? String(k.id) === String(kf) : (k.aktif !== false || prod.some(p => p.kandang_id === k.id)));
      const ids = new Set(ks.map(k => k.id));
      const cum = {}; ks.forEach(k => cum[k.id] = base[k.id] || 0);
      const days = [], perK = {}; ks.forEach(k => perK[k.id] = { nb: 0, nk: 0, ab: 0, ak: 0, m: 0, pk: 0, popHari: 0 });
            for (let d = a; d <= b; d = addDays(d, 1)) {
        const D = { d, pop: 0, m: 0, nb: 0, nk: 0, ab: 0, ak: 0, pk: 0, ada: false };
        ks.forEach(k => {
          const m = matiB.filter(x => x.kandang_id === k.id && x.tanggal === d).reduce((s, x) => s + x.jumlah, 0);
          cum[k.id] += m;
          const pop = Math.max(0, k.populasi_awal - cum[k.id]);
          const r = prod.find(x => x.kandang_id === k.id && x.tanggal === d);
          const p = pk.filter(x => x.jenis === 'keluar' && x.kandang_id === k.id && x.tanggal === d).reduce((s, x) => s + Number(x.jumlah_kg), 0);
          D.pop += pop; D.m += m; D.pk += p;
          const P = perK[k.id]; P.m += m; P.pk += p;
          if (r) {
            D.ada = true; D.nb += r.normal_butir; D.nk += Number(r.normal_kg); D.ab += r.abnormal_butir; D.ak += Number(r.abnormal_kg);
            P.nb += r.normal_butir; P.nk += Number(r.normal_kg); P.ab += r.abnormal_butir; P.ak += Number(r.abnormal_kg); P.popHari += pop;
          }
        });
        if (D.ada || D.m || D.pk) days.push(D);
      }
      const T = days.reduce((t, D) => { ['m', 'nb', 'nk', 'ab', 'ak', 'pk'].forEach(f => t[f] += D[f]); if (D.ada) t.popHari += D.pop; return t; }, { m: 0, nb: 0, nk: 0, ab: 0, ak: 0, pk: 0, popHari: 0 });
      const hdpAvg = T.popHari ? (T.nb + T.ab) / T.popHari * 100 : 0;
      S._csv = [['Tanggal', 'Populasi', 'Mati', 'Normal butir', 'Normal kg', 'Abnormal butir', 'Abnormal kg', 'Total butir', 'Total kg', 'HDP %', 'Pakan kg'],
        ...days.map(D => [D.d, D.pop, D.m, D.nb, D.nk, D.ab, D.ak, D.nb + D.ab, +(D.nk + D.ak).toFixed(2), D.ada && D.pop ? +((D.nb + D.ab) / D.pop * 100).toFixed(2) : '', D.pk])];
      S._csvName = `laporan-${bln}${kf ? '-' + namaK(Number(kf)).replace(/\W+/g, '_') : ''}.csv`;
      html += `<div class="card"><div class="row"><div><label>Bulan</label><input type="month" id="lBln" value="${bln}"></div>
        <div><label>Kandang</label><select id="lK">${kandangOpts(kf, true)}</select></div></div></div>
        ${kosong ? noKandang() : `
        <div class="grid">
          <div class="stat"><div class="l">Total telur</div><div class="v">${num(T.nb + T.ab)}</div><div class="s">butir · ${kg(T.nk + T.ak)} kg</div></div>
          <div class="stat"><div class="l">HDP rata-rata</div><div class="v">${pct(hdpAvg)}</div><div class="s">normal ${num(T.nb)} · abn. ${num(T.ab)}</div></div>
          <div class="stat"><div class="l">Kematian</div><div class="v">${num(T.m)}</div><div class="s">ekor</div></div>
          <div class="stat"><div class="l">Pakan keluar</div><div class="v">${kg(T.pk)}</div><div class="s">kg</div></div>
        </div>
        ${!kf && ks.length > 1 ? `<h2>Rekap per kandang</h2><div class="tbl"><table><tr><th>Kandang</th><th>Telur btr</th><th>Telur kg</th><th>Abn. btr</th><th>HDP rata²</th><th>Mati</th><th>Pakan kg</th></tr>
          ${ks.map(k => { const P = perK[k.id]; return `<tr><td>${esc(k.nama)}</td><td>${num(P.nb + P.ab)}</td><td>${kg(P.nk + P.ak)}</td><td>${num(P.ab)}</td><td>${pct(P.popHari ? (P.nb + P.ab) / P.popHari * 100 : 0)}</td><td>${num(P.m)}</td><td>${kg(P.pk)}</td></tr>`; }).join('')}</table></div>` : ''}
        <h2>Per hari</h2>
        <div class="tbl"><table><tr><th>Tgl</th><th>Populasi</th><th>Mati</th><th>Normal btr</th><th>Normal kg</th><th>Abn. btr</th><th>Abn. kg</th><th>Total btr</th><th>Total kg</th><th>HDP</th><th>Pakan kg</th></tr>
        ${(days.length ? '' : '<tr><td colspan="11" class="muted" style="text-align:center">Belum ada data bulan ini</td></tr>') + days.map(D => `<tr><td>${+D.d.slice(8)}</td><td>${num(D.pop)}</td><td>${num(D.m)}</td><td>${num(D.nb)}</td><td>${kg(D.nk)}</td><td>${num(D.ab)}</td><td>${kg(D.ak)}</td><td>${num(D.nb + D.ab)}</td><td>${kg(D.nk + D.ak)}</td><td>${D.ada ? pct(D.pop ? (D.nb + D.ab) / D.pop * 100 : 0) : '-'}</td><td>${kg(D.pk)}</td></tr>`).join('')}
        <tr class="tot"><td>Total</td><td></td><td>${num(T.m)}</td><td>${num(T.nb)}</td><td>${kg(T.nk)}</td><td>${num(T.ab)}</td><td>${kg(T.ak)}</td><td>${num(T.nb + T.ab)}</td><td>${kg(T.nk + T.ak)}</td><td>${pct(hdpAvg)}</td><td>${kg(T.pk)}</td></tr></table></div>
        <button class="btn sec" id="csv">⬇️ Unduh (Excel/CSV)</button>`}`;
      $('#view').innerHTML = html;
      $('#lBln').onchange = () => { S.sub.lapBln = val('lBln') || today().slice(0, 7); go(); };
      $('#lK').onchange = () => { S.sub.lapK = val('lK'); go(); };
      const c = $('#csv'); if (c) c.onclick = () => {
        const txt = S._csv.map(r => r.map(v => typeof v === 'number' ? String(v).replace('.', ',') : '"' + String(v).replace(/"/g, '""') + '"').join(';')).join('\r\n');
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + txt], { type: 'text/csv' })); a.download = S._csvName; a.click();
      };
    }
  },

  async kelola() {
    if (!isRole('owner')) return go('beranda');
    S.kandang = await api.kandang();
    const [users, mati] = await Promise.all([api.users(), api.matiSebelum(addDays(today(), 1))]);
    const ed = S.sub.editK ? S.kandang.find(k => k.id === S.sub.editK) : null;
    $('#view').innerHTML = `
      <h2>Kandang</h2>
      <div class="card list">${S.kandang.length ? S.kandang.map(k => `<div class="it"><span><b>${esc(k.nama)}</b>${k.aktif === false ? ' <span class="pill">nonaktif</span>' : ''}<br>
        <span class="small muted">Awal ${num(k.populasi_awal)} · mati ${num(mati[k.id] || 0)} · sekarang <b>${num(Math.max(0, k.populasi_awal - (mati[k.id] || 0)))}</b> ekor</span></span>
        <button class="link" style="color:var(--pri)" data-edit-k="${k.id}">Ubah</button></div>`).join('') : '<p class="muted">Belum ada kandang.</p>'}</div>
      <div class="card"><h3>${ed ? 'Ubah ' + esc(ed.nama) : 'Tambah kandang'}</h3>
        <label>Nama kandang</label><input id="kN" value="${esc(ed ? ed.nama : '')}" placeholder="mis. Kandang 1">
        <div class="row"><div><label>Populasi awal (ekor)</label><input id="kP" type="number" inputmode="numeric" min="0" value="${ed ? ed.populasi_awal : ''}"></div>
        <div><label>Pakan g/ekor/hari</label><input id="kG" type="number" inputmode="decimal" min="0" value="${ed ? ed.pakan_gram_per_ekor : 110}"></div></div>
        <p class="small muted">Populasi sekarang = populasi awal − total kematian.</p>
        ${ed ? `<label style="display:flex;align-items:center;color:var(--ink);font-size:15px"><input type="checkbox" id="kA" ${ed.aktif !== false ? 'checked' : ''}> Kandang aktif</label>` : ''}
        <button class="btn" id="saveK">${ed ? 'Simpan perubahan' : 'Tambah kandang'}</button>
        ${ed ? `<button class="btn sec" id="cancelK">Batal</button><button class="link" id="delK" style="margin-top:10px">Hapus kandang beserta semua datanya</button>` : ''}</div>
      <h2>Pengguna</h2>
      <div class="card list">${users.map(u => `<div class="it"><span><b>${esc(u.nama || u.username)}</b><br><span class="small muted">@${esc(u.username)}</span></span>
        ${u.id === S.me.id ? `<span class="pill">${ROLES[u.role]} (Anda)</span>` : `<span style="display:flex;gap:4px;align-items:center"><select data-role="${esc(u.id)}" style="width:auto">${Object.keys(ROLES).filter(r => r !== 'menunggu').map(r => `<option value="${r}" ${u.role === r ? 'selected' : ''}>${ROLES[r]}</option>`).join('')}</select><button class="link" data-del-user="${esc(u.id)}">Hapus</button></span>`}</div>`).join('')}</div>
      <div class="card"><h3>Tambah akun / reset kata sandi</h3>
        <label>Nama tampilan</label><input id="uN" placeholder="mis. Budi">
        <div class="row"><div><label>Nama pengguna</label><input id="uU" autocapitalize="none" placeholder="mis. budi"></div>
        <div><label>Kata sandi</label><input id="uP" autocapitalize="none" placeholder="min. 5 karakter"></div></div>
        <label>Peran</label><select id="uR"><option value="anak_kandang">Anak Kandang</option><option value="supervisor">Supervisor</option><option value="owner">Owner</option></select>
        <button class="btn" id="saveU">Simpan akun</button>
        <p class="small muted">Jika nama pengguna sudah ada, kata sandi dan perannya diganti.</p></div>
`;
    document.querySelectorAll('[data-edit-k]').forEach(b => b.onclick = () => { S.sub.editK = Number(b.dataset.editK); go(); window.scrollTo(0, 400); });
    $('#saveK').onclick = guard(async () => {
      const nama = val('kN').trim(); if (!nama) return toast('Isi nama kandang');
      const r = { nama, populasi_awal: Math.round(nval('kP')), pakan_gram_per_ekor: nval('kG') };
      if (ed) { r.id = ed.id; r.aktif = $('#kA').checked; }
      await api.saveKandang(r); S.sub.editK = null; toast('Kandang tersimpan ✔'); go();
    });
    if (ed) {
      $('#cancelK').onclick = () => { S.sub.editK = null; go(); };
      $('#delK').onclick = guard(async () => { if (!confirm(`Hapus ${ed.nama}? Semua data produksi & kematian kandang ini ikut terhapus.`)) return; await api.delKandang(ed.id); S.sub.editK = null; toast('Dihapus'); go(); });
    }
    document.querySelectorAll('[data-role]').forEach(s => s.onchange = guard(async () => { await api.setRole(s.dataset.role, s.value); toast('Peran diubah ✔'); }));
    $('#saveU').onclick = guard(async () => {
      const u = val('uU').trim().toLowerCase(), p = val('uP'), n = val('uN').trim() || u;
      if (!/^[a-z0-9._-]{3,}$/.test(u)) return toast('Nama pengguna min. 3 huruf/angka, tanpa spasi');
      if (p.length < 5) return toast('Kata sandi min. 5 karakter');
      await api.buatAkun(u, p, n, val('uR')); toast('Akun ' + u + ' tersimpan ✔'); go();
    });
  }
};

function guard(fn) {
  return async function (e) {
    const b = e && e.currentTarget; if (b && b.tagName === 'BUTTON') b.disabled = true;
    try { await fn(e); } catch (err) { console.error(err); toast('Gagal: ' + err.message); } finally { if (b && b.tagName === 'BUTTON') b.disabled = false; }
  };
}

/* Event global */
document.addEventListener('click', guard(async e => {
  const t = e.target.closest('button'); if (!t) return;
  if (t.dataset.go) { S.view = t.dataset.go; window.scrollTo(0, 0); return go(); }
  if (t.dataset.sub) { S.sub[S.view] = t.dataset.sub; return go(); }
  if (t.dataset.delMati && confirm('Hapus catatan kematian ini? Populasi akan kembali bertambah.')) { await api.delKematian(Number(t.dataset.delMati)); toast('Dihapus'); return go(); }
  if (t.dataset.delPakan && confirm('Hapus catatan pakan ini?')) { await api.delPakan(Number(t.dataset.delPakan)); toast('Dihapus'); return go(); }
  if (t.dataset.delUser && confirm('Hapus akun ' + t.dataset.delUser + '?')) { await api.hapusAkun(t.dataset.delUser); toast('Akun dihapus'); return go(); }
  if (t.id === 'logout') {
    if (!confirm('Keluar dari akun ini?')) return;
    await api.signOut(); location.reload();
  }
}));

/* ================= MASUK / DAFTAR ================= */
function loginView() {
  drawNav();
  $('#view').innerHTML = `<div class="login card">
    <div class="center" style="font-size:44px">🥚</div>
    <h2 class="center" style="margin-top:4px">Masuk</h2>
    <label>Nama pengguna</label><input id="lgU" autocapitalize="none" autocorrect="off" autocomplete="username" placeholder="mis. abk">
    <label>Kata sandi</label><input id="lgP" type="password" autocomplete="current-password">
    <button class="btn" id="lgGo">Masuk</button>
    <p id="lgErr" class="warn small center" style="font-weight:600"></p>
    <p class="small muted center">Cukup sekali masuk. Berikutnya aplikasi langsung terbuka.</p>
  </div>`;
  $('#lgP').addEventListener('keydown', e => { if (e.key === 'Enter') $('#lgGo').click(); });
  $('#lgGo').onclick = guard(async () => {
    const u = val('lgU').trim(), p = val('lgP');
    if (!u || !p) return toast('Isi nama pengguna dan kata sandi');
    $('#lgErr').textContent = '';
    try { await api.signIn(u, p); } catch (err) { $('#lgErr').textContent = err.message; throw err; }
    start();
  });
}

async function start() {
  try {
    api = api || serverApi();
    if (!(await api.hasSession())) return loginView('masuk');
    S.me = await api.profile();
    if (S.me.role === 'menunggu') {
      drawNav();
      $('#view').innerHTML = `<div class="login card"><h2 style="margin-top:0">Akun belum aktif</h2>
        <p>Halo ${esc(S.me.nama)}, minta owner memberi peran untuk akun Anda di menu Kelola, lalu tekan tombol di bawah.</p>
        <button class="btn" onclick="location.reload()">Cek lagi</button></div>`;
      return;
    }
    try { S.set = await api.pengaturan(); } catch (e) {}
    go('beranda');
  } catch (e) {
    console.error(e);
    $('#view').innerHTML = `<div class="card warn">Tidak bisa terhubung: ${esc(e.message)}</div>
      <button class="btn" onclick="location.reload()">Coba lagi</button>
`;
  }
}

/* ================= TOMBOL PASANG (hanya tampil di browser, hilang setelah terpasang) ================= */
const terpasang = () => matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches || navigator.standalone === true;
let promptPasang = null;
function drawPasang() {
  let b = $('#pasang');
  if (terpasang()) { if (b) b.remove(); return; }
  if (!b) { b = document.createElement('div'); b.id = 'pasang'; $('#top').after(b); }
  b.innerHTML = promptPasang
    ? `<span>Pasang aplikasi ini di HP agar mudah dibuka</span><button id="pasangBtn">📲 Pasang</button>`
    : `<span>Pasang di HP: buka menu <b>⋮</b> Chrome → <b>Instal aplikasi</b> / <b>Tambahkan ke layar utama</b></span>`;
  const btn = $('#pasangBtn');
  if (btn) btn.onclick = async () => { promptPasang.prompt(); await promptPasang.userChoice; promptPasang = null; drawPasang(); };
}
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); promptPasang = e; drawPasang(); });
window.addEventListener('appinstalled', () => { promptPasang = null; const b = $('#pasang'); if (b) b.remove(); });
drawPasang();

if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
start();
})();
