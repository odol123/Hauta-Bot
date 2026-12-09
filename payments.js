const PAYMENT_CONFIG = {
  // Endpoint pengecekan status: GET {statusEndpoint}?order=ID&paket=...&amount=...
  // Respons JSON: { "status": "pending" | "paid" | "expired" }
  statusEndpoint: '',
  pollIntervalMs: 5000,
  demoPaidAfterMs: 15000,
  waNumber: '6289529422727',
  autoRedirectSeconds: 8,
};

const ORDER_KEY = 'hautabot.order';
const RATINGS_KEY = 'hautabot.ratings';
const rupiah = new Intl.NumberFormat('id-ID');
const params = new URLSearchParams(window.location.search);
const demoEnabled =
  !PAYMENT_CONFIG.statusEndpoint &&
  (params.has('demo') || ['localhost', '127.0.0.1', ''].includes(window.location.hostname));

const runtimeConfig = window.HAUTABOT_CONFIG || {};
const API_BASE = `${String(runtimeConfig.apiBase || '').replace(/\/+$/, '')}/api`;
let apiMode = false;
let apiProbe = null;

function statusEndpoint() {
  if (PAYMENT_CONFIG.statusEndpoint) return PAYMENT_CONFIG.statusEndpoint;
  return apiMode ? `${API_BASE}/orders/status` : '';
}

function probeApi() {
  if (!apiProbe) {
    apiProbe = fetch(`${API_BASE}/health`, { cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        apiMode = Boolean(data && data.ok);
        return apiMode;
      })
      .catch(() => false);
  }
  return apiProbe;
}

