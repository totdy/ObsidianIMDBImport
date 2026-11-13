const { Plugin, Modal, Notice, PluginSettingTab, Setting } = require('obsidian');

const MULTI_VALUE_FIELDS = new Set([
  'Genre',
  'Director',
  'Writer',
  'Actors',
  'Language',
  'Country',
]);

const IMPORTED_FILM_PATH = /^Shows\/data\/tt\d+\.md$/;

// OMDb Year for a finished show is a closed range, e.g. "2010–2015".
// Ongoing shows end with a dash, e.g. "2019–".
const ENDED_SERIES_YEAR = /^\d{4}\s*[–-]\s*\d{4}$/;

const RESYNC_DELAY_MS = 150;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

module.exports = class ImdbImportPlugin extends Plugin {
  async onload() {
    // load saved settings
    this.settings = Object.assign({ apiKey: '' }, await this.loadData());

    // add settings tab
    this.addSettingTab(new ImdbSettingTab(this.app, this));

    // add command
    this.addCommand({
      id: 'ObsidianIMDBImport',
      name: 'Import film from IMDb ID',
      callback: () => {
        new ImdbModal(this.app, async (filmId, watched, currentlyWatching) => {
          await this.importFilm(filmId, watched, currentlyWatching);
        }).open();
      },
    });

    this.addCommand({
      id: 'resync-series',
      name: 'Resync all series from OMDb',
      callback: () => this.previewSeriesResync(),
    });

    this.addCommand({
      id: 'resync-current-note',
      name: 'Resync current note from OMDb',
      checkCallback: checking => {
        const file = this.app.workspace.getActiveFile();
        if (!file || !IMPORTED_FILM_PATH.test(file.path)) {
          return false;
        }
        if (!checking) {
          this.resyncFiles([file]);
        }
        return true;
      },
    });
  }

  async fetchOmdb(filmId) {
    const url = `https://www.omdbapi.com/?i=${encodeURIComponent(filmId)}&apikey=${this.settings.apiKey}`;
    const response = await fetch(url);
    let data = null;
    try {
      data = await response.json();
    } catch (err) {
      // non-JSON body; handled below
    }

    if (data && data.Response === 'False') {
      const error = new Error(data.Error || 'Unknown OMDb error.');
      error.isLimit = /limit/i.test(error.message);
      throw error;
    }
    if (!response.ok || !data) throw new Error('API request failed.');
    return data;
  }

  async importFilm(filmId, watched, currentlyWatching) {
    if (!filmId) {
      new Notice('No IMDb ID provided.');
      return;
    }

    if (!this.settings.apiKey) {
      new Notice('Please set your OMDb API key in the plugin settings.');
      return;
    }

    try {
      let data;
      try {
        data = await this.fetchOmdb(filmId);
      } catch (err) {
        new Notice(`Error: ${err.message}`);
        return;
      }

      // Convert JSON to YAML frontmatter
      const yaml = this.jsonToYaml(data);
      const content = `---\nWatched: ${this.yamlQuote(watched)}\nCurrently watching: ${Boolean(currentlyWatching)}\n${yaml}---\n`;

      // Save to Shows/data/filmID.md
      const filePath = `Shows/data/${filmId}.md`;

      // overwrite if exists
      const existing = this.app.vault.getAbstractFileByPath(filePath);
      if (existing) {
        await this.app.vault.modify(existing, content);
      } else {
        await this.app.vault.create(filePath, content);
      }

      new Notice(`Film saved to ${filePath}`);
    } catch (err) {
      console.error(err);
      new Notice('Failed to fetch or save film.');
    }
  }

  jsonToYaml(obj) {
    const lines = [];
    for (const key in obj) {
      if (key === 'Response') {
        continue;
      }

      let val = obj[key];

      if (MULTI_VALUE_FIELDS.has(key)) {
        const values = this.toMultiValueArray(val);
        lines.push(`${key}:`);
        for (const value of values) {
          lines.push(`  - ${this.yamlQuote(value)}`);
        }
        continue;
      }

      if (typeof val === 'object') {
        val = JSON.stringify(val);
      }
      lines.push(`${key}: ${this.yamlQuote(val)}`);
    }
    return lines.join('\n') + '\n';
  }

  yamlQuote(value) {
    return JSON.stringify(String(value));
  }

  toMultiValueArray(value) {
    if (Array.isArray(value)) {
      return value.map(item => String(item).trim()).filter(Boolean);
    }

    return String(value)
      .split(',')
      .map(item => item.trim())
      .filter(Boolean);
  }

  getMigrationCandidates() {
    const matchingFiles = this.app.vault
      .getMarkdownFiles()
      .filter(file => IMPORTED_FILM_PATH.test(file.path));

    const candidates = matchingFiles.filter(file => {
      const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
      if (!frontmatter) {
        return false;
      }

      const hasLegacyList = [...MULTI_VALUE_FIELDS].some(field => typeof frontmatter[field] === 'string');
      const hasResponse = Object.prototype.hasOwnProperty.call(frontmatter, 'Response');
      const missingCurrentlyWatching = !Object.prototype.hasOwnProperty.call(frontmatter, 'Currently watching');

      return hasLegacyList || hasResponse || missingCurrentlyWatching;
    });

    return { matchingFiles, candidates };
  }

  previewMigration() {
    const { matchingFiles, candidates } = this.getMigrationCandidates();

    if (candidates.length === 0) {
      new Notice(`No legacy imported films found (${matchingFiles.length} files checked).`);
      return;
    }

    new MigrationConfirmModal(this.app, candidates.length, async () => {
      await this.migrateFiles(candidates, matchingFiles.length);
    }).open();
  }

  async migrateFiles(files, matchingFileCount) {
    let migrated = 0;
    let skipped = matchingFileCount - files.length;

    for (const file of files) {
      try {
        await this.app.fileManager.processFrontMatter(file, frontmatter => {
          let changed = false;
          for (const field of MULTI_VALUE_FIELDS) {
            if (typeof frontmatter[field] === 'string') {
              frontmatter[field] = this.toMultiValueArray(frontmatter[field]);
              changed = true;
            }
          }

          if (Object.prototype.hasOwnProperty.call(frontmatter, 'Response')) {
            delete frontmatter.Response;
            changed = true;
          }

          if (!Object.prototype.hasOwnProperty.call(frontmatter, 'Currently watching')) {
            frontmatter['Currently watching'] = false;
            changed = true;
          }

          if (!changed) {
            throw new Error('No legacy list fields found.');
          }
        });
        migrated += 1;
      } catch (err) {
        console.error(`Failed to migrate ${file.path}`, err);
        skipped += 1;
      }
    }

    new Notice(`Migration complete: ${migrated} migrated, ${skipped} skipped.`);
  }

  getSeriesFiles() {
    const ongoing = [];
    let ended = 0;

    for (const file of this.app.vault.getMarkdownFiles()) {
      if (!IMPORTED_FILM_PATH.test(file.path)) continue;
      const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
      if (String(frontmatter?.Type).toLowerCase() !== 'series') continue;

      if (ENDED_SERIES_YEAR.test(String(frontmatter.Year ?? '').trim())) {
        ended += 1;
      } else {
        ongoing.push(file);
      }
    }

    return { files: ongoing, ended };
  }

  previewSeriesResync() {
    if (!this.settings.apiKey) {
      new Notice('Please set your OMDb API key in the plugin settings.');
      return;
    }

    const { files, ended } = this.getSeriesFiles();
    if (files.length === 0) {
      new Notice(`No ongoing series found in Shows/data (${ended} ended series skipped).`);
      return;
    }

    const endedText = ended > 0
      ? ` ${ended} ended ${ended === 1 ? 'series is' : 'series are'} skipped; use "Resync current note" for those.`
      : '';

    new ConfirmModal(this.app, {
      title: 'Resync series?',
      text: `${files.length} ongoing series ${files.length === 1 ? 'note' : 'notes'} will be refreshed from OMDb (${files.length} API ${files.length === 1 ? 'request' : 'requests'}).${endedText} Watched, Currently watching, your own properties, and note content are preserved. If the OMDb daily limit is reached, the resync stops.`,
      confirmText: 'Resync',
      onConfirm: () => this.resyncFiles(files),
    }).open();
  }

  async resyncFiles(files) {
    if (!this.settings.apiKey) {
      new Notice('Please set your OMDb API key in the plugin settings.');
      return;
    }

    const progress = new Notice(`Resyncing 0/${files.length}…`, 0);
    let updated = 0;
    let unchanged = 0;
    let failed = 0;
    const seasonChanges = [];
    let limitReached = false;

    for (const [index, file] of files.entries()) {
      if (index > 0) await sleep(RESYNC_DELAY_MS);
      progress.setMessage(`Resyncing ${index + 1}/${files.length}…`);
      try {
        const data = await this.fetchOmdb(file.basename);
        let changed = false;

        await this.app.fileManager.processFrontMatter(file, frontmatter => {
          const oldSeasons = frontmatter.totalSeasons;
          for (const key in data) {
            if (key === 'Response') continue;
            const next = this.toFrontmatterValue(key, data[key]);
            if (JSON.stringify(frontmatter[key]) !== JSON.stringify(next)) {
              frontmatter[key] = next;
              changed = true;
            }
          }
          if (oldSeasons !== undefined && String(oldSeasons) !== String(frontmatter.totalSeasons)) {
            seasonChanges.push(`${frontmatter.Title || file.basename}: ${oldSeasons} → ${frontmatter.totalSeasons}`);
          }
        });

        if (changed) updated += 1;
        else unchanged += 1;
      } catch (err) {
        if (err.isLimit) {
          limitReached = true;
          break;
        }
        console.error(`Failed to resync ${file.path}`, err);
        failed += 1;
      }
    }

    progress.hide();
    const remaining = files.length - updated - unchanged - failed;
    let message = limitReached
      ? `OMDb request limit reached. Resync stopped: ${updated} updated, ${unchanged} unchanged, ${failed} failed, ${remaining} not checked. Try again tomorrow.`
      : `Resync complete: ${updated} updated, ${unchanged} unchanged, ${failed} failed.`;
    if (seasonChanges.length > 0) {
      message += `\nNew seasons:\n${seasonChanges.join('\n')}`;
    }
    new Notice(message, 10000);
  }

  toFrontmatterValue(key, value) {
    if (MULTI_VALUE_FIELDS.has(key)) {
      return this.toMultiValueArray(value);
    }
    if (typeof value === 'object') {
      return JSON.stringify(value);
    }
    return String(value);
  }
};

