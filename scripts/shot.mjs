// Pictures of a character stage for checking a change by eye: one sheet of every angle asked
// for, one row per version of the assets, drawn by the running dev server's page through its
// automation API (packages/web-client/src/stages/automation.ts). Run `pnpm shot --help`.
import { readFile, stat, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';

const HELP = `pnpm shot --char <name> [options]

What is shown
  --stage hgrp|wuwa      the stage (hgrp)
  --char <a[,b]>         characters on stage
  --wear <item[,item]>   what they wear from the wardrobe, or none
  --clip <name|n>        the clip played
  --t <seconds>          where it is held (0)
  --lift <units>         the floor drawn this much lower, so it hides no sole (try 0.1)
  --query <a=b&c=d>      further parameters of the stage's URL (look, hdri, weather, ...)

How it is framed
  --part <part>          a body part, framed where the pose has it; the character's own left
                         and right. Without it, the whole body
  --views <a[,b]>        front, three-quarter, side, back, top (front)
  --cam <az,el,dist[,x,y,z]>  one explicit camera instead of --part and --views
  --size <w>x<h>         pixels of each picture (800x800)
  --crop <x,y,w,h>       keep this share of each picture, 0..1 from its top left

What it is compared with
  --swap <file>=<path>   a second row with the asset <file> (its name, or the end of its path)
                         read from <path> instead; may be repeated, all in the one row
  --against <sheet.json> the rows of an earlier sheet first, then this one from the same cameras;
                         what is not given is taken from that sheet

  --label <text>         the name of the row drawn
  --out <sheet.png>      the sheet (shot.png); what is on it is written beside it as .json
  --list                 print what can be named (a character's clips and wardrobe with --char)
  --url <origin>         the dev server, which must be running (http://localhost:5175)

Exits with 1 when the page failed, a swap was never read, or a name is unknown.`;

// What of the request a sheet repeats when a later one is compared with it
const REQUEST_OPTIONS = [
  'stage',
  'char',
  'wear',
  'clip',
  't',
  'lift',
  'query',
  'part',
  'size',
  'crop',
];
const ATTEMPTS = 3;
const READY_TIMEOUT = 150_000;

/** The page loaded again under us: source saved meanwhile, so no two pictures are comparable. */
class Reloaded extends Error {}

function fail(message) {
  throw new Error(message);
}

function readOptions() {
  const text = { type: 'string' };
  const { values } = parseArgs({
    options: {
      ...Object.fromEntries(REQUEST_OPTIONS.map((name) => [name, text])),
      views: text,
      cam: text,
      against: text,
      label: text,
      out: { ...text, default: 'shot.png' },
      url: { ...text, default: 'http://localhost:5175' },
      swap: { ...text, multiple: true, default: [] },
      list: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });
  return values;
}

function numbers(raw, count, name) {
  const values = raw.split(/[x,]/).map(Number);
  if (values.length !== count || values.some((value) => !Number.isFinite(value))) {
    fail(`--${name} takes ${count} numbers: "${raw}"`);
  }
  return values;
}

async function readSwaps(entries) {
  return Promise.all(
    entries.map(async (entry) => {
      const at = entry.indexOf('=');
      if (at < 1) fail(`--swap is <file>=<path>: "${entry}"`);
      const path = resolve(entry.slice(at + 1));
      if (!(await stat(path).catch(() => undefined))?.isFile()) fail(`--swap: no file ${path}`);
      return { file: entry.slice(0, at).replace(/^\//, ''), path };
    }),
  );
}

async function readEarlier(path) {
  const record = JSON.parse(await readFile(path, 'utf8'));
  const sheet = await readFile(path.replace(/\.json$/, '.png'));
  return { record, sheet: sheet.toString('base64') };
}

function stageUrl(options) {
  const url = new URL('/', options.url);
  // First, so that what is named by an option of its own wins
  for (const [name, value] of new URLSearchParams(options.query ?? '')) {
    url.searchParams.set(name, value);
  }
  const { stage, char, wear, clip, t, lift } = options;
  for (const [name, value] of Object.entries({ stage, char, wear, clip, t, lift, ui: '0' })) {
    if (value !== undefined) url.searchParams.set(name, value);
  }
  // Time-driven effects hold still too, or no two pictures agree
  if (!url.searchParams.has('clock')) url.searchParams.set('clock', '0');
  return url.href;
}

async function openStage(browser, options, size, swaps) {
  const context = await browser.newContext({
    viewport: { width: size[0], height: size[1] },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  const problems = new Set();
  let loads = 0;
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) loads++;
  });
  page.on('console', (message) => {
    if (message.type() === 'error') problems.add(message.text().slice(0, 500));
  });
  page.on('pageerror', (error) => problems.add(error.message.slice(0, 500)));
  const read = new Set();
  for (const { file, path } of swaps) {
    await page.route(
      (url) => decodeURIComponent(url.pathname).endsWith(`/${file}`),
      (route) => {
        read.add(file);
        return route.fulfill({ path });
      },
    );
  }

  await page.goto(stageUrl(options));
  // A reload starts a document of its own, which is ready again in time: the count tells
  const guard = async (work) => {
    try {
      const result = await work();
      if (loads > 1) throw new Reloaded();
      return result;
    } catch (error) {
      if (loads > 1 && !page.isClosed()) throw new Reloaded();
      throw error;
    }
  };
  const ready = await guard(async () => {
    await page
      .waitForFunction(
        () => ['1', 'error'].includes(document.documentElement.dataset.stageReady),
        null,
        { timeout: READY_TIMEOUT },
      )
      .catch((error) => {
        if (error.name !== 'TimeoutError') throw error;
        fail(['the stage never got ready', ...problems].join('\n  '));
      });
    return page.evaluate(() => ({ ...document.documentElement.dataset }));
  });
  if (ready.stageReady === 'error') fail(ready.stageError);
  for (const { file } of swaps) {
    if (!read.has(file)) fail(`--swap: the page never read ${file}`);
  }

  return {
    problems,
    // Told after the last picture: whether the code changed while the pictures were taken
    settled: () => guard(async () => undefined),
    /** The picture a query asks for, the rest of the stage as it is, and the camera it has. */
    shoot: (query) =>
      guard(() =>
        page.evaluate(async (search) => {
          const { stage } = window;
          await stage.apply(stage.parse(search));
          const png = await stage.capture({ background: { kind: 'scene' }, keepBackdrop: true });
          const bytes = new Uint8Array(await png.arrayBuffer());
          let binary = '';
          for (let at = 0; at < bytes.length; at += 0x8000) {
            binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
          }
          return { png: btoa(binary), camera: stage.camera() };
        }, query),
      ),
    catalog: () => guard(() => page.evaluate(() => window.stage.catalog())),
  };
}

function cameraQuery({ azimuth, elevation, distance, target }) {
  return new URLSearchParams({
    cam: [azimuth, elevation, distance, ...(target ?? [])].join(','),
  }).toString();
}

// The pictures asked for: each a query of its own for the first row, its camera for the others
function framings(options, earlier) {
  if (earlier) {
    return earlier.record.columns.map(({ view, camera }) => ({ view, query: cameraQuery(camera) }));
  }
  if (options.cam) {
    return [
      { view: `cam ${options.cam}`, query: new URLSearchParams({ cam: options.cam }).toString() },
    ];
  }
  return (options.views ?? 'front')
    .split(',')
    .map((view) => view.trim())
    .filter(Boolean)
    .map((view) => ({
      view,
      query: new URLSearchParams({ part: options.part ?? 'full', view }).toString(),
    }));
}

async function shootRows(browser, options, size, rows, framing) {
  const stages = [];
  const shot = [];
  let columns;
  for (const { label, swaps } of rows) {
    const stage = await openStage(browser, options, size, swaps);
    stages.push(stage);
    const pictures = [];
    for (const [index, { query }] of framing.entries()) {
      // A model that differs would be framed differently: later rows keep the first one's camera
      pictures.push(await stage.shoot(columns ? cameraQuery(columns[index].camera) : query));
    }
    columns ??= pictures.map(({ camera }, index) => ({ view: framing[index].view, camera }));
    shot.push({ label, swaps, pictures: pictures.map(({ png }) => png) });
  }
  for (const stage of stages) await stage.settled();
  return { shot, columns, problems: [...new Set(stages.flatMap((stage) => [...stage.problems]))] };
}

async function retryOnReload(browser, work) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof Reloaded)) throw error;
      if (attempt === ATTEMPTS)
        fail(`the page was reloaded ${ATTEMPTS} times: source keeps changing`);
      console.error('the page was reloaded (source saved meanwhile), starting over');
    } finally {
      await Promise.all(browser.contexts().map((context) => context.close()));
    }
  }
}

