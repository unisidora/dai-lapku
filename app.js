'use strict';

const introDuration = 2800;
const introExitDuration = 360;

const storageKeys = {
  visitor: 'dai-lapku:visitor',
  daily: 'dai-lapku:daily',
  greeting: 'dai-lapku:greeting'
};

function createStorage() {
  const memory = new Map();
  const stores = ['localStorage', 'sessionStorage'].flatMap(name => {
    try {
      const store = window[name];
      const probe = 'dai-lapku:probe';
      store.setItem(probe, '1');
      store.removeItem(probe);
      return [store];
    } catch {
      return [];
    }
  });

  return {
    get(key) {
      if (memory.has(key)) return memory.get(key);
      for (const store of stores) {
        try {
          const value = store.getItem(key);
          if (value !== null) return value;
        } catch { /* Storage may become unavailable during a visit. */ }
      }
      return null;
    },
    set(key, value) {
      memory.set(key, value);
      for (const store of stores) {
        try {
          store.setItem(key, value);
          break;
        } catch { /* Continue with the next available store. */ }
      }
    }
  };
}

function makeId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte =>
    byte.toString(16).padStart(2, '0')).join('');
}

function calendarDay(date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')
  ].join('-');
}

function hash(text) {
  let value = 2166136261;
  for (const char of text) value = Math.imul(value ^ char.charCodeAt(0), 16777619);
  return value >>> 0;
}

function dailyWish(wishes, date, visitor, storage) {
  const day = calendarDay(date);
  let previous;
  try {
    previous = JSON.parse(storage.get(storageKeys.daily));
  } catch { /* Ignore malformed local records. */ }

  const today = previous?.day === day && wishes.find(wish => wish.id === previous.id);
  if (today) return today;

  const used = new Set(Array.isArray(previous?.used) ? previous.used : []);
  if (previous?.id) used.add(previous.id);
  const available = wishes.filter(wish => !used.has(wish.id));
  if (available.length === 0) return null;

  const selected = available[hash(visitor + '|' + day) % available.length];
  used.add(selected.id);
  storage.set(storageKeys.daily, JSON.stringify({ day, id: selected.id, used: [...used] }));
  return selected;
}

function seasonFor(config, date) {
  const monthDay = calendarDay(date).slice(5);
  return config.seasons.find(({ start, end }) => start <= end
    ? monthDay >= start && monthDay <= end
    : monthDay >= start || monthDay <= end) ?? config.default;
}

function randomGreeting(greetings, storage) {
  const previous = storage.get(storageKeys.greeting);
  const choices = greetings.filter(greeting => greeting !== previous);
  const pool = choices.length ? choices : greetings;
  const greeting = pool[Math.floor(Math.random() * pool.length)];
  storage.set(storageKeys.greeting, greeting);
  return greeting;
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const element = id => document.getElementById(id);
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const storage = createStorage();
const visitor = storage.get(storageKeys.visitor) || makeId();
storage.set(storageKeys.visitor, visitor);

let activeScreen = element('intro');
let config;
let wishes;
let wishRequest;
let currentTheme;
let wishDay;
let confettiTimer;

async function getJson(file) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);
  try {
    const response = await fetch('./' + file, { signal: controller.signal });
    if (!response.ok) throw new Error(file + ' ' + response.status);
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}

function showTheme(date) {
  if (!config) return;
  const localPreview = ['localhost', '127.0.0.1', '[::1]'].includes(window.location?.hostname);
  const previewDate = localPreview && new URLSearchParams(window.location.search).get('preview') === 'winter'
    ? new Date(2026, 11, 20)
    : date;
  const theme = seasonFor(config, previewDate);
  if (currentTheme === theme) return;
  currentTheme = theme;
  for (const name of ['background', 'ink', 'accent', 'paw', 'decor']) {
    document.documentElement.style.setProperty('--' + name, theme.colors[name]);
  }
  const preloader = theme.preloader ?? config.preloader;
  if (preloader) {
    for (const name of ['background', 'ink']) {
      document.documentElement.style.setProperty('--intro-' + name, preloader[name]);
    }
  }
  renderDecoration();
}