// Modal with IMDb ID + Watched fields
class ImdbModal extends Modal {
  constructor(app, onSubmit) {
    super(app);
    this.onSubmit = onSubmit;
  }

  onOpen() {
    const { contentEl } = this;
    const form = contentEl.createEl('form');
    form.createEl('h2', { text: 'Enter IMDb ID' });

    const filmID = form.createEl('input', { type: 'text', placeholder: 'e.g. tt0111161' });
    filmID.style.width = '100%';

    form.createEl('h2', { text: 'Watched?' });

    const watched = form.createEl('input', { type: 'text', placeholder: 'e.g. S*EP*' });
    watched.style.width = '100%';

    const currentlyWatchingRow = form.createEl('label');
    currentlyWatchingRow.style.display = 'block';
    currentlyWatchingRow.style.marginTop = '16px';
    const currentlyWatching = currentlyWatchingRow.createEl('input', { type: 'checkbox' });
    currentlyWatchingRow.appendText(' Currently watching');

    const btn = form.createEl('button', { text: 'Add', type: 'submit' });
    btn.addClass('mod-cta');
    btn.style.marginTop = '10px';

    form.addEventListener('submit', event => {
      event.preventDefault();
      const filmIDTrimed = filmID.value.trim();
      const watchedTrimed = watched.value.trim();
      if (filmIDTrimed) {
        this.onSubmit(filmIDTrimed, watchedTrimed, currentlyWatching.checked);
        this.close();
      } else {
        new Notice('Please enter an IMDb ID.');
      }
    });
  }

