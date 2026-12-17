import { expect, test } from '@playwright/test';

test.describe('Phase 1 Exit · WebGL2 Live Backend Smoke Gate', () => {
  test('boots live against gentactix-server, renders WebGL2 canvas, toggles view/skin/referee, sends command and steps +16s with zero errors', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const fieldAssetErrors: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });
    page.on('response', (res) => {
      if (res.url().includes('/assets/field/') && res.status() >= 400) {
        fieldAssetErrors.push(`${res.status()} ${res.url()}`);
      }
    });

    await page.goto('/');

    // 1. WebGL2 canvas alive inside Pixi stage host
    const canvas = page.locator('[data-testid="pixi-stage-host"] canvas').first();
    await expect(canvas).toBeVisible({ timeout: 15_000 });
    const box = await canvas.boundingBox();
    expect(box && box.width > 300 && box.height > 200).toBeTruthy();

    // 2. Live connection to Rust gentactix-server (D1-A)
    const badge = page.getByTestId('backend-mode-badge');
    await expect(badge).toHaveAttribute('data-backend-mode', 'http');
    await expect(badge).toHaveAttribute('data-backend-ok', 'true', { timeout: 10_000 });

    // 3. Toggle UI skin & tactical/field view (M)
    const skinBtn = page.getByTestId('ui-skin-toggle');
    const initialSkin = await skinBtn.getAttribute('data-ui-skin');
    await skinBtn.click();
    await expect(skinBtn).not.toHaveAttribute('data-ui-skin', initialSkin ?? '');

    const viewport = page.getByTestId('nine-layer-viewport');
    await expect(viewport).toHaveAttribute('data-map-view', 'field');
    await page.keyboard.press('KeyM');
    await expect(viewport).toHaveAttribute('data-map-view', 'tactical');
    await page.keyboard.press('KeyM');
    await expect(viewport).toHaveAttribute('data-map-view', 'field');

    // 4. Toggle D10 Referee God-View and back to Red strict I-field fog
    const obsBtn = page.getByTestId('observer-mode-toggle');
    await expect(obsBtn).toHaveAttribute('data-observer', 'red');
    await obsBtn.click();
    await expect(obsBtn).toHaveAttribute('data-observer', 'neutral');
    await obsBtn.click();
    await expect(obsBtn).toHaveAttribute('data-observer', 'red');

    // 5. Verify clean 1-soldier + 1-tank (0 enemies) sandbox state & submit move + fire commands
    const initState = await (await page.request.get('/api/state?team=red')).json();
    expect(initState.units?.length).toBe(2);
    expect(initState.units?.every((u: { team: string }) => u.team === 'red')).toBe(true);

    const cmdRes = await page.request.post('/api/command', {
      data: {
        kind: 'move_unit',
        unit_id: 1,
        waypoints: [{ x: 360, y: 384 }],
        stance: 'normal',
      },
    });
    expect(cmdRes.ok()).toBeTruthy();
    const cmdJson = await cmdRes.json();
    expect(cmdJson.accepted).toBe(true);

    const tankFireRes = await page.request.post('/api/command', {
      data: {
        kind: 'attack_pos',
        unit_id: 2,
        target: { x: 480, y: 384 },
      },
    });
    expect(tankFireRes.ok()).toBeTruthy();
    const tankFireJson = await tankFireRes.json();
    expect(tankFireJson.accepted).toBe(true);

    await page.getByTestId('clock-step-btn').click();
    await expect(page.getByTestId('clock-readout')).toContainText('T#1', { timeout: 10_000 });

    // 6. Phase 2B live checks: G/L overlay toggle, /api/fields/g & /api/fields/l, single-soldier micro-order, O1/Q1/F1.Z1 paperwork & legitimacy
    const overlayBtn = page.getByTestId('field-overlay-toggle');
    await expect(overlayBtn).toHaveAttribute('data-field-overlay', 'off');
    await overlayBtn.click();
    await expect(overlayBtn).toHaveAttribute('data-field-overlay', 'g');
    await overlayBtn.click();
    await expect(overlayBtn).toHaveAttribute('data-field-overlay', 'l');
    await overlayBtn.click();
    await expect(overlayBtn).toHaveAttribute('data-field-overlay', 'off');

    const gFieldRes = await page.request.get('/api/fields/g?team=red');
    expect(gFieldRes.ok()).toBeTruthy();
    const lFieldRes = await page.request.get('/api/fields/l?team=red');
    expect(lFieldRes.ok()).toBeTruthy();
    const lFieldJson = await lFieldRes.json();
    expect(Object.keys(lFieldJson.life_fields ?? {}).length).toBeGreaterThan(0);

    const stateRes = await page.request.get('/api/state?team=red');
    const stateJson = await stateRes.json();
    const firstRedSoldier = (stateJson.soldiers ?? []).find(
      (s: { team: string; alive: boolean }) => s.team === 'red' && s.alive,
    );
    expect(firstRedSoldier).toBeTruthy();
    const sOrderRes = await page.request.post('/api/command', {
      data: {
        kind: 'issue_soldier_order',
        soldier_id: firstRedSoldier.id,
        order: {
          kind: 'move',
          waypoints: [{ x: firstRedSoldier.pos.x + 12, y: firstRedSoldier.pos.y }],
          stance: 'cautious',
        },
      },
    });
    expect(sOrderRes.ok()).toBeTruthy();
    expect((await sOrderRes.json()).accepted).toBe(true);

    const slipRes = await page.request.post('/api/slips', {
      data: {
        slip_id: 'e2e-slip-01',
        family: 'O1',
        title: '哨卡临检凭单',
        status: 'stamped',
        issuer_unit_id: 1,
        created_tick: 1,
        fields: {},
      },
    });
    expect(slipRes.ok()).toBeTruthy();

    const decreeRes = await page.request.put('/api/decrees', {
      data: {
        decrees: [
          {
            decree_id: 'e2e-dec-1',
            code: 'F1-Z1-CURFEW',
            title: '战地宵禁令',
            effective_tick: 0,
            active: true,
            clauses: ['严查无证越界'],
            enforcement_rules: { enforce_command_radius: true },
          },
        ],
      },
    });
    expect(decreeRes.ok()).toBeTruthy();

    const settleRes = await page.request.post('/api/confrontation/settle', {
      data: {
        confrontation_id: 'e2e-q2-01',
        stage: 'Q2',
        inspector_unit_id: 1,
        subject_id: 'courier-01',
        declared_action: 'detain',
        evidence_slip_ids: ['e2e-slip-01'],
        decree_refs: ['F1-Z1-CURFEW'],
        disciplinary_record_ids: [],
      },
    });
    expect(settleRes.ok()).toBeTruthy();
    const settleJson = await settleRes.json();
    expect(settleJson.verdict).toBe('detained');
    expect(settleJson.legitimacy_delta).toBeGreaterThan(0);

    // 7. Phase 2C live checks: R-family 5m gate telemetry & Save/Load UI with bit-exact SHA-256 verification
    const state2c = await (await page.request.get('/api/state?team=red')).json();
    const firstRed2c = (state2c.soldiers ?? []).find(
      (s: { team: string; alive: boolean }) => s.team === 'red' && s.alive,
    );
    expect(firstRed2c?.subordination).toBe('direct_subordinate');
    expect(typeof firstRed2c?.i_field_level).toBe('number');
    expect(typeof firstRed2c?.within_5m_gate).toBe('boolean');

    await page.getByTestId('save-load-toggle').click();
    await expect(page.getByTestId('save-load-modal')).toBeVisible();
    await page.getByTestId('btn-world-save').click();
    await expect(page.getByTestId('save-load-verify-banner')).toContainText('存档成功', { timeout: 10_000 });
    await page.getByRole('button', { name: '读档验真' }).first().click();
    await expect(page.getByTestId('save-load-verify-banner')).toHaveAttribute('data-hash-verified', 'true', {
      timeout: 10_000,
    });
    await page.getByTestId('save-load-close').click();

    // 8. Phase 3 live checks: HD field assets HTTP 200 (zero 404), collapsible hotkey guide, non-blocking mission brief
    for (const assetPath of [
      '/assets/field/vehicles/pz4g_hd_1024/veh_pz4g_hd_ost_hull.png',
      '/assets/field/soldiers/ger_1943_hd_256/en_stand_aim_k98_256.png',
      '/assets/field/vfx/fx_muzzle_blast_cone_8x8.png',
    ]) {
      const aRes = await page.request.get(assetPath);
      expect(aRes.status(), `HD asset ${assetPath}`).toBe(200);
    }

    await page.getByTestId('hotkey-guide-toggle').click();
    await expect(page.getByTestId('hotkey-guide-card')).toBeVisible();
    await page.getByTestId('hotkey-guide-toggle').click();
    await expect(page.getByTestId('hotkey-guide-card')).toBeHidden();

    await page.getByTestId('mission-brief-toggle').click();
    await expect(page.getByTestId('mission-brief-modal')).toBeVisible();
    await page.getByTestId('mission-brief-close').click();
    await expect(page.getByTestId('mission-brief-modal')).toBeHidden();

    // 9. Zero HD asset 404s, zero console errors & zero uncaught pageerrors
    expect(fieldAssetErrors, `HD asset errors: ${fieldAssetErrors.join('; ')}`).toEqual([]);
    expect(consoleErrors, `Console errors: ${consoleErrors.join('; ')}`).toEqual([]);
    expect(pageErrors, `Page errors: ${pageErrors.join('; ')}`).toEqual([]);
  });
});
