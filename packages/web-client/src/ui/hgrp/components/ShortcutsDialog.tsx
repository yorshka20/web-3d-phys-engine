import { Button, Dialog, Flex, Table } from '@radix-ui/themes';
import { useText } from '../../i18n/locale';
import { listShortcuts } from '../../shortcuts';
import { useMessages } from '../messages';

interface ShortcutsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ShortcutsDialog({ open, onOpenChange }: ShortcutsDialogProps) {
  const shortcuts = listShortcuts();
  const m = useMessages();
  const tx = useText();

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Content maxWidth="420px">
        <Dialog.Title>{m.shortcuts.title}</Dialog.Title>
        <Dialog.Description size="2" mb="3">
          {m.shortcuts.description}
        </Dialog.Description>
        <Table.Root size="1">
          <Table.Body>
            {shortcuts.map((entry) => (
              <Table.Row key={`${entry.code} ${entry.description.en}`}>
                <Table.Cell width="120px">
                  <kbd className="hgrp-kbd">{entry.key}</kbd>
                </Table.Cell>
                <Table.Cell>{tx(entry.description)}</Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Root>
        <Flex justify="end" mt="4">
          <Dialog.Close>
            <Button size="1" variant="soft" color="gray">
              {m.common.close}
            </Button>
          </Dialog.Close>
        </Flex>
      </Dialog.Content>
    </Dialog.Root>
  );
}