  onClose() {
    this.contentEl.empty();
  }
}

class MigrationConfirmModal extends Modal {
  constructor(app, fileCount, onConfirm) {
    super(app);
    this.fileCount = fileCount;
    this.onConfirm = onConfirm;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.createEl('h2', { text: 'Migrate imported films?' });
    contentEl.createEl('p', {
      text: `${this.fileCount} imported film ${this.fileCount === 1 ? 'note' : 'notes'} will be updated. Other properties and note content will be preserved.`,
    });

    const actions = contentEl.createDiv();
    const cancelButton = actions.createEl('button', { text: 'Cancel' });
    cancelButton.addEventListener('click', () => this.close());

    const migrateButton = actions.createEl('button', { text: 'Migrate' });
    migrateButton.addClass('mod-cta');
    migrateButton.style.marginLeft = '8px';
    migrateButton.addEventListener('click', async () => {
      this.close();
      await this.onConfirm();
    });
  }

  onClose() {
    this.contentEl.empty();
  }
}

class ConfirmModal extends Modal {
  constructor(app, { title, text, confirmText, onConfirm }) {
    super(app);
    this.options = { title, text, confirmText, onConfirm };
  }

  onOpen() {
    const { contentEl } = this;
    const { title, text, confirmText, onConfirm } = this.options;
    contentEl.createEl('h2', { text: title });
    contentEl.createEl('p', { text });

    const actions = contentEl.createDiv();
    const cancelButton = actions.createEl('button', { text: 'Cancel' });
    cancelButton.addEventListener('click', () => this.close());

    const confirmButton = actions.createEl('button', { text: confirmText });
    confirmButton.addClass('mod-cta');
    confirmButton.style.marginLeft = '8px';
    confirmButton.addEventListener('click', async () => {
      this.close();
      await onConfirm();
    });
  }