async function createOrderOnServer(order) {
  const response = await fetch(`${API_BASE}/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paket: order.paket, harga: order.harga }),
  });
  if (!response.ok) throw new Error(`Buat pesanan ${response.status}`);
  return response.json();
}

async function sendRating(order, entry) {
  await fetch(`${API_BASE}/orders/${encodeURIComponent(order.id)}/rating`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ score: entry.rating, komentar: entry.komentar }),
  });
}

const modal = document.getElementById('pay-modal');

if (modal) initPayments();

function initPayments() {
  const $ = (selector, root = modal) => root.querySelector(selector);
  const $$ = (selector, root = modal) => Array.from(root.querySelectorAll(selector));

  const els = {
    close: $('.pay-modal__close'),
    title: $('.pay-modal__title'),
    packageName: $('#pay-package'),
    amount: $('#pay-amount'),
    waChoice: $('.js-pay-wa'),
    qrisChoice: $('.js-pay-qris'),
    steps: $$('[data-step]'),
    status: $('.pay-status'),
    statusText: $('.pay-status__text'),
    statusLabel: $('[data-status-label]'),
    orderIds: $$('[data-order-id]'),
    qrisImg: $('[data-qris-img]'),
    qrisDownload: $('.js-qris-download'),
    qrisAmounts: $$('[data-qris-amount]'),
    check: $('.js-pay-check'),
    note: $('.js-demo-note'),
    redirectNote: $('.js-redirect-note'),
    countdown: $('[data-redirect-countdown]'),
    waPaid: $('.js-pay-wa-paid'),
    ratingForm: $('[data-rating-form]'),
    stars: $$('.rating__star'),
    ratingText: $('.rating__text'),
    ratingDone: $('.rating__done'),
    resume: document.getElementById('pay-resume'),
  };

  const state = {
    paket: '',
    nama: '',
    harga: 0,
    order: null,
    status: 'idle',
    rating: 0,
    pollTimer: 0,
    demoTimer: 0,
    redirectTimer: 0,
    busy: false,
    lastFocus: null,
  };

  const statusLabels = {
    pending: { text: 'Menunggu pembayaran', label: 'Menunggu pembayaran' },
    paid: { text: 'Pembayaran berhasil', label: 'Lunas' },
    expired: { text: 'Pembayaran kedaluwarsa', label: 'Kedaluwarsa' },
    error: { text: 'Gagal memeriksa status', label: 'Periksa ulang' },
  };

  function buildWaLink(text) {
    return `https://wa.me/${PAYMENT_CONFIG.waNumber}?text=${encodeURIComponent(text)}`;
  }

  function openWa(text) {
    window.location.href = buildWaLink(text);
  }

  function readJSON(key, fallback) {
    try {
      const raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (error) {
      return fallback;
    }
  }

  function writeJSON(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      /* localStorage bisa diblokir di mode privat */
    }
  }

  function removeKey(key) {
    try {
      window.localStorage.removeItem(key);
    } catch (error) {
      /* abaikan */
    }
  }

  function makeOrderId() {
    const stamp = Date.now().toString(36).toUpperCase().slice(-4);
    const salt = Math.random().toString(36).slice(2, 5).toUpperCase();
    return `HB-${stamp}${salt}`;
  }

  function findRating(orderId) {
    return readJSON(RATINGS_KEY, []).find((item) => item.orderId === orderId) || null;
  }

  function saveRating(entry) {
    const ratings = readJSON(RATINGS_KEY, []).filter((item) => item.orderId !== entry.orderId);
    ratings.push(entry);
    writeJSON(RATINGS_KEY, ratings);
  }

  const stepTitles = {
    choose: 'Pilih cara lanjut',
    qris: 'Selesaikan pembayaran',
    paid: 'Terima kasih!',
  };

  function showStep(name) {
    els.steps.forEach((step) => {
      step.hidden = step.dataset.step !== name;
    });
    els.title.textContent = stepTitles[name] || 'Pembayaran';
  }

  function setStatus(kind) {
    state.status = kind;
    const meta = statusLabels[kind] || statusLabels.pending;
    els.status.dataset.status = kind;
    els.statusText.textContent = meta.text;
    els.statusLabel.textContent = meta.label;
  }

  function setAmounts(order) {
    const text = rupiah.format(order.harga);
    els.packageName.textContent = order.nama;
    els.amount.textContent = text;
    els.qrisAmounts.forEach((el) => {
      el.textContent = text;
    });
    els.orderIds.forEach((el) => {
      el.textContent = order.id;
    });
  }

  function setRating(value) {
    state.rating = value;
    els.stars.forEach((star) => {
      const score = Number(star.dataset.value);
      star.classList.toggle('is-on', score <= value);
      star.setAttribute('aria-checked', String(score === value));
    });
  }

  function resetRating() {
    setRating(0);
    els.ratingText.value = '';
    els.ratingDone.hidden = true;
  }

  function restoreRating(order) {
    const saved = findRating(order.id);
    if (saved) {
      setRating(saved.rating);
      els.ratingText.value = saved.komentar || '';
      els.ratingDone.hidden = false;
      els.ratingDone.textContent = 'Terima kasih, rating Anda sudah tercatat.';
    } else {
      resetRating();
    }
  }

  function stopTimers() {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = 0;
    }
    if (state.demoTimer) {
      clearTimeout(state.demoTimer);
      state.demoTimer = 0;
    }
  }

  function cancelRedirect() {
    if (state.redirectTimer) {
      clearInterval(state.redirectTimer);
      state.redirectTimer = 0;
    }
    if (els.redirectNote) els.redirectNote.hidden = true;
  }

  function renderResume() {
    if (!els.resume) return;
    const order = readJSON(ORDER_KEY, null);
    if (!order || !modal.hidden) {
      els.resume.hidden = true;
      return;
    }
    els.resume.hidden = false;
    els.resume.textContent = `Cek pembayaran ${order.nama} • Rp${rupiah.format(order.harga)}`;
  }

  function openModal() {
    state.lastFocus = document.activeElement;
    modal.hidden = false;
    if (els.resume) els.resume.hidden = true;
    document.body.classList.add('is-locked');
    if (els.close) els.close.focus();
  }

  function closeModal() {
    stopTimers();
    cancelRedirect();
    modal.hidden = true;
    document.body.classList.remove('is-locked');
    renderResume();
    if (state.lastFocus && typeof state.lastFocus.focus === 'function') {
      state.lastFocus.focus();
    }
  }

  function selectPackage(paket, nama, harga) {
    state.paket = paket;
    state.nama = nama;
    state.harga = Number(harga);
    state.order = null;
    setRating(0);
    els.packageName.textContent = nama;
    els.amount.textContent = rupiah.format(state.harga);
    els.qrisAmounts.forEach((el) => {
      el.textContent = rupiah.format(state.harga);
    });
    els.waChoice.href = buildWaLink(`Halo HautaBot, saya ingin paket ${nama} (Rp${rupiah.format(state.harga)}).`);
    els.note.hidden = true;
    showStep('choose');
    openModal();
  }

  async function startQris() {
    if (!state.order) {
      await probeApi();
      const draft = {
        id: makeOrderId(),
        paket: state.paket,
        nama: state.nama,
        harga: state.harga,
        createdAt: Date.now(),
      };
      if (apiMode) {
        try {
          const created = await createOrderOnServer(draft);
          draft.id = created.id;
          draft.createdAt = created.createdAt || draft.createdAt;
        } catch (error) {
          apiMode = false;
        }
      }
      state.order = draft;
      writeJSON(ORDER_KEY, state.order);
    }
    setAmounts(state.order);
    restoreRating(state.order);
    setStatus('pending');
    showStep('qris');
    startWatching();
  }

  function startWatching() {
    stopTimers();
    if (!state.order) return;
    if (statusEndpoint()) {
      els.note.hidden = true;
      els.check.textContent = 'Saya sudah bayar';
      checkStatus(false);
      state.pollTimer = window.setInterval(() => checkStatus(false), PAYMENT_CONFIG.pollIntervalMs);
      return;
    }
    if (demoEnabled) {
      els.note.hidden = false;
      els.note.textContent =
        'Mode demo: status lunas muncul otomatis dalam beberapa detik untuk memperlihatkan alur. Verifikasi nyata butuh endpoint status pembayaran.';
      els.check.textContent = 'Saya sudah bayar';
      state.demoTimer = window.setTimeout(() => markPaid(), PAYMENT_CONFIG.demoPaidAfterMs);
      return;
    }
    els.note.hidden = false;
    els.note.textContent =
      'Verifikasi otomatis belum aktif. Setelah membayar, tekan tombol di bawah untuk mengirim kode pesanan lewat WhatsApp.';
    els.check.textContent = 'Konfirmasi via WhatsApp';
  }

  async function fetchStatus(order) {
    const url = new URL(statusEndpoint(), window.location.href);
    url.searchParams.set('order', order.id);
    url.searchParams.set('paket', order.paket);
    url.searchParams.set('amount', String(order.harga));
    const response = await fetch(url.toString(), {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    if (response.status === 404) return 'expired';
    if (!response.ok) throw new Error(`Status ${response.status}`);
    const data = await response.json();
    return String(data.status || '').toLowerCase();
  }

  async function checkStatus(manual) {
    if (state.busy || !state.order || !statusEndpoint()) return;
    state.busy = true;
    els.status.classList.add('is-checking');
    try {
      const status = await fetchStatus(state.order);
      if (['paid', 'settlement', 'success', 'sukses', 'berhasil'].includes(status)) {
        markPaid();
      } else if (['expired', 'cancel', 'cancelled', 'failed', 'gagal'].includes(status)) {
        setStatus('expired');
      } else {
        setStatus('pending');
      }
    } catch (error) {
      setStatus('error');
    } finally {
      state.busy = false;
      els.status.classList.remove('is-checking');
    }
  }

  function startRedirect() {
    cancelRedirect();
    const seconds = Number(PAYMENT_CONFIG.autoRedirectSeconds) || 0;
    if (!seconds || !els.redirectNote) return;
    let left = seconds;
    els.countdown.textContent = String(left);
    els.redirectNote.hidden = false;
    state.redirectTimer = window.setInterval(() => {
      left -= 1;
      els.countdown.textContent = String(Math.max(left, 0));
      if (left <= 0) {
        cancelRedirect();
        window.location.href = els.waPaid.href;
      }
    }, 1000);
  }

  function markPaid() {
    if (!state.order) return;
    stopTimers();
    cancelRedirect();
    setStatus('paid');
    showStep('paid');
    removeKey(ORDER_KEY);
    const order = state.order;
    els.waPaid.href = buildWaLink(
      `Halo HautaBot, pembayaran paket ${order.nama} (Rp${rupiah.format(order.harga)}) sudah berhasil. Kode pesanan: ${order.id}. Mohon bantu aktivasinya.`
    );
    restoreRating(order);
    startRedirect();
  }

  document.querySelectorAll('.js-buy').forEach((button) => {
    button.addEventListener('click', () => {
      selectPackage(button.dataset.paket, button.dataset.nama, button.dataset.harga);
    });
  });

  els.qrisChoice.addEventListener('click', startQris);

  els.check.addEventListener('click', () => {
    if (!state.order) return;
    if (statusEndpoint()) {
      checkStatus(true);
      return;
    }
    if (demoEnabled) {
      markPaid();
      return;
    }
    openWa(
      `Halo HautaBot, saya sudah bayar paket ${state.order.nama} (Rp${rupiah.format(
        state.order.harga
      )}) dengan kode pesanan ${state.order.id}. Mohon dibantu pengecekan dan aktivasinya.`
    );
  });

  els.waPaid.addEventListener('click', cancelRedirect);

  els.stars.forEach((star) => {
    star.addEventListener('click', () => {
      cancelRedirect();
      setRating(Number(star.dataset.value));
      els.ratingDone.hidden = true;
    });
  });

  els.ratingText.addEventListener('focus', cancelRedirect);

  els.ratingForm.addEventListener('submit', (event) => {
    event.preventDefault();
    cancelRedirect();
    if (!state.rating || !state.order) {
      els.ratingDone.hidden = false;
      els.ratingDone.textContent = 'Pilih 1–5 bintang dulu, ya.';
      return;
    }
    const entry = {
      orderId: state.order.id,
      paket: state.order.paket,
      rating: state.rating,
      komentar: els.ratingText.value.trim().slice(0, 400),
      at: new Date().toISOString(),
    };
    saveRating(entry);
    if (apiMode) sendRating(state.order, entry).catch(() => {});
    els.ratingDone.hidden = false;
    els.ratingDone.textContent = 'Terima kasih! Rating Anda tersimpan dan akan dikirim lewat WhatsApp.';
    const comment = entry.komentar ? ` Komentar: ${entry.komentar}` : '';
    openWa(
      `Halo HautaBot, saya sudah bayar paket ${state.order.nama} (kode ${state.order.id}). Rating saya: ${entry.rating}/5.${comment}`
    );
  });

  $$('[data-pay-close]').forEach((el) => {
    el.addEventListener('click', closeModal);
  });

  if (els.resume) {
    els.resume.addEventListener('click', () => {
      const order = readJSON(ORDER_KEY, null);
      if (!order) {
        renderResume();
        return;
      }
      state.order = order;
      state.paket = order.paket;
      state.nama = order.nama;
      state.harga = order.harga;
      setAmounts(order);
      restoreRating(order);
      setStatus('pending');
      showStep('qris');
      openModal();
      startWatching();
    });
  }

  if (els.qrisImg) {
    const showDownload = () => els.qrisDownload?.removeAttribute('hidden');
    const hideBroken = () => {
      els.qrisImg.classList.add('is-missing');
      els.qrisDownload?.setAttribute('hidden', '');
    };
    els.qrisImg.addEventListener('load', showDownload);
    els.qrisImg.addEventListener('error', hideBroken);
    if (els.qrisImg.complete) {
      if (els.qrisImg.naturalWidth === 0) hideBroken();
      else showDownload();
    }
  }

  document.addEventListener('keydown', (event) => {
    if (modal.hidden) return;
    if (event.key === 'Escape') {
      closeModal();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusables = $$(
      'button, a[href], textarea, input, [tabindex]:not([tabindex="-1"])'
    ).filter((el) => !el.hidden && !el.disabled && el.offsetParent !== null);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  renderResume();
  probeApi();
}