/** Lays the cells out in rows, each named in the strip above it; the sheet as base64 PNG. */
async function drawSheet(browser, cells, width, height) {
  const page = await browser.newPage();
  return page.evaluate(
    async ({ cells, width, height }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, width, height);
      for (const { png, from, to, text } of cells) {
        const image = new Image();
        image.src = `data:image/png;base64,${png}`;
        await image.decode();
        context.drawImage(image, ...from, ...to);
        context.font = '600 18px Helvetica, Arial, sans-serif';
        context.fillStyle = '#000';
        context.fillText(text, to[0] + 4, to[1] - 8);
      }
      return canvas.toDataURL('image/png').split(',')[1];
    },
    { cells, width, height },
  );
}

async function launch() {
  const args = [
    '--enable-unsafe-webgpu',
    ...(process.platform === 'darwin' ? ['--use-angle=metal'] : []),
  ];
  // The installed Chrome draws on the machine's GPU; the bundled Chromium where there is none
  return chromium
    .launch({ channel: 'chrome', headless: true, args })
    .catch(() => chromium.launch({ headless: true, args }));
}

async function list(browser, options) {
  const stage = await openStage(browser, options, [400, 400], []);
  const { characters, ...names } = await stage.catalog();
  const asked = options.char?.split(',');
  const shown = asked
    ? characters.filter(({ name, onStage }) => onStage || asked.includes(name))
    : characters.map(({ name }) => name);
  console.log(JSON.stringify({ ...names, characters: shown }, null, 1));
}

