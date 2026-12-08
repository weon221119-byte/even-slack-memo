/**
 * Node test for the 5s silence rule behind v0.1.2 (no device needed).
 *
 *   sh test/run.sh
 *
 * Bundled with esbuild, see test/run.sh.
 */

import { IDLE_MS, SILENCE_MS, SilenceAutoSend, type TimerApi } from '../src/autoflow';
import { buildDisplayContent } from '../src/glasses';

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

/** Timer stand-in that records what is pending, for the deterministic checks. */
function fakeTimers(): TimerApi & { pending: number; count: number; fireAll: () => void } {
  let next = 1;
  const live = new Map<number, () => void>();
  const api = {
    pending: 0,
    count: 0,
    set(fn: () => void, _ms: number): number {
      const id = next++;
      live.set(id, fn);
      api.pending = live.size;
      api.count += 1;
      return id;
    },
    clear(id: number): void {
      live.delete(id);
      api.pending = live.size;
    },
    fireAll(): void {
      const fns = Array.from(live.values());
      live.clear();
      api.pending = 0;
      for (const fn of fns) fn();
    },
  };
  return api;
}

async function main(): Promise<void> {
  console.log('silence auto-send');

  check('the rule is 5 seconds', SILENCE_MS === 5000);
  check('idle timeout is longer than the quiet window', IDLE_MS > SILENCE_MS);

  /* ---- 1. speech, then 5s quiet → send ---- */
  {
    let sent = 0;
    let idled = 0;
    const flow = new SilenceAutoSend({
      silenceMs: 40,
      idleMs: 0,
      onSilence: () => {
        sent += 1;
      },
      onIdle: () => {
        idled += 1;
      },
    });

    flow.arm();
    check('arm waits for the first word', flow.state === 'waiting');
    flow.noteSpeech();
    check('a result opens the quiet window', flow.state === 'speaking' && flow.hasSpeech);
    await sleep(15);
    check('nothing is sent before the window ends', sent === 0);

    flow.noteSpeech();
    await sleep(15);
    check('more speech restarts the window', sent === 0);

    await sleep(60);
    check('quiet for 5s sends once', sent === 1, `sent=${sent}`);
    check('no idle callback after speech', idled === 0);
    check('flow returns to idle', flow.state === 'idle');

    // Late results from a recognition session must not start a second send.
    flow.noteSpeech();
    await sleep(60);
    check('late result does not send again', sent === 1, `sent=${sent}`);
    check('cancel is safe when idle', flow.pending === false);
    flow.dispose();
  }

  /* ---- 2. no speech at all → idle timeout, no send ---- */
  {
    let sent = 0;
    let idled = 0;
    const flow = new SilenceAutoSend({
      silenceMs: 40,
      idleMs: 30,
      onSilence: () => {
        sent += 1;
      },
      onIdle: () => {
        idled += 1;
      },
    });

    flow.arm();
    await sleep(60);
    check('no speech closes the mic once', idled === 1, `idle=${idled}`);
    check('no speech never sends', sent === 0, `sent=${sent}`);

    flow.arm();
    flow.noteSpeech();
    await sleep(60);
    check('speech after arming beats the idle timeout', idled === 1 && sent === 1);
    flow.dispose();
  }

  /* ---- 3. cancel stops a pending send ---- */
  {
    let sent = 0;
    const timers = fakeTimers();
    const flow = new SilenceAutoSend({
      silenceMs: 30,
      idleMs: 0,
      onSilence: () => {
        sent += 1;
      },
      timers,
    });

    flow.arm();
    flow.noteSpeech();
    flow.cancel();
    await sleep(60);
    check('cancel before the deadline never sends', sent === 0, `sent=${sent}`);
    check('cancel clears the pending timer', flow.pending === false);
    flow.dispose();
  }

  /* ---- 4. deterministic firing through the injected timers ---- */
  {
    let sent = 0;
    const timers = fakeTimers();
    const flow = new SilenceAutoSend({
      silenceMs: 5000,
      idleMs: 0,
      onSilence: () => {
        sent += 1;
      },
      timers,
    });

    flow.arm();
    flow.noteSpeech();
    check('one timer pending while speaking', timers.pending === 1);
    timers.fireAll();
    check('the pending timer is the send timer', sent === 1);
    flow.dispose();
  }

  /* ---- 5. what the glasses actually show ---- */
  {
    const listening = buildDisplayContent({
      hookReady: true,
      status: 'Listening...',
      hint: '말이 끝나고 5초 조용하면 전송',
      memo: '',
    });
    check('listening is on the glasses', listening.includes('Listening...'), listening);
    check('hook state is on the glasses', listening.includes('hook: SET'));

    const sent = buildDisplayContent({
      hookReady: true,
      status: 'SENT 01:23',
      hint: '5초 뒤 화면이 꺼집니다',
      memo: '테스트 메모',
    });
    check('sent confirmation says SENT', sent.includes('SENT 01:23'), sent);
    check('memo preview is prefixed', sent.includes('> 테스트 메모'));

    const blocked = buildDisplayContent({
      hookReady: true,
      status: 'MIC BLOCKED',
      hint: 'Even 앱 WebView 차단 · 폰에서 입력',
      memo: '',
    });
    check('a blocked mic is explained on the glasses', blocked.includes('MIC BLOCKED'));
  }

  console.log(failures === 0 ? '\nall checks passed' : `\n${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