function renderDecoration() {
  const layer = element('decoration');
  layer.replaceChildren();

  const decoration = currentTheme?.decoration;
  if (reduced.matches || !decoration?.symbols.length) return;
  const count = Math.min(40, decoration.count);
  const particles = document.createDocumentFragment();
  for (let index = 0; index < count; index++) {
    const flake = document.createElement('span');
    flake.className = 'particle';
    flake.textContent = decoration.symbols[index % decoration.symbols.length];
    flake.style.setProperty('--x', (3 + 94 * (index + Math.random()) / count) + '%');
    flake.style.setProperty('--size', ((decoration.size ?? .45) + Math.random() * (decoration.sizeVariation ?? .45)) + 'rem');
    flake.style.setProperty('--particle-opacity', decoration.opacity ?? .26);
    flake.style.setProperty('--delay', (-Math.random() * 22) + 's');
    flake.style.setProperty('--duration', (11 + Math.random() * 9) + 's');
    flake.style.setProperty('--sway', (-24 + Math.random() * 48) + 'px');
    particles.append(flake);
  }
  layer.append(particles);
}

async function showScreen(id, focusId) {
  const old = activeScreen;
  const next = element(id);
  if (old.id === 'intro') document.body.classList.remove('loading');
  old.classList.remove('active');
  next.hidden = false;
  next.removeAttribute('aria-hidden');
  // Commit the initial state so the incoming screen can fade in.
  void next.offsetWidth;
  next.classList.add('active');
  activeScreen = next;
  if (focusId) element(focusId).focus({ preventScroll: true });
  old.setAttribute('aria-hidden', 'true');
  if (!reduced.matches) await wait(old.id === 'intro' ? introExitDuration : 240);
  old.hidden = true;
}

function loadWishes() {
  return getJson('wishes.json').then(data => {
    if (!Array.isArray(data) || !data.length ||
        data.some(wish => !wish?.id || typeof wish.text !== 'string' || !wish.text.trim()) ||
        new Set(data.map(wish => wish.id)).size !== data.length ||
        new Set(data.map(wish => wish.text.trim())).size !== data.length) {
      throw new Error('Некорректная база пожеланий');
    }
    wishes = data;
    return true;
  }).catch(() => false);
}

function updateWish(date) {
  const day = calendarDay(date);
  if (!wishes || wishDay === day) return;
  wishDay = day;
  const wish = dailyWish(wishes, date, visitor, storage);
  element('wish').textContent = wish?.text ?? 'Пока новых пожеланий нет';
  element('share').hidden = !wish;
  element('share-status').textContent = '';
  element('share-text').hidden = true;
}

async function revealWish(button) {
  if (button.getAttribute('aria-disabled') === 'true') return;
  button.setAttribute('aria-disabled', 'true');
  button.classList.add('pressed');
  const status = element('load-status');
  const loading = setTimeout(() => { status.textContent = 'Открываю пожелание…'; }, 450);
  const [loaded] = await Promise.all([wishRequest, wait(reduced.matches ? 0 : 150)]);
  clearTimeout(loading);
  status.textContent = '';
  if (!loaded) {
    if (activeScreen.id !== 'problem') await showScreen('problem', 'retry');
    else button.removeAttribute('aria-disabled');
    return;
  }

  const date = new Date();
  showTheme(date);
  updateWish(date);
  await showScreen('card', 'wish');
}

