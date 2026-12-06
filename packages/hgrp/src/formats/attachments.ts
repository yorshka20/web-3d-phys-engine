// attachments.json, as scripts/hgrp/convert.mjs writes it
export interface HGRPAttachmentLayout {
  mounts: {
    name: string;
    kind: 'staticWeapon' | 'deco';
    // Node path of the mounted prefab root below the scene root
    path: string;
    // Animator parameter that hides it while >= 0.1 (StaticWeaponHide, Deco<n>Hide), by name
    // and by the hash the clips carry it under
    hideCurve: string | null;
    hideHash: number | null;
  }[];
  // The weapon slot: any weapon of `type` from the library mounts on every socket
  weapon?: {
    type: string;
    default: string;
    // The character's signature weapon (专武), 6-star characters only
    signature: string | null;
    hideCurve: string;
    hideHash: number;
    // Node path of the socket, and the transform from it to the weapon model's origin
    sockets: { path: string; socket: number[] }[];
  };
}
