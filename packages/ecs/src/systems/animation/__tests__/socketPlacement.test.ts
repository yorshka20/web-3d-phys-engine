import { mat4, quat, vec3 } from 'gl-matrix';
import { describe, expect, it } from 'vitest';
import { placeOnSocket } from '../socketPlacement';

// A node turned 90 degrees about z, scaled 2x, standing at (1, 2, 3)
const node = mat4.fromRotationTranslationScale(
  mat4.create(),
  quat.setAxisAngle(quat.create(), [0, 0, 1], Math.PI / 2),
  [1, 2, 3],
  [2, 2, 2],
);
// The socket half a unit along the node's x
const local = mat4.fromTranslation(mat4.create(), [0.5, 0, 0]);

function close(actual: ArrayLike<number>, expected: ArrayLike<number>): void {
  expect(Array.from(actual).map((v) => +v.toFixed(5))).toEqual(
    Array.from(expected).map((v) => +v.toFixed(5)),
  );
}

describe('placeOnSocket', () => {
  it('carries rigidly without a follow', () => {
    const out = placeOnSocket(mat4.create(), node, local, undefined);
    close(out, mat4.multiply(mat4.create(), node, local));
  });

  it("keeps the model's axes and unit scale unless told to follow", () => {
    const out = placeOnSocket(mat4.create(), node, local, {
      rotation: false,
      scale: false,
      offset: [0, 0, 0],
    });
    // The socket point: x along the node's turned and scaled axis lands on +y
    close(out, mat4.fromTranslation(mat4.create(), [1, 3, 3]));
  });

  it('takes the rotation and the scale it follows', () => {
    const rotated = placeOnSocket(mat4.create(), node, local, {
      rotation: true,
      scale: false,
      offset: [0, 0, 0],
    });
    close(
      rotated,
      mat4.fromRotationTranslation(
        mat4.create(),
        quat.setAxisAngle(quat.create(), [0, 0, 1], Math.PI / 2),
        [1, 3, 3],
      ),
    );
    const both = placeOnSocket(mat4.create(), node, local, {
      rotation: true,
      scale: true,
      offset: [0, 0, 0],
    });
    close(both, mat4.multiply(mat4.create(), node, local));
  });

  it("moves the point by the offset in the socket's own frame", () => {
    const out = placeOnSocket(mat4.create(), node, local, {
      rotation: false,
      scale: false,
      offset: [0, 1, 0],
    });
    // The socket's y is the model's -x, at the node's scale of 2
    const point = mat4.getTranslation(vec3.create(), out);
    close(point, [-1, 3, 3]);
  });

  it("moves the point along the host's axes for a host-space offset", () => {
    const out = placeOnSocket(mat4.create(), node, local, {
      rotation: false,
      scale: false,
      offset: [0, 1, 0],
      offsetSpace: 'host',
    });
    close(out, mat4.fromTranslation(mat4.create(), [1, 4, 3]));
  });
});
