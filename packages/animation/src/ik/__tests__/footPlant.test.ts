import { describe, expect, it } from 'vitest';
import { createFootPlantState, type FootPlantInput, planFeet } from '../footPlant';

const settle = (input: FootPlantInput, seconds = 2) => {
  const state = createFootPlantState();
  for (let t = 0; t < seconds; t += 1 / 60) planFeet(state, input, 1 / 60);
  return state;
};
const input = (grounds: FootPlantInput['grounds'], grounded = true): FootPlantInput => ({
  grounds,
  grounded,
  maxDrop: 0.5,
  maxLift: 0.5,
  smoothTime: 0.1,
});

describe('planFeet', () => {
  it('is nothing on flat ground', () => {
    const state = settle(input([0, 0]));
    expect(state.pelvis).toBe(0);
    expect(state.feet).toEqual([0, 0]);
  });

  it('drops the pelvis to the lower foot and lifts each foot by its own ground', () => {
    const state = settle(input([-0.2, 0.1]));
    expect(state.pelvis).toBeCloseTo(-0.2, 3);
    expect(state.feet[0]).toBeCloseTo(-0.2, 3);
    expect(state.feet[1]).toBeCloseTo(0.1, 3);
  });

  it('never raises the pelvis, and clamps the reach', () => {
    const state = settle(input([0.3, 2]));
    expect(state.pelvis).toBe(0);
    expect(state.feet[1]).toBeCloseTo(0.5, 3);
  });

  it('fades out in the air', () => {
    const state = settle(input([-0.2, 0.1]));
    for (let t = 0; t < 2; t += 1 / 60) planFeet(state, input([-0.2, 0.1], false), 1 / 60);
    expect(state.weight).toBe(0);
    expect(state.pelvis).toBeCloseTo(0, 6);
  });

  it('follows a change smoothly instead of jumping', () => {
    const state = settle(input([0, 0]));
    planFeet(state, input([-0.3, 0]), 1 / 60);
    expect(state.pelvis).toBeLessThan(0);
    expect(state.pelvis).toBeGreaterThan(-0.1);
  });
});
