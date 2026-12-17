import { expect, test } from '@playwright/test';

test.describe('Phase 4 · Full-Loop E2E Regression & WebGL2 Performance Gate', () => {
  test('verifies 4-family UI (F1/O1/O1A/M/A1/Q1), D9 continuous 16s async playback, tactical plan signing, WebGL2 RAF stability, and end-game debrief modal', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const fieldAssetErrors: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });
    page.on('response', (res) => {
      if (res.url().includes('/assets/field/') && res.status() >= 400) {
        fieldAssetErrors.push(`${res.status()} ${res.url()}`);
      }
    });

    // Save initial world snapshot so we can always restore clean T#0 after testing victory debrief
    const initialSaveRes = await page.request.get('/api/world/save');
    expect(initialSaveRes.ok()).toBeTruthy();
    const initialWorldJson = await initialSaveRes.text();

    try {
      await page.goto('/');

      // 1. Live backend + WebGL2 canvas ready
      await expect(page.locator('[data-testid="pixi-stage-host"] canvas').first()).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId('backend-mode-badge')).toHaveAttribute('data-backend-ok', 'true', {
        timeout: 10_000,
      });

      // 2. Four-family core interactive shells:
      //    F1 wood shutter present in field view
      await expect(page.getByTestId('f1-wood-shutter')).toBeVisible();

      //    O1A wallet toggle open & close
      await page.getByTestId('o1a-wallet-toggle').click();
      await expect(page.getByTestId('o1a-wallet-body')).toBeVisible();

      //    O1 clipboard toggle via KeyA
      await page.keyboard.press('KeyA');
      await expect(page.getByTestId('right-drawer')).toBeVisible();
      await page.keyboard.press('KeyA');

      //    M tactical view & A1 wave coordination book via KeyM
      await page.keyboard.press('KeyM');
      await expect(page.getByTestId('nine-layer-viewport')).toHaveAttribute('data-map-view', 'tactical');
      await expect(page.getByTestId('a1-shutter-clip')).toBeVisible();
      await page.keyboard.press('KeyM');
      await expect(page.getByTestId('nine-layer-viewport')).toHaveAttribute('data-map-view', 'field');

      //    Q1 inspection confrontation via KeyP -> sign & archive receipt cleanly
      await page.keyboard.press('KeyP');
      await expect(page.getByTestId('q-sign-btn')).toBeVisible();
      await page.getByTestId('q-sign-btn').click();
      await expect(page.getByTestId('q-measure-receipt')).toBeVisible({ timeout: 10_000 });
      await page.getByTestId('q-receipt-clip-btn').click();
      await expect(page.getByTestId('q-measure-receipt')).toBeHidden();

      // 3. Submit tactical plan & wave signature + direct fire / mortar combat orders
      const planRes = await page.request.put('/api/tactical-plan', {
        data: {
          waves: [
            {
              id: 'wave-p4-1',
              index: 1,
              startTimeText: '00:00',
              endTimeText: '01:00',
              locked: false,
            },
          ],
          graphics: [
            {
              id: 'e2e-p4-g1',
              color: 'blue',
              geometry: {
                kind: 'line',
                start: { x: 240, y: 312 },
                end: { x: 344, y: 320 },
              },
              dashGap: 0,
              unitId: 2,
              waveId: 'wave-p4-1',
              orderInCell: 0,
              startTimeText: '00:00',
              endTimeText: '01:00',
              locked: false,
            },
          ],
          promotedCommands: [],
          smudges: [],
          focusedWaveId: 'all',
          masterStartTimeText: '00:00',
          masterEndTimeText: '01:00',
          nextGraphicSeq: 2,
          nextWaveSeq: 2,
          nextSmudgeSeq: 1,
          nextCommandSeq: 1,
        },
      });
      expect(planRes.ok(), `PUT /api/tactical-plan -> ${planRes.status()}`).toBeTruthy();

      const signRes = await page.request.post('/api/tactical-plan/sign', {
        data: {
          waveId: 'wave-p4-1',
          signer: 'E2E 指挥员',
          team: 'red',
          hq_unit_id: 1,
          delay_ticks: 0,
        },
      });
      expect(signRes.ok(), `POST /api/tactical-plan/sign -> ${signRes.status()}`).toBeTruthy();

      // Trigger tank fire & single-soldier move so HD entities, DirectCone & WorldSpaceVfxPool activate
      for (const cmd of [
        { kind: 'attack_pos', unit_id: 2, target: { x: 520, y: 384 } },
        { kind: 'move_unit', unit_id: 1, waypoints: [{ x: 368, y: 384 }], stance: 'normal' },
      ]) {
        const r = await page.request.post('/api/command', { data: cmd });
        expect(r.ok()).toBeTruthy();
      }

      // 4. D9 16s Pseudo-Real-Time Continuous Async Playback (4x speed -> Play -> advances >= T#1 -> Pause)
      const speedBtn = page.getByTestId('clock-speed-btn');
      await speedBtn.click(); // 2x
      await speedBtn.click(); // 4x
      await expect(speedBtn).toContainText('4×');

      const playBtn = page.getByTestId('clock-play-toggle');
      await playBtn.click();
      await expect(playBtn).toContainText('暂停');

      // Measure real RAF animation frame delivery while 4x WebGL2 combat playback runs
      const perf = await page.evaluate(async () => {
        const frames: number[] = [];
        const start = performance.now();
        await new Promise<void>((resolve) => {
          const step = (now: number) => {
            frames.push(now);
            if (now - start >= 1800) {
              resolve();
              return;
            }
            requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
        });
        const elapsedSec = (frames[frames.length - 1]! - frames[0]!) / 1000;
        const fps = elapsedSec > 0 ? (frames.length - 1) / elapsedSec : 0;
        const memMb =
          typeof (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize === 'number'
            ? (performance as unknown as { memory: { usedJSHeapSize: number } }).memory.usedJSHeapSize / (1024 * 1024)
            : null;
        return { frameCount: frames.length, fps: Math.round(fps * 10) / 10, memMb };
      });
      expect(perf.frameCount).toBeGreaterThan(15);
      expect(perf.fps).toBeGreaterThan(8);

      // Verify D9 continuous async playback automatically advanced at least 1 tick
      await expect(page.getByTestId('clock-readout')).not.toContainText('T#0 · 0.0s', { timeout: 10_000 });
      await playBtn.click(); // Pause cleanly
      await expect(playBtn).toContainText('推演');

      // 5. End-game Battle Debrief Modal (real backend victory outcome -> modal auto-opens -> continue)
      const winScenarioRes = await page.request.post('/api/world/scenario', {
        data: {
          name: 'e2e_phase4_victory_check',
          epoch_seconds: 1700000000,
          night: false,
          meta: {
            scenario_title: 'Phase 4 终局结算验真想定',
            theater_label: '验真战区',
            sheet_subtitle: '终局结算',
            hold_ticks_required: 1,
            max_ticks: 10,
          },
          terrain: {
            kind: 'inline_grid',
            rows: 16,
            cols: 16,
            elevation_m: Array(16 * 16).fill(0.0),
            cells: Array(16 * 16).fill('plain'),
          },
          platoons: [
            { id: 1, name: '1. Zug', team: 'red', hq_unit_id: 1 },
            { id: 2, name: 'OpFor', team: 'blue', hq_unit_id: 2 },
          ],
          units: [
            {
              callsign: '排部 HQ',
              team: 'red',
              platoon_id: 1,
              role: 'platoon_hq',
              mobility: 'foot',
              pos: { x: 64.0, y: 64.0 },
              facing_deg: 0.0,
              men: 6,
              hp: 100.0,
              armor_mm: 0.0,
              weapon_id: 'wpn_kar98k',
              ammo_id: 'ammo_792x57_ss',
              ammo_rounds: 240,
              smoke_grenades: 2,
              base_speed_mps: 1.6,
              vision_m: 420.0,
              base_radio_range_m: 800.0,
            },
            {
              callsign: 'OpFor-1',
              team: 'blue',
              platoon_id: 2,
              role: 'infantry_squad',
              mobility: 'foot',
              pos: { x: 112.0, y: 112.0 },
              facing_deg: 180.0,
              men: 4,
              hp: 100.0,
              armor_mm: 0.0,
              weapon_id: 'wpn_kar98k',
              ammo_id: 'ammo_792x57_ss',
              ammo_rounds: 120,
              smoke_grenades: 0,
              base_speed_mps: 1.6,
              vision_m: 320.0,
              base_radio_range_m: 600.0,
            },
          ],
          objectives: [
            {
              id: 'obj-1',
              name: '核心渡口',
              center: { x: 64.0, y: 64.0 },
              radius_m: 32.0,
              owner: 'red',
            },
          ],
        },
      });
      expect(winScenarioRes.ok(), `POST /api/world/scenario -> ${winScenarioRes.status()}`).toBeTruthy();

      // Advance 1 authoritative tick on the victory scenario so backend settles outcome === 'red_victory'
      const winStepRes = await page.request.post('/api/clock/step', {
        data: { ticks: 1, observer_team: 'red' },
      });
      expect(winStepRes.ok()).toBeTruthy();
      const winState = await (await page.request.get('/api/state?team=red')).json();
      expect(winState.mission_status?.outcome).toBe('red_victory');

      // Reload UI against the settled victory world -> end-game debrief modal opens automatically
      await page.reload();
      await expect(page.getByTestId('backend-mode-badge')).toHaveAttribute('data-backend-ok', 'true', {
        timeout: 10_000,
      });
      await expect(page.getByTestId('mission-debrief-modal')).toBeVisible({ timeout: 10_000 });
      await expect(page.getByTestId('mission-debrief-modal')).toContainText('红方胜利');
      await expect(page.getByTestId('mission-debrief-modal')).toContainText('合法性评级');
      await page.getByTestId('debrief-continue-btn').click();
      await expect(page.getByTestId('mission-debrief-modal')).toBeHidden();

      // 6. Zero HD asset 404s, zero console errors, zero uncaught pageerrors
      expect(fieldAssetErrors, `HD asset errors: ${fieldAssetErrors.join('; ')}`).toEqual([]);
      expect(consoleErrors, `Console errors: ${consoleErrors.join('; ')}`).toEqual([]);
      expect(pageErrors, `Page errors: ${pageErrors.join('; ')}`).toEqual([]);
    } finally {
      // Always restore original T#0 1943 platoon skirmish world on gentactix-server
      await page.request.post('/api/world/load', {
        headers: { 'content-type': 'application/json' },
        data: initialWorldJson,
      });
    }
  });
});
