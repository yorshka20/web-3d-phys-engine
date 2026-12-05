import { Button, Dialog, Flex, Table } from '@radix-ui/themes';
import { listShortcuts } from '../../shortcuts';

interface ShortcutsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ShortcutsDialog({ open, onOpenChange }: ShortcutsDialogProps) {
  const shortcuts = listShortcuts();

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Content maxWidth="420px">
        <Dialog.Title>Keyboard shortcuts</Dialog.Title>
        <Dialog.Description size="2" mb="3">
          Shortcuts are ignored while typing inside inputs or search fields.
        </Dialog.Description>
        <Table.Root size="1">
          <Table.Body>
            {shortcuts.map((entry) => (
              <Table.Row key={`${entry.code} ${entry.description}`}>
                <Table.Cell width="120px">
                  <kbd className="hgrp-kbd">{entry.key}</kbd>
                </Table.Cell>
                <Table.Cell>{entry.description}</Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Root>
        <Flex justify="end" mt="4">
          <Dialog.Close>
            <Button size="1" variant="soft" color="gray">
              Close
            </Button>
          </Dialog.Close>
        </Flex>
      </Dialog.Content>
    </Dialog.Root>
  );
}
