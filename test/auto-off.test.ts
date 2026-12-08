/**
 * Node test for the glasses auto-off behaviour (no device needed).
 *
 *   node --experimental-strip-types test/auto-off.test.ts   (after esbuild bundling)
 *
 * Bundled with esbuild against test/fake-sdk.ts, see test/run.sh.
 */

import {
  AUTO_OFF_MS,
  cancelAutoOff,
  connectGlasses,
  isAutoOffPending,
  onGlassesTap,
  renderGlasses,
  scheduleAutoOff,
  type GlassesView,
} from '../src/glasses';
import { calls, fireGlassesEvent, OsEventTypeList, resetCalls } from './fake-sdk';

const view: GlassesView = { hookReady: true, status: 'Sent 01:23 (5s auto-off)', memo: '테스트' };

let failures = 0;

function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    console.log(`  ok   ${name}`);
  } else {
    failures += 1;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function main(): Promise<void> {
  console.log('glasses auto-off');

  const session = await connectGlasses(1000);
  check('bridge connects', session !== null);

  // The confirmation screen is drawn, then the timer is armed.
  check('first render creates the page', await renderGlasses(view));
  check('page create called once', calls.create === 1, `create=${calls.create}`);
  check('auto-off arms', scheduleAutoOff(60));
  check('pending while armed', isAutoOffPending());
  await sleep(120);
  check('shut down after the delay', calls.shutDown.length === 1, `shutDown=${JSON.stringify(calls.shutDown)}`);
  check('silent exit mode 0', calls.shutDown[0] === 0, `mode=${calls.shutDown[0]}`);
  check('timer no longer pending', !isAutoOffPending());

  // Once closed, the next memo must recreate the page container.
  resetCalls();
  check('render after auto-off reports success', await renderGlasses({ ...view, status: 'Sent 01:24 (5s auto-off)' }));
  check('page re-created', calls.create === 1, `create=${calls.create}`);
  check('no upgrade on a fresh page', calls.upgrade === 0, `upgrade=${calls.upgrade}`);

  // A new memo cancels the pending timer, so an old screen is never cut off.
  resetCalls();
  check('auto-off re-arms', scheduleAutoOff(60));
  cancelAutoOff();
  check('cancel clears pending', !isAutoOffPending());
  await sleep(120);
  check('no shut down after cancel', calls.shutDown.length === 0, `shutDown=${JSON.stringify(calls.shutDown)}`);

  // Waiting is not enough for a screen that was already open: the tap handler
  // re-draws and re-arms, and the double tap still closes with the prompt.
  resetCalls();
  let taps = 0;
  onGlassesTap(() => {
    taps += 1;
  });
  fireGlassesEvent(OsEventTypeList.CLICK_EVENT);
  check('single tap calls the handler', taps === 1, `taps=${taps}`);
  check('auto-off stays armed after a tap timer', scheduleAutoOff(AUTO_OFF_MS));
  fireGlassesEvent(OsEventTypeList.DOUBLE_CLICK_EVENT);
  await sleep(20);
  check('double tap shuts down with mode 1', calls.shutDown.length === 1 && calls.shutDown[0] === 1, `shutDown=${JSON.stringify(calls.shutDown)}`);
  check('double tap cancels the pending auto-off', !isAutoOffPending());
  await sleep(80);
  check('no second shut down from the cancelled timer', calls.shutDown.length === 1, `shutDown=${JSON.stringify(calls.shutDown)}`);

  console.log(failures === 0 ? '\nall checks passed' : `\n${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