async function main() {
  const given = readOptions();
  if (given.help) return console.log(HELP);
  const earlier = given.against ? await readEarlier(given.against) : undefined;
  if (earlier && (given.views || given.cam || given.part || given.size || given.crop)) {
    fail('--against keeps the earlier cameras and size: no --views, --cam, --part, --size, --crop');
  }
  const options = { stage: 'hgrp', size: '800x800', ...earlier?.record.request, ...given };
  if (!options.list && !options.char) fail('--char is missing; --help tells the options');
  if (!options.list) options.t ??= '0';
  if (!/\.png$/.test(options.out)) fail('--out is a .png');
  await fetch(options.url).catch(() =>
    fail(`no dev server at ${options.url}: ask the user to start it`),
  );

  const browser = await launch();
  try {
    if (options.list) return await list(browser, options);
    const size = numbers(options.size, 2, 'size');
    const crop = options.crop ? numbers(options.crop, 4, 'crop') : [0, 0, 1, 1];
    const swaps = await readSwaps(given.swap);
    const swapped = { label: `swap ${swaps.map(({ file }) => basename(file)).join(', ')}`, swaps };
    let rows = swaps.length
      ? [{ label: 'current', swaps: [] }, swapped]
      : [{ label: 'current', swaps }];
    // The earlier sheet is the side to compare with, so only the new one is drawn
    if (earlier) rows = [swaps.length ? swapped : { label: 'after', swaps }];
    if (given.label) rows.at(-1).label = given.label;

    const { shot, columns, problems } = await retryOnReload(browser, () =>
      shootRows(browser, options, size, rows, framings(options, earlier)),
    );

    const cell = [Math.round(size[0] * crop[2]), Math.round(size[1] * crop[3])];
    const gap = 8;
    // Beside the pictures, not on them: an earlier sheet's are cut out of it to be shown again
    const caption = 28;
    const from = [size[0] * crop[0], size[1] * crop[1], size[0] * crop[2], size[1] * crop[3]];
    const all = [
      ...(earlier?.record.rows ?? []).map(({ label, swaps: had, cells }) => ({
        label: label === 'current' ? 'before' : label,
        swaps: had,
        sources: cells.map((rect) => ({ png: earlier.sheet, from: rect })),
      })),
      ...shot.map(({ label, swaps: had, pictures }) => ({
        label,
        swaps: had,
        sources: pictures.map((png) => ({ png, from })),
      })),
    ];
    const rectOf = (row, column) => [
      column * (cell[0] + gap),
      caption + row * (caption + cell[1] + gap),
      ...cell,
    ];
    const sheet = await drawSheet(
      browser,
      all.flatMap(({ label, sources }, row) =>
        sources.map((source, column) => ({
          ...source,
          to: rectOf(row, column),
          text: `${label} · ${columns[column].view}`,
        })),
      ),
      columns.length * (cell[0] + gap) - gap,
      all.length * (caption + cell[1] + gap) - gap,
    );

    const record = {
      request: Object.fromEntries(
        REQUEST_OPTIONS.flatMap((name) =>
          options[name] === undefined ? [] : [[name, options[name]]],
        ),
      ),
      columns: earlier ? earlier.record.columns : columns,
      rows: all.map(({ label, swaps: had }, row) => ({
        label,
        swaps: had,
        cells: columns.map((_, column) => rectOf(row, column)),
      })),
      problems,
    };
    const out = resolve(options.out);
    await writeFile(out, Buffer.from(sheet, 'base64'));
    await writeFile(out.replace(/\.png$/, '.json'), `${JSON.stringify(record, null, 1)}\n`);
    console.log(out);
    if (problems.length) {
      console.error(`the page logged errors:\n  ${problems.join('\n  ')}`);
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
  }
}

await main().catch((error) => {
  // An error of the page arrives with the page's stack under it
  console.error(
    `shot: ${error.message.replace(/^page\.evaluate: (Error: )?/, '').split('\n    at ')[0]}`,
  );
  process.exitCode = 1;
});
