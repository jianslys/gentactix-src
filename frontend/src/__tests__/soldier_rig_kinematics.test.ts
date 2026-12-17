import { describe, expect, it } from 'vitest';
import type { BackendCadenceSegment, ObservedSoldier, UnitKeyframe } from '../engine/types';
import {
  SOLDIER_GAIT_MODES,
  evalGaitFoot,
  sampleSoldierKinematics,
  solveSoldierRigFrame,
} from '../render/pixiSoldierKinematics';

function makeSoldier(overrides: Partial<ObservedSoldier> = {}): ObservedSoldier {
  return {
    id: 101,
    callsign: 'Rifleman-1',
    team: 'red',
    squadId: 10,
    lFieldId: 1,
    pos: { x: 10, y: 20 },
    facingDeg: 0,
    posture: 'active',
    alive: true,
    visTier: 'full',
    weaponId: 'wpn_kar98k',
    orderKind: 'hold',
    ...overrides,
  };
}

describe('pixiSoldierKinematics — Lab-to-Sandbox 8-layer modular rig', () => {
  it('defaults idle standing soldier to stand_idle rather than auto-aiming, and switches to stand_aim + recoil on fire', () => {
    const s = makeSoldier();
    const idleMotion = sampleSoldierKinematics(s, undefined, undefined, 1000);
    const idleFrame = solveSoldierRigFrame(s, undefined, idleMotion, 1000, -1);
    expect(idleFrame.pose.torso).toBe('torso_stand');
    expect(idleFrame.pose.lArmSpr).toBe('arm_rest');
    expect(idleFrame.pose.prop).toBe('wpn_kar98k');
    expect(idleFrame.rec.wpnDx).toBe(0);

    const fireFrame = solveSoldierRigFrame(s, undefined, idleMotion, 1000, 20);
    expect(fireFrame.pose.lArmSpr).toBe('arm_forward_bent');
    expect(fireFrame.pose.rArmSpr).toBe('arm_raise_alt');
    expect(fireFrame.rec.wpnDx).toBeLessThan(-0.5);
  });

  it('locks zero-slide gait distance on walk and sprint and applies Scheme B walk vs Scheme A sprint arms', () => {
    const s = makeSoldier({ id: 0 });
    // Normal walk at 1.40 m/s for 2.0s -> dist = 2.80m
    const walkKfs: UnitKeyframe[] = [
      { ms: 0, pos: { x: 10, y: 20 }, workProgress: 0 },
      { ms: 2000, pos: { x: 12.8, y: 20 }, workProgress: 0 },
    ];
    const walkSegs: BackendCadenceSegment[] = [
      { start_ms: 0, end_ms: 2000, phase: 'move', pose_from: 'stand', pose_to: 'stand', speed_mps: 1.4 },
    ];
    const walkMotion = sampleSoldierKinematics(s, walkKfs, walkSegs, 2000);
    expect(walkMotion.moving).toBe(true);
    expect(walkMotion.sprinting).toBe(false);
    expect(walkMotion.distM).toBeCloseTo(2.8, 3);
    expect(walkMotion.gaitCycle01).toBeCloseTo((2.8 / SOLDIER_GAIT_MODES.walk.cycleM) % 1, 3);

    const walkFrame = solveSoldierRigFrame(s, walkSegs, walkMotion, 2000, -1);
    expect(walkFrame.kinWalkL).not.toBeNull();
    expect(walkFrame.kinWalkR).not.toBeNull();
    // Scheme B: left arm walk swing Z3, right arm Z5 carrying Kar98k at right flank
    expect(walkFrame.armSwingL?.slot).toBe('Z3');
    expect(walkFrame.armSwingR?.slot).toBe('Z5');
    expect(walkFrame.pose.propY).toBeGreaterThan(18);

    // Sprint at 3.45 m/s for 2.0s -> dist = 6.90m
    const sprintKfs: UnitKeyframe[] = [
      { ms: 0, pos: { x: 10, y: 20 }, workProgress: 0 },
      { ms: 2000, pos: { x: 16.9, y: 20 }, workProgress: 0 },
    ];
    const sprintSegs: BackendCadenceSegment[] = [
      { start_ms: 0, end_ms: 2000, phase: 'move', pose_from: 'stand', pose_to: 'stand', speed_mps: 3.45 },
    ];
    const sprintMotion = sampleSoldierKinematics(s, sprintKfs, sprintSegs, 2000);
    expect(sprintMotion.sprinting).toBe(true);
    const sprintFrame = solveSoldierRigFrame(s, sprintSegs, sprintMotion, 2000, -1);
    // Scheme A: left arm bent-elbow Z5 pump, right arm arm_chest FK-bound Kar98k
    expect(sprintFrame.armSwingL?.slot).toBe('Z5');
    expect(sprintFrame.armSwingR).toBeNull();
    expect(sprintFrame.pose.rArmSpr).toBe('arm_chest');
  });

  it('cycles leg_short_f <-> leg_kneel_r with sprint bent-elbow arms during crouch movement', () => {
    const s = makeSoldier({ posture: 'pinned' });
    const kfs: UnitKeyframe[] = [
      { ms: 0, pos: { x: 0, y: 0 }, workProgress: 0 },
      { ms: 2000, pos: { x: 1.9, y: 0 }, workProgress: 0 },
    ];
    const segs: BackendCadenceSegment[] = [
      { start_ms: 0, end_ms: 2000, phase: 'move', pose_from: 'crouch', pose_to: 'crouch', speed_mps: 0.95 },
    ];
    const motion = sampleSoldierKinematics(s, kfs, segs, 1000);
    const frame = solveSoldierRigFrame(s, segs, motion, 1000, -1);
    expect(frame.pose.torso).toBe('torso_crouch');
    expect(frame.legBlendL?.a).toBe('leg_short_f');
    expect(frame.legBlendL?.b).toBe('leg_kneel_r');
    expect(frame.legBlendR?.a).toBe('leg_short_f');
    expect(frame.legBlendR?.b).toBe('leg_kneel_r');
    expect(frame.armSwingL?.slot).toBe('Z5');
    expect(frame.pose.rArmSpr).toBe('arm_chest');
  });

  it('blends transition_pose smoothly and displays 7-frame slung Kar98k during operate & stow_weapon', () => {
    const s = makeSoldier();
    const transSegs: BackendCadenceSegment[] = [
      { start_ms: 0, end_ms: 1000, phase: 'transition_pose', pose_from: 'prone', pose_to: 'crouch' },
    ];
    const mMid = sampleSoldierKinematics(s, undefined, transSegs, 500);
    const fMid = solveSoldierRigFrame(s, transSegs, mMid, 500, -1);
    expect(fMid.pose.headX).toBeGreaterThan(13);
    expect(fMid.pose.headX).toBeLessThan(33);

    const opSegs: BackendCadenceSegment[] = [
      { start_ms: 0, end_ms: 2000, phase: 'operate' },
    ];
    const mOp = sampleSoldierKinematics(s, undefined, opSegs, 800);
    const fOp = solveSoldierRigFrame(s, opSegs, mOp, 800, -1);
    expect(fOp.pose.prop).toBe('prop_medkit');
    expect(fOp.slungKar98kFrame).not.toBeNull();
    expect(fOp.slungKar98kFrame!).toBeGreaterThanOrEqual(0);
    expect(fOp.slungKar98kFrame!).toBeLessThanOrEqual(6);

    const stowSegs: BackendCadenceSegment[] = [
      { start_ms: 0, end_ms: 600, phase: 'stow_weapon', pose_from: 'stand' },
    ];
    const mStow = sampleSoldierKinematics(s, undefined, stowSegs, 450);
    const fStow = solveSoldierRigFrame(s, stowSegs, mStow, 450, -1);
    expect(fStow.pose.prop).toBe('none');
    expect(fStow.slungKar98kFrame).not.toBeNull();
  });

  it('produces zero-ground-slide foot velocity during stance phase of evalGaitFoot', () => {
    const gm = SOLDIER_GAIT_MODES.walk;
    const f0 = evalGaitFoot(0.1, 'walk');
    const f1 = evalGaitFoot(0.3, 'walk');
    expect(f0.lift).toBe(0);
    expect(f1.lift).toBe(0);
    const du = 0.2;
    const expectedDxPx = -((gm.frontX - gm.rearX) * (du / gm.stanceFrac));
    expect(f1.footX - f0.footX).toBeCloseTo(expectedDxPx, 4);
  });

  it('renders all 6 lab contextual actions (eat/bandage/recon/reload/hug_head/surrender), 240ms raise_weapon, slung sprint, and turn-in-place steps', () => {
    const s = makeSoldier();

    // 1. 240ms raise_weapon gate blends stand_idle -> stand_aim
    const raiseSegs: BackendCadenceSegment[] = [
      { start_ms: 0, end_ms: 240, phase: 'deploy_weapon', pose_from: 'stand', pose_to: 'raise_weapon' },
    ];
    const mRaise = sampleSoldierKinematics(s, undefined, raiseSegs, 120);
    const fRaise = solveSoldierRigFrame(s, raiseSegs, mRaise, 120, -1);
    expect(fRaise.pose.propX).toBeGreaterThan(20);
    expect(fRaise.pose.propX).toBeLessThan(48);

    // 2. Eat messkit / bandage medkit / recon binoculars / reload / hug_head / surrender
    const cases: Array<[string, string, boolean]> = [
      ['eat', 'prop_messkit', true],
      ['bandage', 'prop_medkit', true],
      ['recon', 'prop_binoculars', true],
      ['reload', 'wpn_kar98k', false],
      ['hug_head', 'none', true],
      ['surrender', 'none', true],
    ];
    for (const [op, expectedProp, expectSlung] of cases) {
      const segs: BackendCadenceSegment[] = [
        { start_ms: 0, end_ms: 2000, phase: 'operate', pose_from: op === 'hug_head' ? 'prone' : 'stand', pose_to: op },
      ];
      const m = sampleSoldierKinematics(s, undefined, segs, 600);
      const f = solveSoldierRigFrame(s, segs, m, 600, -1);
      expect(f.pose.prop).toBe(expectedProp);
      if (expectSlung) {
        expect(f.slungKar98kFrame !== null || f.proneSlungKar98k).toBe(true);
      }
    }

    // 3. Courier stand_slung sprint frees BOTH arms into bent-elbow Z5 pump + 7-frame slung Kar98k
    const slungKfs: UnitKeyframe[] = [
      { ms: 0, pos: { x: 0, y: 0 }, workProgress: 0 },
      { ms: 2000, pos: { x: 7.0, y: 0 }, workProgress: 0 },
    ];
    const slungSegs: BackendCadenceSegment[] = [
      { start_ms: 0, end_ms: 2000, phase: 'move', pose_from: 'stand', pose_to: 'stand_slung', speed_mps: 3.5 },
    ];
    const mSlung = sampleSoldierKinematics(s, slungKfs, slungSegs, 1000);
    const fSlung = solveSoldierRigFrame(s, slungSegs, mSlung, 1000, -1);
    expect(fSlung.pose.prop).toBe('none');
    expect(fSlung.armSwingL?.slot).toBe('Z5');
    expect(fSlung.armSwingR?.slot).toBe('Z5');
    expect(fSlung.slungKar98kFrame).not.toBeNull();

    // 4. Turning in place triggers small stepping feet (kinWalkL & kinWalkR active while stationary)
    const mTurn = sampleSoldierKinematics(s, undefined, undefined, 500, 1.8, 0.25);
    expect(mTurn.isTurningInPlace).toBe(true);
    const fTurn = solveSoldierRigFrame(s, undefined, mTurn, 500, -1);
    expect(fTurn.kinWalkL).not.toBeNull();
    expect(fTurn.kinWalkR).not.toBeNull();
  });
});
