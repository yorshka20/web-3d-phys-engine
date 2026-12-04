import { mat4, quat, vec3, type ReadonlyMat4 } from 'gl-matrix';
import type { SocketFollow } from '../../components/rendering/SocketComponent';

const rotation = quat.create();
const scaling = vec3.create();
const point = vec3.create();
const socket = mat4.create();

/**
 * Where a root carried on a socket sits in the host's model space, from the posed node's model
 * matrix and the socket's local transform below it: the socket itself for a rigid carry,
 * otherwise T(socket · offset, or socket + offset in the host's axes) · R(socket, if followed) ·
 * S(socket's scale, if followed).
 */
export function placeOnSocket(
  out: mat4,
  node: ReadonlyMat4,
  local: ReadonlyMat4,
  follow: SocketFollow | undefined,
): mat4 {
  mat4.multiply(socket, node, local);
  if (!follow) return mat4.copy(out, socket);
  if (follow.offsetSpace === 'host') {
    mat4.getTranslation(point, socket);
    vec3.add(point, point, follow.offset);
  } else {
    vec3.transformMat4(point, follow.offset, socket);
  }
  if (follow.rotation) mat4.getRotation(rotation, socket);
  else quat.identity(rotation);
  if (follow.scale) mat4.getScaling(scaling, socket);
  else vec3.set(scaling, 1, 1, 1);
  return mat4.fromRotationTranslationScale(out, rotation, point, scaling);
}
