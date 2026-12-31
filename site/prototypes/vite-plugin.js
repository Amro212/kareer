import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { TOKENS, FONT_FILES, fontFaceCSS, VISUAL_NAME } from '../../src/core/theme.js';
import { additionalFontSources } from '../../src/targets/extension/materials/layout.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const site = path.resolve(here, '..');
const src = path.resolve(site, '../src');
const extension = path.join(src, 'targets/extension');
const generated = path.join(here, '.generated');
const require = createRequire(path.join(site, 'package.json'));
const normal = file => file.replaceAll('\\', '/').split('?')[0];

export const DEMO_GATEWAY = 'https://gateway.kareer-demo.invalid';

const pages = {
  prototypes: 'index.html', paperStorm: 'paper-storm/index.html', fieldWall: 'field-wall/index.html', scanLine: 'scan-line/index.html',
  demo: 'demo/index.html', demoApply: 'demo/apply/index.html', demoOptions: 'demo/extension/options/index.html',
  demoPopup: 'demo/extension/popup/index.html', demoMaterials: 'demo/extension/materials/index.html',
};

/**
 * The extension is compiled from src/ as is. These are the only source changes,
 * and the build fails if one of them stops matching.
 */
const patches = {
  // The extension stays out of iframes; the demo page is one.
  'targets/extension/content/index.js': [['window.self === window.top', 'true']],
  'core/main.js': [['window.self !== window.top', 'false']],
  // PDF and Word export carries several megabytes of fonts, so load it on first use.
  'targets/extension/background/materials.js': [[
    "import { exportMaterial, makePdf, MATERIAL_TEMPLATE_VERSION } from '../materials/export.js';",
    "const MATERIAL_TEMPLATE_VERSION = 11; const exporter = () => import('../materials/export.js');\n"
    + 'const exportMaterial = async (...args) => (await exporter()).exportMaterial(...args);\n'
    + 'const makePdf = async (...args) => (await exporter()).makePdf(...args);',
  ]],
};

/** Mirrors writeExtensionStaticFiles in tools/build.js. */
function writeStyles() {
  const fonts = path.join(generated, 'fonts');
  fs.mkdirSync(fonts, { recursive: true });
  const write = (file, data) => {
    if (!fs.existsSync(file) || !fs.readFileSync(file).equals(Buffer.from(data))) fs.writeFileSync(file, data);
  };
  for (const [, file] of FONT_FILES) write(path.join(fonts, file), fs.readFileSync(path.join(src, 'assets/fonts', file)));
  write(path.join(generated, 'theme.css'), `${fontFaceCSS(file => `./fonts/${file}`)}\n:root {${TOKENS}}\n${fs.readFileSync(path.join(extension, 'shared/pages.css'), 'utf8')}`);
  const material = JSON.parse(fs.readFileSync(path.join(extension, 'materials/fonts/vfs.json'), 'utf8'));
  for (const [file, bytes] of Object.entries(material)) write(path.join(fonts, file), Buffer.from(bytes, 'base64'));
  for (const faces of Object.values(additionalFontSources)) for (const file of Object.values(faces)) {
    const packageName = file.split('/')[0];
    write(path.join(fonts, path.basename(file)), fs.readFileSync(path.join(site, 'node_modules', packageName, file.slice(packageName.length + 1))));
  }
  write(path.join(generated, 'workspace.css'), fs.readFileSync(path.join(extension, 'materials/workspace.css'), 'utf8'));
}

function extensionPage(name) {
  const html = fs.readFileSync(path.join(extension, name, 'index.html'), 'utf8');
  return html.replaceAll('{{VISUAL_NAME}}', VISUAL_NAME)
    .replace('<head>', '<head>\n<meta name="robots" content="noindex">\n<script>'
      + `if (parent === window || !parent.kareerDemo) location.replace('/prototypes/demo/'); else parent.kareerDemo.connect(window, '${name}');</script>`)
    .replace('../assets/theme.css', '../../../.generated/theme.css')
    .replace('href="workspace.css"', 'href="../../../.generated/workspace.css"')
    .replace('<script src="index.js"></script>', '<script type="module" src="./index.js"></script>');
}