  onClose() {
    this.contentEl.empty();
  }
}

// Settings tab to enter API key
class ImdbSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl('h2', { text: 'IMDb Importer Settings' });

    new Setting(containerEl)
      .setName('OMDb API Key')
      .setDesc('Enter your OMDb API key from https://www.omdbapi.com/')
      .addText(text =>
        text
          .setPlaceholder('Your API key')
          .setValue(this.plugin.settings.apiKey)
          .onChange(async (value) => {
            this.plugin.settings.apiKey = value.trim();
            await this.plugin.saveData(this.plugin.settings);
          })
      );

    containerEl.createEl('h2', { text: 'Data migration' });

    new Setting(containerEl)
      .setName('Multiline properties')
      .setDesc('Add current-watching status, remove Response, and convert legacy values to YAML lists.')
      .addButton(button =>
        button
          .setButtonText('Preview migration')
          .onClick(() => this.plugin.previewMigration())
      );

    containerEl.createEl('h2', { text: 'Resync' });

    new Setting(containerEl)
      .setName('Resync series')
      .setDesc('Refresh all imported series (Type: series) from OMDb, e.g. to pick up new seasons in totalSeasons. Watched, Currently watching, your own properties, and note content are kept.')
      .addButton(button =>
        button
          .setButtonText('Resync series')
          .setCta()
          .onClick(() => this.plugin.previewSeriesResync())
      );
  }
}
