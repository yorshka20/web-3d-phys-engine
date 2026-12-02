import { Button, Dialog, Flex, Heading, Link, Separator, Text } from '@radix-ui/themes';
import type { ReactNode } from 'react';

interface AboutDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const MAINTAINER_GITHUB = 'https://github.com/yorshka20';

// The build's date (vite.config define), in UTC so every visitor reads the same day
const BUILD_DATE = import.meta.env.VITE_BUILD_TIME.slice(0, 10);

// What the published page ships, with each package's declared license (its package.json)
const OPEN_SOURCE: readonly { name: string; url: string; license: string }[] = [
  { name: 'React', url: 'https://react.dev/', license: 'MIT' },
  { name: 'Radix Themes', url: 'https://www.radix-ui.com/themes', license: 'MIT' },
  { name: 'cmdk', url: 'https://github.com/pacocoursey/cmdk', license: 'MIT' },
  { name: 'Lucide', url: 'https://lucide.dev/', license: 'ISC' },
  { name: 'Tweakpane', url: 'https://tweakpane.github.io/docs/', license: 'MIT' },
  { name: 'glTF Transform', url: 'https://gltf-transform.dev/', license: 'MIT' },
  { name: 'gl-matrix', url: 'https://glmatrix.net/', license: 'MIT' },
  {
    name: 'primitive-geometry',
    url: 'https://github.com/dmnsgn/primitive-geometry',
    license: 'MIT',
  },
  {
    name: 'chroma.js',
    url: 'https://github.com/gka/chroma.js',
    license: 'BSD-3-Clause, Apache-2.0',
  },
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Flex direction="column" gap="2" mt="4">
      <Heading size="2" as="h3">
        {title}
      </Heading>
      {children}
    </Flex>
  );
}

function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} target="_blank" rel="noreferrer">
      {children}
    </Link>
  );
}

// The site's notice: what the project is, who owns what it shows and how to ask for removal,
// what viewing costs, and the software it is built on. Opens by itself on a first visit
// (store: aboutOpen).
export function AboutDialog({ open, onOpenChange }: AboutDialogProps) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Content maxWidth="560px">
        <Dialog.Title>About HGRP Viewer</Dialog.Title>
        <Dialog.Description size="2">
          HGRP Viewer is a personal rendering study: a hobby WebGPU renderer that re-implements the
          character shading of Arknights: Endfield, used to learn and test real-time rendering
          techniques. It has no commercial purpose of any kind — it is free, carries no ads and
          earns no revenue.
        </Dialog.Description>

        <Text as="p" size="2" mt="3" color="gray">
          It is a work in progress: expect differences from the game and other visual issues.
        </Text>

        <Section title="Ownership">
          <Text as="p" size="2">
            All characters, models, textures and animations shown here belong to Hypergryph /
            Gryphline, and ownership of them always remains with the official rights holders. They
            are used solely for study and non-commercial exchange. This project is unofficial and is
            not affiliated with or endorsed by Hypergryph or Gryphline.
          </Text>
          <Text as="p" size="2">
            If you hold rights to any of this content and want it removed, please contact the
            maintainer on <ExternalLink href={MAINTAINER_GITHUB}>GitHub</ExternalLink>; it will be
            taken down promptly.
          </Text>
        </Section>

        <Section title="Before you start">
          <Text as="p" size="2">
            The viewer needs a browser with WebGPU and hardware acceleration — a current desktop
            Chrome or Edge works best. Each character downloads about 30–110 MB when first put on
            stage, and each animation roughly half a megabyte; downloads stay cached in your browser
            for later visits. Wi-Fi is recommended on metered connections.
          </Text>
        </Section>

        <Section title="Credits">
          <Text as="p" size="2">
            Built with{' '}
            {OPEN_SOURCE.map((entry, index) => (
              <span key={entry.name}>
                {index > 0 && (index === OPEN_SOURCE.length - 1 ? ' and ' : ', ')}
                <ExternalLink href={entry.url}>{entry.name}</ExternalLink>{' '}
                <Text color="gray">({entry.license})</Text>
              </span>
            ))}
            . Environment lighting uses HDRIs from{' '}
            <ExternalLink href="https://polyhaven.com/">Poly Haven</ExternalLink> (CC0).
          </Text>
        </Section>

        <Separator size="4" my="4" />
        <Flex justify="between" align="center">
          <Text size="1" color="gray">
            Last updated {BUILD_DATE}
          </Text>
          <Dialog.Close>
            <Button size="2" variant="soft">
              Got it
            </Button>
          </Dialog.Close>
        </Flex>
      </Dialog.Content>
    </Dialog.Root>
  );
}
