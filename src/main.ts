import './styles.css';
import { registerSW } from 'virtual:pwa-register';
import { loadCnn } from './recognizer/cnn';
import { boot, profile, state } from './state';
import { health } from './store/db';
import { flushQueue } from './store/scores';
import { h, nav } from './ui';
import { homeScreen } from './screens/home';
import { levelsScreen } from './screens/levels';
import { playScreen } from './screens/play';
import { calibrateScreen } from './screens/calibrate';
import { boardScreen } from './screens/leaderboard';
import { profilesScreen } from './screens/profiles';
import { settingsScreen } from './screens/settings';

export type Screen = (root: HTMLElement, args: string[]) => void | (() => void);

const routes: Record<string, Screen> = {
  '': homeScreen,
  cat: levelsScreen,
  play: playScreen,
  calibrate: calibrateScreen,
  board: boardScreen,
  profiles: profilesScreen,
  settings: settingsScreen,
};

const app = document.getElementById('app')!;
let cleanup: void | (() => void);

function route() {
  const [name = '', ...args] = location.hash.replace(/^#\/?/, '').split('/');
  if (!profile() && name !== 'profiles') return nav('#/profiles');
  cleanup?.();
  const screen = routes[name] ?? homeScreen;
  const root = document.createElement('section');
  root.className = `screen screen-${name || 'home'}`;
  app.replaceChildren(root);
  cleanup = screen(root, args.map(decodeURIComponent));
  window.scrollTo(0, 0);
}

const reload = () => location.reload();

/** Full-page notice with actions: used when startup stalls or saved data can't be reached. */
function recovery(title: string, body: string, ...actions: HTMLElement[]) {
  app.replaceChildren(
    h(
      'section.screen',
      null,
      h(
        'div.calib-intro',
        { style: { marginTop: '16vh' } },
        h('h2', null, title),
        h('p', null, body),
        h('div.sheet-actions', { style: { justifyContent: 'center' } }, ...actions),
      ),
    ),
  );
}

let banner: HTMLElement | null = null;
function degradedBanner() {
  if (banner) return;
  banner = h(
    'div.toast',
    { style: { display: 'flex', gap: '12px', alignItems: 'center', maxWidth: 'calc(100vw - 32px)' }, role: 'alert' },
    h('span', null, "Can't reach saved data. Progress won't be kept."),
    h('button', { style: { fontWeight: '700', textDecoration: 'underline' }, onclick: reload }, 'Reload'),
  );
  document.body.append(banner);
}
health.onDegraded = degradedBanner;

function go() {
  window.addEventListener('hashchange', route);
  window.addEventListener('online', flushQueue);
  route();
  flushQueue();
}

/**
 * First-start loading screen. It only appears if loading takes longer than a blink (so fast loads
 * don't flash it), shows real progress per step, and offers a Reload if things stall.
 */
function startupScreen() {
  const bar = h('i', { style: { width: '4%' } });
  const steps = {
    data: h('li', null, 'Opening your saved data'),
    model: h('li', null, 'Loading the handwriting model'),
  };
  const slow = h('p.muted', { style: { minHeight: '1.5em', fontSize: '14px' } });
  const el = h(
    'section.screen',
    null,
    h(
      'div.calib-intro',
      { style: { marginTop: '18vh' } },
      h('h1.brand', null, 'Swift', h('span', null, 'Math')),
      h('div.bar', { style: { margin: '28px auto 18px', maxWidth: '280px', height: '6px' }, role: 'progressbar', 'aria-label': 'Loading' }, bar),
      h('ul.steps', null, steps.data, steps.model),
      slow,
    ),
  );
  let shown = false, dataDone = false, modelFrac = 0;
  const paint = () => {
    bar.style.width = `${Math.max(4, ((dataDone ? 0.25 : 0) + 0.75 * modelFrac) * 100)}%`;
    steps.data.className = dataDone ? 'done' : 'active';
    steps.model.className = modelFrac >= 1 ? 'done' : dataDone ? 'active' : '';
    steps.model.textContent = `Loading the handwriting model${modelFrac > 0 && modelFrac < 1 ? ` ${Math.round(modelFrac * 100)}%` : ''}`;
  };
  const show = setTimeout(() => {
    shown = true;
    paint();
    app.replaceChildren(el);
  }, 400);
  const slowTimer = setTimeout(() => {
    slow.replaceChildren('Taking longer than usual. ', h('button', { style: { textDecoration: 'underline', fontWeight: '600' }, onclick: reload }, 'Reload'));
  }, 6000);
  return {
    data: () => {
      dataDone = true;
      if (shown) paint();
    },
    model: (f: number) => {
      modelFrac = f;
      if (shown) paint();
    },
    done: () => {
      clearTimeout(show);
      clearTimeout(slowTimer);
    },
  };
}

const splash = startupScreen();
const storage = boot()
  .catch(() => {
    /* storage failures degrade to memory inside db.ts; anything else still shouldn't blank the page */
  })
  .then(splash.data);
const model = loadCnn(splash.model).then(
  () => true,
  () => false,
);

Promise.all([storage, model]).then(([, modelOk]) => {
  splash.done();
  if (health.degraded && !state.profiles.length) {
    // Storage is down and nothing loaded: don't show "who is playing?" as if their data was wiped.
    degradedBanner();
    return recovery(
      "Can't load your saved progress",
      'Your data is still on this device, but the browser is not letting the app read it right now. Reloading usually fixes it.',
      h('button.btn.primary', { onclick: reload }, 'Reload'),
      h('button.btn', { onclick: go }, 'Continue without saving'),
    );
  }
  if (!modelOk) {
    return recovery(
      "Couldn't load the handwriting model",
      'It is needed to read your answers. Check your connection and try again.',
      h('button.btn.primary', { onclick: reload }, 'Try again'),
    );
  }
  go();
});

registerSW({ immediate: true });
