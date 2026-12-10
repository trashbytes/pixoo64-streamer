// Page loader. A page is a directory under pages/ containing page.js and,
// optionally, config.yaml and assets/. Directories starting with "_" are
// ignored (so _template never renders). A page that throws while loading is
// reported with its directory name and skipped, never crashing the process.

import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { parse as parseYaml } from 'yaml';
import { loadAssets } from '#core/assets.js';
import { createLogger } from '#core/log.js';

const log = createLogger('pages');

function readYamlConfig(file) {
  if (!fs.existsSync(file)) return null;
  const parsed = parseYaml(fs.readFileSync(file, 'utf8'));
  return parsed && typeof parsed === 'object' ? parsed : {};
}

// `config.local.yaml` sits next to `config.yaml` and overrides it key by key.
// The repository ships placeholders (entity ids, thresholds); a deployment keeps
// its real values in the untracked local file. `settings` is merged one level
// deep, so a local file can override a single setting and leave the rest alone.
function mergeLocalConfig(base, local) {
  const merged = { ...base };
  for (const [key, value] of Object.entries(local)) {
    const isObject = value && typeof value === 'object' && !Array.isArray(value);
    if (key === 'settings' && isObject) {
      merged.settings = { ...(base.settings ?? {}), ...value };
    } else {
      merged[key] = value;
    }
  }
  return merged;
}

function readPageConfig(dir) {
  const base = readYamlConfig(path.join(dir, 'config.yaml')) ?? {};
  const local = readYamlConfig(path.join(dir, 'config.local.yaml'));
  return local ? mergeLocalConfig(base, local) : base;
}

// Requirements a page may declare. A declared requirement names a capability
// the loader must know about to decide whether the page can run. Anything
// unknown is a typo and gets skipped with a warning so it stays visible.
const KNOWN_REQUIREMENTS = ['homeassistant'];

function requirementAvailable(requirement, availability) {
  if (!KNOWN_REQUIREMENTS.includes(requirement)) return undefined;
  return Boolean(availability?.[requirement]?.configured);
}

export async function loadPages(root, availability = {}) {
  const pages = [];
  if (!fs.existsSync(root)) {
    log.warn(`pages directory not found: ${root}`);
    return pages;
  }

  const entries = fs
    .readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('_'))
    .map((entry) => entry.name)
    .sort();

  for (const name of entries) {
    const dir = path.join(root, name);
    const moduleFile = path.join(dir, 'page.js');
    if (!fs.existsSync(moduleFile)) continue;

    try {
      const pageConfig = readPageConfig(dir);
      if (pageConfig.enabled === false) {
        log.info(`page "${name}" is disabled, skipping`);
        continue;
      }

      const module = await import(pathToFileURL(moduleFile).href);
      const definition = module.default;
      if (!definition || typeof definition.render !== 'function') {
        throw new Error('page.js must default-export definePage(...) with render');
      }

      const requirement = definition.requires;
      if (requirement) {
        const available = requirementAvailable(requirement, availability);
        if (available === undefined) {
          log.warn(
            `page "${name}" requires unknown "${requirement}", skipping`,
          );
          continue;
        }
        if (!available) {
          log.info(`page "${name}" requires ${requirement}, skipping`);
          continue;
        }
      }

      // `backdrop: true` lets a page be drawn behind every other page. It is
      // only honoured together with a backdrop() implementation, so a flag on a
      // page that cannot draw one is reported instead of silently doing nothing.
      let backdrop = pageConfig.backdrop === true;
      if (backdrop && typeof definition.backdrop !== 'function') {
        log.warn(
          `page "${name}" declares backdrop: true but implements no backdrop(), ignoring the flag`,
        );
        backdrop = false;
      }

      const settings = { ...definition.defaults, ...(pageConfig.settings ?? {}) };
      const assets = await loadAssets(path.join(dir, 'assets'));

      pages.push({
        name,
        dir,
        definition,
        settings,
        assets,
        // Absolute paths of the page's own GIF files. The native gif driver hands
        // these to the panel unchanged: the device honours per-frame delays, so a
        // GIF plays at its authored rate instead of being re-timed to the render
        // loop's framerate.
        gifs: fs.existsSync(path.join(dir, 'assets'))
          ? Object.fromEntries(
            Object.entries(assets)
              .filter(([key]) => key.toLowerCase().endsWith('.gif'))
              .map(([key]) => [
                key,
                path.join(dir, 'assets', ...key.split('/')),
              ]),
          )
          : {},
        order: pageConfig.order ?? 0,
        framerate: pageConfig.framerate ?? 5,
        background: pageConfig.background ?? true,
        backdrop,
        enabled: pageConfig.enabled ?? true,
      });
    } catch (error) {
      log.error(`page "${name}" failed to load: ${error?.message ?? error}`);
    }
  }

  pages.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  return pages;
}
