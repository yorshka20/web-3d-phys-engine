import type { HGRPWorldWeaponMount } from './world';

// attachments.json, as hgrp-cook convert writes it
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
    // Node path of the socket, and the transform from it to the weapon model's origin: the
    // Character Info model's (the display config's)
    sockets: {
      path: string;
      socket: number[];
      // Where the world carries this copy outside a fight and in one (its WeaponComponent's
      // idle / fight MountPoints), at its battle weapon scale; null where it rides on another
      // weapon. Absent when the battle data names no such copy.
      mount?: { idle: HGRPWorldWeaponMount | null; fight: HGRPWorldWeaponMount | null };
      scale?: number;
    }[];
    // Whether the world shows the weapon outside a fight and in one
    show?: { idle: boolean; fight: boolean };
  };
}