/** Fills `{{file.html}}` includes and prices, so the pages cannot drift from src/core. */
function expand(html) {
  const json = name => JSON.parse(fs.readFileSync(path.join(src, 'core', name), 'utf8'));
  const { monthly, pack } = json('offers.json'), { trial } = json('credits.json');
  const count = value => value.toLocaleString('en-US');
  const values = {
    'monthly.price': monthly.price, 'monthly.credits': count(monthly.credits), 'pack.price': pack.price, 'pack.credits': count(pack.credits),
    'trial.credits': count(trial.credits), 'trial.days': count(trial.days),
  };
  return html
    .replace(/\{\{([\w-]+\.html)\}\}/g, (_, file) => fs.readFileSync(path.join(here, 'shared', file), 'utf8'))
    .replace(/\{\{([\w.]+)\}\}/g, (match, key) => { if (!(key in values)) throw new Error(`Unknown prototype value ${match}`); return values[key]; });
}

export function prototypes() {
  let enabled = false;
  return {
    name: 'kareer-prototypes',
    enforce: 'pre',
    config(_config, { command }) {
      // Production deploys never set either flag, so a merge cannot publish these pages.
      enabled = process.env.GITHUB_EVENT_NAME === 'pull_request' || Boolean(process.env.KAREER_PROTOTYPES)
        || (command === 'serve' && !process.env.GITHUB_ACTIONS);
      if (!enabled) return;
      writeStyles();
      const { version } = JSON.parse(fs.readFileSync(path.resolve(site, '../package.json'), 'utf8'));
      return {
        define: {
          __APP_VERSION__: JSON.stringify(version),
          __TARGET_BROWSER__: '"chrome"',
          KAREER_GATEWAY_URL: JSON.stringify(DEMO_GATEWAY),
          KAREER_BYOK: 'false',
        },
        server: { fs: { allow: [path.resolve(site, '..')] } },
        build: { rolldownOptions: { input: Object.fromEntries(Object.entries(pages).map(([key, file]) => [key, path.join(here, file)])) } },
      };
    },
    resolveId(id, importer, options) {
      // src/ resolves packages from the root install, which the website job does not have.
      if (!enabled || !importer || !normal(importer).startsWith(`${normal(src)}/`) || /^[./]|^\0|^[a-z]+:/i.test(id)) return;
      return this.resolve(id, path.join(here, 'vite-plugin.js'), { ...options, skipSelf: true });
    },
    transform(code, id) {
      if (!enabled) return;
      const file = normal(id);
      if (!file.startsWith(`${normal(src)}/`)) return;
      const relative = file.slice(normal(src).length + 1);
      if (relative === 'core/theme.js') {
        const fonts = Object.fromEntries(FONT_FILES.map(([, name]) => [name, fs.readFileSync(path.join(src, 'assets/fonts', name)).toString('base64')]));
        return { code: code.replace("typeof __UI_FONTS__ === 'undefined'", 'false').replaceAll('__UI_FONTS__', `(${JSON.stringify(fonts)})`), map: null };
      }
      if (!patches[relative]) return;
      for (const [from, to] of patches[relative]) {
        if (!code.includes(from)) throw new Error(`The landing demo patch for ${relative} no longer matches: ${from}`);
        code = code.replace(from, to);
      }
      return { code, map: null };
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html, { filename }) {
        const page = /prototypes\/demo\/extension\/(options|popup|materials)\/index\.html$/.exec(normal(filename))?.[1];
        if (page) return extensionPage(page);
        return normal(filename).startsWith(`${normal(here)}/`) ? expand(html) : html;
      },
    },
  };
}