function celebrateShare() {
  if (reduced.matches) return;
  const layer = element('confetti');
  const pieces = document.createDocumentFragment();
  const stars = currentTheme?.confetti?.shape === 'star';
  const colors = currentTheme?.confetti?.colors ?? config?.confetti ?? ['#FF2674', '#FF6A00', '#FFCD00', '#00A956', '#00A7E8', '#7735FF'];

  for (let index = 0; index < 64; index++) {
    const piece = document.createElement('span');
    const angle = ((index + Math.random()) / 64 - .5) * Math.PI * .86;
    const distance = .57 + Math.random() * .52;
    const spread = Math.sin(angle) * distance * 76;
    const height = Math.cos(angle) * distance * 106;
    piece.className = 'confetti-piece';
    piece.style.setProperty('--piece-color', colors[index % colors.length]);
    piece.style.setProperty('--burst-delay', Math.random() * 95 + 'ms');
    piece.style.setProperty('--burst-time', 1050 + Math.random() * 650 + 'ms');
    piece.style.setProperty('--burst-x', spread + 'vw');
    piece.style.setProperty('--burst-y', -height + 'vh');
    piece.style.setProperty('--drop-y', (24 - height) + 'vh');
    piece.style.setProperty('--spin', (Math.random() < .5 ? -1 : 1) * (320 + Math.random() * 580) + 'deg');
    piece.style.setProperty('--depth', 1.2 + Math.random() * 2.2);
    piece.style.setProperty('--piece-width', 4 + Math.random() * 5 + 'px');
    piece.style.setProperty('--piece-height', 5 + Math.random() * 8 + 'px');
    if (stars) piece.classList.add('star');
    else if (index % 4 === 0) piece.classList.add('round');
    pieces.append(piece);
  }

  clearTimeout(confettiTimer);
  layer.replaceChildren(pieces);
  confettiTimer = setTimeout(() => layer.replaceChildren(), 2000);
}

async function shareWish() {
  const text = element('wish').textContent + '\n\n' + element('signature').textContent;
  const status = element('share-status');
  const manual = element('share-text');
  status.textContent = '';
  manual.hidden = true;

  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: 'Дай лапку', text });
      celebrateShare();
      return;
    } catch (error) {
      if (error.name === 'AbortError') return;
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    status.textContent = 'Пожелание скопировано';
  } catch {
    manual.value = text;
    manual.hidden = false;
    manual.focus();
    manual.select();
    status.textContent = 'Можно скопировать выделенный текст';
  }
}

function refreshDate() {
  if (document.hidden) return;
  const date = new Date();
  showTheme(date);
  if (activeScreen.id === 'card') updateWish(date);
}

function setIntroParallax(event) {
  if (reduced.matches) return;
  const intro = element('intro');
  const x = event.clientX / window.innerWidth - .5;
  const y = event.clientY / window.innerHeight - .5;
  intro.style.setProperty('--intro-x', x * 28 + 'px');
  intro.style.setProperty('--intro-y', y * 22 + 'px');
  intro.style.setProperty('--copy-x', x * -14 + 'px');
  intro.style.setProperty('--copy-y', y * -10 + 'px');
}

function init() {
  const intro = element('intro');
  intro.addEventListener('pointermove', setIntroParallax, { passive: true });
  intro.style.setProperty('--intro-duration', introDuration + 'ms');
  intro.style.setProperty('--intro-exit', reduced.matches ? '0ms' : introExitDuration + 'ms');
  const loaderTime = wait(introDuration);
  getJson('greetings.json').then(greetings => {
    if (activeScreen.id === 'intro' && greetings.length) {
      element('greeting').textContent = randomGreeting(greetings, storage);
    }
  }).catch(() => { /* Keep the greeting from the HTML. */ });
  getJson('themes.json').then(data => {
    config = data;
    showTheme(new Date());
  }).catch(() => { /* Keep the default palette. */ });
  wishRequest = loadWishes();
  element('paw-button').addEventListener('click', event => revealWish(event.currentTarget));
  element('retry').addEventListener('click', event => {
    wishRequest = loadWishes();
    revealWish(event.currentTarget);
  });
  element('share').addEventListener('click', shareWish);
  document.addEventListener('visibilitychange', refreshDate);
  window.addEventListener('pageshow', refreshDate);
  if (reduced.addEventListener) reduced.addEventListener('change', renderDecoration);
  else reduced.addListener(renderDecoration);
  setInterval(refreshDate, 15000);
  loaderTime.then(() => showScreen('invitation'));
}

init();
