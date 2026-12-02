import { IconButton } from '@radix-ui/themes';
import type { ComponentProps } from 'react';

type ToggleIconButtonProps = Omit<ComponentProps<typeof IconButton>, 'variant'> & {
  pressed: boolean;
};

// An on/off icon button. Both states use the soft variant: Radix's ghost variant pulls itself
// out by its padding (negative margins), so swapping ghost for soft on toggle changes the
// button's box and shifts every neighbour. Off is soft with a transparent background instead.
export function ToggleIconButton({ pressed, color, className, ...props }: ToggleIconButtonProps) {
  return (
    <IconButton
      {...props}
      variant="soft"
      color={pressed ? color : 'gray'}
      className={pressed ? className : `hgrp-toggle-off${className ? ` ${className}` : ''}`}
      aria-pressed={pressed}
    />
  );
}
